# ADAM_GEMINI

Unofficial Electron enhancement layer for Google Gemini (`gemini.google.com`), inspired by [better-deepseek](https://github.com/EdgeTypE/better-deepseek).

ADAM_GEMINI wraps Gemini in a desktop window and injects a small enhancement layer that gives you:

- **Hidden system prompt** — prepended to your message inside Gemini's `StreamGenerate` request body via a main-process CDP interceptor (invisible in chat), with page-level fetch patch fallback.
- **Injection frequency** — always, first turn only, or every N turns.
- **Plan mode** — read-only exploration (no file writes or shell commands) that ends with a numbered plan.
- **Persistent memory** — Gemini can store facts via `<ADAM:memory_write>`; manage entries (add/edit/delete) in the drawer. Both `always` and reference memories are injected, with `always` marked for emphasis.
- **Projects** — project workspaces with instructions plus imported knowledge files/notes; the active project is injected into every chat and all project data stays local.
- **Skills** — reusable behavior packs with presets and custom instructions; enabled skills are injected into the system block.
- **Research & temporary modes** — research mode adds deeper investigation and source-list guidance; temporary chat skips stored memories.
- **Response styles** — normal, concise, explanatory, formal, or your own custom style instructions, injected with the system block.
- **Prompt library & chat search** — built-in quick prompts, reusable saved prompts you can insert into the composer or send directly, and in-conversation text search.
- **Artifacts** — `html`, `svg`, `markdown`, `css`, `js`, and `json` code blocks get an **Artifact** button that opens a sandboxed live preview panel with live code editing, Copy, Download, and Open in browser actions (optional auto-open).
- **Chat export** — export the current conversation to Markdown with the header download button.
- **Pro workspace UI** — warm dark/light drawer themes, terracotta accents, cards, cleaner typography, restyled code/tool surfaces, and keyboard shortcuts (`Ctrl+Shift+A` toggle drawer, `Esc` close panels).
- **Look improvements** — wide chat layout, hide upgrade/promo banners, compact spacing, custom scrollbar.
- **Custom CSS** — your own CSS overrides for the Gemini UI, applied live.
- **Local workspace / agentic coding** — connect a folder and let Gemini use tool tags to inspect and modify files:
  - `<ADAM:list_dir path="." depth="2"/>`
  - `<ADAM:read_file path="src/index.js"/>`
  - `<ADAM:write_file path="src/new.js">file content</ADAM:write_file>`
  - `<ADAM:edit_file path="src/index.js">{"old":"...","new":"...","replaceAll":false}</ADAM:edit_file>`
  - `<ADAM:search_files query="TODO" path="."/>`
  - `<ADAM:fetch_url url="https://example.com"/>`
  - `<ADAM:memory_write key="name" importance="always">fact</ADAM:memory_write>`
  - `<ADAM:GET>coding-style</ADAM:GET>` (loads an on-demand prompt module)
  - `<ADAM:run_command>npm test</ADAM:run_command>` (opt-in, risky)
- **Agent loop** — ADAM executes tool tags from Gemini's reply, shows inline result cards, and can auto-send results back to Gemini until the task is done (with a step limit).
- **Code block save** — every code block in Gemini responses gets a **Save** button that writes it into the workspace.

> Unofficial, independent project. Not affiliated with, endorsed by, or connected to Google or Gemini. Use at your own risk.

## Download / Install

Prebuilt releases are on the [Releases](https://github.com/kainatquaderee/adam-gemini/releases) page:

- **Linux AppImage** — `ADAM_GEMINI-<version>-linux-x86_64.AppImage` (also `arm64`). Make it executable and run:
  ```bash
  chmod +x ADAM_GEMINI-*-linux-x86_64.AppImage
  ./ADAM_GEMINI-*-linux-x86_64.AppImage
  ```
- **Windows** — `ADAM_GEMINI-<version>-windows-setup-x64.exe` installer, or `ADAM_GEMINI-<version>-windows-portable-x64.exe` portable build.
- **npm** — install with Electron alongside it:
  ```bash
  npm install -g electron adam-gemini
  adam-gemini
  ```
  Or install the release tarball directly: `npm install -g ./adam-gemini-0.1.0.tgz`.

## Run from source

```bash
npm install
npm start
```

Build distributables with `npm run dist:linux` (AppImage x64 + arm64), `npm run dist:win` (NSIS installer + portable), or `npm run dist:all`.

A window opens on `https://gemini.google.com/app`. Sign in with your Google account (session is persisted locally by Electron). Click the vertical **ADAM** pill on the right edge to open the settings drawer.

Press **F12** to toggle DevTools.

## How it works

| Part | File | Role |
| --- | --- | --- |
| Main process | `src/main/main.js` | Creates the Electron window, attaches the CDP payload interceptor, registers IPC handlers |
| Payload mutation | `src/main/gemini-payload.js` | Pure parser/mutator for Gemini's `StreamGenerate` form body |
| Memory | `src/main/memory.js` | Persistent memory entries in `userData/adam-memory.json` |
| Settings | `src/main/store.js` | JSON settings stored in Electron `userData` |
| Workspace tools | `src/main/workspace.js` | Sandboxed-to-workspace fs operations (`list_dir`, `read_file`, `write_file`, `edit_file`, `search_files`, `run_command`, `save_snippet`) |
| Preload bridge | `src/preload/preload.js` | Relays `window.postMessage` requests from the page world to IPC |
| Injected layer | `src/renderer/injected.js` | Drawer UI, tool tag parser, agent loop, code save buttons, fallback page-level patch |
| Page styles | `src/renderer/styles.css` | Look improvements + inline tool card styles |

### System prompt injection

The main process attaches the Chrome DevTools Protocol `Fetch` domain to the window and pauses Gemini chat requests. For the current web client it intercepts `geminiweb-pa.clients6.google.com/v1/processSession`, decodes the base64 protobuf prompt field (`field2.field9.field1`) in `req0___data__`, and prepends the hidden `<ADAM>...</ADAM>` block. The legacy `StreamGenerate` form body (`f.req = [null, "<inner JSON>"]`) is also supported. Modified bodies are continued as base64 `postData`. If CDP attachment fails, the renderer falls back to patching `window.fetch` / `XMLHttpRequest`.

Because this happens in the request body, the system prompt never appears in the chat UI. Recent injection decisions are visible in the drawer's **Activity** tab.

### Workspace tool loop

When a workspace folder is selected, the system prompt tells Gemini about the `<ADAM:...>` tags. After an assistant response finishes streaming, ADAM parses tags, runs the corresponding local tool, renders a card under the message, and (if **Auto-continue agent loop** is on) sends the results back as a new message. The loop stops after **Max auto steps** to avoid runaway loops.

### Safety notes

- Workspace operations are restricted to the selected folder; paths escaping the root are rejected.
- Shell commands are **disabled by default** and only run if you explicitly enable **Allow shell commands**.
- Tool tags only execute on the newest assistant response after you send a message, so old conversation history is not re-executed on reload or conversation switch.
- Code block **Save** writes `snippet-N.<ext>` files into the workspace root.

## Roadmap ideas

- Skills/personas (prompt modules beyond `GET` references)
- MCP server support (local stdio + remote)
- Folder/repo/webpage ingestion as chat context
- File generator tool cards (docx/xlsx/pptx/charts)
- Conversation search
- Slash commands and queued prompts
