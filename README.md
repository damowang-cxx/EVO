# DeskPet Shell (Electron + Three.js GPGPU)

This repository contains a runnable desktop shell for an AI assistant:

- Avatar Shell: transparent always-on-top window with a WebGL2 GPGPU particle energy sphere.
- Chat Panel: floating panel with chat cards, task card, and evidence cards.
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

## Avatar Acceptance Targets

- Default simulation size: `S=384` (`147,456` particles).
- `audioAmp=0`: sphere remains stable with gentle breathing + swirl.
- `audioAmp` increases: stronger edge jitter, weaker center jitter.
- Transparent background with visible bloom glow.

## Avatar Controls

- `LoadAudio`: pick a local audio file and feed analyser RMS to particle jitter.
- `DebugAmp` slider: manually drive `audioAmp` from `0..1` (useful without audio input).

## Desktop Shortcuts

- `Ctrl/Cmd + Shift + C`: capture context
- `Ctrl/Cmd + Shift + S`: capture context + screenshot
- `Ctrl/Cmd + Shift + X`: toggle avatar click-through

## Project Layout

- `desktop-main/`: Electron main process + preload bridge
- `context-bridge/src/particles/`: GPGPU particle sphere implementation and shaders
- `context-bridge/src/audio/`: audio amplitude extraction and smoothing
- `context-bridge/src/render/`: bloom post-processing setup
- `context-service/`: local context daemon
- `shared/`: cross-process schema and contracts

