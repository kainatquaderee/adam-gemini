const fs = require('fs/promises');
const path = require('path');
const { exec } = require('child_process');

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.cache', '.next', '.venv', 'venv', '__pycache__']);
const MAX_READ_CHARS = 120000;
const MAX_SEARCH_RESULTS = 120;
const MAX_SEARCH_FILE_SIZE = 512 * 1024;

function requireRoot(root) {
  if (!root) throw new Error('No workspace folder selected.');
  return path.resolve(root);
}

function resolveInside(root, rel) {
  const base = requireRoot(root);
  const target = path.resolve(base, rel || '.');
  const relative = path.relative(base, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Path escapes workspace: ${rel}`);
  }
  return target;
}

async function listDir(root, rel = '.', depth = 2) {
  const base = requireRoot(root);
  const start = resolveInside(base, rel);
  const maxDepth = Math.max(1, Math.min(Number(depth) || 2, 6));
  const lines = [];
  const maxEntries = 500;

  async function walk(dir, level) {
    if (level > maxDepth || lines.length >= maxEntries) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (err) {
      lines.push(`${path.relative(base, dir) || '.'}/ [error: ${err.code || err.message}]`);
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (lines.length >= maxEntries) break;
      const full = path.join(dir, ent.name);
      const relPath = path.relative(base, full) || '.';
      if (ent.isDirectory()) {
        lines.push(`${relPath}/`);
        if (!SKIP_DIRS.has(ent.name) && level < maxDepth) {
          await walk(full, level + 1);
        }
      } else {
        let size = 0;
        try {
          size = (await fs.stat(full)).size;
        } catch {}
        lines.push(`${relPath} (${size}b)`);
      }
    }
  }

  await walk(start, 1);
  let out = lines.join('\n');
  if (lines.length >= maxEntries) out += '\n... [truncated]';
  return out || '(empty directory)';
}

async function readFile(root, rel) {
  const base = requireRoot(root);
  const file = resolveInside(base, rel);
  const stat = await fs.stat(file);
  if (stat.isDirectory()) throw new Error(`${rel} is a directory. Use list_dir instead.`);
  if (stat.size > 2 * 1024 * 1024) throw new Error(`File too large (${stat.size} bytes).`);
  const buf = await fs.readFile(file);
  if (buf.includes(0)) throw new Error(`${rel} looks like a binary file.`);
  let text = buf.toString('utf8');
  if (text.length > MAX_READ_CHARS) {
    text = text.slice(0, MAX_READ_CHARS) + `\n... [truncated at ${MAX_READ_CHARS} chars]`;
  }
  return text;
}

async function writeFile(root, rel, content) {
  const base = requireRoot(root);
  const file = resolveInside(base, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const data = typeof content === 'string' ? content : String(content ?? '');
  await fs.writeFile(file, data, 'utf8');
  return `Wrote ${Buffer.byteLength(data, 'utf8')} bytes to ${path.relative(base, file)}`;
}

async function editFile(root, rel, edit) {
  const base = requireRoot(root);
  const file = resolveInside(base, rel);
  let spec = edit;
  if (typeof spec === 'string') {
    try {
      spec = JSON.parse(spec);
    } catch {
      throw new Error('edit_file body must be JSON: {"old":"...","new":"...","replaceAll":false}');
    }
  }
  if (!spec || typeof spec !== 'object') throw new Error('edit_file requires an edit object.');
  const oldText = String(spec.old ?? '');
  const newText = String(spec.new ?? '');
  if (!oldText) throw new Error('edit_file "old" text is empty.');
  const stat = await fs.stat(file);
  if (stat.isDirectory()) throw new Error(`${rel} is a directory.`);
  if (stat.size > 2 * 1024 * 1024) throw new Error(`File too large (${stat.size} bytes).`);
  const content = await fs.readFile(file, 'utf8');
  const occurrences = content.split(oldText).length - 1;
  if (!occurrences) throw new Error('edit_file "old" text was not found.');
  if (occurrences > 1 && !spec.replaceAll) {
    throw new Error(`edit_file "old" text matches ${occurrences} times; add "replaceAll": true or use more context.`);
  }
  const updated = spec.replaceAll ? content.split(oldText).join(newText) : content.replace(oldText, newText);
  await fs.writeFile(file, updated, 'utf8');
  return `Edited ${path.relative(base, file)} (${occurrences} replacement${occurrences === 1 ? '' : 's'}, ${Buffer.byteLength(updated, 'utf8')} bytes)`;
}

async function searchFiles(root, query, rel = '.') {
  const base = requireRoot(root);
  if (!query || !String(query).trim()) throw new Error('Search query is empty.');
  const needle = String(query).toLowerCase();
  const start = resolveInside(base, rel);
  const results = [];
  let scanned = 0;

  async function walk(dir) {
    if (results.length >= MAX_SEARCH_RESULTS) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (results.length >= MAX_SEARCH_RESULTS) break;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(ent.name)) await walk(full);
        continue;
      }
      if (!ent.isFile()) continue;
      scanned++;
      if (scanned > 5000) return;
      let stat;
      try {
        stat = await fs.stat(full);
      } catch {
        continue;
      }
      if (stat.size > MAX_SEARCH_FILE_SIZE) continue;
      let buf;
      try {
        buf = await fs.readFile(full);
      } catch {
        continue;
      }
      if (buf.includes(0)) continue;
      const lines = buf.toString('utf8').split(/\r?\n/);
      const relPath = path.relative(base, full);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(needle)) {
          results.push(`${relPath}:${i + 1}: ${lines[i].trim().slice(0, 240)}`);
          if (results.length >= MAX_SEARCH_RESULTS) break;
        }
      }
    }
  }

  await walk(start);
  if (!results.length) return `No matches for "${query}".`;
  let out = results.join('\n');
  if (results.length >= MAX_SEARCH_RESULTS) out += '\n... [truncated]';
  return out;
}

function runCommand(root, command, allowCommands) {
  if (!allowCommands) throw new Error('Shell commands are disabled. Enable them in ADAM settings first.');
  const base = requireRoot(root);
  if (!command || !String(command).trim()) throw new Error('Command is empty.');
  return new Promise((resolve) => {
    exec(String(command), { cwd: base, timeout: 30000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      const parts = [];
      if (stdout) parts.push(stdout.trimEnd());
      if (stderr) parts.push(`[stderr]\n${stderr.trimEnd()}`);
      if (err) parts.push(`[exit ${err.code ?? 'error'}]${err.killed ? ' (timed out)' : ''}`);
      resolve(parts.join('\n').slice(0, 60000) || '(no output)');
    });
  });
}

const EXT_BY_LANGUAGE = {
  js: 'js', javascript: 'js', jsx: 'jsx', ts: 'ts', typescript: 'ts', tsx: 'tsx',
  py: 'py', python: 'py', sh: 'sh', bash: 'sh', shell: 'sh', zsh: 'sh',
  html: 'html', css: 'css', scss: 'scss', json: 'json', md: 'md', markdown: 'md',
  yaml: 'yaml', yml: 'yml', xml: 'xml', sql: 'sql', c: 'c', h: 'h', cpp: 'cpp',
  'c++': 'cpp', cs: 'cs', java: 'java', go: 'go', rs: 'rs', rust: 'rs',
  rb: 'rb', ruby: 'rb', php: 'php', swift: 'swift', kt: 'kt', kotlin: 'kt',
  toml: 'toml', ini: 'ini', txt: 'txt', text: 'txt', plaintext: 'txt'
};

async function saveSnippet(root, language, content) {
  const base = requireRoot(root);
  const ext = EXT_BY_LANGUAGE[String(language || '').toLowerCase()] || 'txt';
  let index = 1;
  let name = `snippet-${index}.${ext}`;
  while (true) {
    try {
      await fs.access(path.join(base, name));
      index++;
      name = `snippet-${index}.${ext}`;
    } catch {
      break;
    }
  }
  await fs.writeFile(path.join(base, name), String(content ?? ''), 'utf8');
  return name;
}

module.exports = {
  resolveInside,
  listDir,
  readFile,
  writeFile,
  editFile,
  searchFiles,
  runCommand,
  saveSnippet
};
