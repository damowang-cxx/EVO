import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridge } from "../shared/contracts";
import type { CaptureRequest } from "../shared/contextPack";

function subscribe<T>(
  channel: string,
  listener: (payload: T) => void
): () => void {
  const wrapped = (_event: Electron.IpcRendererEvent, payload: T): void => {
    listener(payload);
  };
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

const api: DesktopBridge = {
  getAvatarState: () => ipcRenderer.invoke("avatar:get-state"),
  setClickThrough: (enabled: boolean) =>
    ipcRenderer.invoke("avatar:set-click-through", enabled),
  openAvatarMenu: () => ipcRenderer.invoke("avatar:open-menu"),
  startWindowDrag: (point) => ipcRenderer.invoke("avatar:drag-start", point),
  updateWindowDrag: (point) => ipcRenderer.invoke("avatar:drag-move", point),
  endWindowDrag: () => ipcRenderer.invoke("avatar:drag-end"),
  captureContext: (request: CaptureRequest) =>
    ipcRenderer.invoke("context:capture", request),
  getCaptureLog: () => ipcRenderer.invoke("context:get-log"),
  setCaptureApproval: (id: string, approved: boolean) =>
    ipcRenderer.invoke("context:set-approval", id, approved),
  onContextCaptured: (listener) => subscribe("context:captured", listener),
  onClickThroughChanged: (listener) => subscribe("avatar:state", listener)
};

contextBridge.exposeInMainWorld("deskpet", api);
