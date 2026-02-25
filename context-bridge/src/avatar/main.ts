import * as THREE from "three";
import type { AvatarState } from "../../../shared/contracts";
import { AudioAmp } from "../audio/AudioAmp";
import { ParticleSphereGPGPU } from "../particles/ParticleSphereGPGPU";
import { createPostFX, type PostFXController } from "../render/postfx";
import "./style.css";

function must<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Avatar UI bootstrapping failed: missing ${selector}`);
  }
  return element;
}

const canvas = must<HTMLCanvasElement>("#avatar-canvas");
const toggleChatButton = must<HTMLButtonElement>("#toggle-chat");
const captureButton = must<HTMLButtonElement>("#capture-context");
const toggleThroughButton = must<HTMLButtonElement>("#toggle-through");
const loadAudioButton = must<HTMLButtonElement>("#load-audio");
const debugAmpInput = must<HTMLInputElement>("#debug-amp");
const audioFileInput = must<HTMLInputElement>("#audio-file");
const audioElement = must<HTMLAudioElement>("#avatar-audio");
const statusLine = must<HTMLParagraphElement>("#status");
const metricsLine = must<HTMLParagraphElement>("#metrics");

let latestState: AvatarState = {
  chatVisible: false,
  clickThrough: false
};

let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene | null = null;
let camera: THREE.PerspectiveCamera | null = null;
let particleSphere: ParticleSphereGPGPU | null = null;
let postfx: PostFXController | null = null;
let animationFrameId = 0;
let lastTime = performance.now();
let fpsFrames = 0;
let fpsTime = 0;
let metricElapsed = 0;
let audioUrl: string | null = null;

const audioAmp = new AudioAmp();
let manualAmp = 0;

function setStatus(text: string): void {
  statusLine.textContent = text;
}

function renderState(state: AvatarState): void {
  latestState = state;
  toggleThroughButton.textContent = state.clickThrough
    ? "Interactive"
    : "PassThrough";
  if (state.clickThrough) {
    setStatus("Pass-through enabled. Use Ctrl/Cmd + Shift + X to re-enable interaction.");
  } else {
    setStatus("Shortcuts: Ctrl/Cmd+Shift+C capture, X passthrough, S screenshot.");
  }
}

async function refreshState(): Promise<void> {
  const state = await window.deskpet.getAvatarState();
  renderState(state);
}

function resizeRenderer(): void {
  if (!renderer || !camera || !particleSphere || !postfx) {
    return;
  }

  const width = Math.max(1, Math.floor(canvas.clientWidth));
  const height = Math.max(1, Math.floor(canvas.clientHeight));

  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  particleSphere.setSize(width, height);
  postfx.setSize(width, height);
}

function updateMetrics(fps: number, amp: number): void {
  const particles = particleSphere?.particleCount ?? 0;
  const mode = particleSphere?.mode ?? "n/a";
  metricsLine.textContent = `fps ${fps.toFixed(1)} | amp ${amp.toFixed(
    2
  )} | particles ${particles} | mode ${mode}`;
}

function animate(now: number): void {
  if (!particleSphere || !postfx) {
    return;
  }

  const dt = Math.min(Math.max((now - lastTime) / 1000, 0), 1 / 30);
  lastTime = now;

  const measuredAmp = audioAmp.update();
  const amp = Math.min(1, Math.max(manualAmp, measuredAmp));

  particleSphere.update(dt, amp);
  postfx.composer.render();

  fpsFrames += 1;
  fpsTime += dt;
  metricElapsed += dt;

  if (metricElapsed >= 0.25) {
    const fps = fpsTime > 0 ? fpsFrames / fpsTime : 60;
    updateMetrics(fps, amp);
    metricElapsed = 0;
    fpsFrames = 0;
    fpsTime = 0;
  }

  animationFrameId = requestAnimationFrame(animate);
}

function bootParticleSphere(): void {
  renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: false,
    powerPreference: "high-performance"
  });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(42, 1, 0.1, 20);
  camera.position.set(0, 0, 3.25);

  particleSphere = new ParticleSphereGPGPU(renderer, scene, {
    S: 384,
    R: 1.0,
    kAttract: 4.5,
    kSwirl: 0.85,
    kBreath: 0.08,
    kJitter: 0.55,
    damping: 0.975,
    maxSpeed: 3.0,
    baseSize: 1.6
  });
  scene.add(particleSphere.points);

  postfx = createPostFX(renderer, scene, camera, {
    strength: 1.2,
    radius: 0.45,
    threshold: 0.15,
    exposure: 1.15
  });

  resizeRenderer();
  updateMetrics(60, 0);
  animationFrameId = requestAnimationFrame(animate);
}

async function connectAudioFromFile(file: File): Promise<void> {
  if (audioUrl) {
    URL.revokeObjectURL(audioUrl);
    audioUrl = null;
  }

  audioUrl = URL.createObjectURL(file);
  audioElement.src = audioUrl;
  audioElement.loop = true;

  await audioAmp.connectAudioElement(audioElement);
  await audioElement.play();
}

toggleChatButton.addEventListener("click", async () => {
  const visible = await window.deskpet.toggleChat();
  setStatus(visible ? "Chat panel opened." : "Chat panel hidden.");
});

captureButton.addEventListener("click", async () => {
  await window.deskpet.captureContext({
    source: "panel_button"
  });
  setStatus("Context captured and sent to chat panel.");
});

toggleThroughButton.addEventListener("click", async () => {
  const state = await window.deskpet.setClickThrough(!latestState.clickThrough);
  renderState(state);
});

loadAudioButton.addEventListener("click", async () => {
  try {
    await audioAmp.resume();
  } catch {
    // Ignore and continue with file picker.
  }
  audioFileInput.click();
});

audioFileInput.addEventListener("change", async () => {
  const file = audioFileInput.files?.[0];
  if (!file) {
    return;
  }

  try {
    await connectAudioFromFile(file);
    setStatus(`Audio connected: ${file.name}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown audio error";
    setStatus(`Audio setup failed: ${message}`);
  }
});

debugAmpInput.addEventListener("input", () => {
  manualAmp = Number.parseFloat(debugAmpInput.value) || 0;
});

document.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  void window.deskpet.openAvatarMenu();
});

window.deskpet.onClickThroughChanged((state) => {
  renderState(state);
});

window.addEventListener("resize", resizeRenderer);

window.addEventListener("beforeunload", () => {
  cancelAnimationFrame(animationFrameId);
  window.removeEventListener("resize", resizeRenderer);
  if (audioUrl) {
    URL.revokeObjectURL(audioUrl);
    audioUrl = null;
  }
  audioAmp.dispose();
  particleSphere?.dispose();
  postfx?.dispose();
  renderer?.dispose();
});

try {
  bootParticleSphere();
  void refreshState();
} catch (error) {
  const message = error instanceof Error ? error.message : "Unknown initialization error";
  setStatus(`Particle sphere init failed: ${message}`);
}

