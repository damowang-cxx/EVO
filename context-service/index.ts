import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import activeWin from "active-win";
import screenshot from "screenshot-desktop";
import type { CaptureUpdate } from "../shared/contracts";
import type { CaptureRequest, ContextPack } from "../shared/contextPack";

const HOST = "127.0.0.1";
const PORT = Number(process.env.CONTEXT_SERVICE_PORT ?? "47832");
const CAPTURE_DIRECTORY = path.resolve(process.cwd(), "captures");
const MAX_LOG_SIZE = 200;

const captureLog: ContextPack[] = [];
let previousHash = "GENESIS";

function sendJson(
  response: ServerResponse,
  statusCode: number,
  payload: unknown
): void {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8"
  });
  response.end(JSON.stringify(payload));
}

async function readJsonBody<T>(request: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  if (chunks.length === 0) {
    return {} as T;
  }

  const rawBody = Buffer.concat(chunks).toString("utf8");
  return JSON.parse(rawBody) as T;
}

function stableStringify(input: unknown): string {
  if (input === null || typeof input !== "object") {
    return JSON.stringify(input);
  }

  if (Array.isArray(input)) {
    return `[${input.map((item) => stableStringify(item)).join(",")}]`;
  }

  const objectValue = input as Record<string, unknown>;
  const keys = Object.keys(objectValue).sort();
  const entries = keys.map((key) => {
    const value = stableStringify(objectValue[key]);
    return `${JSON.stringify(key)}:${value}`;
  });

  return `{${entries.join(",")}}`;
}

function computeHash(prev: string, payload: unknown): string {
  return createHash("sha256")
    .update(prev)
    .update(stableStringify(payload))
    .digest("hex");
}

async function createScreenshotArtifact(
  captureId: string
): Promise<ContextPack["screenshot"] | undefined> {
  try {
    await mkdir(CAPTURE_DIRECTORY, { recursive: true });
    const filename = `capture_${Date.now()}_${captureId.slice(0, 8)}.png`;
    const absolutePath = path.join(CAPTURE_DIRECTORY, filename);
    const screenshotResult = await screenshot({
      filename: absolutePath,
      format: "png"
    });

    const resolvedFile =
      typeof screenshotResult === "string" ? screenshotResult : absolutePath;

    return {
      path: `local://captures/${path.basename(resolvedFile)}`,
      method: "screenshot"
    };
  } catch (error) {
    console.error("Screenshot capture failed:", error);
    return undefined;
  }
}

async function createContextPack(request: CaptureRequest): Promise<ContextPack> {
  const now = new Date().toISOString();
  const id = randomUUID();
  let activeApp = "Unknown";
  let windowTitle = "Unknown";
  let resolvedUrl = request.url;

  try {
    const current = await activeWin();
    if (current?.owner?.name) {
      activeApp = current.owner.name;
    }
    if (current?.title) {
      windowTitle = current.title;
    }
    const maybeUrl = (current as { url?: string }).url;
    if (!resolvedUrl && maybeUrl) {
      resolvedUrl = maybeUrl;
    }
  } catch (error) {
    console.error("Active window lookup failed:", error);
  }

  const selectedText: ContextPack["selectedText"] = (() => {
    if (!request.selectedText || request.selectedText.trim().length === 0) {
      return undefined;
    }

    const method: "selected_text" | "manual" = request.locator
      ? "selected_text"
      : "manual";
    return {
      text: request.selectedText.trim(),
      method,
      locator: request.locator
    };
  })();

  const screenshotArtifact = request.includeScreenshot
    ? await createScreenshotArtifact(id)
    : undefined;

  const basePack = {
    id,
    time: now,
    activeApp,
    windowTitle,
    url: resolvedUrl,
    selectedText,
    screenshot: screenshotArtifact,
    permissions: {
      source: request.source,
      requiresApproval: true,
      approved: false
    }
  };

  const hash = computeHash(previousHash, basePack);
  const pack: ContextPack = {
    ...basePack,
    audit: {
      hash,
      prevHash: previousHash
    }
  };
  previousHash = hash;
  return pack;
}

function toCaptureUpdate(latest: ContextPack): CaptureUpdate {
  return {
    latest,
    log: [...captureLog]
  };
}

function appendCapture(pack: ContextPack): CaptureUpdate {
  captureLog.unshift(pack);
  if (captureLog.length > MAX_LOG_SIZE) {
    captureLog.length = MAX_LOG_SIZE;
  }
  return toCaptureUpdate(pack);
}

function setApproval(id: string, approved: boolean): CaptureUpdate | null {
  const pack = captureLog.find((item) => item.id === id);
  if (!pack) {
    return null;
  }

  pack.permissions.approved = approved;
  return toCaptureUpdate(pack);
}

const server = createServer(async (request, response) => {
  try {
    const method = request.method ?? "GET";
    const url = request.url ?? "/";

    if (method === "GET" && url === "/health") {
      sendJson(response, 200, {
        status: "ok",
        captures: captureLog.length,
        time: new Date().toISOString()
      });
      return;
    }

    if (method === "GET" && url === "/captures") {
      sendJson(response, 200, captureLog);
      return;
    }

    if (method === "POST" && url === "/capture") {
      const body = await readJsonBody<CaptureRequest>(request);
      if (!body.source) {
        sendJson(response, 400, { error: "Field `source` is required" });
        return;
      }

      const capture = await createContextPack(body);
      const update = appendCapture(capture);
      sendJson(response, 200, update);
      return;
    }

    if (method === "POST" && url === "/approval") {
      const body = await readJsonBody<{ id?: string; approved?: boolean }>(request);
      if (!body.id || typeof body.approved !== "boolean") {
        sendJson(response, 400, { error: "Fields `id` and `approved` are required" });
        return;
      }

      const update = setApproval(body.id, body.approved);
      sendJson(response, 200, update);
      return;
    }

    sendJson(response, 404, { error: "Not found" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    sendJson(response, 500, { error: message });
  }
});

server.listen(PORT, HOST, () => {
  if (typeof process.send === "function") {
    process.send({ type: "ready", port: PORT });
  }
  console.log(`Context service listening at http://${HOST}:${PORT}`);
});

function shutdown(): void {
  server.close(() => {
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
