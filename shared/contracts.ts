import type { CaptureRequest, ContextPack } from "./contextPack";

export type ChatRole = "user" | "assistant" | "system";

export interface AvatarState {
  chatVisible: boolean;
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

export interface DesktopBridge {
  toggleChat: () => Promise<boolean>;
  getAvatarState: () => Promise<AvatarState>;
  setClickThrough: (enabled: boolean) => Promise<AvatarState>;
  openAvatarMenu: () => Promise<void>;
  captureContext: (request: CaptureRequest) => Promise<ContextPack>;
  getCaptureLog: () => Promise<ContextPack[]>;
  setCaptureApproval: (id: string, approved: boolean) => Promise<ContextPack | null>;
  sendChatMessage: (text: string) => Promise<ChatMessage>;
  onContextCaptured: (listener: (update: CaptureUpdate) => void) => () => void;
  onClickThroughChanged: (listener: (state: AvatarState) => void) => () => void;
  onChatReply: (listener: (message: ChatMessage) => void) => () => void;
}

