const { app, BrowserWindow, ipcMain, dialog, shell, session, net } = require('electron');
const path = require('path');
const fs = require('fs');
const store = require('./store');
const workspace = require('./workspace');
const memory = require('./memory');
const geminiPayload = require('./gemini-payload');
const { generateGeminiImage } = require('./gemini-image');

let mainWindow = null;
let payloadFetchEnabled = false;
let promptTurnCounter = 0;
const payloadDebug = [];
const injectedConversations = new Set();
let activeConversationKey = '';

function appendPayloadLog(entry) {
  try {
    const dir = app.getPath('userData');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'adam-payload.log'), JSON.stringify(entry) + '\n', 'utf8');
  } catch {}
}

function sanitizeUrl(url) {
  try {
    const u = new URL(String(url));
    return u.origin + u.pathname;
  } catch {
    return String(url || '').split('?')[0].slice(0, 160);
  }
}

function pushPayloadDebug(entry) {
  const full = { time: new Date().toISOString(), ...entry };
  if (full.url) full.url = sanitizeUrl(full.url);
  payloadDebug.unshift(full);
  if (payloadDebug.length > 30) payloadDebug.length = 30;
  appendPayloadLog(full);
}

function stripHtmlToText(html) {
  return String(html || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function registerIpc() {
  ipcMain.handle('conversation:active', (_event, payload) => {
    const key = payload && payload.key ? String(payload.key) : '';
    if (key) activeConversationKey = key;
    return { ok: true };
  });

  ipcMain.handle('conversation:alias', (_event, payload) => {
    const from = payload && payload.from ? String(payload.from) : '';
    const to = payload && payload.to ? String(payload.to) : '';
    if (from && to && injectedConversations.has(from)) injectedConversations.add(to);
    if (to) activeConversationKey = to;
    return { ok: true };
  });

  ipcMain.handle('settings:get', () => store.get());

  ipcMain.handle('settings:set', (_event, patch) => {
    const current = store.get();
    const next = { ...patch };
    // Never allow a renderer patch to move the workspace path arbitrarily.
    if (next.workspace && typeof next.workspace === 'object') {
      const { path: _ignored, ...rest } = next.workspace;
      next.workspace = { ...rest };
      if (current.workspace && current.workspace.path) next.workspace.path = current.workspace.path;
      else next.workspace.path = '';
    }
    return store.set(next);
  });

  ipcMain.handle('settings:resetPrompt', () => store.resetPrompt());

  ipcMain.handle('settings:resetCorePrompt', () => store.resetCorePrompt());

  ipcMain.handle('settings:resetToolPrompt', () => store.resetToolPrompt());

  ipcMain.handle('settings:getToolDocsDefault', () => geminiPayload.buildToolDocs(store.get()));

  ipcMain.handle('workspace:choose', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose ADAM workspace folder',
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths.length) return store.get();
    return store.set({ workspace: { path: result.filePaths[0] } });
  });

  ipcMain.handle('workspace:clear', () => store.set({ workspace: { path: '' } }));

  const withWorkspace = async (fn) => {
    const settings = store.get();
    return fn(settings.workspace.path || '', settings);
  };

  ipcMain.handle('workspace:list_dir', (_e, { path: rel = '.', depth = 2 } = {}) =>
    withWorkspace((root) => workspace.listDir(root, rel, depth))
  );

  ipcMain.handle('workspace:read_file', (_e, { path: rel } = {}) =>
    withWorkspace((root) => workspace.readFile(root, rel))
  );

  ipcMain.handle('workspace:write_file', (_e, { path: rel, content } = {}) =>
    withWorkspace((root, settings) => {
      if (settings.planMode) throw new Error('Plan mode is read-only.');
      return workspace.writeFile(root, rel, content);
    })
  );

  ipcMain.handle('workspace:search_files', (_e, { query, path: rel = '.' } = {}) =>
    withWorkspace((root) => workspace.searchFiles(root, query, rel))
  );

  ipcMain.handle('workspace:run_command', (_e, { command } = {}) =>
    withWorkspace((root, settings) => {
      if (settings.planMode) throw new Error('Plan mode is read-only.');
      return workspace.runCommand(root, command, settings.workspace.allowCommands);
    })
  );

  ipcMain.handle('workspace:save_snippet', (_e, { language, content } = {}) =>
    withWorkspace((root) => workspace.saveSnippet(root, language, content))
  );

  ipcMain.handle('workspace:edit_file', (_e, { path: rel, edit } = {}) =>
    withWorkspace((root, settings) => {
      if (settings.planMode) throw new Error('Plan mode is read-only.');
      return workspace.editFile(root, rel, edit);
    })
  );

  ipcMain.handle('workspace:generate_image', (_e, { path: rel, prompt } = {}) =>
    withWorkspace(async (root, settings) => {
      if (settings.planMode) throw new Error('Plan mode is read-only.');
      if (!root) throw new Error('No workspace folder selected.');
      const text = String(prompt || '').trim();
      if (!text) throw new Error('generate_image requires a prompt.');
      const base = path.resolve(root);
      let targetRel = String(rel || '').trim() || 'generated-images/';
      const dirHint = targetRel.endsWith('/') || targetRel.endsWith(path.sep);
      let targetAbs = workspace.resolveInside(base, targetRel || '.');
      let isDir = dirHint;
      if (!isDir) {
        try {
          if (fs.statSync(targetAbs).isDirectory()) isDir = true;
        } catch {}
      }
      let outAbs;
      if (isDir) {
        outAbs = path.join(targetAbs, `adam-image-${Date.now()}.jpg`);
      } else {
        outAbs = targetAbs;
        if (!path.extname(outAbs)) outAbs += '.jpg';
      }
      const relOut = path.relative(base, outAbs);
      workspace.resolveInside(base, relOut);
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      const info = await generateGeminiImage({ outPath: outAbs, prompt: text });
      return `Generated image with Gemini and saved to ${relOut} (${info.width}x${info.height}, ${Math.round(info.bytes / 1024)} KB).`;
    })
  );

  ipcMain.handle('workspace:save_image', (_e, { path: rel, dataUrl, sourceUrl } = {}) =>
    withWorkspace(async (root, settings) => {
      if (settings.planMode) throw new Error('Plan mode is read-only.');
      if (!root) throw new Error('No workspace folder selected.');
      let buf;
      let mime = 'image/jpeg';
      if (dataUrl) {
        const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(String(dataUrl));
        if (!match) throw new Error('save_image requires a data URL.');
        mime = (match[1] || 'image/jpeg').toLowerCase();
        buf = match[2] ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]), 'binary');
      } else if (sourceUrl) {
        const resp = await net.fetch(String(sourceUrl), { credentials: 'include' });
        if (!resp.ok) throw new Error(`Could not download image (HTTP ${resp.status}).`);
        buf = Buffer.from(await resp.arrayBuffer());
        mime = String(resp.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
      } else {
        throw new Error('No image data or source URL provided.');
      }
      if (!buf || !buf.length) throw new Error('Image data is empty.');
      if (buf.length > 50 * 1024 * 1024) throw new Error('Image is too large to save.');
      const extByMime = { 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/jpeg': '.jpg', 'image/jpg': '.jpg' };
      const ext = extByMime[mime] || '.jpg';
      const base = path.resolve(root);
      const targetRel = String(rel || '').trim() || 'generated-images/';
      const dirHint = targetRel.endsWith('/') || targetRel.endsWith(path.sep);
      const targetAbs = workspace.resolveInside(base, targetRel || '.');
      let isDir = dirHint;
      if (!isDir) {
        try {
          if (fs.statSync(targetAbs).isDirectory()) isDir = true;
        } catch {}
      }
      let outAbs;
      if (isDir) {
        outAbs = path.join(targetAbs, `gemini-image-${Date.now()}${ext}`);
      } else {
        outAbs = targetAbs;
        if (!path.extname(outAbs)) outAbs += ext;
      }
      const relOut = path.relative(base, outAbs);
      workspace.resolveInside(base, relOut);
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, buf);
      return `Saved existing chat image to ${relOut} (${Math.round(buf.length / 1024)} KB, ${mime}).`;
    })
  );

  ipcMain.handle('workspace:fetch_url', async (_e, { url } = {}) => {
    let parsed;
    try {
      parsed = new URL(String(url || '').trim());
    } catch {
      throw new Error('Invalid URL.');
    }
    if (!/^https?:$/.test(parsed.protocol)) throw new Error('Only http/https URLs are allowed.');
    const res = await fetch(parsed.href, {
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
      }
    });
    if (!res.ok) throw new Error(`Fetch failed (${res.status} ${res.statusText})`);
    const raw = await res.text();
    const text = stripHtmlToText(raw);
    const max = 20000;
    return text.length > max ? text.slice(0, max) + `\n... [truncated at ${max} chars]` : text || '(empty page)';
  });

  ipcMain.handle('memory:get', () => memory.getEntries());
  ipcMain.handle('memory:setEntry', (_e, entry) => memory.setEntry(entry));
  ipcMain.handle('memory:delete', (_e, key) => memory.deleteEntry(key));
  ipcMain.handle('memory:clear', () => memory.clear());

  ipcMain.handle('project:importFiles', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Add project knowledge files',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Text, markdown & code',
          extensions: ['txt', 'md', 'markdown', 'json', 'js', 'ts', 'tsx', 'jsx', 'py', 'css', 'html', 'xml', 'yaml', 'yml', 'csv', 'log', 'sh']
        },
        { name: 'All files', extensions: ['*'] }
      ]
    });
    if (result.canceled || !result.filePaths.length) return [];
    const docs = [];
    for (const filePath of result.filePaths.slice(0, 12)) {
      try {
        const stat = fs.statSync(filePath);
        if (!stat.isFile() || stat.size > 250 * 1024) continue;
        const raw = fs.readFileSync(filePath, 'utf8');
        if (raw.includes('\u0000')) continue;
        docs.push({
          name: path.basename(filePath),
          content: raw.slice(0, 60000),
          size: stat.size
        });
      } catch {}
    }
    return docs;
  });

  ipcMain.handle('file:saveText', async (_e, { title, defaultName, content } = {}) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: title || 'Save file',
      defaultPath: defaultName || 'adam-export.md'
    });
    if (result.canceled || !result.filePath) return { saved: false };
    fs.writeFileSync(result.filePath, String(content || ''), 'utf8');
    return { saved: true, path: result.filePath };
  });

  ipcMain.handle('artifact:open', async (_e, { content, extension } = {}) => {
    const ext = String(extension || 'html').replace(/[^a-z0-9]/gi, '').slice(0, 10) || 'html';
    const dir = path.join(app.getPath('temp'), 'adam-artifacts');
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, `artifact-${Date.now()}.${ext}`);
    fs.writeFileSync(filePath, String(content || ''), 'utf8');
    const error = await shell.openPath(filePath);
    if (error) throw new Error(error);
    return filePath;
  });

  ipcMain.handle('debug:getRecent', () => JSON.parse(JSON.stringify(payloadDebug)));

  ipcMain.handle('payload:status', () => {
    let attached = false;
    try {
      attached = !!(mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.debugger.isAttached());
    } catch {}
    return { attached, enabled: payloadFetchEnabled };
  });
}

function cleanUserAgent() {
  const ua = session.defaultSession.getUserAgent().replace(/\sElectron\/\S+/g, '');
  session.defaultSession.setUserAgent(ua);
}

async function injectRenderer(win) {
  try {
    let host = '';
    try {
      host = new URL(win.webContents.getURL()).hostname;
    } catch {}
    const isGemini = host === 'gemini.google.com' || host.endsWith('.gemini.google.com') || host === 'share.gemini.google';
    if (!isGemini) return;
    const css = fs.readFileSync(path.join(__dirname, '../renderer/styles.css'), 'utf8');
    const script = fs.readFileSync(path.join(__dirname, '../renderer/injected.js'), 'utf8');
    await win.webContents.executeJavaScript(`window.__ADAM_BASE_CSS = ${JSON.stringify(css)};`);
    await win.webContents.executeJavaScript(script);
  } catch (err) {
    console.error('[ADAM] failed to inject renderer:', err);
  }
}

function attachPayloadInterceptor(win) {
  const wc = win.webContents;
  payloadFetchEnabled = false;
  try {
    wc.debugger.attach('1.3');
    appendPayloadLog({ time: new Date().toISOString(), event: 'debugger-attached' });
  } catch (err) {
    appendPayloadLog({ time: new Date().toISOString(), event: 'debugger-attach-failed', error: err.message });
    console.warn('[ADAM] debugger attach failed; payload injection unavailable:', err.message);
    return;
  }

  const send = (method, params = {}) => wc.debugger.sendCommand(method, params);
  const continueOriginal = (requestId) =>
    send('Fetch.continueRequest', { requestId }).catch((err) => {
      appendPayloadLog({ time: new Date().toISOString(), event: 'continue-failed', requestId, error: err.message });
    });

  wc.debugger
    .sendCommand('Fetch.enable', {
      patterns: [
        { urlPattern: '*StreamGenerate*', requestStage: 'Request' },
        { urlPattern: '*processSession*', requestStage: 'Request' },
        { urlPattern: '*executeGraphqlStream*', requestStage: 'Request' }
      ]
    })
    .then(() => {
      payloadFetchEnabled = true;
      appendPayloadLog({ time: new Date().toISOString(), event: 'fetch-enabled' });
    })
    .catch((err) => {
      payloadFetchEnabled = false;
      appendPayloadLog({ time: new Date().toISOString(), event: 'fetch-enable-failed', error: err.message });
      console.warn('[ADAM] Fetch.enable failed:', err.message);
    });

  wc.debugger.on('message', async (_event, method, params) => {
    if (method !== 'Fetch.requestPaused') return;
    const { requestId, request } = params || {};
    try {
      if (!request) {
        await continueOriginal(requestId);
        return;
      }
      const url = String(request.url || '');
      const original = typeof request.postData === 'string' ? request.postData : '';
      let result;
      if (url.includes('processSession') && request.method === 'POST') {
        result = geminiPayload.mutateProcessSessionBody(
          original,
          store.get(),
          memory.getEntries(),
          promptTurnCounter,
          activeConversationKey,
          injectedConversations
        );
        if (!result.promptFound) {
          await continueOriginal(requestId);
          return;
        }
        promptTurnCounter++;
        if (result.changed && activeConversationKey) injectedConversations.add(activeConversationKey);
      } else if (url.includes('executeGraphqlStream') && request.method === 'POST') {
        result = geminiPayload.mutateExecuteGraphqlStreamBody(
          original,
          store.get(),
          memory.getEntries(),
          promptTurnCounter,
          activeConversationKey,
          injectedConversations
        );
        if (!result.promptFound) {
          await continueOriginal(requestId);
          return;
        }
        promptTurnCounter++;
        if (result.changed && activeConversationKey) injectedConversations.add(activeConversationKey);
      } else if (url.includes('StreamGenerate')) {
        result = geminiPayload.mutateGeminiBody(original, store.get(), memory.getEntries());
      } else {
        await continueOriginal(requestId);
        return;
      }
      pushPayloadDebug({
        url: request.url,
        changed: result.changed,
        reason: result.reason,
        preview: result.preview || '',
        bodyLen: original.length,
        rawSnippet: result.changed ? '' : original.slice(0, 500)
      });
      if (!result.changed) {
        await continueOriginal(requestId);
      } else {
        // CDP expects continueRequest.postData base64-encoded over JSON.
        const postDataB64 = Buffer.from(result.body, 'utf8').toString('base64');
        await send('Fetch.continueRequest', { requestId, postData: postDataB64 });
      }
    } catch (err) {
      appendPayloadLog({ time: new Date().toISOString(), event: 'intercept-error', error: err.message });
      console.warn('[ADAM] payload intercept error:', err.message);
      await continueOriginal(requestId);
    }
  });

  wc.debugger.on('detach', (_event, reason) => {
    payloadFetchEnabled = false;
    appendPayloadLog({ time: new Date().toISOString(), event: 'debugger-detached', reason });
    console.warn('[ADAM] debugger detached:', reason);
  });
}

function createWindow() {
  cleanUserAgent();

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    title: 'ADAM_GEMINI',
    backgroundColor: '#131314',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true
    }
  });

  attachPayloadInterceptor(mainWindow);
  mainWindow.loadURL('https://gemini.google.com/app');

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://accounts.google.com') || url.startsWith('https://gemini.google.com')) {
      return { action: 'allow' };
    }
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) promptTurnCounter = 0;
  });

  mainWindow.webContents.on('did-finish-load', () => {
    injectRenderer(mainWindow);
  });

  mainWindow.webContents.on('preload-error', (_event, preloadPath, error) => {
    console.error('[ADAM] preload error', preloadPath, error);
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  mainWindow.on('closed', () => {
    try {
      if (mainWindow && mainWindow.webContents.debugger.isAttached()) {
        mainWindow.webContents.debugger.detach();
      }
    } catch {}
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
