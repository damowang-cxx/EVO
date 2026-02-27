# DeskPet Shell (Electron + Three.js)

This repository contains a runnable desktop shell for an AI assistant:

- Avatar Shell: transparent always-on-top single window with a cyber holographic particle avatar.
- Holographic Dialog: click avatar to project `chat/research` mode buttons, then open an in-window dialog.
- Context Bridge Service: local daemon for active-window capture, optional screenshot capture, approval status, and audit hash chain.

## Quick Start

```bash
npm install
npm run dev
```

## Build and Run

```bash
npm run build
electron .
```

## Cloud API Integration

Frontend only calls FastAPI (`:8000`) via POST-SSE:

- `/chat/stream`
- `/runs/stream`
- `/runs/{thread_id}/resume/stream`

Set API base with either:

- `VITE_AGENT_API_BASE` (recommended for Vite)
- `AGENT_API_BASE` (runtime fallback)

Default is `http://127.0.0.1:8000`.

## Avatar Interaction

- Startup: show model only.
- Single-click model: show `chat/research` holographic buttons at the top-right.
- Double-click model: cycle projection shapes (`core/singularity/mimetic-head`).
- Long-press model: drag window.
- Research send: run particle-converge animation before opening/streaming the research dialog state.

## Desktop Shortcuts

- `Ctrl/Cmd + Shift + C`: capture context
- `Ctrl/Cmd + Shift + S`: capture context + screenshot
- `Ctrl/Cmd + Shift + X`: toggle avatar click-through

## Project Layout

- `desktop-main/`: Electron main process + preload bridge
- `context-bridge/src/avatar/`: avatar renderer + holographic dialog runtime
- `context-service/`: local context daemon
- `shared/`: cross-process schema and contracts
