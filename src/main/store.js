const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const DEFAULT_SYSTEM_PROMPT = `You are ADAM, an enhanced AI assistant running inside ADAM_GEMINI (an unofficial desktop wrapper for Gemini).

Be direct, accurate, and practical. Prefer concrete answers and working code over filler.`;

const DEFAULT_SETTINGS = {
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  systemPromptEnabled: true,
  injectionFrequency: 'always',
  injectionInterval: 3,
  responseStyle: 'normal',
  customStyle: '',
  planMode: false,
  toolTags: true,
  codeBlockSave: true,
  artifactsEnabled: true,
  projects: [],
  activeProjectId: '',
  promptLibrary: [],
  skills: [],
  researchMode: false,
  temporaryChat: false,
  ui: {
    wideChat: true,
    hidePromos: true,
    compact: false,
    customScroll: true,
    drawerTheme: 'dark',
    warmLook: true,
    autoArtifacts: false
  },
  customCssEnabled: true,
  customCss: '',
  workspace: {
    path: '',
    autoContinue: true,
    allowCommands: false,
    maxAutoSteps: 8
  }
};

function isPlainObject(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

function deepMerge(base, patch) {
  const out = { ...base };
  if (!isPlainObject(patch)) return out;
  for (const key of Object.keys(patch)) {
    const val = patch[key];
    if (isPlainObject(val) && isPlainObject(out[key])) {
      out[key] = deepMerge(out[key], val);
    } else if (val !== undefined) {
      out[key] = val;
    }
  }
  return out;
}

let cache = null;

function settingsPath() {
  return path.join(app.getPath('userData'), 'adam-settings.json');
}

function load() {
  if (cache) return cache;
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
  } catch {
    saved = {};
  }
  cache = deepMerge(DEFAULT_SETTINGS, saved);
  return cache;
}

function persist() {
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(cache, null, 2), 'utf8');
  } catch (err) {
    console.error('[ADAM] failed to persist settings', err);
  }
}

function get() {
  return JSON.parse(JSON.stringify(load()));
}

function set(patch) {
  cache = deepMerge(load(), patch);
  persist();
  return get();
}

function resetPrompt() {
  return set({ systemPrompt: DEFAULT_SYSTEM_PROMPT });
}

module.exports = {
  DEFAULT_SYSTEM_PROMPT,
  DEFAULT_SETTINGS,
  get,
  set,
  resetPrompt
};
