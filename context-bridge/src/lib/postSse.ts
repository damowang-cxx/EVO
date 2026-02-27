export type SseEvent = { event: string; data: unknown; rawData: string };

export async function postSse(
  url: string,
  body: unknown,
  onEvent: (evt: SseEvent) => void,
  opts?: { signal?: AbortSignal; headers?: Record<string, string> }
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...(opts?.headers ?? {})
      },
      body: JSON.stringify(body),
      signal: opts?.signal
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    const details = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Network error while requesting ${url}: ${details}. Check API base, network route, TLS certificate, and FastAPI CORS policy.`
    );
  }

  if (!response.ok || !response.body) {
    const text = await response.text().catch(() => "");
    throw new Error(
      `SSE request failed (${url}): ${response.status} ${response.statusText} ${text}`
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");

  let buffer = "";
  let currentEvent = "message";
  let currentDataLines: string[] = [];

  const flush = (): void => {
    const rawData = currentDataLines.join("\n");
    if (!rawData) {
      currentEvent = "message";
      currentDataLines = [];
      return;
    }

    let parsed: unknown = rawData;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      // Keep raw text payload when data is not valid JSON.
    }

    onEvent({
      event: currentEvent,
      data: parsed,
      rawData
    });

    currentEvent = "message";
    currentDataLines = [];
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    buffer = buffer.replace(/\r\n/g, "\n");

    while (true) {
      const frameEnd = buffer.indexOf("\n\n");
      if (frameEnd < 0) {
        break;
      }

      const frame = buffer.slice(0, frameEnd);
      buffer = buffer.slice(frameEnd + 2);

      const lines = frame.split("\n");
      for (const line of lines) {
        if (line.startsWith(":")) {
          continue;
        }
        if (line.startsWith("event:")) {
          currentEvent = line.slice(6).trim() || "message";
        } else if (line.startsWith("data:")) {
          currentDataLines.push(line.slice(5).trim());
        }
      }

      flush();
    }
  }

  buffer += decoder.decode();
  if (buffer.trim().length > 0) {
    const lines = buffer.replace(/\r\n/g, "\n").split("\n");
    for (const line of lines) {
      if (line.startsWith("event:")) {
        currentEvent = line.slice(6).trim() || "message";
      } else if (line.startsWith("data:")) {
        currentDataLines.push(line.slice(5).trim());
      }
    }
  }

  flush();
}
