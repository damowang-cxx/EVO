import type { CaptureRequest, ContextPack } from "./contextPack";

export type ChatRole = "user" | "assistant" | "system";

export interface AvatarState {
  clickThrough: boolean;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  text: string;
  time: string;
}

export interface CaptureUpdate {
  latest: ContextPack;
  log: ContextPack[];
}

export interface WindowDragPoint {
  screenX: number;
  screenY: number;
}

export interface DesktopBridge {
  getAvatarState: () => Promise<AvatarState>;
  setClickThrough: (enabled: boolean) => Promise<AvatarState>;
  openAvatarMenu: () => Promise<void>;
  startWindowDrag: (point: WindowDragPoint) => Promise<void>;
  updateWindowDrag: (point: WindowDragPoint) => Promise<void>;
  endWindowDrag: () => Promise<void>;
  captureContext: (request: CaptureRequest) => Promise<ContextPack>;
  getCaptureLog: () => Promise<ContextPack[]>;
  setCaptureApproval: (id: string, approved: boolean) => Promise<ContextPack | null>;
  onContextCaptured: (listener: (update: CaptureUpdate) => void) => () => void;
  onClickThroughChanged: (listener: (state: AvatarState) => void) => () => void;
}
