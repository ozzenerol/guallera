# Guallera — Phased Implementation Plan

Each phase is scoped as a self-contained deliverable for NemoChonk. Do not start the next phase until the current phase builds cleanly (`npm run typecheck && npm run build`) and passes its acceptance checks.

## Phase 1: Electron Shell, SQLite Store & Antigravity UI
**Goal:** Bootable frameless Electron app with the exact Antigravity dark visual system, 3-pane layout, command palette, and local SQLite persistence.

- Initialize `package.json`, `electron-vite`, TypeScript strict config, Tailwind CSS, `lucide-react`, `zustand`, `better-sqlite3`, `shiki`, `react-markdown`, `remark-gfm`.
- Implement `src/renderer/styles/tokens.css` using the exact color tokens, typography, spacing, and anti-ugliness rules in `SPEC.md §3`.
- Build frameless `Titlebar`, resizable/collapsible `Sidebar` (`Chats` + lazy `Files` tree), center `Timeline` + `Composer`, resizable/collapsible `Inspector` (`Changes` / `Artifact` / `Preview` / `Rigs`), and `StatusBar`.
- Implement `src/main/db/` SQLite schema and CRUD IPC for workspaces, conversations (create, rename, pin, archive, delete), and messages.
- Implement `CommandPalette` (`Ctrl+K`) for switching workspaces, conversations, and toggling panes.

**Acceptance:** App launches cleanly on Linux, remembers workspaces and conversations across restarts, and matches `SPEC.md §3` visually with zero gradients/emojis/layout overflow at `1280×720` and `1920×1080`.

---

## Phase 2: Integrated LLM Deck (`rig-basalt-01` & `mac-splash-01`)
**Goal:** Full local PC + remote Mac rig control and live telemetry inside Guallera.

- Implement `src/main/rigs/rigBasaltAdapter.ts`:
  - Discover `.basalt` models under `/home/dev/llm/models/`.
  - Read/write `/home/dev/llm/start-qwen4-basalt.sh` atomically with strict per-family flag sanitization (`mistral5` vs `qwen4`, `--vision dynamic`, `--kv`, `--spec`/`--drafter`, `--max-context` up to `1M`).
  - Control lifecycle via `~/.local/bin/qwen4 {start|stop|restart|status|logs}`.
  - Poll Basalt stats + GPU VRAM (`nvidia-smi` with `~/.local/bin/paperink-gpu-stats` fallback) + `/proc/meminfo`.
- Implement `src/main/rigs/macSplashAdapter.ts`:
  - Editable host/IP & SSH target (`~/.config/guallera/rigs.json`, default `192.168.1.158:8000` / `ozzenerol@192.168.1.158`).
  - Poll `/v1/models` and `/metrics` + SSH control via remote `qwen4` CLI.
- Implement `RigsTab` in the right Inspector + live `StatusBar` telemetry + Role Routing Matrix (`Orchestrator` / `Worker` / `Utility`).

**Acceptance:** Can view live VRAM/RAM/tok/s for both rigs, switch models/context safely without invalid `--kv` or fake `dflash2` flags, and assign Orchestrator/Worker roles.

---

## Phase 3: Streaming LLM Client, Custom Harness & Checkpoints
**Goal:** Replace OpenCode for single-rig coding workflows.

- Implement `src/main/agent/llmClient.ts` (OpenAI + Anthropic SSE streaming, reasoning/thought extraction, parallel tool calls, usage/tok/s accounting, `AbortController`).
- Implement core tools in `src/main/agent/tools/`: `read_file`, `write_file`, `edit_file`, `glob`, `grep`, `run_command`, `git_status`, `git_diff`, `update_plan`.
- Implement `src/main/agent/permissions.ts` (`Ask`, `Auto-edit`, `Full auto` + inline approval UI).
- Implement `src/main/agent/snapshots.ts` + `ChangesTab` unified/split diff viewer with per-file and per-turn revert.
- Wire `Timeline` components (`ThoughtBlock`, grouped `ToolGroup` with expandable args/output + Raw JSON inspector, `StepStrip`) and `Composer` context fill meter.

**Acceptance:** Can open a real repo, ask NemoChonk to read files, run commands, edit code, inspect the diff in the right pane, and revert a turn cleanly.

---

## Phase 4: Dual-Rig Subagents, Vision, Compaction & Terminal
**Goal:** Full multi-rig orchestration and daily-driver polish.

- Implement `spawn_subagent` tool routing child agent loops to the assigned Worker rig (e.g., `mac-splash-01` Muse Glimmer 1.5) with live `SubagentCard` progress in the timeline.
- Add image paste/drag-and-drop in `Composer` and base64 `image_url` encoding for vision-capable models.
- Implement `/compact` + configurable auto-compaction preserving recent turns and KV-cache-friendly system prefixes.
- Load `~/.config/guallera/rules.md`, workspace `AGENTS.md` / `CLAUDE.md`, and `~/.config/guallera/commands/*.md` slash commands.
- Integrate `TerminalDrawer` (`@xterm/xterm` + `node-pty`) matched to `--bg-canvas`, plus `ArtifactTab` Markdown/Mermaid rendering.

**Acceptance:** Orchestrator on `rig-basalt-01` can delegate a coding subtask to `mac-splash-01`, receive its result, review diffs, attach screenshots, compact long sessions, and run manual shell commands in the embedded terminal.

---

## Phase 5: True Google Antigravity UI Redesign
**Goal:** Replace the dense `llm-deck`-like table/box chrome with a 100% faithful Google Antigravity desktop aesthetic.

- **Airy, modern layout & spacing:** Remove cramped 1px grid/box clutter; use Antigravity's clean slate-dark surfaces (`#13151A` sidebar, `#0F1115` canvas, `#1B1E26` floating cards/composer), generous padding, and soft `12px–16px` radii.
- **Minimal Titlebar & StatusBar:** Strip `llm-deck`-style telemetry clutter out of the top/bottom chrome; keep only a clean workspace/branch pill, a single compact rig status pill, and pane toggles. Move detailed rig stats strictly inside the `Rigs` panel.
- **Antigravity Timeline & Composer:**
  - Clean rounded user message bubble, flat high-readability assistant prose (`14.5px`, `1.65` line-height), sleek `Thought for Xs` pill, Antigravity-style `Steps` checklist card, and grouped tool-call accordions.
  - Modern floating `16px`-radius Composer with clean model/mode chips, attachment thumbnails, slash popover, and subtle send/stop button.
- **Clean Sidebar & Inspector:** Borderless pill-based `Chats` / `Files` sidebar, and a clean slide-over right Inspector (`Changes` / `Artifact` / `Preview` / `Rigs`).

**Acceptance:** Visual inspection in Electron clearly reads as Google Antigravity rather than `llm-deck`, with `npm run typecheck && npm run build` passing cleanly.
