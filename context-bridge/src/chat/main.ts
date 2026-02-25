import type { CaptureUpdate, ChatMessage } from "../../../shared/contracts";
import type { ContextPack } from "../../../shared/contextPack";
import "./style.css";

function must<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Chat panel bootstrapping failed: missing ${selector}`);
  }
  return element;
}

const timeline = must<HTMLDivElement>("#timeline");
const captureCount = must<HTMLParagraphElement>("#capture-count");
const captureNowButton = must<HTMLButtonElement>("#capture-now");
const captureShotButton = must<HTMLButtonElement>("#capture-shot");
const composerForm = must<HTMLFormElement>("#composer");
const composerInput = must<HTMLTextAreaElement>("#composer-input");

function updateCaptureCount(count: number): void {
  captureCount.textContent = `Context log: ${count}`;
}

function createCard(className: string, title: string, body: string): HTMLElement {
  const card = document.createElement("article");
  card.className = `card ${className}`;

  const heading = document.createElement("h3");
  heading.textContent = title;

  const content = document.createElement("p");
  content.textContent = body;

  card.append(heading, content);
  return card;
}

function appendChatMessage(message: ChatMessage): void {
  const card = createCard(
    `chat ${message.role}`,
    `${message.role.toUpperCase()} - ${new Date(message.time).toLocaleTimeString()}`,
    message.text
  );
  timeline.append(card);
  timeline.scrollTop = timeline.scrollHeight;
}

function appendTaskCard(): void {
  const card = createCard(
    "task",
    "Task Card (Example)",
    "1) Gather evidence scope\n2) Approval before external send\n3) Build replayable research trace"
  );
  timeline.append(card);
}

function buildEvidenceMeta(pack: ContextPack): string {
  return [
    `App: ${pack.activeApp}`,
    `Window: ${pack.windowTitle}`,
    pack.url ? `URL: ${pack.url}` : "URL: (none)",
    pack.screenshot ? `Screenshot: ${pack.screenshot.path}` : "Screenshot: (none)",
    `Audit: ${pack.audit.hash.slice(0, 12)}...`,
    `Approved: ${pack.permissions.approved ? "yes" : "pending"}`
  ].join(" | ");
}

function appendEvidenceCard(pack: ContextPack): void {
  const card = document.createElement("article");
  card.className = "card evidence";

  const title = document.createElement("h3");
  title.textContent = "Evidence Block";

  const excerpt = document.createElement("pre");
  excerpt.textContent =
    pack.selectedText?.text ??
    "No selected text. Use browser extension or a selection hotkey to add grounded excerpts.";

  const meta = document.createElement("p");
  meta.className = "meta";
  meta.textContent = buildEvidenceMeta(pack);

  const actions = document.createElement("div");
  actions.className = "actions";

  const approveButton = document.createElement("button");
  approveButton.className = "approve";
  approveButton.type = "button";
  approveButton.textContent = "Approve";
  approveButton.disabled = pack.permissions.approved;

  const rejectButton = document.createElement("button");
  rejectButton.className = "reject";
  rejectButton.type = "button";
  rejectButton.textContent = "Revoke";
  rejectButton.disabled = !pack.permissions.approved;

  approveButton.addEventListener("click", async () => {
    const updated = await window.deskpet.setCaptureApproval(pack.id, true);
    if (!updated) {
      return;
    }
    meta.textContent = buildEvidenceMeta(updated);
    approveButton.disabled = true;
    rejectButton.disabled = false;
  });

  rejectButton.addEventListener("click", async () => {
    const updated = await window.deskpet.setCaptureApproval(pack.id, false);
    if (!updated) {
      return;
    }
    meta.textContent = buildEvidenceMeta(updated);
    approveButton.disabled = false;
    rejectButton.disabled = true;
  });

  actions.append(approveButton, rejectButton);
  card.append(title, excerpt, meta, actions);
  timeline.append(card);
  timeline.scrollTop = timeline.scrollHeight;
}

function appendCaptureUpdate(update: CaptureUpdate): void {
  updateCaptureCount(update.log.length);
  appendEvidenceCard(update.latest);
}

captureNowButton.addEventListener("click", async () => {
  const selected = window.getSelection()?.toString().trim();
  await window.deskpet.captureContext({
    source: "panel_button",
    selectedText: selected || undefined
  });
});

captureShotButton.addEventListener("click", async () => {
  const selected = window.getSelection()?.toString().trim();
  await window.deskpet.captureContext({
    source: "panel_button",
    selectedText: selected || undefined,
    includeScreenshot: true
  });
});

composerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = composerInput.value.trim();
  if (!text) {
    return;
  }

  const userMessage: ChatMessage = {
    id: crypto.randomUUID(),
    role: "user",
    text,
    time: new Date().toISOString()
  };

  appendChatMessage(userMessage);
  composerInput.value = "";

  const reply = await window.deskpet.sendChatMessage(text);
  appendChatMessage(reply);
});

window.deskpet.onContextCaptured((update) => {
  appendCaptureUpdate(update);
});

window.deskpet.onChatReply((message) => {
  appendChatMessage(message);
});

void (async () => {
  appendChatMessage({
    id: crypto.randomUUID(),
    role: "system",
    text: "DeskPet shell is ready. Capture context first, then hand it to your LangGraph backend.",
    time: new Date().toISOString()
  });
  appendTaskCard();

  const log = await window.deskpet.getCaptureLog();
  updateCaptureCount(log.length);
  if (log.length > 0) {
    appendChatMessage({
      id: crypto.randomUUID(),
      role: "system",
      text: `Recovered ${log.length} historical captures from local audit log.`,
      time: new Date().toISOString()
    });
  }
})();
