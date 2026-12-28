const { BrowserWindow } = require('electron');
const fs = require('fs');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(fn, timeoutMs, intervalMs = 500) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await fn();
      if (last) return last;
    } catch {}
    await sleep(intervalMs);
  }
  return last;
}

async function generateGeminiImage({ outPath, prompt, timeoutMs = 150000 }) {
  const ext = (outPath.match(/\.[a-z0-9]+$/i) || [''])[0].toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  win.webContents.setAudioMuted(true);
  try {
    await win.loadURL('https://gemini.google.com/app');
    const ready = await waitFor(
      () =>
        win.webContents.executeJavaScript(
          `!!document.querySelector('rich-textarea .ql-editor') && !!document.querySelector('input-area-v2')`
        ),
      45000
    );
    if (!ready) throw new Error('Gemini web UI did not load for image generation.');

    const sendText = /^(generate|create|draw|make|render|design|illustrate|paint|sketch)\b/i.test(prompt.trim())
      ? prompt.trim()
      : `Generate an image: ${prompt.trim()}`;

    await win.webContents.executeJavaScript(`(() => {
      const el = document.querySelector('rich-textarea .ql-editor');
      if (!el) return false;
      el.focus();
      return true;
    })()`);
    await sleep(250);
    await win.webContents.insertText(sendText);
    await sleep(400);
    win.webContents.focus();
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });

    let imageInfo = null;
    let errorText = '';
    let errorStreak = 0;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await sleep(1000);
      const state = await win.webContents.executeJavaScript(`(() => {
        const ms = [...document.querySelectorAll('model-response')];
        const last = ms[ms.length - 1];
        if (!last) return { has: false };
        const img = last.querySelector('img.image, img[alt*="AI generated"], img[src^="blob:"], img[src^="data:image"]');
        const text = (last.innerText || '').trim();
        return {
          has: true,
          hasImg: !!img,
          complete: !!(img && img.complete && img.naturalWidth > 0),
          width: img ? img.naturalWidth : 0,
          height: img ? img.naturalHeight : 0,
          text: text.slice(-500)
        };
      })()`);
      if (state && state.complete) {
        imageInfo = state;
        break;
      }
      if (state && state.has && state.text && /having a hard time|limit resets|can't create|can't help with that|cannot generate|can't generate|unable to generate|failed to generate/i.test(state.text)) {
        errorStreak++;
        errorText = state.text;
        if (errorStreak >= 3) break;
      } else {
        errorStreak = 0;
      }
    }
    if (!imageInfo) {
      if (errorText) throw new Error(`Gemini image generation failed: ${errorText.split('\n').slice(-2).join(' ').trim()}`);
      throw new Error('Gemini did not return an image in time.');
    }

    const data = await win.webContents.executeJavaScript(`(() => {
      const ms = [...document.querySelectorAll('model-response')];
      const last = ms[ms.length - 1];
      const img = last.querySelector('img.image, img[alt*="AI generated"], img[src^="blob:"], img[src^="data:image"]');
      if (!img || !img.complete || !img.naturalWidth) return null;
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      return {
        dataUrl: c.toDataURL(${JSON.stringify(mime)}, 0.95),
        width: img.naturalWidth,
        height: img.naturalHeight
      };
    })()`);
    if (!data || !data.dataUrl) throw new Error('Could not read the generated Gemini image.');
    const match = /^data:image\/[a-z0-9+.-]+;base64,(.*)$/is.exec(data.dataUrl);
    if (!match) throw new Error('Gemini returned an invalid image payload.');
    fs.writeFileSync(outPath, Buffer.from(match[1], 'base64'));
    return { width: data.width, height: data.height, bytes: fs.statSync(outPath).size };
  } finally {
    try {
      win.destroy();
    } catch {}
  }
}

module.exports = { generateGeminiImage };
