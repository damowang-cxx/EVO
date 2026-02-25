export type CaptureSource = "hotkey" | "menu" | "panel_button";

export type CaptureMethod =
  | "active_window"
  | "selected_text"
  | "screenshot"
  | "manual";

export interface CaptureLocator {
  css?: string;
  xpath?: string;
  startOffset?: number;
  endOffset?: number;
}

export interface SelectedTextPayload {
  text: string;
  method: CaptureMethod;
  locator?: CaptureLocator;
}

export interface ScreenshotPayload {
  path: string;
  method: CaptureMethod;
}

export interface ContextPermissions {
  source: CaptureSource;
  requiresApproval: boolean;
  approved: boolean;
}

export interface ContextAudit {
  hash: string;
  prevHash: string;
}

export interface ContextPack {
  id: string;
  time: string;
  activeApp: string;
  windowTitle: string;
  url?: string;
  selectedText?: SelectedTextPayload;
  screenshot?: ScreenshotPayload;
  permissions: ContextPermissions;
  audit: ContextAudit;
}

export interface CaptureRequest {
  source: CaptureSource;
  selectedText?: string;
  url?: string;
  locator?: CaptureLocator;
  includeScreenshot?: boolean;
}

