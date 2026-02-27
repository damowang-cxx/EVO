import { fork, type ChildProcess } from "node:child_process";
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
import type { AvatarState, CaptureUpdate, WindowDragPoint } from "../shared/contracts";
import type { CaptureRequest, ContextPack } from "../shared/contextPack";

const CONTEXT_SERVICE_PORT = Number(process.env.CONTEXT_SERVICE_PORT ?? "47832");
const CONTEXT_SERVICE_URL = `http://127.0.0.1:${CONTEXT_SERVICE_PORT}`;
const IS_DEV = !app.isPackaged;
const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL ?? "http://127.0.0.1:5173";
const SNAP_DISTANCE = 24;
const WINDOW_MARGIN = 12;

const AVATAR_PAGE = {
  dev: "context-bridge/avatar.html",
  prod: "context-bridge/avatar.html"
} as const;

type DragSession = {
  startMouseX: number;
  startMouseY: number;
  startWindowX: number;
  startWindowY: number;
};

let avatarWindow: BrowserWindow | null = null;
let clickThrough = false;
let contextService: ChildProcess | null = null;
let snapDebounceTimer: NodeJS.Timeout | null = null;
let isQuitting = false;
let dragSession: DragSession | null = null;

function getAvatarState(): AvatarState {
  return {
    clickThrough
  };
}

async function loadAvatarPage(target: BrowserWindow): Promise<void> {
  if (IS_DEV) {
    await target.loadURL(`${DEV_SERVER_URL}/${AVATAR_PAGE.dev}`);
    return;
  }

  await target.loadFile(path.join(__dirname, "../renderer", AVATAR_PAGE.prod));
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
    backgroundColor: "#00000000",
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
  window.setBackgroundColor("#00000000");
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  window.setMenuBarVisibility(false);

  window.on("move", () => {
    if (dragSession) {
      return;
    }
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

  void loadAvatarPage(window);

  return window;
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

function setClickThrough(enabled: boolean): AvatarState {
  clickThrough = enabled;
  if (avatarWindow) {
    avatarWindow.setIgnoreMouseEvents(enabled, { forward: true });
  }
  broadcastAvatarState();
  return getAvatarState();
}

function broadcastAvatarState(): void {
  const state = getAvatarState();
  avatarWindow?.webContents.send("avatar:state", state);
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
  avatarWindow?.webContents.send("context:captured", update);
}

async function captureContext(request: CaptureRequest): Promise<ContextPack> {
  const update = await serviceFetch<CaptureUpdate>("/capture", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request)
  });

  broadcastCaptureUpdate(update);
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

function startWindowDrag(point: WindowDragPoint): void {
  if (!avatarWindow) {
    return;
  }

  const bounds = avatarWindow.getBounds();
  dragSession = {
    startMouseX: point.screenX,
    startMouseY: point.screenY,
    startWindowX: bounds.x,
    startWindowY: bounds.y
  };
}

function updateWindowDrag(point: WindowDragPoint): void {
  if (!avatarWindow || !dragSession) {
    return;
  }

  const x = dragSession.startWindowX + (point.screenX - dragSession.startMouseX);
  const y = dragSession.startWindowY + (point.screenY - dragSession.startMouseY);
  avatarWindow.setPosition(Math.round(x), Math.round(y), false);
}

function endWindowDrag(): void {
  if (!dragSession) {
    return;
  }

  dragSession = null;
  snapAvatarWindowToEdge();
}

function installIpcHandlers(): void {
  ipcMain.handle("avatar:get-state", () => {
    return getAvatarState();
  });

  ipcMain.handle("avatar:set-click-through", (_event, enabled: boolean) => {
    return setClickThrough(enabled);
  });

  ipcMain.handle("avatar:open-menu", () => {
    openAvatarMenu();
  });

  ipcMain.handle("avatar:drag-start", (_event, point: WindowDragPoint) => {
    startWindowDrag(point);
  });

  ipcMain.handle("avatar:drag-move", (_event, point: WindowDragPoint) => {
    updateWindowDrag(point);
  });

  ipcMain.handle("avatar:drag-end", () => {
    endWindowDrag();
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
}

async function bootstrap(): Promise<void> {
  await app.whenReady();
  await startContextService();

  avatarWindow = createAvatarWindow();

  installIpcHandlers();
  registerShortcuts();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      avatarWindow = createAvatarWindow();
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
