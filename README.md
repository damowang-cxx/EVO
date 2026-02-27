# DeskPet Shell (Electron + Vite + Three.js)

[English](#english) | [中文](#chinese)

---

<a name="english"></a>
## English

This repository contains a runnable desktop shell for an AI assistant. It provides a highly interactive 3D avatar on your desktop, acting as a gateway to cloud-based AI agents.

### ✨ Core Features

- **Avatar Shell**: A transparent, always-on-top single window featuring a cyber-holographic particle avatar powered by Three.js.
- **Holographic Dialog**: Interactive UI—click the avatar to project `chat/research` mode buttons, which open an in-window dialog for AI interactions.
- **Context Bridge Service**: Integrated local daemon utilizing `active-win` and `screenshot-desktop` for active-window metadata capture, optional screenshot capture, user approval status, and audit hash chain.

### 🛠️ Technology Stack

- **Framework**: [Electron](https://www.electronjs.org/) (v40+)
- **Frontend Build Tool**: [Vite](https://vitejs.dev/)
- **3D Rendering**: [Three.js](https://threejs.org/)
- **Language**: TypeScript throughout both main and renderer processes.
- **Process Management**: `concurrently` and `wait-on` for smooth development experience.

### 🚀 Quick Start

#### Requirements
- Node.js
- npm

#### Installation
```bash
npm install
```

#### Development
Launch the Electron app with hot-reloading (Vite for renderer, TS watcher for main):
```bash
npm run dev
```

#### Build and Run
```bash
npm run build
npm start
```

### 🔌 Cloud API Integration

The frontend communicates with a FastAPI service (`:8000`) via POST-SSE streams:

- `/chat/stream`
- `/runs/stream`
- `/runs/{thread_id}/resume/stream`

**Configuration**:
Set the API base URL using environment variables:
- `VITE_AGENT_API_BASE` (recommended for Vite build)
- `AGENT_API_BASE` (runtime fallback)

*(Default is `http://127.0.0.1:8000`)*

### 🎮 Avatar Interaction Guide

- **Startup**: Only the 3D model is visible.
- **Single-click model**: Reveals `chat/research` holographic buttons at the top-right.
- **Double-click model**: Cycles through projection shapes (e.g., `core`, `singularity`, `mimetic-head`).
- **Long-press model**: Allows dragging the window across the screen.
- **Research send**: Triggers a particle-converge animation before opening/streaming the research dialog state.

### ⌨️ Desktop Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl/Cmd + Shift + C` | Capture context (active window data) |
| `Ctrl/Cmd + Shift + S` | Capture context + screenshot |
| `Ctrl/Cmd + Shift + X` | Toggle avatar click-through (ignore mouse events) |

### 📁 Project Layout

- `desktop-main/` - Electron main process and preload scripts.
- `context-bridge/` - Frontend assets, avatar renderer (`src/avatar/`), and holographic dialog runtime.
- `context-service/` - Local context daemon handling system-level integrations.
- `shared/` - Cross-process TypeScript schemas and contracts.

---

<a name="chinese"></a>
## 中文 / Chinese

本仓库包含一个可运行的 AI 助手桌面外壳程序（Desktop Shell）。它在桌面上提供了一个高度交互的 3D 虚拟形象，作为连接云端 AI 代理的网关。

### ✨ 核心特性

- **虚拟形象外壳 (Avatar Shell)**：一个透明、置顶的单页面窗口，展示由 Three.js 驱动的赛博全息粒子虚拟形象。
- **全息对话框 (Holographic Dialog)**：交互式 UI——点击虚拟形象会投影出 `chat/research` (聊天/研究) 模式按钮，点击后可在窗口内打开对话框进行 AI 交互。
- **上下文桥接服务 (Context Bridge Service)**：集成的本地守护进程，利用 `active-win` 和 `screenshot-desktop` 捕获活动窗口元数据、可选的屏幕截图、提供用户授权状态以及审计哈希链。

### 🛠️ 技术栈

- **桌面框架**: [Electron](https://www.electronjs.org/) (v40+)
- **前端构建工具**: [Vite](https://vitejs.dev/)
- **3D 渲染**: [Three.js](https://threejs.org/)
- **开发语言**: TypeScript (渲染进程与主进程均适用)
- **进程管理**: 结合 `concurrently` 与 `wait-on` 优化开发体验。

### 🚀 快速开始

#### 环境要求
- Node.js
- npm

#### 安装依赖
```bash
npm install
```

#### 开发模式
启动 Electron 应用并支持热更新 (渲染进程使用 Vite，主进程使用 TS 编译):
```bash
npm run dev
```

#### 构建与运行
```bash
npm run build
npm start
```

### 🔌 云端 API 集成

前端通过 POST-SSE 流式请求调用 FastAPI 服务 (`:8000`)：

- `/chat/stream`
- `/runs/stream`
- `/runs/{thread_id}/resume/stream`

**配置环境变量**:
可通过以下环境变量设置 API 基础路径：
- `VITE_AGENT_API_BASE` (推荐使用 Vite 打包时注入)
- `AGENT_API_BASE` (运行时的回退配置)

*(默认值为 `http://127.0.0.1:8000`)*

### 🎮 虚拟形象交互指南

- **启动**: 界面初始仅显示 3D 模型。
- **单击模型**: 在右上角显示 `chat/research` 全息按钮。
- **双击模型**: 切换投影形状 (例如 `core`, `singularity`, `mimetic-head`)。
- **长按模型**: 拖动窗口。
- **发送 Research**: 触发粒子聚合动画，随后打开/流式渲染研究对话状态。

### ⌨️ 桌面快捷键

| 快捷键 | 动作 |
| --- | --- |
| `Ctrl/Cmd + Shift + C` | 捕获上下文 (当前活动窗口数据) |
| `Ctrl/Cmd + Shift + S` | 捕获上下文 + 屏幕截图 |
| `Ctrl/Cmd + Shift + X` | 切换虚拟形象的鼠标穿透穿透状态 |

### 📁 项目目录结构

- `desktop-main/` - Electron 主进程及预加载 (preload) 脚本。
- `context-bridge/` - 前端资源、虚拟形象渲染引擎 (`src/avatar/`) 以及全息对话框运行时。
- `context-service/` - 本地上下文守护进程，处理系统级功能集成。
- `shared/` - 跨进程共享的 TypeScript 架构定义与契约文件。
