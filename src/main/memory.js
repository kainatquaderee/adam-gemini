const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const MAX_ENTRIES = 100;
const MAX_KEY_CHARS = 120;
const MAX_VALUE_CHARS = 4000;

let cache = null;

function memoryPath() {
  return path.join(app.getPath('userData'), 'adam-memory.json');
}

function load() {
  if (cache) return cache;
  try {
    const parsed = JSON.parse(fs.readFileSync(memoryPath(), 'utf8'));
    cache = Array.isArray(parsed) ? parsed : [];
  } catch {
    cache = [];
  }
  return cache;
}

function persist() {
  try {
    fs.mkdirSync(path.dirname(memoryPath()), { recursive: true });
    fs.writeFileSync(memoryPath(), JSON.stringify(cache, null, 2), 'utf8');
  } catch (err) {
    console.error('[ADAM] failed to persist memory', err);
  }
}

function getEntries() {
  return JSON.parse(JSON.stringify(load()));
}

function setEntry({ key, value, importance } = {}) {
  const cleanKey = String(key || '').trim().slice(0, MAX_KEY_CHARS);
  const cleanValue = String(value || '').trim().slice(0, MAX_VALUE_CHARS);
  if (!cleanKey) throw new Error('memory_write requires a key attribute.');
  if (!cleanValue) throw new Error('memory_write content is empty.');
  const cleanImportance = importance === 'always' ? 'always' : 'called';
  const list = load();
  const idx = list.findIndex((e) => e.key === cleanKey);
  const entry = { key: cleanKey, value: cleanValue, importance: cleanImportance, updatedAt: Date.now() };
  if (idx >= 0) list[idx] = entry;
  else list.push(entry);
  if (list.length > MAX_ENTRIES) list.splice(0, list.length - MAX_ENTRIES);
  persist();
  return getEntries();
}

function deleteEntry(key) {
  const cleanKey = String(key || '').trim();
  const list = load();
  const idx = list.findIndex((e) => e.key === cleanKey);
  if (idx >= 0) {
    list.splice(idx, 1);
    persist();
  }
  return getEntries();
}

function clear() {
  cache = [];
  persist();
  return [];
}

module.exports = { getEntries, setEntry, deleteEntry, clear };
