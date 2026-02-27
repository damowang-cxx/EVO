import * as THREE from "three";
import type { CaptureUpdate } from "../../../shared/contracts";
import type { ContextPack } from "../../../shared/contextPack";
import type { SseEvent } from "../lib/postSse";
import { createPostFX, type PostFXController } from "../render/postfx";
import {
  getAgentApiBase,
  streamChat,
  streamResume,
  streamRun,
  type AgentRole
} from "../services/agentApi";
import particleFrag from "./shaders/particle.frag?raw";
import particleVert from "./shaders/particle.vert?raw";
import "./style.css";

type ShapeIndex = 0 | 1 | 2;
type RuntimeMode = "chat" | "research";
type RuntimeStatus =
  | "idle"
  | "listening"
  | "thinking"
  | "retrieving"
  | "awaiting_approval"
  | "speaking"
  | "error";
type UiPhase = "menuHidden" | "menuVisible" | "dialogOpen" | "researchAnimating";

type RuntimeMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  time: string;
};

type PendingApproval = {
  threadId: string;
  interrupts: unknown[];
};

type AgentRuntimeState = {
  mode: RuntimeMode;
  threadId?: string;
  status: RuntimeStatus;
  messages: RuntimeMessage[];
  artifacts: unknown[];
  pendingApproval?: PendingApproval;
};

type RuntimeConfig = {
  tier: "low" | "balanced" | "high";
  particleCount: number;
  pixelRatioCap: number;
  activeFps: number;
  idleFps: number;
};

type ParticleData = {
  core: Float32Array;
  singularity: Float32Array;
  head: Float32Array;
  frame: Float32Array;
  random: Float32Array;
  phase: Float32Array;
  seed: Float32Array;
  sideBias: Float32Array;
  band: Float32Array;
  mobiusU: Float32Array;
  mobiusV: Float32Array;
  mobiusLane: Float32Array;
  mobiusDrift: Float32Array;
  current: Float32Array;
  color: Float32Array;
  shapeBounds: [ShapeBounds, ShapeBounds, ShapeBounds];
};

type ShapeMode = {
  index: ShapeIndex;
  key: string;
  logLine: string;
};

type ShapeBounds = {
  radiusX: number;
  radiusY: number;
  radiusZ: number;
};

type ShapeDynamicsProfile = {
  pulseFreq: number;
  pulseAmp: number;
  servoAmp: number;
  servoFreq: number;
  scanAmp: number;
  scanFreq: number;
};

type PalettePair = {
  left: string;
  right: string;
};

type PaletteCycleState = {
  holdDuration: number;
  transitionDuration: number;
  elapsed: number;
  currentIndex: number;
  nextIndex: number;
  mix: number;
};

type ParticleShaderUniforms = {
  uTime: { value: number };
  uAudioAmp: { value: number };
  uConverge: { value: number };
  uPointSize: { value: number };
  uPixelRatio: { value: number };
  uBaseOpacity: { value: number };
  uPaletteIndexCurrent: { value: number };
  uPaletteIndexNext: { value: number };
  uPaletteMix: { value: number };
  uPaletteLeft: { value: THREE.Color[] };
  uPaletteRight: { value: THREE.Color[] };
};

type ParticleMaterial = THREE.ShaderMaterial | THREE.PointsMaterial;
type ParticlePoints = THREE.Points<THREE.BufferGeometry, ParticleMaterial>;

type BloomProfile = {
  strength: number;
  radius: number;
  threshold: number;
  exposure: number;
};

const BASE_PARTICLE_COUNT = 26_000;
const HISTORY_LIMIT = 20;
const MAX_RUNTIME_MESSAGES = 280;
const MAX_RUNTIME_ARTIFACTS = 120;
const MODE_MENU_TIMEOUT_MS = 3_000;
const SINGLE_CLICK_DELAY_MS = 230;
const LONG_PRESS_MS = 250;
const DRAG_THRESHOLD_PX = 6;
const RESEARCH_ANIMATION_MS = 1_180;
const TAU = Math.PI * 2;
const CAMERA_MARGIN_RATIO = 0.08;
const CAMERA_MARGIN_MIN_PX = 18;
const PALETTE_HOLD_SECONDS = 2.4;
const PALETTE_TRANSITION_SECONDS = 1.8;
const MOBIUS_EIGHT_RADIUS_X = 2.28;
const MOBIUS_EIGHT_RADIUS_Y = 1.16;
const MOBIUS_HALF_WIDTH = 0.64;
const MOBIUS_IN_PLANE_WIDTH = 0.96;
const MOBIUS_DEPTH_WIDTH = 1.28;

const SHAPE_MODES: ShapeMode[] = [
  { index: 0, key: "core", logLine: "Projection shape switched: neural core." },
  {
    index: 1,
    key: "singularity",
    logLine: "Projection shape switched: infinity mobius loop."
  },
  {
    index: 2,
    key: "mimetic-head",
    logLine: "Projection shape switched: mimetic head."
  }
];

const SHAPE_DYNAMICS: [ShapeDynamicsProfile, ShapeDynamicsProfile, ShapeDynamicsProfile] =
  [
    {
      pulseFreq: 2.15,
      pulseAmp: 0.09,
      servoAmp: 0.02,
      servoFreq: 4.3,
      scanAmp: 0.028,
      scanFreq: 3.2
    },
    {
      pulseFreq: 2.8,
      pulseAmp: 0.045,
      servoAmp: 0.07,
      servoFreq: 8.6,
      scanAmp: 0.08,
      scanFreq: 5.2
    },
    {
      pulseFreq: 2.35,
      pulseAmp: 0.06,
      servoAmp: 0.038,
      servoFreq: 6.3,
      scanAmp: 0.052,
      scanFreq: 4.5
    }
  ];

const PALETTE_PAIRS: [PalettePair, PalettePair, PalettePair] = [
  { left: "#00E5FF", right: "#FF007F" }, // Cyber Cyan <-> Neon Pink
  { left: "#0044FF", right: "#FF0000" }, // Electric Blue <-> Crimson Red
  { left: "#00FF66", right: "#FF6600" }  // Acid Green <-> Blaze Orange
];

const PALETTE_LEFT_COLORS = PALETTE_PAIRS.map((pair) => new THREE.Color(pair.left));
const PALETTE_RIGHT_COLORS = PALETTE_PAIRS.map((pair) => new THREE.Color(pair.right));

const paletteState: PaletteCycleState = {
  holdDuration: PALETTE_HOLD_SECONDS,
  transitionDuration: PALETTE_TRANSITION_SECONDS,
  elapsed: 0,
  currentIndex: 0,
  nextIndex: 1,
  mix: 0
};

const fallbackTint = new THREE.Color("#00E5FF");
const fallbackConvergeTint = new THREE.Color("#FF007F");
const paletteScratchB = new THREE.Color();

function detectRuntimeConfig(): RuntimeConfig {
  const hardwareThreads = navigator.hardwareConcurrency ?? 4;
  const deviceMemory =
    (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  const dpr = window.devicePixelRatio || 1;

  const lowTier = hardwareThreads <= 4 || deviceMemory <= 4;
  const balancedTier =
    !lowTier && (hardwareThreads <= 8 || deviceMemory <= 8 || dpr > 1.75);

  if (lowTier) {
    return {
      tier: "low",
      particleCount: 12_000,
      pixelRatioCap: 1.2,
      activeFps: 45,
      idleFps: 24
    };
  }

  if (balancedTier) {
    return {
      tier: "balanced",
      particleCount: 18_000,
      pixelRatioCap: 1.5,
      activeFps: 60,
      idleFps: 30
    };
  }

  return {
    tier: "high",
    particleCount: BASE_PARTICLE_COUNT,
    pixelRatioCap: 1.8,
    activeFps: 60,
    idleFps: 36
  };
}

function resolveBloomProfile(tier: RuntimeConfig["tier"]): BloomProfile {
  if (tier === "low") {
    return {
      strength: 0.54,
      radius: 0.36,
      threshold: 0.28,
      exposure: 1.05
    };
  }
  if (tier === "high") {
    return {
      strength: 0.88,
      radius: 0.45,
      threshold: 0.21,
      exposure: 1.18
    };
  }
  return {
    strength: 0.75,
    radius: 0.42,
    threshold: 0.24,
    exposure: 1.12
  };
}

function measureShapeBounds(points: Float32Array): ShapeBounds {
  let maxX = 0;
  let maxY = 0;
  let maxZ = 0;
  for (let i = 0; i < points.length; i += 3) {
    maxX = Math.max(maxX, Math.abs(points[i]));
    maxY = Math.max(maxY, Math.abs(points[i + 1]));
    maxZ = Math.max(maxZ, Math.abs(points[i + 2]));
  }
  return {
    radiusX: maxX + 0.08,
    radiusY: maxY + 0.08,
    radiusZ: maxZ + 0.08
  };
}

function blendShapeBounds(
  weights: THREE.Vector3,
  shapeBounds: [ShapeBounds, ShapeBounds, ShapeBounds]
): ShapeBounds {
  const b0 = shapeBounds[0];
  const b1 = shapeBounds[1];
  const b2 = shapeBounds[2];
  return {
    radiusX: b0.radiusX * weights.x + b1.radiusX * weights.y + b2.radiusX * weights.z,
    radiusY: b0.radiusY * weights.x + b1.radiusY * weights.y + b2.radiusY * weights.z,
    radiusZ: b0.radiusZ * weights.x + b1.radiusZ * weights.y + b2.radiusZ * weights.z
  };
}

function updatePaletteCycle(dt: number): void {
  const cycleDuration = paletteState.holdDuration + paletteState.transitionDuration;
  paletteState.elapsed += dt;
  while (paletteState.elapsed >= cycleDuration) {
    paletteState.elapsed -= cycleDuration;
    paletteState.currentIndex = paletteState.nextIndex;
    paletteState.nextIndex = (paletteState.currentIndex + 1) % PALETTE_PAIRS.length;
  }

  if (paletteState.elapsed <= paletteState.holdDuration) {
    paletteState.mix = 0;
    return;
  }

  const t =
    (paletteState.elapsed - paletteState.holdDuration) / paletteState.transitionDuration;
  paletteState.mix = THREE.MathUtils.smoothstep(t, 0, 1);
}

function resolveFallbackPaletteColor(): THREE.Color {
  const leftCurrent = PALETTE_LEFT_COLORS[paletteState.currentIndex];
  const rightCurrent = PALETTE_RIGHT_COLORS[paletteState.currentIndex];
  const leftNext = PALETTE_LEFT_COLORS[paletteState.nextIndex];
  const rightNext = PALETTE_RIGHT_COLORS[paletteState.nextIndex];

  const blendedLeft = colorScratch.copy(leftCurrent).lerp(leftNext, paletteState.mix);
  const blendedRight = paletteScratchB.copy(rightCurrent).lerp(rightNext, paletteState.mix);
  return blendedLeft.lerp(blendedRight, 0.5);
}

function createParticleShaderMaterial(pixelRatio: number): {
  material: THREE.ShaderMaterial;
  uniforms: ParticleShaderUniforms;
} {
  const uniforms: ParticleShaderUniforms = {
    uTime: { value: 0 },
    uAudioAmp: { value: 0 },
    uConverge: { value: 0 },
    uPointSize: { value: 1.62 },
    uPixelRatio: { value: pixelRatio },
    uBaseOpacity: { value: 0.66 },
    uPaletteIndexCurrent: { value: 0 },
    uPaletteIndexNext: { value: 1 },
    uPaletteMix: { value: 0 },
    uPaletteLeft: { value: PALETTE_LEFT_COLORS.slice() },
    uPaletteRight: { value: PALETTE_RIGHT_COLORS.slice() }
  };

  return {
    uniforms,
    material: new THREE.ShaderMaterial({
      name: "AvatarParticleShader",
      vertexShader: particleVert,
      fragmentShader: particleFrag,
      uniforms,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending
    })
  };
}

function createFallbackParticleMaterial(): THREE.PointsMaterial {
  return new THREE.PointsMaterial({
    size: 0.046,
    transparent: true,
    opacity: 0.7,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexColors: true,
    sizeAttenuation: true,
    color: 0x66f7ff
  });
}

function swapToFallbackParticleMaterial(): void {
  if (!scene || !particleGeometry || !particleSystem) {
    return;
  }

  const prevRotationX = particleSystem.rotation.x;
  const prevRotationY = particleSystem.rotation.y;

  scene.remove(particleSystem);
  particleMaterial?.dispose();
  particleShaderUniforms = null;
  particleShaderChecked = true;
  particleMaterial = createFallbackParticleMaterial();
  particleSystem = new THREE.Points(particleGeometry, particleMaterial);
  particleSystem.frustumCulled = false;
  particleSystem.rotation.x = prevRotationX;
  particleSystem.rotation.y = prevRotationY;
  scene.add(particleSystem);
}

function detectBrokenParticleShaderPrograms(
  rendererRef: THREE.WebGLRenderer
): boolean {
  const programs = (rendererRef.info.programs ?? []) as unknown as Array<{
    name?: string;
    diagnostics?: { runnable?: boolean };
  }>;

  for (const program of programs) {
    if (program.name !== "AvatarParticleShader") {
      continue;
    }
    if (program.diagnostics?.runnable === false) {
      return true;
    }
  }
  return false;
}

function updateCameraFraming(
  width: number,
  height: number,
  weights: THREE.Vector3,
  shapeBounds: [ShapeBounds, ShapeBounds, ShapeBounds],
  converge: number,
  instant = false
): void {
  if (!camera) {
    return;
  }

  const marginPx = Math.max(CAMERA_MARGIN_MIN_PX, Math.min(width, height) * CAMERA_MARGIN_RATIO);
  const safeY = Math.max(0.12, 1 - (marginPx * 2) / Math.max(1, height));
  const safeX = Math.max(0.12, 1 - (marginPx * 2) / Math.max(1, width));

  const bounds = blendShapeBounds(weights, shapeBounds);
  const fovRad = THREE.MathUtils.degToRad(camera.fov);
  const hFovRad = 2 * Math.atan(Math.tan(fovRad * 0.5) * camera.aspect);
  const distByHeight = bounds.radiusY / Math.max(0.01, Math.tan(fovRad * 0.5) * safeY);
  const distByWidth = bounds.radiusX / Math.max(0.01, Math.tan(hFovRad * 0.5) * safeX);
  const targetZ =
    Math.max(distByHeight, distByWidth) + bounds.radiusZ * 0.72 + 0.52 + converge * 0.65;
  const targetY = 0.1 + weights.y * 0.14 - weights.z * 0.04;

  if (instant) {
    camera.position.z = targetZ;
    camera.position.y = targetY;
    return;
  }

  camera.position.z = THREE.MathUtils.lerp(camera.position.z, targetZ, 0.11);
  camera.position.y = THREE.MathUtils.lerp(camera.position.y, targetY, 0.08);
}

const runtimeConfig = detectRuntimeConfig();
const bloomProfile = resolveBloomProfile(runtimeConfig.tier);

function must<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Avatar UI bootstrapping failed: missing ${selector}`);
  }
  return element;
}

const app = must<HTMLDivElement>("#app");
const canvasContainer = must<HTMLDivElement>("#canvas-container");
const modeProjection = must<HTMLDivElement>("#mode-projection");
const modeChatButton = must<HTMLButtonElement>("#mode-chat");
const modeResearchButton = must<HTMLButtonElement>("#mode-research");
const holoDialog = must<HTMLElement>("#holo-dialog");
const dialogModeLabel = must<HTMLParagraphElement>("#dialog-mode-label");
const dialogCloseButton = must<HTMLButtonElement>("#dialog-close");
const dialogMessages = must<HTMLDivElement>("#dialog-messages");
const approvalStack = must<HTMLDivElement>("#approval-stack");
const dialogComposer = must<HTMLFormElement>("#dialog-composer");
const dialogInput = must<HTMLInputElement>("#dialog-input");
const dialogSendButton = must<HTMLButtonElement>("#dialog-send");
const researchLayer = must<HTMLDivElement>("#research-converge-layer");

const runtime: AgentRuntimeState = {
  mode: "chat",
  status: "idle",
  messages: [],
  artifacts: []
};

let uiPhase: UiPhase = "menuHidden";
let activeMode: RuntimeMode = "chat";
let isMenuVisible = false;
let isDialogVisible = false;
let isResearchAnimating = false;
let modeProjectionHideTimer = 0;
let singleClickTimer = 0;
let activeController: AbortController | null = null;
let isStreaming = false;

let pointerId: number | null = null;
let pointerStartX = 0;
let pointerStartY = 0;
let pointerScreenX = 0;
let pointerScreenY = 0;
let pointerMoved = false;
let isDraggingWindow = false;
let longPressTimer = 0;

let researchAnimationToken = 0;
let researchAnimationFrame = 0;
let pendingResearchResolve: ((completed: boolean) => void) | null = null;

let scene: THREE.Scene | null = null;
let camera: THREE.PerspectiveCamera | null = null;
let renderer: THREE.WebGLRenderer | null = null;
let postFx: PostFXController | null = null;
let particleSystem: ParticlePoints | null = null;
let particleGeometry: THREE.BufferGeometry | null = null;
let particleMaterial: ParticleMaterial | null = null;
let particleShaderUniforms: ParticleShaderUniforms | null = null;
let particleData: ParticleData | null = null;
let particleShaderChecked = false;

let animationFrameId = 0;
let targetSpeaking = 0;
let currentSpeaking = 0;
let targetConverge = 0;
let currentConverge = 0;
let targetShapeIndex: ShapeIndex = 0;
const currentWeights = new THREE.Vector3(1, 0, 0);
const targetWeights = new THREE.Vector3(1, 0, 0);
let lastRenderNow = performance.now();
let simTime = 0;

const colorScratch = new THREE.Color();

function setRuntimeStatus(status: RuntimeStatus): void {
  runtime.status = status;
}

function syncUiPhase(): void {
  if (isResearchAnimating) {
    uiPhase = "researchAnimating";
    return;
  }
  if (isDialogVisible) {
    uiPhase = "dialogOpen";
    return;
  }
  if (isMenuVisible) {
    uiPhase = "menuVisible";
    return;
  }
  uiPhase = "menuHidden";
}

function clearModeProjectionHideTimer(): void {
  if (modeProjectionHideTimer) {
    clearTimeout(modeProjectionHideTimer);
    modeProjectionHideTimer = 0;
  }
}

function armModeProjectionAutoHide(): void {
  clearModeProjectionHideTimer();
  modeProjectionHideTimer = window.setTimeout(() => {
    setModeProjectionVisible(false);
  }, MODE_MENU_TIMEOUT_MS);
}

function setModeProjectionVisible(visible: boolean): void {
  isMenuVisible = visible;
  modeProjection.classList.toggle("visible", visible);
  modeProjection.setAttribute("aria-hidden", visible ? "false" : "true");
  if (visible) {
    armModeProjectionAutoHide();
  } else {
    clearModeProjectionHideTimer();
  }
  syncUiPhase();
}

function setDialogVisible(visible: boolean): void {
  isDialogVisible = visible;
  holoDialog.classList.toggle("visible", visible);
  holoDialog.setAttribute("aria-hidden", visible ? "false" : "true");
  syncUiPhase();
}

function setDialogMode(mode: RuntimeMode): void {
  activeMode = mode;
  runtime.mode = mode;
  dialogModeLabel.textContent = mode === "chat" ? "CHAT" : "RESEARCH";
  dialogInput.placeholder =
    mode === "chat"
      ? "Send message..."
      : "Define research target or question...";
}

function updateComposerDisabledState(): void {
  const disabled = isStreaming || isResearchAnimating;
  dialogInput.disabled = disabled;
  dialogSendButton.disabled = disabled;
}

function clearSingleClickTimer(): void {
  if (singleClickTimer) {
    clearTimeout(singleClickTimer);
    singleClickTimer = 0;
  }
}

function scheduleSingleClickMenuReveal(): void {
  clearSingleClickTimer();
  singleClickTimer = window.setTimeout(() => {
    if (!isDraggingWindow) {
      setModeProjectionVisible(true);
    }
  }, SINGLE_CLICK_DELAY_MS);
}

function clearLongPressTimer(): void {
  if (longPressTimer) {
    clearTimeout(longPressTimer);
    longPressTimer = 0;
  }
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Node)) {
    return false;
  }
  return modeProjection.contains(target) || holoDialog.contains(target);
}

function appendBubble(
  role: RuntimeMessage["role"],
  content: string,
  customClass?: string,
  time = new Date().toISOString()
): void {
  const text = content.trim();
  if (!text) {
    return;
  }

  const message: RuntimeMessage = {
    id: crypto.randomUUID(),
    role,
    content: text,
    time
  };

  runtime.messages.push(message);
  if (runtime.messages.length > MAX_RUNTIME_MESSAGES) {
    runtime.messages.splice(0, runtime.messages.length - MAX_RUNTIME_MESSAGES);
  }

  const bubble = document.createElement("div");
  bubble.className = `bubble ${role}${customClass ? ` ${customClass}` : ""}`;
  bubble.textContent = text;
  dialogMessages.appendChild(bubble);

  while (dialogMessages.childElementCount > MAX_RUNTIME_MESSAGES) {
    const first = dialogMessages.firstElementChild;
    if (!first) {
      break;
    }
    dialogMessages.removeChild(first);
  }

  dialogMessages.scrollTop = dialogMessages.scrollHeight;
}

function appendUserMessage(content: string): void {
  appendBubble("user", content);
}

function appendAssistantMessage(content: string): void {
  appendBubble("assistant", content);
}

function appendSystemMessage(content: string): void {
  appendBubble("system", content);
}

function appendErrorMessage(content: string): void {
  appendBubble("system", content, "error");
}

function clearApprovalCards(): void {
  approvalStack.replaceChildren();
}

function normalizeRecord(input: unknown): Record<string, unknown> {
  return typeof input === "object" && input !== null
    ? (input as Record<string, unknown>)
    : {};
}

function getString(
  record: Record<string, unknown>,
  keys: string[]
): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }
  return undefined;
}

function stringifyData(data: unknown): string {
  if (typeof data === "string") {
    return data;
  }
  try {
    return JSON.stringify(data, null, 2);
  } catch {
    return String(data);
  }
}

function mapUpdateToStatus(nodeName: string): RuntimeStatus {
  const node = nodeName.toLowerCase();
  if (node.includes("retrieve") || node.includes("search")) {
    return "retrieving";
  }
  if (node.includes("interrupt") || node.includes("approval")) {
    return "awaiting_approval";
  }
  if (node.includes("speak") || node.includes("answer")) {
    return "speaking";
  }
  return "thinking";
}

function buildChatHistory(limit = HISTORY_LIMIT): { role: AgentRole; content: string }[] {
  return runtime.messages
    .filter(
      (
        message
      ): message is RuntimeMessage & {
        role: AgentRole;
      } => message.role === "user" || message.role === "assistant"
    )
    .slice(-limit)
    .map((message) => ({
      role: message.role,
      content: message.content
    }));
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function formatStreamError(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error);
  return [
    detail,
    "",
    `Current API base: ${getAgentApiBase()}`,
    "Verify API URL, network route, TLS certificate, and FastAPI CORS policy."
  ].join("\n");
}

function beginStream(): AbortController {
  abortActiveStream(false);
  const controller = new AbortController();
  activeController = controller;
  isStreaming = true;
  targetSpeaking = Math.max(targetSpeaking, 1);
  setRuntimeStatus("thinking");
  updateComposerDisabledState();
  return controller;
}

function finishStream(controller: AbortController): void {
  if (activeController !== controller) {
    return;
  }
  activeController = null;
  isStreaming = false;
  if (!isResearchAnimating) {
    targetSpeaking = 0;
  }
  if (runtime.status !== "awaiting_approval" && runtime.status !== "error") {
    setRuntimeStatus("idle");
  }
  updateComposerDisabledState();
}

function abortActiveStream(showNote = true): void {
  if (!activeController) {
    return;
  }
  activeController.abort();
  activeController = null;
  isStreaming = false;
  if (!isResearchAnimating) {
    targetSpeaking = 0;
  }
  if (runtime.status !== "awaiting_approval") {
    setRuntimeStatus("idle");
  }
  updateComposerDisabledState();
  if (showNote) {
    appendSystemMessage("Stream aborted.");
  }
}

function appendInterruptCard(threadId: string, interrupts: unknown[]): void {
  clearApprovalCards();

  const card = document.createElement("article");
  card.className = "approval-card";

  const title = document.createElement("h4");
  title.textContent = "APPROVAL REQUIRED";

  const content = document.createElement("pre");
  content.textContent = stringifyData({
    thread_id: threadId,
    interrupts
  });

  const actions = document.createElement("div");
  actions.className = "approval-actions";

  const approveButton = document.createElement("button");
  approveButton.type = "button";
  approveButton.className = "approve";
  approveButton.textContent = "APPROVE";

  const rejectButton = document.createElement("button");
  rejectButton.type = "button";
  rejectButton.className = "reject";
  rejectButton.textContent = "REJECT";

  approveButton.addEventListener("click", async () => {
    approveButton.disabled = true;
    rejectButton.disabled = true;
    await resumeApproval(true);
  });

  rejectButton.addEventListener("click", async () => {
    approveButton.disabled = true;
    rejectButton.disabled = true;
    await resumeApproval(false);
  });

  actions.append(approveButton, rejectButton);
  card.append(title, content, actions);
  approvalStack.appendChild(card);
}

async function resumeApproval(value: boolean): Promise<void> {
  if (!runtime.pendingApproval?.threadId) {
    appendErrorMessage("Cannot resume without a valid thread id.");
    return;
  }

  const threadId = runtime.pendingApproval.threadId;
  runtime.pendingApproval = undefined;
  clearApprovalCards();
  setRuntimeStatus("thinking");

  const controller = beginStream();
  try {
    await streamResume(threadId, value, handleAgentEvent, controller.signal);
  } catch (error) {
    if (!isAbortError(error)) {
      setRuntimeStatus("error");
      appendErrorMessage(formatStreamError(error));
    }
  } finally {
    finishStream(controller);
  }
}

function handleAgentEvent(event: SseEvent): void {
  const payload = normalizeRecord(event.data);

  if (event.event === "meta") {
    const threadId = getString(payload, ["thread_id", "threadId"]);
    if (threadId) {
      runtime.threadId = threadId;
      appendSystemMessage(`Thread ready: ${threadId}`);
    }

    const mode = getString(payload, ["mode"]);
    if (mode === "chat" || mode === "research") {
      runtime.mode = mode;
    }

    setRuntimeStatus("thinking");
    return;
  }

  if (event.event === "message") {
    const roleRaw = getString(payload, ["role"]) ?? "assistant";
    const role: RuntimeMessage["role"] =
      roleRaw === "user" || roleRaw === "assistant" || roleRaw === "system"
        ? roleRaw
        : "assistant";
    const content =
      getString(payload, ["content", "text", "message"]) ?? stringifyData(payload);

    if (role === "assistant") {
      appendAssistantMessage(content);
      setRuntimeStatus("speaking");
    } else if (role === "user") {
      appendUserMessage(content);
      setRuntimeStatus("thinking");
    } else {
      appendSystemMessage(content);
      setRuntimeStatus("thinking");
    }
    return;
  }

  if (event.event === "update") {
    const node =
      getString(payload, ["node", "step", "stage", "name", "label"]) ?? "update";
    setRuntimeStatus(mapUpdateToStatus(node));
    appendSystemMessage(`[update:${node}] ${stringifyData(payload)}`);
    return;
  }

  if (event.event === "interrupt") {
    const threadId =
      getString(payload, ["thread_id", "threadId"]) ?? runtime.threadId ?? "unknown";
    runtime.threadId = threadId;
    const interrupts = Array.isArray(payload.interrupts)
      ? payload.interrupts
      : [payload];
    runtime.pendingApproval = {
      threadId,
      interrupts
    };
    setRuntimeStatus("awaiting_approval");
    appendInterruptCard(threadId, interrupts);
    appendSystemMessage("Approval required for research continuation.");
    return;
  }

  if (event.event === "done") {
    runtime.pendingApproval = undefined;
    clearApprovalCards();
    runtime.artifacts.push(event.data);
    if (runtime.artifacts.length > MAX_RUNTIME_ARTIFACTS) {
      runtime.artifacts.splice(0, runtime.artifacts.length - MAX_RUNTIME_ARTIFACTS);
    }
    appendSystemMessage("Run completed.");
    setRuntimeStatus("idle");
    return;
  }

  if (event.event === "error") {
    runtime.pendingApproval = undefined;
    clearApprovalCards();
    setRuntimeStatus("error");
    appendErrorMessage(`Agent error: ${stringifyData(event.data)}`);
    return;
  }

  appendSystemMessage(`[event:${event.event}] ${event.rawData || stringifyData(event.data)}`);
}

function setTargetWeights(index: ShapeIndex): void {
  targetWeights.set(
    index === 0 ? 1 : 0,
    index === 1 ? 1 : 0,
    index === 2 ? 1 : 0
  );
}

function onMorphToggle(): void {
  targetShapeIndex = ((targetShapeIndex + 1) % SHAPE_MODES.length) as ShapeIndex;
  setTargetWeights(targetShapeIndex);
  appendSystemMessage(SHAPE_MODES[targetShapeIndex].logLine);
}

function setResearchLayerPhase(phase: "phase-a" | "phase-b" | "phase-c"): void {
  researchLayer.classList.remove("phase-a", "phase-b", "phase-c");
  researchLayer.classList.add(phase);
}

function resetResearchLayerVisual(): void {
  researchLayer.classList.remove("visible", "phase-a", "phase-b", "phase-c");
  researchLayer.setAttribute("aria-hidden", "true");
}

function completeResearchAnimation(completed: boolean, token: number): void {
  if (token !== researchAnimationToken) {
    return;
  }

  isResearchAnimating = false;
  targetConverge = 0;
  if (!isStreaming) {
    targetSpeaking = 0;
  }
  updateComposerDisabledState();
  syncUiPhase();

  const resolver = pendingResearchResolve;
  pendingResearchResolve = null;
  if (resolver) {
    resolver(completed);
  }
}

function cancelResearchAnimation(): void {
  researchAnimationToken += 1;
  if (researchAnimationFrame) {
    cancelAnimationFrame(researchAnimationFrame);
    researchAnimationFrame = 0;
  }
  resetResearchLayerVisual();
  isResearchAnimating = false;
  targetConverge = 0;
  if (!isStreaming) {
    targetSpeaking = 0;
  }
  updateComposerDisabledState();
  syncUiPhase();

  const resolver = pendingResearchResolve;
  pendingResearchResolve = null;
  if (resolver) {
    resolver(false);
  }
}

async function playResearchConvergeAnimation(): Promise<boolean> {
  cancelResearchAnimation();

  const token = ++researchAnimationToken;
  isResearchAnimating = true;
  updateComposerDisabledState();
  syncUiPhase();

  researchLayer.classList.add("visible");
  researchLayer.setAttribute("aria-hidden", "false");
  setResearchLayerPhase("phase-a");
  targetSpeaking = 1;

  const started = performance.now();

  return new Promise<boolean>((resolve) => {
    pendingResearchResolve = resolve;

    const step = (now: number): void => {
      if (token !== researchAnimationToken) {
        return;
      }

      const progress = Math.min(1, (now - started) / RESEARCH_ANIMATION_MS);

      if (progress < 0.35) {
        setResearchLayerPhase("phase-a");
        targetConverge = (progress / 0.35) * 0.25;
      } else if (progress < 0.8) {
        setResearchLayerPhase("phase-b");
        targetConverge = 0.25 + ((progress - 0.35) / 0.45) * 0.68;
      } else {
        setResearchLayerPhase("phase-c");
        targetConverge = 0.93 + ((progress - 0.8) / 0.2) * 0.07;
      }

      if (progress >= 1) {
        window.setTimeout(() => {
          if (token !== researchAnimationToken) {
            return;
          }
          resetResearchLayerVisual();
          completeResearchAnimation(true, token);
        }, 150);
        return;
      }

      researchAnimationFrame = requestAnimationFrame(step);
    };

    researchAnimationFrame = requestAnimationFrame(step);
  });
}

async function startChatStream(message: string): Promise<void> {
  const controller = beginStream();
  try {
    await streamChat(
      {
        message,
        history: buildChatHistory(),
        temperature: 0.7,
        max_tokens: 256
      },
      handleAgentEvent,
      controller.signal
    );
  } catch (error) {
    if (!isAbortError(error)) {
      setRuntimeStatus("error");
      appendErrorMessage(formatStreamError(error));
    }
  } finally {
    finishStream(controller);
  }
}

async function startResearchStream(topic: string): Promise<void> {
  const controller = beginStream();
  try {
    await streamRun(
      {
        topic,
        mode: "approval"
      },
      handleAgentEvent,
      controller.signal
    );
  } catch (error) {
    if (!isAbortError(error)) {
      setRuntimeStatus("error");
      appendErrorMessage(formatStreamError(error));
    }
  } finally {
    finishStream(controller);
  }
}

function createParticleData(count: number): ParticleData {
  const core = new Float32Array(count * 3);
  const singularity = new Float32Array(count * 3);
  const head = new Float32Array(count * 3);
  const frame = new Float32Array(count * 3);
  const random = new Float32Array(count * 3);
  const phase = new Float32Array(count);
  const seed = new Float32Array(count);
  const sideBias = new Float32Array(count);
  const band = new Float32Array(count);
  const mobiusU = new Float32Array(count);
  const mobiusV = new Float32Array(count);
  const mobiusLane = new Float32Array(count);
  const mobiusDrift = new Float32Array(count);
  const current = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);

  for (let i = 0; i < count; i += 1) {
    const i3 = i * 3;

    const seedValue = Math.random();
    const side = Math.random() > 0.5 ? 1 : -1;
    const bandRand = Math.random();
    const bandValue = bandRand < 0.34 ? 0 : bandRand < 0.68 ? 1 : 2;
    seed[i] = seedValue;
    sideBias[i] = side * (0.58 + Math.random() * 0.42);
    band[i] = bandValue;
    phase[i] = Math.random() * TAU;

    random[i3] = (Math.random() - 0.5) * 2;
    random[i3 + 1] = (Math.random() - 0.5) * 2;
    random[i3 + 2] = (Math.random() - 0.5) * 2;

    const u = Math.random();
    const v = Math.random();
    const theta = u * TAU;
    const phi = Math.acos(2 * v - 1);

    const coreBranch = Math.random();
    if (coreBranch < 0.10) {
      // Dense quantum nucleus
      const r = 0.3 + Math.random() * 0.4;
      const swirl = theta + phi * 2.0;
      core[i3] = r * Math.sin(phi) * Math.cos(swirl);
      core[i3 + 1] = r * Math.sin(phi) * Math.sin(swirl);
      core[i3 + 2] = r * Math.cos(phi);
    } else if (coreBranch < 0.45) {
      // Intersecting orbital rings (Reduced density to prevent overlap whiteout)
      const ringId = Math.floor(Math.random() * 3);
      const ringA = Math.random() * TAU;
      const ringR = 1.3 + Math.random() * 0.5;
      const thickness = (Math.random() - 0.5) * 0.24;

      const x = Math.cos(ringA) * ringR;
      const y = thickness;
      const z = Math.sin(ringA) * ringR;

      const angle1 = (ringId * Math.PI) / 3;
      const angle2 = Math.PI / 4;

      const y1 = y * Math.cos(angle2) - z * Math.sin(angle2);
      const z1 = y * Math.sin(angle2) + z * Math.cos(angle2);

      core[i3] = x * Math.cos(angle1) + z1 * Math.sin(angle1);
      core[i3 + 1] = y1;
      core[i3 + 2] = -x * Math.sin(angle1) + z1 * Math.cos(angle1);
    } else {
      // Outer diffuse energy shell (Nebula-like, increased density)
      const r = 1.9 + Math.random() * 0.6;
      core[i3] = r * Math.sin(phi) * Math.cos(theta);
      core[i3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      core[i3 + 2] = r * Math.cos(phi);
    }

    const coreLenSq =
      core[i3] * core[i3] + core[i3 + 1] * core[i3 + 1] + core[i3 + 2] * core[i3 + 2];
    const minCoreRadius = 0.28;
    if (coreLenSq < minCoreRadius * minCoreRadius) {
      const coreLen = Math.max(1e-4, Math.sqrt(coreLenSq));
      const scale = minCoreRadius / coreLen;
      core[i3] *= scale;
      core[i3 + 1] *= scale;
      core[i3 + 2] *= scale;
    }

    const mobiusUValue = Math.random() * TAU;
    const laneSign = Math.random() > 0.5 ? 1 : -1;
    const laneWidth = 0.08 + Math.pow(Math.random(), 0.62) * (MOBIUS_HALF_WIDTH - 0.08);
    const mobiusVValue = laneSign * laneWidth;
    const cosU = Math.cos(mobiusUValue);
    const sinU = Math.sin(mobiusUValue);
    const halfU = mobiusUValue * 0.5;
    const cosHalf = Math.cos(halfU);
    const sinHalf = Math.sin(halfU);
    const centerX = MOBIUS_EIGHT_RADIUS_X * sinU;
    const centerY = MOBIUS_EIGHT_RADIUS_Y * sinU * cosU;
    const tanX = MOBIUS_EIGHT_RADIUS_X * cosU;
    const tanY = MOBIUS_EIGHT_RADIUS_Y * Math.cos(mobiusUValue * 2.0);
    const tanInvLen = 1 / Math.max(1e-4, Math.hypot(tanX, tanY));
    const unitTanX = tanX * tanInvLen;
    const unitTanY = tanY * tanInvLen;
    const crossTanX = unitTanY;
    const crossTanY = -unitTanX;
    const stripX = crossTanX * cosHalf * MOBIUS_IN_PLANE_WIDTH;
    const stripY = crossTanY * cosHalf * MOBIUS_IN_PLANE_WIDTH;
    const stripZ = sinHalf * MOBIUS_DEPTH_WIDTH;

    mobiusU[i] = mobiusUValue;
    mobiusV[i] = mobiusVValue;
    mobiusLane[i] = (Math.random() - 0.5) * 0.2;
    mobiusDrift[i] = 0.82 + Math.random() * 0.5;

    singularity[i3] = centerX + stripX * mobiusVValue;
    singularity[i3 + 1] = centerY + stripY * mobiusVValue;
    singularity[i3 + 2] = stripZ * mobiusVValue;

    const headBranch = Math.random();
    let hx = 0;
    let hy = 0;
    let hz = 0;
    if (headBranch < 0.55) {
      const r = 1.0 + Math.random() * 1.18;
      hx = r * Math.sin(phi) * Math.cos(theta) * 0.82;
      hy = r * Math.sin(phi) * Math.sin(theta) * 1.04 + 0.34;
      hz = r * Math.cos(phi) * 0.9;
      if (hy < -0.18) {
        const taper = Math.max(0.34, 1 - Math.abs(hy + 0.18) * 0.54);
        hx *= taper;
        hz *= taper;
      }
    } else if (headBranch < 0.75) {
      hx = (Math.random() - 0.5) * 1.36;
      hy = -0.3 + Math.random() * 1.86;
      hz = 0.92 + (Math.random() - 0.5) * 0.18;
    } else if (headBranch < 0.9) {
      const jawT = Math.random();
      hx = side * (0.46 + Math.random() * 0.44);
      hy = -1.26 + jawT * 0.96;
      hz = 0.34 + (Math.random() - 0.5) * 0.2;
    } else {
      hx = side * (1.12 + Math.random() * 0.46);
      hy = -0.04 + Math.random() * 1.44;
      hz = 0.05 + Math.random() * 0.7;
    }

    head[i3] = hx;
    head[i3 + 1] = hy;
    head[i3 + 2] = hz;

    const edgeSlot = Math.floor(Math.random() * 4);
    const edgeT = Math.random();
    if (edgeSlot === 0) {
      frame[i3] = -2.55 + edgeT * 5.1;
      frame[i3 + 1] = 1.42;
      frame[i3 + 2] = 0;
    } else if (edgeSlot === 1) {
      frame[i3] = 2.55;
      frame[i3 + 1] = 1.42 - edgeT * 2.84;
      frame[i3 + 2] = 0;
    } else if (edgeSlot === 2) {
      frame[i3] = 2.55 - edgeT * 5.1;
      frame[i3 + 1] = -1.42;
      frame[i3 + 2] = 0;
    } else {
      frame[i3] = -2.55;
      frame[i3 + 1] = -1.42 + edgeT * 2.84;
      frame[i3 + 2] = 0;
    }

    current[i3] = core[i3];
    current[i3 + 1] = core[i3 + 1];
    current[i3 + 2] = core[i3 + 2];

    const tone = (core[i3 + 1] + 2.2) / 4.4;
    color[i3] = 0.15 + tone * 0.35;
    color[i3 + 1] = 0.5 + tone * 0.45;
    color[i3 + 2] = 0.85 + tone * 0.12;
  }

  const shapeBounds: [ShapeBounds, ShapeBounds, ShapeBounds] = [
    measureShapeBounds(core),
    measureShapeBounds(singularity),
    measureShapeBounds(head)
  ];

  return {
    core,
    singularity,
    head,
    frame,
    random,
    phase,
    seed,
    sideBias,
    band,
    mobiusU,
    mobiusV,
    mobiusLane,
    mobiusDrift,
    current,
    color,
    shapeBounds
  };
}

function setupScene(): void {
  const width = Math.max(1, Math.floor(app.clientWidth));
  const height = Math.max(1, Math.floor(app.clientHeight));

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
  camera.position.z = 7.6;
  camera.position.y = 0.1;

  renderer = new THREE.WebGLRenderer({
    antialias: false,
    alpha: true,
    powerPreference: "high-performance"
  });
  renderer.sortObjects = false;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, runtimeConfig.pixelRatioCap));
  renderer.setClearColor(0x000000, 0);
  renderer.setSize(width, height, false);
  canvasContainer.appendChild(renderer.domElement);

  particleData = createParticleData(runtimeConfig.particleCount);
  particleGeometry = new THREE.BufferGeometry();
  particleGeometry.setAttribute(
    "position",
    new THREE.BufferAttribute(particleData.current, 3).setUsage(THREE.DynamicDrawUsage)
  );
  particleGeometry.setAttribute(
    "color",
    new THREE.BufferAttribute(particleData.color, 3)
  );
  particleGeometry.setAttribute("aSeed", new THREE.BufferAttribute(particleData.seed, 1));
  particleGeometry.setAttribute(
    "aSideBias",
    new THREE.BufferAttribute(particleData.sideBias, 1)
  );
  particleGeometry.setAttribute("aBand", new THREE.BufferAttribute(particleData.band, 1));

  try {
    const shaderPack = createParticleShaderMaterial(renderer.getPixelRatio());
    particleMaterial = shaderPack.material;
    particleShaderUniforms = shaderPack.uniforms;
    particleShaderChecked = false;
  } catch (error) {
    console.warn("Particle shader setup failed; fallback to PointsMaterial.", error);
    particleShaderUniforms = null;
    particleShaderChecked = true;
    particleMaterial = createFallbackParticleMaterial();
  }

  particleSystem = new THREE.Points(particleGeometry, particleMaterial);
  particleSystem.frustumCulled = false;
  scene.add(particleSystem);

  if (particleShaderUniforms) {
    try {
      renderer.compile(scene, camera);
    } catch (error) {
      console.warn("Shader compile failed; fallback to PointsMaterial.", error);
      scene.remove(particleSystem);
      particleMaterial.dispose();
      particleShaderUniforms = null;
      particleShaderChecked = true;
      particleMaterial = createFallbackParticleMaterial();
      particleSystem = new THREE.Points(particleGeometry, particleMaterial);
      particleSystem.frustumCulled = false;
      scene.add(particleSystem);
    }
  }

  updateCameraFraming(
    width,
    height,
    currentWeights,
    particleData.shapeBounds,
    currentConverge,
    true
  );

  const contextAttributes = renderer.getContext().getContextAttributes();
  const usePostFx = runtimeConfig.tier !== "low" && !(contextAttributes?.alpha ?? true);
  if (usePostFx) {
    try {
      postFx = createPostFX(renderer, scene, camera, bloomProfile);
      postFx.setSize(width, height);
    } catch (error) {
      postFx = null;
      console.warn("PostFX disabled.", error);
    }
  } else {
    postFx = null;
  }
}

function resizeRenderer(): void {
  if (!renderer || !camera || !particleData) {
    return;
  }

  const width = Math.max(1, Math.floor(app.clientWidth));
  const height = Math.max(1, Math.floor(app.clientHeight));
  renderer.setSize(width, height, false);
  postFx?.setSize(width, height);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  if (particleShaderUniforms) {
    particleShaderUniforms.uPixelRatio.value = renderer.getPixelRatio();
  }
  updateCameraFraming(
    width,
    height,
    currentWeights,
    particleData.shapeBounds,
    currentConverge,
    true
  );
}

function animate(now: number): void {
  if (!scene || !camera || !renderer || !particleSystem || !particleData || !particleGeometry || !particleMaterial) {
    return;
  }

  animationFrameId = requestAnimationFrame(animate);

  if (document.hidden) {
    return;
  }

  const shapeMoving = currentWeights.distanceToSquared(targetWeights) > 0.00004;
  const hasActiveMotion =
    isStreaming ||
    shapeMoving ||
    currentSpeaking > 0.02 ||
    currentConverge > 0.01 ||
    isResearchAnimating;
  const minInterval =
    1000 / (hasActiveMotion ? runtimeConfig.activeFps : runtimeConfig.idleFps);
  const elapsedMs = now - lastRenderNow;
  if (elapsedMs < minInterval) {
    return;
  }

  const dt = Math.min(0.05, Math.max(0, elapsedMs / 1000));
  lastRenderNow = now;
  simTime += dt;

  currentWeights.lerp(targetWeights, 0.045);
  currentSpeaking += (targetSpeaking - currentSpeaking) * 0.1;
  currentConverge += (targetConverge - currentConverge) * 0.12;
  updatePaletteCycle(dt);

  const positions = particleData.current;
  const {
    core,
    singularity,
    head,
    frame,
    random,
    phase,
    seed,
    sideBias,
    band,
    mobiusU,
    mobiusV,
    mobiusLane,
    mobiusDrift
  } = particleData;
  const wx = currentWeights.x;
  const wy = currentWeights.y;
  const wz = currentWeights.z;
  const coreDynamics = SHAPE_DYNAMICS[0];
  const mobiusDynamics = SHAPE_DYNAMICS[1];
  const headDynamics = SHAPE_DYNAMICS[2];

  for (let i = 0; i < runtimeConfig.particleCount; i += 1) {
    const i3 = i * 3;
    const localPhase = phase[i];
    const seedValue = seed[i];
    const bandValue = band[i];
    const side = sideBias[i];

    const cx = core[i3];
    const cy = core[i3 + 1];
    const cz = core[i3 + 2];
    const hx = head[i3];
    const hy = head[i3 + 1];
    const hz = head[i3 + 2];

    let sx = singularity[i3];
    let sy = singularity[i3 + 1];
    let sz = singularity[i3 + 2];

    const mobiusSpeed =
      (1.36 + currentSpeaking * 6.6 + currentConverge * 0.9) * mobiusDrift[i];
    const flowU =
      mobiusU[i] +
      simTime * mobiusSpeed +
      Math.sin(simTime * 0.9 + seedValue * 6.2831853) * 0.08;
    const cosU = Math.cos(flowU);
    const sinU = Math.sin(flowU);
    const halfU = flowU * 0.5;
    const cosHalf = Math.cos(halfU);
    const sinHalf = Math.sin(halfU);
    const stripV =
      mobiusV[i] +
      Math.sin(simTime * mobiusDynamics.pulseFreq + localPhase * 1.8) *
      mobiusLane[i] *
      0.55;
    const centerX = MOBIUS_EIGHT_RADIUS_X * sinU;
    const centerY = MOBIUS_EIGHT_RADIUS_Y * sinU * cosU;
    const tanX = MOBIUS_EIGHT_RADIUS_X * cosU;
    const tanY = MOBIUS_EIGHT_RADIUS_Y * Math.cos(flowU * 2.0);
    const tanInvLen = 1 / Math.max(1e-4, Math.hypot(tanX, tanY));
    const unitTanX = tanX * tanInvLen;
    const unitTanY = tanY * tanInvLen;
    const crossTanX = unitTanY;
    const crossTanY = -unitTanX;
    const stripX = crossTanX * cosHalf * MOBIUS_IN_PLANE_WIDTH;
    const stripY = crossTanY * cosHalf * MOBIUS_IN_PLANE_WIDTH;
    const stripZ = sinHalf * MOBIUS_DEPTH_WIDTH;

    sx = centerX + stripX * stripV;
    sy = centerY + stripY * stripV;
    sz = stripZ * stripV;

    const laneWave =
      Math.sin(simTime * (mobiusDynamics.scanFreq + currentSpeaking * 1.9) + flowU * 1.7) *
      (0.028 + bandValue * 0.011);
    sx += stripX * laneWave;
    sy += stripY * laneWave;
    sz += stripZ * laneWave;

    const widthLen = Math.max(1e-4, Math.sqrt(stripX * stripX + stripY * stripY + stripZ * stripZ));
    const widthX = stripX / widthLen;
    const widthY = stripY / widthLen;
    const widthZ = stripZ / widthLen;
    let nx = unitTanY * widthZ;
    let ny = -unitTanX * widthZ;
    let nz = unitTanX * widthY - unitTanY * widthX;
    const nInvLen = 1 / Math.max(1e-4, Math.sqrt(nx * nx + ny * ny + nz * nz));
    nx *= nInvLen;
    ny *= nInvLen;
    nz *= nInvLen;

    const ejectPulse = Math.pow(
      Math.max(
        0,
        Math.sin(simTime * (22 + bandValue * 6) + localPhase * 10 + seedValue * 18)
      ),
      3.0
    );
    const ejectAmp = currentSpeaking * (0.2 + bandValue * 0.08) * ejectPulse;
    sx += nx * ejectAmp;
    sy += ny * ejectAmp;
    sz += nz * ejectAmp;

    let tx = cx * wx + sx * wy + hx * wz;
    let ty = cy * wx + sy * wy + hy * wz;
    let tz = cz * wx + sz * wy + hz * wz;

    const corePulse =
      Math.sin(simTime * coreDynamics.pulseFreq + localPhase * 1.65 + bandValue * 0.9) *
      coreDynamics.pulseAmp;
    tx += cx * corePulse * wx;
    ty += cy * corePulse * wx;
    tz += cz * corePulse * wx;
    const coreSwirl =
      Math.sin(simTime * coreDynamics.servoFreq + seedValue * 15.0) *
      coreDynamics.servoAmp *
      (0.8 + bandValue * 0.12);
    tx += -cz * coreSwirl * wx * 0.52;
    tz += cx * coreSwirl * wx * 0.52;

    const headPulse =
      Math.sin(simTime * headDynamics.pulseFreq + localPhase * 1.25 + bandValue * 0.6) *
      headDynamics.pulseAmp;
    tx += hx * headPulse * wz * 0.56;
    ty += hy * headPulse * wz * 0.44;
    const headServo =
      Math.sin(simTime * headDynamics.servoFreq + seedValue * 19.0) *
      headDynamics.servoAmp;
    tx += side * headServo * wz;
    const headScan =
      Math.sin(simTime * headDynamics.scanFreq + hy * 2.15 + seedValue * 6.8) *
      headDynamics.scanAmp;
    tz += headScan * wz;

    if (currentConverge > 0.001) {
      tx = tx * (1 - currentConverge) + frame[i3] * currentConverge;
      ty = ty * (1 - currentConverge) + frame[i3 + 1] * currentConverge;
      tz = tz * (1 - currentConverge) + frame[i3 + 2] * currentConverge;
    }

    const noise = Math.sin(simTime * (7.2 + bandValue * 1.3) + localPhase + seedValue * 4.2);
    const jitter = 0.0035 + currentSpeaking * 0.018 + currentConverge * 0.0048;
    const follow = 0.079 + currentWeights.y * 0.012;
    const noiseScale = 0.62 + bandValue * 0.2;

    positions[i3] += (tx - positions[i3]) * follow + random[i3] * jitter * noise * noiseScale;
    positions[i3 + 1] +=
      (ty - positions[i3 + 1]) * follow +
      random[i3 + 1] * jitter * noise * noiseScale;
    positions[i3 + 2] +=
      (tz - positions[i3 + 2]) * follow +
      random[i3 + 2] * jitter * noise * noiseScale;
  }

  const positionAttr = particleGeometry.getAttribute("position") as THREE.BufferAttribute;
  positionAttr.needsUpdate = true;

  if (particleShaderUniforms) {
    particleShaderUniforms.uTime.value = simTime;
    particleShaderUniforms.uAudioAmp.value = currentSpeaking;
    particleShaderUniforms.uConverge.value = currentConverge;
    particleShaderUniforms.uPointSize.value = 1.54 + currentSpeaking * 0.34 + currentConverge * 0.22;
    particleShaderUniforms.uBaseOpacity.value = 0.62 + currentConverge * 0.12;
    particleShaderUniforms.uPaletteIndexCurrent.value = paletteState.currentIndex;
    particleShaderUniforms.uPaletteIndexNext.value = paletteState.nextIndex;
    particleShaderUniforms.uPaletteMix.value = paletteState.mix;
  } else if (particleMaterial instanceof THREE.PointsMaterial) {
    particleMaterial.size = 0.046 + currentSpeaking * 0.012 + currentConverge * 0.008;
    particleMaterial.opacity = 0.66 + currentConverge * 0.12;
    particleMaterial.color
      .copy(resolveFallbackPaletteColor())
      .lerp(fallbackConvergeTint, currentConverge * 0.35);
    particleMaterial.color.lerp(fallbackTint, 0.04);
  }

  const coreRotX = Math.sin(simTime * 0.5) * 0.09;
  const coreRotY = simTime * 0.18;
  const bhRotX = 0.08 + Math.sin(simTime * 0.24) * 0.04;
  const bhRotY = Math.sin(simTime * 0.32) * 0.11;
  const headRotX = -0.13 + Math.sin(simTime * 0.38) * 0.04;
  const headRotY = Math.sin(simTime * 0.48) * 0.16;

  particleSystem.rotation.x =
    coreRotX * currentWeights.x + bhRotX * currentWeights.y + headRotX * currentWeights.z;
  particleSystem.rotation.y =
    coreRotY * currentWeights.x + bhRotY * currentWeights.y + headRotY * currentWeights.z;

  const width = Math.max(1, Math.floor(app.clientWidth));
  const height = Math.max(1, Math.floor(app.clientHeight));
  updateCameraFraming(
    width,
    height,
    currentWeights,
    particleData.shapeBounds,
    currentConverge
  );

  if (postFx) {
    postFx.bloomPass.strength =
      bloomProfile.strength + currentSpeaking * 0.2 + currentConverge * 0.24;
    postFx.bloomPass.radius = bloomProfile.radius + currentConverge * 0.06;
    postFx.composer.render();
  } else {
    renderer.render(scene, camera);
  }

  if (!particleShaderChecked && particleShaderUniforms && detectBrokenParticleShaderPrograms(renderer)) {
    console.warn("Detected broken particle shader program, fallback to PointsMaterial.");
    swapToFallbackParticleMaterial();
  } else if (!particleShaderChecked && particleShaderUniforms) {
    const hasAvatarShaderProgram = (renderer.info.programs as Array<{ name?: string }>).some(
      (program) => program.name === "AvatarParticleShader"
    );
    if (hasAvatarShaderProgram) {
      particleShaderChecked = true;
    }
  }
}

function beginWindowDrag(): void {
  isDraggingWindow = true;
  clearSingleClickTimer();
  setModeProjectionVisible(false);
  void window.deskpet.startWindowDrag({
    screenX: pointerScreenX,
    screenY: pointerScreenY
  });
}

function endPointerInteraction(): void {
  clearLongPressTimer();
  pointerId = null;
  pointerMoved = false;
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) {
    return;
  }
  if (isInteractiveTarget(event.target)) {
    return;
  }

  pointerId = event.pointerId;
  pointerStartX = event.clientX;
  pointerStartY = event.clientY;
  pointerScreenX = event.screenX;
  pointerScreenY = event.screenY;
  pointerMoved = false;
  isDraggingWindow = false;

  clearLongPressTimer();
  longPressTimer = window.setTimeout(() => {
    if (pointerId !== event.pointerId || pointerMoved) {
      return;
    }
    beginWindowDrag();
  }, LONG_PRESS_MS);
}

function onPointerMove(event: PointerEvent): void {
  if (pointerId !== event.pointerId) {
    return;
  }

  pointerScreenX = event.screenX;
  pointerScreenY = event.screenY;

  if (isDraggingWindow) {
    void window.deskpet.updateWindowDrag({
      screenX: event.screenX,
      screenY: event.screenY
    });
    return;
  }

  const dx = event.clientX - pointerStartX;
  const dy = event.clientY - pointerStartY;
  if (Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
    pointerMoved = true;
    clearLongPressTimer();
  }
}

function onPointerUp(event: PointerEvent): void {
  if (pointerId !== event.pointerId) {
    return;
  }

  const dragged = isDraggingWindow;
  const moved = pointerMoved;

  if (isDraggingWindow) {
    isDraggingWindow = false;
    void window.deskpet.endWindowDrag();
  }

  endPointerInteraction();

  if (!dragged && !moved) {
    scheduleSingleClickMenuReveal();
  }
}

function onPointerCancel(event: PointerEvent): void {
  if (pointerId !== event.pointerId) {
    return;
  }

  if (isDraggingWindow) {
    isDraggingWindow = false;
    void window.deskpet.endWindowDrag();
  }

  endPointerInteraction();
}

function onDoubleClick(event: MouseEvent): void {
  if (event.button !== 0) {
    return;
  }
  if (isInteractiveTarget(event.target)) {
    return;
  }

  clearSingleClickTimer();
  setModeProjectionVisible(false);
  onMorphToggle();
}

async function openMode(mode: RuntimeMode): Promise<void> {
  setModeProjectionVisible(false);

  if (mode === "chat") {
    cancelResearchAnimation();
    setDialogMode("chat");
    setDialogVisible(true);
    setRuntimeStatus("listening");
    dialogInput.focus();
    return;
  }

  setDialogMode("research");
  const completed = await playResearchConvergeAnimation();
  if (!completed || activeMode !== "research") {
    return;
  }
  setDialogVisible(true);
  setRuntimeStatus("listening");
  dialogInput.focus();
}

async function handleSubmit(): Promise<void> {
  const rawText = dialogInput.value.trim();
  if (!rawText || isStreaming || isResearchAnimating) {
    return;
  }

  appendUserMessage(rawText);
  dialogInput.value = "";

  if (activeMode === "chat") {
    await startChatStream(rawText);
    return;
  }

  const completed = await playResearchConvergeAnimation();
  if (!completed || activeMode !== "research") {
    return;
  }
  await startResearchStream(rawText);
}

function describeCapture(update: CaptureUpdate): string {
  const latest: ContextPack = update.latest;
  const url = latest.url ? ` | URL ${latest.url}` : "";
  return `Context captured: ${latest.activeApp} / ${latest.windowTitle}${url}`;
}

function setupInteractions(): void {
  app.addEventListener("pointerdown", onPointerDown);
  app.addEventListener("pointermove", onPointerMove);
  app.addEventListener("pointerup", onPointerUp);
  app.addEventListener("pointercancel", onPointerCancel);
  app.addEventListener("dblclick", onDoubleClick);

  modeProjection.addEventListener("pointermove", () => {
    armModeProjectionAutoHide();
  });

  modeChatButton.addEventListener("click", () => {
    void openMode("chat");
  });

  modeResearchButton.addEventListener("click", () => {
    void openMode("research");
  });

  dialogCloseButton.addEventListener("click", () => {
    setDialogVisible(false);
    cancelResearchAnimation();
    setRuntimeStatus("idle");
  });

  dialogComposer.addEventListener("submit", (event) => {
    event.preventDefault();
    void handleSubmit();
  });

  dialogInput.addEventListener("focus", () => {
    if (!isStreaming && !isResearchAnimating) {
      setRuntimeStatus("listening");
    }
  });

  dialogInput.addEventListener("blur", () => {
    if (runtime.status === "listening") {
      setRuntimeStatus("idle");
    }
  });

  document.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    void window.deskpet.openAvatarMenu();
  });

  window.deskpet.onContextCaptured((update) => {
    appendSystemMessage(describeCapture(update));
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      abortActiveStream(false);
      cancelResearchAnimation();
      setModeProjectionVisible(false);
    } else {
      lastRenderNow = performance.now();
    }
  });

  window.addEventListener("resize", resizeRenderer);
}

function disposeScene(): void {
  cancelAnimationFrame(animationFrameId);
  if (researchAnimationFrame) {
    cancelAnimationFrame(researchAnimationFrame);
    researchAnimationFrame = 0;
  }

  window.removeEventListener("resize", resizeRenderer);

  if (particleGeometry) {
    particleGeometry.dispose();
    particleGeometry = null;
  }

  if (particleMaterial) {
    particleMaterial.dispose();
    particleMaterial = null;
  }
  particleShaderUniforms = null;

  if (particleSystem && particleSystem.parent) {
    particleSystem.parent.remove(particleSystem);
  }
  particleSystem = null;
  particleData = null;

  scene = null;
  camera = null;

  if (postFx) {
    postFx.dispose();
    postFx = null;
  }

  if (renderer) {
    renderer.dispose();
    if (renderer.domElement.parentElement) {
      renderer.domElement.parentElement.removeChild(renderer.domElement);
    }
    renderer = null;
  }
}

window.addEventListener("beforeunload", () => {
  abortActiveStream(false);
  cancelResearchAnimation();
  clearModeProjectionHideTimer();
  clearSingleClickTimer();
  clearLongPressTimer();
  disposeScene();
});

try {
  setTargetWeights(targetShapeIndex);
  setupScene();
  setupInteractions();
  setDialogMode("chat");
  setModeProjectionVisible(false);
  setDialogVisible(false);
  resetResearchLayerVisual();
  updateComposerDisabledState();

  appendSystemMessage(
    [
      "Projection runtime initialized.",
      `API base: ${getAgentApiBase()}`,
      "Single click model to open mode projection.",
      "Double click model to switch shape.",
      "Long press model to drag window."
    ].join("\n")
  );

  void window.deskpet.getCaptureLog().then((log) => {
    if (log.length > 0) {
      appendSystemMessage(`Recovered ${log.length} historical capture records.`);
    }
  });

  animationFrameId = requestAnimationFrame(animate);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  appendErrorMessage(`Avatar init failed: ${message}`);
}
