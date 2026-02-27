import { postSse, type SseEvent } from "../lib/postSse";

export type AgentRole = "user" | "assistant";

export type ChatReq = {
  message: string;
  history?: { role: AgentRole; content: string }[];
  temperature?: number;
  max_tokens?: number;
};

export type RunReq = {
  topic: string;
  mode?: "auto" | "approval";
};

const API_BASE_STORAGE_KEY = "deskpet.agent_api_base";

function normalizeApiBase(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

function resolveApiBase(): string {
  const viteEnv = import.meta.env as Record<string, string | undefined>;
  const runtimeGlobal = globalThis as Record<string, unknown>;
  const processEnv =
    (runtimeGlobal.process as { env?: Record<string, string | undefined> } | undefined)
      ?.env ?? {};

  let stored: string | undefined;
  try {
    stored = globalThis.localStorage?.getItem(API_BASE_STORAGE_KEY) ?? undefined;
  } catch {
    stored = undefined;
  }

  const queryApiBase = (() => {
    try {
      const params = new URLSearchParams(globalThis.location?.search ?? "");
      return params.get("apiBase") ?? undefined;
    } catch {
      return undefined;
    }
  })();

  return (
    queryApiBase ??
    stored ??
    viteEnv.VITE_AGENT_API_BASE ??
    viteEnv.AGENT_API_BASE ??
    (runtimeGlobal.AGENT_API_BASE as string | undefined) ??
    processEnv.AGENT_API_BASE ??
    "http://127.0.0.1:8000"
  );
}

let API_BASE = normalizeApiBase(resolveApiBase());

export function getAgentApiBase(): string {
  return API_BASE;
}

export function setAgentApiBase(value: string): string {
  const next = normalizeApiBase(value);
  if (!next) {
    throw new Error("API base cannot be empty.");
  }
  API_BASE = next;
  try {
    globalThis.localStorage?.setItem(API_BASE_STORAGE_KEY, next);
  } catch {
    // Ignore storage failures in restricted environments.
  }
  return API_BASE;
}

export async function streamChat(
  req: ChatReq,
  onEvent: (event: SseEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  return postSse(`${API_BASE}/chat/stream`, req, onEvent, { signal });
}

export async function streamRun(
  req: RunReq,
  onEvent: (event: SseEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  return postSse(`${API_BASE}/runs/stream`, req, onEvent, { signal });
}

export async function streamResume(
  threadId: string,
  value: unknown,
  onEvent: (event: SseEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  return postSse(
    `${API_BASE}/runs/${encodeURIComponent(threadId)}/resume/stream`,
    { value },
    onEvent,
    { signal }
  );
}

export { API_BASE };
