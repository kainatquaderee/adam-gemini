const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const workspace = require('../src/main/workspace');

async function withTemp(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'adam-ws-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('editFile replaces a unique match and preserves the rest', async () => {
  await withTemp(async (dir) => {
    await fs.writeFile(path.join(dir, 'a.txt'), 'alpha\nbeta\ngamma\n', 'utf8');
    const msg = await workspace.editFile(dir, 'a.txt', { old: 'beta', new: 'BETA' });
    assert.match(msg, /1 replacement/);
    assert.equal(await fs.readFile(path.join(dir, 'a.txt'), 'utf8'), 'alpha\nBETA\ngamma\n');
  });
});

test('editFile rejects ambiguous matches unless replaceAll is set', async () => {
  await withTemp(async (dir) => {
    await fs.writeFile(path.join(dir, 'a.txt'), 'x x x', 'utf8');
    await assert.rejects(() => workspace.editFile(dir, 'a.txt', { old: 'x', new: 'y' }), /matches 3 times/);
    await workspace.editFile(dir, 'a.txt', { old: 'x', new: 'y', replaceAll: true });
    assert.equal(await fs.readFile(path.join(dir, 'a.txt'), 'utf8'), 'y y y');
  });
});

test('editFile accepts JSON string payload and rejects missing old text', async () => {
  await withTemp(async (dir) => {
    await fs.writeFile(path.join(dir, 'a.txt'), 'hello world', 'utf8');
    await workspace.editFile(dir, 'a.txt', JSON.stringify({ old: 'world', new: 'there' }));
    assert.equal(await fs.readFile(path.join(dir, 'a.txt'), 'utf8'), 'hello there');
    await assert.rejects(() => workspace.editFile(dir, 'a.txt', { old: 'nope', new: 'x' }), /not found/);
  });
});

test('resolveInside blocks path traversal', () => {
  assert.throws(() => workspace.resolveInside('/tmp/ws', '../etc/passwd'), /escapes workspace/);
  assert.equal(workspace.resolveInside('/tmp/ws', 'src/a.js'), '/tmp/ws/src/a.js');
});
