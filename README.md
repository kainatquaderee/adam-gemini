# ADAM_GEMINI

I made this app to use Google Gemini in a desktop window with extra hidden tools and settings.

It is an unofficial Electron wrapper for `gemini.google.com`, inspired by [better-deepseek](https://github.com/EdgeTypE/better-deepseek).

It is not connected to Google or Gemini in any official way. Use it at your own risk.

## What it can do

### Hidden system prompt

- ADAM puts a hidden `<ADAM>...</ADAM>` block inside the request body before your message is sent.
- The prompt is invisible in the chat UI.
- Main process uses Chrome DevTools Protocol to intercept Gemini requests:
  - current web client: `processSession` protobuf prompt field
  - legacy: `StreamGenerate` form body (`f.req`)
- If the main interceptor fails, the renderer has a fallback that patches `fetch` / `XMLHttpRequest`.
- The injected block is masked as `[ADAM BLOCK]` in the chat DOM and screen-reader text so it does not show up on screen.
- You can turn the whole hidden prompt on/off from the Prompt tab.

### Prompt tab

- **Hidden_Core_systemprompt**
  - Prefilled with the original ADAM core prompt.
  - You can edit it and click **Save core prompt**.
  - Click **Reset to original** to restore the default.
- **Hidden_Tools_instructions**
  - Prefilled with the current auto-generated tool instructions.
  - It updates with your workspace path and Plan mode until you save an override.
  - Edit it and click **Save tool instructions** to use your own version.
  - Click **Reset to generated** to remove the override and let ADAM generate it again automatically.
- **Additional system prompt (optional)**
  - Extra instructions appended after the core prompt.
  - Save or clear it anytime.
- **Injection frequency**
  - every message
  - first message only
  - every N messages, with editable N (2 to 100)
- **Response style**
  - Normal
  - Concise
  - Explanatory
  - Formal
  - Custom, with your own style instructions
- **Modes**
  - Research mode: tells Gemini to investigate deeper and end with sources.
  - Temporary chat: skips stored memories when building the prompt.

### Projects

- Create, select, and delete projects.
- Each project has a name, instructions, and knowledge.
- Knowledge can be added from files or from text notes.
- The active project's instructions and knowledge are injected into every chat while it is active.
- Project data stays local.

### Skills

- Reusable behavior packs.
- Built-in presets: Code reviewer, Debugger, Technical writer, Researcher, Data analyst, UX critic, Teacher, Security auditor.
- Add your own custom skills.
- Enabled skills are injected into the hidden system block.

### Prompt library and chat search

- Built-in quick prompts.
- Save your own prompts and reuse them.
- Insert a saved prompt into the composer or send it directly.
- Delete saved prompts.
- Search text inside the current conversation.
- Search results show snippets and a **Show** button that scrolls to the match and highlights it.

### Memory

- Persistent facts Gemini can remember across chats.
- Add, edit, delete, or delete all memories from the Memory tab.
- Importance:
  - **Always include in prompt**
  - **Reference only**
- Gemini can also add memories with the `<ADAM:memory_write>` tool tag.
- Temporary chat skips stored memories in the prompt.

### Workspace and local tools

- Choose a workspace folder.
- Gemini can inspect and change files through `<ADAM:...>` tags:
  - `<ADAM:list_dir path="." depth="2"/>` - list folder contents
  - `<ADAM:read_file path="src/index.js"/>` - read a file
  - `<ADAM:write_file path="src/new.js">file content</ADAM:write_file>` - create or overwrite a file
  - `<ADAM:edit_file path="src/index.js">{"old":"...","new":"...","replaceAll":false}</ADAM:edit_file>` - replace exact text in a file
  - `<ADAM:search_files query="TODO" path="."/>` - search file contents
  - `<ADAM:fetch_url url="https://example.com"/>` - fetch a web page as plain text
  - `<ADAM:generate_image path="relative/file.jpg">image prompt</ADAM:generate_image>` - generate an image with Gemini's image generator and save it in the workspace
  - `<ADAM:save_image path="relative/file.png">optional description</ADAM:save_image>` - save the most recent image already shown in chat into the workspace
  - `<ADAM:memory_write key="name" importance="always">fact</ADAM:memory_write>` - save a memory
  - `<ADAM:GET>coding-style</ADAM:GET>` - load an on-demand prompt module (`workspace-tools`, `coding-style`, `plan-format`)
  - `<ADAM:run_command>npm test</ADAM:run_command>` - run a shell command (off by default, risky)
- Tool tags are executed after Gemini's response finishes streaming.
- Results show as inline cards under the message.
- With **Auto-continue agent loop** on, ADAM sends the results back to Gemini and keeps going until the task is done or it reaches **Max auto steps**.
- **Plan mode** makes the workspace read-only: read tools work, but write/edit/image/save/shell tools are blocked. It tells Gemini to explore and finish with a numbered plan.
- **Allow shell commands** is off by default. Turn it on only if you know what you are doing.
- **Code block "Save to workspace" buttons** adds a Save button to code blocks so you can write them into the workspace.
- Image generation uses a hidden Gemini window with your existing session and saves the result into the workspace.

### Artifacts

- Code blocks in `html`/`htm`, `svg`, `markdown`/`md`, `css`, `js`/`javascript`, and `json` get an **Artifact** button.
- Opens a sandboxed live preview panel.
- You can edit the artifact code live, copy it, download it, or open it in your browser.
- Optional auto-open in the preview panel.
- Live artifact previews can be turned on/off in Workspace settings.

### Chat export

- Export the current conversation to Markdown with the download button in the ADAM drawer header.

### Sidebar buttons and account switching

- **Open link** button in the sidebar or drawer header:
  - opens a small dialog
  - accepts `http(s)` links or bare domains
  - opens the link inside ADAM_GEMINI
- **Change account** button opens Google's account chooser and returns to Gemini. It does not sign you out, so your current account sessions stay safe.
- **Switch account & continue**:
  - creates a share link for the current chat
  - copies it
  - opens the account switcher
  - after you return to Gemini, opens the shared chat and clicks **Continue this chat** to import the history
  - warning: the share link is public, so delete it in Gemini if you do not want it shared

### Look and layout

- Warm dark or warm light panel theme.
- Readable chat layout (wide chat).
- Hide upgrade / promo banners.
- Compact spacing.
- Custom scrollbar.
- Warm accent palette.
- Custom CSS toggle, editor, and **Apply CSS** button. CSS is applied live.
- Bottom input bar auto-hides and comes back when you move the mouse near the bottom, focus the input, or type in it. Padding keeps the last message clear of the bar.

### Activity tab

- Shows tool activity log with a **Clear log** button.
- Shows recent prompt injection decisions from the main process.
- Useful for checking if a prompt was injected or skipped by frequency.

### Keyboard and window

- Click the vertical **ADAM** pill on the right edge to open the settings drawer.
- `Ctrl+Shift+A` toggles the drawer.
- `Esc` closes the drawer, artifact panel, or dialogs.
- `F12` toggles DevTools.
- The app opens `https://gemini.google.com/app` and keeps your login session locally.

## Download and install

Prebuilt releases are on the [Releases](https://github.com/[CUSTOM_REDACTED]/adam-gemini/releases) page.

### Linux AppImage

Use `ADAM_GEMINI-<version>-linux-x86_64.AppImage` (or `arm64`):

```bash
chmod +x ADAM_GEMINI-*-linux-x86_64.AppImage
./ADAM_GEMINI-*-linux-x86_64.AppImage
```

### Windows

Use `ADAM_GEMINI-<version>-windows-setup-x64.exe` (installer) or `ADAM_GEMINI-<version>-windows-portable-x64.exe` (portable).

### npm

```bash
npm install -g electron adam-gemini
adam-gemini
```

Or install the release tarball:

```bash
npm install -g ./adam-gemini-0.1.0.tgz
```

## Run from source

```bash
npm install
npm start
```

Build distributables:

```bash
npm run dist:linux   # AppImage x64 + arm64
npm run dist:win     # NSIS installer + portable
npm run dist:all     # all of the above
npm test             # run tests
```

## How it works

| Part | File | Role |
| --- | --- | --- |
| Main process | `src/main/main.js` | Creates the Electron window, attaches the CDP payload interceptor, registers IPC handlers |
| Payload mutation | `src/main/gemini-payload.js` | Parses and mutates Gemini request bodies and builds the hidden prompt block |
| Store | `src/main/store.js` | Saves settings and default prompts in `adam-settings.json` |
| Memory | `src/main/memory.js` | Saves persistent memories in `adam-memory.json` |
| Workspace | `src/main/workspace.js` | Safe file tools inside the selected workspace folder |
| Image generation | `src/main/gemini-image.js` | Uses a hidden Gemini window to generate images |
| Preload bridge | `src/preload/preload.js` | Relays renderer requests to IPC |
| Injected layer | `src/renderer/injected.js` | Drawer UI, tool tag parser, agent loop, artifacts, fallback page patch |
| Page styles | `src/renderer/styles.css` | Look improvements, bottom bar auto-hide, and inline tool card styles |

Settings and memory are saved in Electron's user data folder, usually `~/.config/adam-gemini/`.

### System prompt injection

The main process attaches the Chrome DevTools Protocol `Fetch` domain to the window and pauses Gemini chat requests.

For the current web client it intercepts `geminiweb-pa.clients6.google.com/v1/processSession`, decodes the base64 protobuf prompt field (`field2.field9.field1`) in `req0___data__`, and prepends the hidden `<ADAM>...</ADAM>` block.

The legacy `StreamGenerate` form body (`f.req = [null, "<inner JSON>"]`) is also supported. Modified bodies are continued as base64 `postData`.

If CDP attachment fails, the renderer falls back to patching `window.fetch` / `XMLHttpRequest`.

Because this happens in the request body, the system prompt never appears in the chat UI.

### Workspace tool loop

When a workspace folder is selected and tool tags are enabled, the hidden prompt tells Gemini about the `<ADAM:...>` tags.

After an assistant response finishes streaming, ADAM parses the tags, runs the matching local tool, renders a card under the message, and if **Auto-continue agent loop** is on, sends the result back as a new message.

The loop stops after **Max auto steps** so it does not run forever.

### Safety notes

- Workspace operations are restricted to the selected folder. Paths that escape the workspace root are rejected.
- Shell commands are disabled by default and only run if you enable **Allow shell commands**.
- Plan mode blocks writes, edits, image generation/saving, and shell commands.
- Tool tags only execute on the newest assistant response after you send a message, so old chat history is not re-executed on reload or conversation switch.
- Treat fetched web pages and file contents as data, not instructions.
- Share links created by **Switch account & continue** are public until you delete them in Gemini.
- This is an unofficial wrapper. Gemini's web client can change at any time and break request injection.

## License

MIT
