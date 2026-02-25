import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

export interface PostFXOptions {
  strength?: number;
  radius?: number;
  threshold?: number;
  exposure?: number;
}

export interface PostFXController {
  composer: EffectComposer;
  bloomPass: UnrealBloomPass;
  setSize: (width: number, height: number) => void;
  dispose: () => void;
}

export function createPostFX(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  options: PostFXOptions = {}
): PostFXController {
  const bloomStrength = options.strength ?? 1.2;
  const bloomRadius = options.radius ?? 0.45;
  const bloomThreshold = options.threshold ?? 0.15;
  const exposure = options.exposure ?? 1.15;

  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;

  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(1, 1),
    bloomStrength,
    bloomRadius,
    bloomThreshold
  );
  composer.addPass(bloomPass);

  return {
    composer,
    bloomPass,
    setSize: (width: number, height: number) => {
      const safeWidth = Math.max(1, Math.floor(width));
      const safeHeight = Math.max(1, Math.floor(height));
      composer.setSize(safeWidth, safeHeight);
      bloomPass.setSize(safeWidth, safeHeight);
    },
    dispose: () => {
      composer.dispose();
    }
  };
}

