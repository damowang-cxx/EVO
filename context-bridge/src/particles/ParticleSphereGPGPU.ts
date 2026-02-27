import * as THREE from "three";
import { makeRefUVAttribute } from "./refUV";
import { makeTargetSphereTexData } from "./targetSphere";
import computeVert from "./shaders/compute.vert?raw";
import computeFrag from "./shaders/compute.frag?raw";
import computeVelFrag from "./shaders/computeVel.frag?raw";
import computePosFrag from "./shaders/computePos.frag?raw";
import initMrtFrag from "./shaders/initMrt.frag?raw";
import initPosFrag from "./shaders/initPos.frag?raw";
import initVelFrag from "./shaders/initVel.frag?raw";
import renderVert from "./shaders/render.vert?raw";
import renderFrag from "./shaders/render.frag?raw";

export interface ParticleSphereOptions {
  S?: number;
  R?: number;
  kAttract?: number;
  kSwirl?: number;
  kBreath?: number;
  kJitter?: number;
  damping?: number;
  maxSpeed?: number;
  baseSize?: number;
  computeMode?: "auto" | "mrt" | "split";
}

interface ResolvedParticleSphereOptions {
  S: number;
  R: number;
  kAttract: number;
  kSwirl: number;
  kBreath: number;
  kJitter: number;
  damping: number;
  maxSpeed: number;
  baseSize: number;
}

type ComputeMode = "mrt" | "split";

const DEFAULT_OPTIONS: ResolvedParticleSphereOptions = {
  S: 384,
  R: 1.0,
  kAttract: 4.5,
  kSwirl: 0.85,
  kBreath: 0.08,
  kJitter: 0.55,
  damping: 0.975,
  maxSpeed: 3.0,
  baseSize: 1.6
};

export class ParticleSphereGPGPU {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.RawShaderMaterial>;
  readonly particleCount: number;
  readonly simulationSize: number;
  mode: ComputeMode;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly options: ResolvedParticleSphereOptions;
  private readonly rtType: THREE.TextureDataType;
  private readonly targetTexture: THREE.DataTexture;

  private readonly computeScene: THREE.Scene;
  private readonly computeCamera: THREE.OrthographicCamera;
  private readonly computeQuad: THREE.Mesh<THREE.PlaneGeometry, THREE.Material>;

  private readonly renderMaterial: THREE.RawShaderMaterial;
  private computeMrtMaterial: THREE.RawShaderMaterial | null = null;
  private computeVelMaterial: THREE.RawShaderMaterial | null = null;
  private computePosMaterial: THREE.RawShaderMaterial | null = null;
  private initMrtMaterial: THREE.RawShaderMaterial | null = null;
  private initPosMaterial: THREE.RawShaderMaterial | null = null;
  private initVelMaterial: THREE.RawShaderMaterial | null = null;

  private mrtTargets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null =
    null;
  private posTargets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null =
    null;
  private velTargets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null =
    null;

  private currentIndex = 0;
  private time = 0;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    options: ParticleSphereOptions = {}
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.options = {
      ...DEFAULT_OPTIONS,
      ...options
    };

    this.simulationSize = this.options.S;
    this.particleCount = this.options.S * this.options.S;

    if (!this.renderer.capabilities.isWebGL2) {
      throw new Error("ParticleSphereGPGPU requires WebGL2.");
    }

    const hasFloatRT = Boolean(
      this.renderer.extensions.get("EXT_color_buffer_float")
    );
    const hasHalfFloatRT = Boolean(
      this.renderer.extensions.get("EXT_color_buffer_half_float")
    );

    if (!hasFloatRT && !hasHalfFloatRT) {
      throw new Error(
        "No float/half-float color buffer support: cannot run GPGPU particles."
      );
    }

    this.rtType = hasFloatRT ? THREE.FloatType : THREE.HalfFloatType;
    this.targetTexture = this.createTargetTexture();

    this.computeScene = new THREE.Scene();
    this.computeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.computeQuad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial()
    );
    this.computeScene.add(this.computeQuad);

    const requestedMode = options.computeMode ?? "auto";
    if (requestedMode === "split") {
      this.mode = "split";
    } else if (requestedMode === "mrt") {
      this.mode = "mrt";
    } else {
      this.mode = this.supportsMrt() ? "mrt" : "split";
    }

    if (this.mode === "mrt" && !this.supportsMrt()) {
      this.mode = "split";
    }
    if (this.mode === "mrt") {
      this.setupMrtPipeline();
    } else {
      this.setupSplitPipeline();
    }

    this.renderMaterial = this.createRenderMaterial();
    this.points = new THREE.Points(this.createGeometry(), this.renderMaterial);
    this.points.frustumCulled = false;
    this.points.renderOrder = 1;
  }

  setSize(width: number, height: number): void {
    this.renderMaterial.uniforms.uPixelRatio.value = this.renderer.getPixelRatio();
    this.renderMaterial.uniforms.uViewportHeight.value = Math.max(1, height);
    void width;
  }

  update(dt: number, audioAmp: number): void {
    const safeDt = THREE.MathUtils.clamp(dt, 0, 1 / 30);
    const safeAmp = THREE.MathUtils.clamp(audioAmp, 0, 1);
    this.time += safeDt;

    if (this.mode === "mrt") {
      this.stepMrt(safeDt, safeAmp);
    } else {
      this.stepSplit(safeDt, safeAmp);
    }

    this.renderMaterial.uniforms.uAudioAmp.value = safeAmp;
    this.renderMaterial.uniforms.uTime.value = this.time;

    this.points.rotation.y += safeDt * (0.16 + safeAmp * 0.34);
    this.points.rotation.x = Math.sin(this.time * 0.35) * 0.08;
  }

  dispose(): void {
    if (this.points.parent) {
      this.points.parent.remove(this.points);
    }

    this.points.geometry.dispose();
    this.points.material.dispose();

    this.targetTexture.dispose();

    this.computeMrtMaterial?.dispose();
    this.computeVelMaterial?.dispose();
    this.computePosMaterial?.dispose();
    this.initMrtMaterial?.dispose();
    this.initPosMaterial?.dispose();
    this.initVelMaterial?.dispose();

    this.mrtTargets?.[0].dispose();
    this.mrtTargets?.[1].dispose();
    this.posTargets?.[0].dispose();
    this.posTargets?.[1].dispose();
    this.velTargets?.[0].dispose();
    this.velTargets?.[1].dispose();

    this.computeQuad.geometry.dispose();
    this.computeQuad.material.dispose();
  }

  private createTargetTexture(): THREE.DataTexture {
    const data = makeTargetSphereTexData(this.options.S, this.options.R);
    const encodedData = this.encodeForTextureType(data, this.rtType);

    const texture = new THREE.DataTexture(
      encodedData,
      this.options.S,
      this.options.S,
      THREE.RGBAFormat,
      this.rtType
    );
    texture.needsUpdate = true;
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.generateMipmaps = false;
    texture.flipY = false;

    return texture;
  }

  private encodeForTextureType(
    data: Float32Array,
    type: THREE.TextureDataType
  ): Float32Array | Uint16Array {
    if (type === THREE.FloatType) {
      return data;
    }

    const out = new Uint16Array(data.length);
    for (let i = 0; i < data.length; i += 1) {
      out[i] = THREE.DataUtils.toHalfFloat(data[i]);
    }
    return out;
  }

  private supportsMrt(): boolean {
    if (!this.renderer.capabilities.isWebGL2) {
      return false;
    }

    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const maxDrawBuffers = gl.getParameter(gl.MAX_DRAW_BUFFERS) as number;
    if (maxDrawBuffers < 2) {
      return false;
    }

    let probe: THREE.WebGLRenderTarget | null = null;
    try {
      probe = this.createStateRenderTarget(2);
      return this.getColorAttachmentCount(probe) >= 2;
    } catch {
      return false;
    } finally {
      probe?.dispose();
    }
  }

  private createStateRenderTarget(count = 1): THREE.WebGLRenderTarget {
    const baseOptions: THREE.RenderTargetOptions = {
      format: THREE.RGBAFormat,
      type: this.rtType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false
    };

    const target =
      count > 1
        ? new THREE.WebGLRenderTarget(this.options.S, this.options.S, {
            ...baseOptions,
            count
          })
        : new THREE.WebGLRenderTarget(this.options.S, this.options.S, baseOptions);

    for (const texture of this.getAllColorTextures(target)) {
      texture.format = THREE.RGBAFormat;
      texture.type = this.rtType;
      texture.minFilter = THREE.NearestFilter;
      texture.magFilter = THREE.NearestFilter;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.generateMipmaps = false;
      texture.flipY = false;
    }

    return target;
  }

  private createGeometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    const position = new Float32Array(this.particleCount * 3);
    const targetData = makeTargetSphereTexData(this.options.S, this.options.R);
    const refUV = makeRefUVAttribute(this.options.S);

    for (let i = 0; i < this.particleCount; i += 1) {
      const p3 = i * 3;
      const p4 = i * 4;
      position[p3] = targetData[p4];
      position[p3 + 1] = targetData[p4 + 1];
      position[p3 + 2] = targetData[p4 + 2];
    }

    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
    geometry.setAttribute("refUV", new THREE.BufferAttribute(refUV, 2));
    geometry.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(0, 0, 0),
      this.options.R * 3.5
    );

    return geometry;
  }

  private createRenderMaterial(): THREE.RawShaderMaterial {
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: renderVert,
      fragmentShader: renderFrag,
      transparent: false,
      depthWrite: false,
      depthTest: false,
      blending: THREE.NoBlending,
      uniforms: {
        uPosTex: { value: this.getCurrentPosTexture() },
        uTargetTex: { value: this.targetTexture },
        uBaseSize: { value: this.options.baseSize },
        uAudioAmp: { value: 0 },
        uPixelRatio: { value: this.renderer.getPixelRatio() },
        uViewportHeight: { value: 1 },
        uTime: { value: 0 }
      }
    });

    return material;
  }

  private setupMrtPipeline(): void {
    const rtA = this.createStateRenderTarget(2);
    const rtB = this.createStateRenderTarget(2);
    this.mrtTargets = [rtA, rtB];
    this.currentIndex = 0;

    this.computeMrtMaterial = this.createComputeMaterial(
      computeFrag,
      this.makeCommonUniforms()
    );

    this.initMrtMaterial = this.createComputeMaterial(initMrtFrag, {
      uTargetTex: { value: this.targetTexture }
    });

    this.runComputePass(this.initMrtMaterial, rtA);
    this.runComputePass(this.initMrtMaterial, rtB);
  }

  private setupSplitPipeline(): void {
    const posA = this.createStateRenderTarget(1);
    const posB = this.createStateRenderTarget(1);
    const velA = this.createStateRenderTarget(1);
    const velB = this.createStateRenderTarget(1);
    this.posTargets = [posA, posB];
    this.velTargets = [velA, velB];
    this.currentIndex = 0;

    this.computeVelMaterial = this.createComputeMaterial(
      computeVelFrag,
      this.makeCommonUniforms()
    );

    this.computePosMaterial = this.createComputeMaterial(computePosFrag, {
      uPosTex: { value: this.getRenderTargetTexture(posA) },
      uNextVelTex: { value: this.getRenderTargetTexture(velA) },
      uDt: { value: 1 / 60 }
    });

    this.initPosMaterial = this.createComputeMaterial(initPosFrag, {
      uTargetTex: { value: this.targetTexture }
    });

    this.initVelMaterial = this.createComputeMaterial(initVelFrag, {});

    this.runComputePass(this.initPosMaterial, posA);
    this.runComputePass(this.initPosMaterial, posB);
    this.runComputePass(this.initVelMaterial, velA);
    this.runComputePass(this.initVelMaterial, velB);
  }

  private makeCommonUniforms(): Record<string, { value: unknown }> {
    return {
      uPosTex: { value: this.targetTexture },
      uVelTex: { value: this.targetTexture },
      uTargetTex: { value: this.targetTexture },
      uTime: { value: 0 },
      uDt: { value: 1 / 60 },
      uAudioAmp: { value: 0 },
      uKAttract: { value: this.options.kAttract },
      uKSwirl: { value: this.options.kSwirl },
      uKBreath: { value: this.options.kBreath },
      uKJitter: { value: this.options.kJitter },
      uDamping: { value: this.options.damping },
      uMaxSpeed: { value: this.options.maxSpeed }
    };
  }

  private createComputeMaterial(
    fragmentShader: string,
    uniforms: Record<string, { value: unknown }>
  ): THREE.RawShaderMaterial {
    return new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: computeVert,
      fragmentShader,
      uniforms,
      blending: THREE.NoBlending,
      depthWrite: false,
      depthTest: false,
      transparent: false
    });
  }

  private runComputePass(
    material: THREE.RawShaderMaterial,
    target: THREE.WebGLRenderTarget
  ): void {
    this.computeQuad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.computeScene, this.computeCamera);
    this.renderer.setRenderTarget(null);
  }

  private stepMrt(dt: number, audioAmp: number): void {
    if (!this.mrtTargets || !this.computeMrtMaterial) {
      return;
    }

    const current = this.mrtTargets[this.currentIndex];
    const nextIndex = 1 - this.currentIndex;
    const next = this.mrtTargets[nextIndex];

    this.computeMrtMaterial.uniforms.uPosTex.value = this.getRenderTargetTexture(
      current,
      0
    );
    this.computeMrtMaterial.uniforms.uVelTex.value = this.getRenderTargetTexture(
      current,
      1
    );
    this.computeMrtMaterial.uniforms.uTargetTex.value = this.targetTexture;
    this.computeMrtMaterial.uniforms.uTime.value = this.time;
    this.computeMrtMaterial.uniforms.uDt.value = dt;
    this.computeMrtMaterial.uniforms.uAudioAmp.value = audioAmp;

    this.runComputePass(this.computeMrtMaterial, next);

    this.currentIndex = nextIndex;
    this.renderMaterial.uniforms.uPosTex.value = this.getRenderTargetTexture(
      this.mrtTargets[this.currentIndex],
      0
    );
  }

  private stepSplit(dt: number, audioAmp: number): void {
    if (
      !this.posTargets ||
      !this.velTargets ||
      !this.computeVelMaterial ||
      !this.computePosMaterial
    ) {
      return;
    }

    const current = this.currentIndex;
    const next = 1 - current;

    this.computeVelMaterial.uniforms.uPosTex.value = this.getRenderTargetTexture(
      this.posTargets[current]
    );
    this.computeVelMaterial.uniforms.uVelTex.value = this.getRenderTargetTexture(
      this.velTargets[current]
    );
    this.computeVelMaterial.uniforms.uTargetTex.value = this.targetTexture;
    this.computeVelMaterial.uniforms.uTime.value = this.time;
    this.computeVelMaterial.uniforms.uDt.value = dt;
    this.computeVelMaterial.uniforms.uAudioAmp.value = audioAmp;
    this.runComputePass(this.computeVelMaterial, this.velTargets[next]);

    this.computePosMaterial.uniforms.uPosTex.value = this.getRenderTargetTexture(
      this.posTargets[current]
    );
    this.computePosMaterial.uniforms.uNextVelTex.value = this.getRenderTargetTexture(
      this.velTargets[next]
    );
    this.computePosMaterial.uniforms.uDt.value = dt;
    this.runComputePass(this.computePosMaterial, this.posTargets[next]);

    this.currentIndex = next;
    this.renderMaterial.uniforms.uPosTex.value = this.getRenderTargetTexture(
      this.posTargets[this.currentIndex]
    );
  }

  private getCurrentPosTexture(): THREE.Texture {
    if (this.mode === "mrt" && this.mrtTargets) {
      return this.getRenderTargetTexture(this.mrtTargets[this.currentIndex], 0);
    }
    if (this.posTargets) {
      return this.getRenderTargetTexture(this.posTargets[this.currentIndex], 0);
    }
    return this.targetTexture;
  }

  private getColorAttachmentCount(target: THREE.WebGLRenderTarget): number {
    const textures = (target as THREE.WebGLRenderTarget & {
      textures?: THREE.Texture[];
    }).textures;
    if (Array.isArray(textures) && textures.length > 0) {
      return textures.length;
    }
    return target.texture ? 1 : 0;
  }

  private getAllColorTextures(target: THREE.WebGLRenderTarget): THREE.Texture[] {
    const textures = (target as THREE.WebGLRenderTarget & {
      textures?: THREE.Texture[];
    }).textures;
    if (Array.isArray(textures) && textures.length > 0) {
      return textures;
    }
    return [target.texture];
  }

  private getRenderTargetTexture(
    target: THREE.WebGLRenderTarget,
    index = 0
  ): THREE.Texture {
    const textures = (target as THREE.WebGLRenderTarget & {
      textures?: THREE.Texture[];
    }).textures;
    if (Array.isArray(textures) && textures[index]) {
      return textures[index];
    }
    if (index === 0 && target.texture) {
      return target.texture;
    }
    throw new Error(`Missing color attachment ${index}.`);
  }
}
