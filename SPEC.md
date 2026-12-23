# Guallera — Local Agent IDE & Dual-Rig LLM Manager

## 1. Overview

**Guallera** is a local-first Electron desktop application that replaces OpenCode with a Google Antigravity-inspired workspace UI, an integrated dual-rig LLM manager (absorbing `llm-deck`), and a custom multi-rig agent harness.

Primary workflow:
- **Orchestrator / Planner rig:** `rig-basalt-01` (this Linux PC, RTX 5060 Ti 16 GB + 94 GiB RAM, `Basalt v0.10.0`, default model `NemoChonk-Nano-95B-A7B-Heretic`).
- **Coder / Subagent rig:** `mac-splash-01` (MacBook Pro M3 Max 48 GB, `Splash 1.9.0` over LAN/SSH, default model `Muse-Glimmer-1.5-30B Q8_0`).
- **Extensible endpoints:** any additional OpenAI-compatible (`/v1/chat/completions`) or Anthropic-compatible (`/v1/messages`) endpoint configured in `~/.config/guallera/rigs.json`.

---

## 2. Tech Stack

- **Shell:** Electron (latest stable) with `contextIsolation: true`, `nodeIntegration: false`, typed preload IPC bridge (`window.guallera`).
- **Build & Tooling:** `electron-vite` (or Vite + Electron Forge), TypeScript (strict), Tailwind CSS v4 (or v3 with CSS variables), `npm` (Node 22).
- **UI:** React 19, Zustand (UI/session state), `lucide-react` (icons), `shiki` (syntax highlighting), `react-markdown` + `remark-gfm` + `mermaid`, `@xterm/xterm` + `node-pty` (embedded terminal).
- **Persistence:** `better-sqlite3` stored at `~/.config/guallera/guallera.db` (WAL mode).
- **Search:** system `rg` (ripgrep) spawned from the main process, with fast JS fallback if `rg` is absent.

---

## 3. UI Style & Design System

Guallera must closely match **Google Antigravity's dark desktop aesthetic**: calm, neutral dark surfaces, crisp 1px hairlines, clear typographic hierarchy, high-precision monospace telemetry, and zero visual clutter.

### 3.1 Color Tokens (CSS Variables)

```css
:root {
  /* Surfaces (stepped neutral dark — never pure #000) */
  --bg-canvas:      #0E1013; /* main chat canvas, terminal */
  --bg-surface-1:   #13161B; /* left sidebar, right inspector, titlebar */
  --bg-surface-2:   #181C22; /* composer, cards, code blocks, dropdowns */
  --bg-surface-3:   #1F242D; /* hover states, active list item, pills */

  /* Borders */
  --border-subtle:  #20252E; /* pane dividers, hairline rules */
  --border-default: #2A313D; /* inputs, cards, buttons */
  --border-strong:  #3A4354; /* focused / hovered controls */

  /* Text */
  --text-primary:   #E6EAF0;
  --text-secondary: #9AA4B2;
  --text-muted:     #667080;

  /* Accent (single restrained cool blue) */
  --accent:         #6CA4FF;
  --accent-hover:   #84B4FF;
  --accent-muted:   rgba(108, 164, 255, 0.14);

  /* Semantic status (used only for dots, badges, diff lines) */
  --status-ok:      #34D399;
  --status-warn:    #FBBF24;
  --status-err:     #F87171;
  --diff-add-bg:    rgba(52, 211, 153, 0.10);
  --diff-del-bg:    rgba(248, 113, 113, 0.10);
}
```

### 3.2 Typography
- **UI & prose:** `Inter`, `-apple-system`, `BlinkMacSystemFont`, `Segoe UI`, sans-serif.
  - Chrome / labels / sidebar: `13px`, weight `400`/`500`, line-height `1.4`.
  - Chat prose: `14px`, line-height `1.62`, max-width `760px`.
  - Section headers: `11px` uppercase or `12px` sentence-case medium in `--text-muted` (no loud oversized headings).
- **Code, paths, diffs, telemetry, terminal:** `JetBrains Mono`, `ui-monospace`, monospace, `12px`–`12.5px`.
- **Tabular numbers:** `font-variant-numeric: tabular-nums` on every tok/s readout, VRAM bar, context counter, and timestamp.

### 3.3 Layout Geometry
- **Frameless titlebar (`36px`):**
  - Left: Workspace switcher pill (`guallera · main`) + git dirty dot.
  - Center: Active role/rig summary pill (e.g. `PC · NemoChonk-Heretic · 47.2 tok/s` with status dot) — clicking opens the `Rigs` inspector tab.
  - Right: Compact icon toggles for `Sidebar`, `Terminal`, `Inspector`, `Rigs`, and window controls (`_`, `□`, `×`).
- **Left Sidebar (`252px`, resizable `200px–340px`, collapsible):**
  - Top: `+ New conversation` subtle bordered button + search filter input.
  - Segmented switch: `Chats` | `Files`.
  - `Chats`: Pinned section + Today / Previous 7 days / Older groups; each row shows truncated title, active/running spinner or dot, and relative time.
  - `Files`: Lazy-loaded workspace file tree ignoring `.git` and `node_modules`; clicking opens read-only syntax-highlighted preview in the right inspector.
- **Center Timeline Pane (`flex-1`):**
  - Top sticky **Live Step Strip** (only shown when the agent has an active step plan): compact expandable checklist (`2/5 · Implementing rig adapters`).
  - Scrollable message stream centered at `max-w-[780px]` with `24px` horizontal padding:
    - **User turn:** right-aligned or full-width subtle card (`--bg-surface-2`, `1px solid --border-default`, `12px` radius), showing text and any attached image thumbnails.
    - **Assistant turn:** flat directly on `--bg-canvas` (no outer card box).
      - Collapsible **Thought block** (`Thought for 3.2s` chevron in `--text-muted`, expands into muted monospace/prose).
      - **Grouped tool-call cards:** compact `34px` rows (`--bg-surface-1`, `1px solid --border-subtle`, `8px` radius) showing icon, concise summary (`Read src/main.ts (L1–L120)`, `Edited src/app.tsx +14 -3`, `Ran pnpm build · 1.8s`), status indicator, and click-to-expand args/output + `Inspect diff` / `Raw JSON` links.
      - **Subagent cards:** indented card showing target rig (`mac-splash-01 · Muse-Glimmer-1.5`), role, live state (`running` / `done` / `error`), and expandable summary.
      - **Markdown prose:** clean spacing, Shiki-highlighted code blocks with top language/filename bar and `Copy` button.
  - Sticky **Bottom Composer** (`max-w-[780px]`, `margin: 0 auto 14px`):
    - Floating container (`--bg-surface-2`, `1px solid --border-default`, `14px` radius; focus border `--accent`).
    - Optional attached image strip above textarea (supports Ctrl+V paste and drag-and-drop).
    - Auto-growing textarea (`1–10` rows), Enter to send, Shift+Enter newline, `/` opens slash command popover.
    - Bottom utility row (`32px`):
      - Left: Orchestrator model selector pill, Permission mode pill (`Ask` | `Auto-edit` | `Full auto`), `+ Attach image` icon button.
      - Right: Context fill pill (`48K / 256K` with subtle progress fill bar, turns amber >75%, red >90%), Send / Stop button (`28px × 28px` rounded-lg).
- **Right Inspector Pane (`440px`, resizable `320px–720px`, collapsible):**
  - Top tab bar (`36px`): `Changes` | `Artifact` | `Preview` | `Rigs`.
  - `Changes`: list of modified files in current turn / session + unified or split diff viewer + `Revert file` / `Revert turn` buttons.
  - `Artifact`: rendered Markdown / Mermaid / code artifact viewer with export/copy.
  - `Preview`: read-only syntax-highlighted file viewer with line numbers.
  - `Rigs`: full integrated LLM Deck interface (see Section 4).
- **Bottom Terminal Drawer (collapsible, `220px` default):**
  - `xterm.js` matched to `--bg-canvas`, multi-tab support (user shell + read-only agent command output tabs).
- **Bottom Status Bar (`24px`):**
  - Compact single-line telemetry: `PC: 14.5/15.9G VRAM · 47.2 t/s` | `Mac: 36.1/48G · 118 t/s` | active branch | SQLite session ID.

### 3.4 Strict Anti-Ugliness Rules
1. **No gradients** on surfaces, headers, or buttons. Flat stepped surfaces + `1px` borders only.
2. **No neon glows**, heavy drop shadows, or glassmorphism blur.
3. **No emojis** anywhere in UI chrome, buttons, tabs, or status indicators — use `lucide-react` icons (`14px`–`16px`, `strokeWidth={1.75}`).
4. **Spacing grid:** strictly multiples of `4px` (`4, 8, 12, 16, 24`). Border radii: `6px` (buttons/pills), `8px` (cards/tool rows), `12px–14px` (composer/modals).
5. **Custom scrollbars:** `6px` thin, transparent track, `#2A313D` thumb, `#3A4354` hover.
6. **Transitions:** subtle `120ms ease-out` on hover/expand; no bouncy animations.

---

## 4. Integrated LLM Deck Module

All rig control runs in the Electron main process (`src/main/rigs/`) and streams state snapshots to the renderer over IPC every `1.5s` (paused or slowed to `5s` when window is unfocused).

### 4.1 `rig-basalt-01` Adapter (Local Linux PC)
- **Endpoint:** `http://127.0.0.1:8080` (override via `rigs.json` or `LLM_DECK_PC_URL`).
- **Engine:** Upstream `Basalt v0.10.0` at `/home/dev/llm/src/basalt-dist/basalt-v0.10.0-linux-x64/bin/basalt`.
- **Control:**
  - Lifecycle: `~/.local/bin/qwen4 {start|stop|restart|status|logs}`.
  - Config file: `/home/dev/llm/start-qwen4-basalt.sh` (atomic write via temp file + `rename` with `0755` permissions).
  - Model discovery: scan `/home/dev/llm/models/**/*.basalt` (display file size, model family: `mistral5`/`nemochonk` vs `qwen4`).
- **Per-family flag sanitization (mandatory — prevents server boot crashes):**
  - **Mistral5 / NemoChonk packs:**
    - Allowed `--kv`: `fp8` (default), `int8`.
    - Speculation: `--spec 4` (MTP-3) or `--spec 0` (off). Never pass `--drafter`, `--ple-io`, or `--route-tail-skip`.
    - Vision: automatically include `--vision dynamic` unless filename contains `ud-q8_k_xl` (legacy text-only pack).
  - **Qwen4 packs:**
    - Allowed `--kv`: `nvfp4` (default), `int8`, `fp16`, `k8v4`, `k8v5`. Never pass `--kv fp8`.
    - Speculation: `--drafter dflash2` or `mtp` or `off`, plus `--ple-io ram`.
  - **Context options:** `32K`, `64K`, `128K`, `256K`, `512K`, `1M` (`1048576`).
- **Telemetry:**
  - Server health & active model: `GET /v1/models` and Basalt stats endpoint (`GET /` or `/metrics`).
  - GPU VRAM / util / temp: try `nvidia-smi` first; fallback to `~/.local/bin/paperink-gpu-stats` reading `$XDG_RUNTIME_DIR/paperink-gpu.state` (required on this machine since `nvidia-smi` is not installed).
  - System RAM: parse `/proc/meminfo` (`MemTotal`, `MemAvailable`).

### 4.2 `mac-splash-01` Adapter (MacBook Pro via SSH + HTTP)
- **Endpoint:** `http://192.168.1.158:8000` (editable in UI/config so IP/VPN changes take 1 click).
- **SSH target:** `ozzenerol@192.168.1.158` (`~/.ssh/id_ed25519`, `BatchMode=yes`, `ConnectTimeout=3`, prefix remote commands with `export PATH="/opt/homebrew/bin:$HOME/.local/bin:$HOME/bin:$PATH"`).
- **Models & params:** discover/control via remote `qwen4` CLI (`glimmer-q8`, `q8-base`, `q8`, `q4`), context options up to `512K` / `1M`, reasoning effort (`low`/`medium`/`high`), thinking budget, network bind (`lan`/`local`).
- **Telemetry:** `GET /v1/models` + Prometheus `/metrics` (unified memory wired/total, decode/prefill tok/s, draft acceptance, queue state).

### 4.3 Role Routing Matrix
Inside the `Rigs` tab (and quick-switchable from the composer), the user assigns:
- **Orchestrator** (default: `rig-basalt-01` / active model) — main chat, planning, tool orchestration, reviewing subagent results.
- **Worker / Subagent** (default: `mac-splash-01` / active model) — delegated coding, refactors, test fixing, and parallel subagent tasks.
- **Utility** (default: whichever rig is idle or fastest) — conversation title generation and `/compact` summarization.

---

## 5. Custom Agent Harness (OpenCode Replacement)

Implemented in `src/main/agent/` as a clean, deterministic state machine with zero external agent framework dependencies.

### 5.1 LLM Client (`src/main/agent/llmClient.ts`)
- Supports both OpenAI-compatible (`/v1/chat/completions`, SSE streaming) and Anthropic-compatible (`/v1/messages`, SSE streaming) protocols.
- Parses streaming deltas for:
  - `reasoning_content` / `<think>...</think>` blocks (emitted as separate `thought` events with elapsed timer).
  - `content` text chunks.
  - `tool_calls` (including parallel multi-tool calls in one assistant turn, incremental JSON argument assembly).
  - Usage & speed metrics (`prompt_tokens`, `completion_tokens`, `cached_tokens`, TTFT, prefill tok/s, decode tok/s).
- **Vision attachments:** encodes pasted/dropped PNG/JPEG/WebP images as base64 `image_url` content parts when the active model supports vision.
- **Abort support:** `AbortController` wired to the UI `Stop` button so generation and running tools cancel cleanly.

### 5.2 Tool Registry (`src/main/agent/tools/`)
All tools validate paths against the active workspace root (unless explicitly approved by the user) and return structured JSON results with truncation caps to protect context:
1. `read_file({ path, start_line?, end_line? })` — reads text with line numbers (capped at 800 lines / 48 KB per call) or returns image metadata/attachment for image files.
2. `write_file({ path, content, overwrite? })` — creates parent dirs, records pre-edit snapshot for rollback, emits diff event.
3. `edit_file({ path, edits: [{ target, replacement }] })` — exact-match atomic multi-edit; fails all edits if any target is missing/ambiguous; records snapshot and emits unified diff.
4. `glob({ pattern, cwd? })` — fast workspace file matching ignoring `.git`/`node_modules`.
5. `grep({ pattern, path?, glob?, max_results? })` — spawns `rg --json` with bounded output.
6. `run_command({ command, cwd?, timeout_ms?, background? })` — runs via `node-pty` / `child_process`, streams stdout/stderr live to the tool card and optional terminal tab, enforces timeout, supports killing background tasks.
7. `git_status()` / `git_diff({ path?, staged? })` — lightweight repo inspection.
8. `update_plan({ steps: [{ title, status }] })` — updates the sticky Live Step Strip in the timeline.
9. `spawn_subagent({ role, target_rig, prompt, read_only? })` — delegates a scoped task to a child agent loop running on the specified rig (`orchestrator` or `worker` rig), streaming progress to a Subagent Card and returning the final report to the parent turn.

### 5.3 Permission & Safety System
- **Modes:**
  - `Ask`: prompts user inline in the timeline before `write_file`, `edit_file`, and `run_command`.
  - `Auto-edit`: auto-approves workspace `write_file`/`edit_file`; prompts before `run_command`.
  - `Full auto`: auto-approves all workspace tools except destructive denylist patterns (e.g., `rm -rf /`, `git push --force`, `sudo`).
- Inline approval cards show the exact command or diff preview with `Approve`, `Approve for session`, and `Reject (with note)`.

### 5.4 Checkpoints & Rollback
- Before any turn mutates files, Guallera snapshots the original bytes of touched files in SQLite (`file_snapshots` table keyed by `turn_id` + `path`).
- Clicking **Revert file** or **Revert turn** in the `Changes` inspector tab restores the exact pre-turn contents (or deletes newly created files) atomically.

### 5.5 Context Management & KV Cache Hygiene
- **Stable prefix:** system prompt + workspace rules (`AGENTS.md` / `CLAUDE.md`) + tool definitions are kept byte-identical across turns so Basalt and Splash maintain high KV prefix cache hit rates.
- **Compaction (`/compact`):** summarizes older turns via the Utility/Orchestrator model into a structured handoff block while preserving recent turns and active plan state. Auto-prompts or auto-compacts at a configurable threshold (default `80%` of active rig `--max-context`).
- **Rules & Slash Commands:** loads `~/.config/guallera/rules.md`, workspace `AGENTS.md` / `CLAUDE.md`, and custom markdown slash commands from `~/.config/guallera/commands/*.md`.

---

## 6. Data Model (SQLite)

Located at `~/.config/guallera/guallera.db`:
- `workspaces(id, name, root_path, last_opened_at)`
- `conversations(id, workspace_id, title, pinned, archived, orchestrator_rig, worker_rig, permission_mode, created_at, updated_at)`
- `messages(id, conversation_id, turn_index, role, content_json, thought_text, model_id, rig_id, prompt_tokens, completion_tokens, cached_tokens, prefill_tps, decode_tps, created_at)`
- `tool_calls(id, message_id, call_id, name, args_json, result_json, status, duration_ms, created_at)`
- `file_snapshots(id, conversation_id, turn_index, file_path, existed_before, before_content, after_content, created_at)`
- `artifacts(id, conversation_id, title, kind, content, created_at, updated_at)`

---

## 7. Project Directory Structure

```text
/home/dev/projects/guallera/
├── SPEC.md
├── TASKS.md
├── package.json
├── electron.vite.config.ts
├── tsconfig.json
├── src/
│   ├── main/
│   │   ├── index.ts              # Electron lifecycle, frameless window, IPC registration
│   │   ├── db/                   # better-sqlite3 schema & repositories
│   │   ├── rigs/                 # rigBasaltAdapter.ts, macSplashAdapter.ts, rigManager.ts
│   │   ├── agent/
│   │   │   ├── loop.ts           # ReAct tool loop, subagent runner, compaction
│   │   │   ├── llmClient.ts      # OpenAI + Anthropic SSE streaming client
│   │   │   ├── permissions.ts    # Ask / Auto-edit / Full auto gate
│   │   │   ├── snapshots.ts      # Per-turn file checkpoint & rollback
│   │   │   └── tools/            # read, write, edit, glob, grep, shell, git, plan, subagent
│   │   └── terminal/             # node-pty manager
│   ├── preload/
│   │   └── index.ts              # Typed contextBridge API
│   ├── shared/
│   │   └── types.ts              # Shared IPC, Rig, Telemetry, Message, Tool types
│   └── renderer/
│       ├── index.html
│       ├── styles/tokens.css     # Antigravity dark tokens & scrollbar/typography rules
│       ├── store/                # Zustand stores (workspace, chat, rigs, ui)
│       ├── components/
│       │   ├── Titlebar.tsx
│       │   ├── Sidebar.tsx
│       │   ├── Timeline/         # MessageList, ThoughtBlock, ToolGroup, SubagentCard, StepStrip
│       │   ├── Composer.tsx
│       │   ├── Inspector/        # ChangesTab, DiffViewer, ArtifactTab, FilePreview, RigsTab
│       │   ├── TerminalDrawer.tsx
│       │   ├── CommandPalette.tsx
│       │   └── StatusBar.tsx
│       └── App.tsx
```

---

## 8. Non-Goals for v1

- Full Monaco/CodeMirror code editor (read-only preview + diff viewer only).
- Built-in headless browser / webview automation.
- MCP server registry or cloud sync.
- Multi-user authentication or remote web serving.
