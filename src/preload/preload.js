const { contextBridge, ipcRenderer } = require('electron');

// Main-world scripts cannot see the isolated preload context directly, so relay
// requests over window.postMessage. Only same-window messages are accepted.
window.addEventListener('message', async (event) => {
  if (event.source !== window) return;
  const msg = event.data;
  if (!msg || msg.__adam !== true || msg.type !== 'req') return;

  try {
    const result = await ipcRenderer.invoke(msg.channel, msg.payload);
    window.postMessage({ __adam: true, type: 'res', id: msg.id, ok: true, result }, '*');
  } catch (err) {
    window.postMessage(
      { __adam: true, type: 'res', id: msg.id, ok: false, error: err && err.message ? err.message : String(err) },
      '*'
    );
  }
});

contextBridge.exposeInMainWorld('adamPreload', {
  ping: () => 'ok'
});
