import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  type MenuItemConstructorOptions,
  screen
} from "electron";
import type { AvatarState, CaptureUpdate, ChatMessage } from "../shared/contracts";
import type { CaptureRequest, ContextPack } from "../shared/contextPack";

const CONTEXT_SERVICE_PORT = Number(process.env.CONTEXT_SERVICE_PORT ?? "47832");
const CONTEXT_SERVICE_URL = `http://127.0.0.1:${CONTEXT_SERVICE_PORT}`;
const IS_DEV = !app.isPackaged;
const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL ?? "http://127.0.0.1:5173";
const SNAP_DISTANCE = 24;
const WINDOW_MARGIN = 12;

const PAGE_PATHS = {
  avatar: {
    dev: "context-bridge/avatar.html",
    prod: "context-bridge/avatar.html"
  },
  chat: {
    dev: "context-bridge/chat.html",
    prod: "context-bridge/chat.html"
  }
} as const;

let avatarWindow: BrowserWindow | null = null;
let chatWindow: BrowserWindow | null = null;
let clickThrough = false;
let contextService: ChildProcess | null = null;
let snapDebounceTimer: NodeJS.Timeout | null = null;
let isQuitting = false;

function getAvatarState(): AvatarState {
  return {
    chatVisible: Boolean(chatWindow?.isVisible()),
    clickThrough
  };
}

async function loadRendererPage(
  target: BrowserWindow,
  page: keyof typeof PAGE_PATHS
): Promise<void> {
  if (IS_DEV) {
    await target.loadURL(`${DEV_SERVER_URL}/${PAGE_PATHS[page].dev}`);
    return;
  }

  await target.loadFile(path.join(__dirname, "../renderer", PAGE_PATHS[page].prod));
}

function createAvatarWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 320,
    height: 360,
    minWidth: 280,
    minHeight: 320,
    maxWidth: 480,
    maxHeight: 520,
    transparent: true,
    frame: false,
    resizable: false,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  window.setAlwaysOnTop(true, "screen-saver");
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  window.setMenuBarVisibility(false);

  window.on("move", () => {
    positionChatWindow();
    if (snapDebounceTimer) {
      clearTimeout(snapDebounceTimer);
    }
    snapDebounceTimer = setTimeout(() => {
      snapAvatarWindowToEdge();
    }, 140);
  });

  window.on("closed", () => {
    avatarWindow = null;
    if (!isQuitting) {
      app.quit();
    }
  });

  void loadRendererPage(window, "avatar");

  return window;
}

function createChatWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 420,
    height: 640,
    minWidth: 380,
    minHeight: 500,
    show: false,
    frame: false,
    titleBarStyle: "hidden",
    autoHideMenuBar: true,
    backgroundColor: "#101826",
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  window.setAlwaysOnTop(true, "floating");
  window.setMenuBarVisibility(false);

  window.on("close", (event) => {
    if (isQuitting) {
      return;
    }
    event.preventDefault();
    window.hide();
  });

  window.on("closed", () => {
    chatWindow = null;
  });

  void loadRendererPage(window, "chat");

  return window;
}

function positionChatWindow(): void {
  if (!avatarWindow || !chatWindow) {
    return;
  }

  const avatarBounds = avatarWindow.getBounds();
  const chatBounds = chatWindow.getBounds();
  const activeDisplay = screen.getDisplayMatching(avatarBounds);
  const workArea = activeDisplay.workArea;
  const gap = 12;

  let x = avatarBounds.x + avatarBounds.width + gap;
  let y = avatarBounds.y;

  if (x + chatBounds.width > workArea.x + workArea.width - WINDOW_MARGIN) {
    x = avatarBounds.x - chatBounds.width - gap;
  }
  if (x < workArea.x + WINDOW_MARGIN) {
    x = workArea.x + WINDOW_MARGIN;
  }

  if (y + chatBounds.height > workArea.y + workArea.height - WINDOW_MARGIN) {
    y = workArea.y + workArea.height - chatBounds.height - WINDOW_MARGIN;
  }
  if (y < workArea.y + WINDOW_MARGIN) {
    y = workArea.y + WINDOW_MARGIN;
  }

  chatWindow.setPosition(Math.round(x), Math.round(y), false);
}

function snapAvatarWindowToEdge(): void {
  if (!avatarWindow) {
    return;
  }

  const bounds = avatarWindow.getBounds();
  const display = screen.getDisplayMatching(bounds);
  const area = display.workArea;
  let nextX = bounds.x;
  let nextY = bounds.y;

  if (Math.abs(bounds.x - area.x) <= SNAP_DISTANCE) {
    nextX = area.x + WINDOW_MARGIN;
  }
  if (
    Math.abs(bounds.x + bounds.width - (area.x + area.width)) <= SNAP_DISTANCE
  ) {
    nextX = area.x + area.width - bounds.width - WINDOW_MARGIN;
  }
  if (Math.abs(bounds.y - area.y) <= SNAP_DISTANCE) {
    nextY = area.y + WINDOW_MARGIN;
  }
  if (
    Math.abs(bounds.y + bounds.height - (area.y + area.height)) <= SNAP_DISTANCE
  ) {
    nextY = area.y + area.height - bounds.height - WINDOW_MARGIN;
  }

  if (nextX !== bounds.x || nextY !== bounds.y) {
    avatarWindow.setPosition(nextX, nextY);
  }
}

function toggleChatWindow(forceVisible?: boolean): boolean {
  if (!chatWindow) {
    return false;
  }

  const shouldShow = forceVisible ?? !chatWindow.isVisible();
  if (shouldShow) {
    positionChatWindow();
    chatWindow.show();
    chatWindow.focus();
  } else {
    chatWindow.hide();
  }

  broadcastAvatarState();
  return shouldShow;
}

function setClickThrough(enabled: boolean): AvatarState {
  clickThrough = enabled;
  if (avatarWindow) {
    avatarWindow.setIgnoreMouseEvents(enabled, { forward: true });
  }
  if (enabled) {
    chatWindow?.hide();
  }
  broadcastAvatarState();
  return getAvatarState();
}

function broadcastAvatarState(): void {
  const state = getAvatarState();
  avatarWindow?.webContents.send("avatar:state", state);
  chatWindow?.webContents.send("avatar:state", state);
}

function buildAssistantReply(text: string): string {
  const normalized = text.trim();
  if (normalized.length === 0) {
    return "Input is empty. Nothing to answer yet.";
  }
  if (/evidence|citation|source/i.test(normalized)) {
    return "Run a context capture first. Then I can return evidence blocks with source metadata.";
  }
  if (/plan|task|step/i.test(normalized)) {
    return "Task intent recorded. Next step is to let LangGraph return an approvable task card.";
  }

  const shortPreview =
    normalized.length > 100 ? `${normalized.slice(0, 100)}...` : normalized;
  return `Received: ${shortPreview}\n\nThe desktop shell is ready for your LangGraph WebSocket/HTTP endpoint.`;
}

function createSystemMessage(text: string): ChatMessage {
  return {
    id: randomUUID(),
    role: "system",
    text,
    time: new Date().toISOString()
  };
}

async function serviceFetch<T>(pathname: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(`${CONTEXT_SERVICE_URL}${pathname}`, {
      ...init,
      signal: controller.signal
    });
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Context service ${response.status}: ${body}`);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
}

function broadcastCaptureUpdate(update: CaptureUpdate): void {
  chatWindow?.webContents.send("context:captured", update);
}

async function captureContext(request: CaptureRequest): Promise<ContextPack> {
  const update = await serviceFetch<CaptureUpdate>("/capture", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request)
  });

  broadcastCaptureUpdate(update);
  const systemMessage = createSystemMessage(
    `Context captured: ${update.latest.activeApp} / ${update.latest.windowTitle}`
  );
  chatWindow?.webContents.send("chat:reply", systemMessage);

  return update.latest;
}

async function startContextService(): Promise<void> {
  if (contextService) {
    return;
  }

  const serviceEntry = path.join(__dirname, "../context-service/index.js");
  contextService = fork(serviceEntry, [], {
    env: {
      ...process.env,
      CONTEXT_SERVICE_PORT: String(CONTEXT_SERVICE_PORT)
    },
    stdio: ["pipe", "pipe", "pipe", "ipc"]
  });

  contextService.stdout?.on("data", (chunk) => {
    process.stdout.write(`[context-service] ${chunk}`);
  });
  contextService.stderr?.on("data", (chunk) => {
    process.stderr.write(`[context-service] ${chunk}`);
  });

  await new Promise<void>((resolve, reject) => {
    if (!contextService) {
      reject(new Error("Context service failed to start"));
      return;
    }

    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Context service startup timeout"));
    }, 8_000);

    const onMessage = (message: unknown): void => {
      if (typeof message !== "object" || message === null) {
        return;
      }
      const payload = message as { type?: string };
      if (payload.type === "ready") {
        cleanup();
        resolve();
      }
    };

    const onExit = (): void => {
      cleanup();
      reject(new Error("Context service exited before ready"));
    };

    const cleanup = (): void => {
      clearTimeout(timeout);
      contextService?.off("message", onMessage);
      contextService?.off("exit", onExit);
    };

    contextService.on("message", onMessage);
    contextService.once("exit", onExit);
  });
}

function stopContextService(): void {
  contextService?.kill();
  contextService = null;
}

function registerShortcuts(): void {
  globalShortcut.register("CommandOrControl+Shift+X", () => {
    setClickThrough(!clickThrough);
  });

  globalShortcut.register("CommandOrControl+Shift+C", () => {
    void captureContext({
      source: "hotkey",
      includeScreenshot: false
    }).catch((error: unknown) => {
      console.error("Context capture failed:", error);
    });
  });

  globalShortcut.register("CommandOrControl+Shift+S", () => {
    void captureContext({
      source: "hotkey",
      includeScreenshot: true
    }).catch((error: unknown) => {
      console.error("Screenshot capture failed:", error);
    });
  });
}

function openAvatarMenu(): void {
  if (!avatarWindow) {
    return;
  }

  const template: MenuItemConstructorOptions[] = [
    {
      label: "Toggle Chat Panel",
      click: () => {
        toggleChatWindow();
      }
    },
    {
      label: clickThrough ? "Disable Pass-Through" : "Enable Pass-Through",
      click: () => {
        setClickThrough(!clickThrough);
      }
    },
    { type: "separator" },
    {
      label: "Capture Context",
      click: () => {
        void captureContext({
          source: "menu"
        });
      }
    },
    {
      label: "Capture + Screenshot",
      click: () => {
        void captureContext({
          source: "menu",
          includeScreenshot: true
        });
      }
    },
    { type: "separator" },
    {
      label: "Quit",
      click: () => {
        app.quit();
      }
    }
  ];

  Menu.buildFromTemplate(template).popup({ window: avatarWindow });
}

function installIpcHandlers(): void {
  ipcMain.handle("chat:toggle", () => {
    return toggleChatWindow();
  });

  ipcMain.handle("avatar:get-state", () => {
    return getAvatarState();
  });

  ipcMain.handle("avatar:set-click-through", (_event, enabled: boolean) => {
    return setClickThrough(enabled);
  });

  ipcMain.handle("avatar:open-menu", () => {
    openAvatarMenu();
  });

  ipcMain.handle("context:capture", async (_event, request: CaptureRequest) => {
    return captureContext(request);
  });

  ipcMain.handle("context:get-log", async () => {
    return serviceFetch<ContextPack[]>("/captures");
  });

  ipcMain.handle(
    "context:set-approval",
    async (_event, id: string, approved: boolean) => {
      const update = await serviceFetch<CaptureUpdate | null>("/approval", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, approved })
      });

      if (update) {
        broadcastCaptureUpdate(update);
        return update.latest;
      }
      return null;
    }
  );

  ipcMain.handle("chat:send", (_event, text: string) => {
    const reply: ChatMessage = {
      id: randomUUID(),
      role: "assistant",
      text: buildAssistantReply(text),
      time: new Date().toISOString()
    };
    return reply;
  });
}

async function bootstrap(): Promise<void> {
  await app.whenReady();
  await startContextService();

  avatarWindow = createAvatarWindow();
  chatWindow = createChatWindow();

  installIpcHandlers();
  registerShortcuts();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      avatarWindow = createAvatarWindow();
      chatWindow = createChatWindow();
      broadcastAvatarState();
    }
  });
}

void bootstrap().catch((error: unknown) => {
  console.error("Application bootstrap failed:", error);
  app.quit();
});

app.on("before-quit", () => {
  isQuitting = true;
  globalShortcut.unregisterAll();
  stopContextService();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
