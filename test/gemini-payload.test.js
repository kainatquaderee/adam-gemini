const test = require('node:test');
const assert = require('node:assert/strict');
const payload = require('../src/main/gemini-payload');

function makeInner(prompt, turns = 0) {
  const inner = new Array(99).fill(null);
  inner[0] = [prompt, 0, null, null, null, null, 0];
  inner[1] = ['en'];
  inner[17] = [[turns]];
  inner[30] = [4, 16, 19];
  return inner;
}

function makeBody(inner) {
  const fReq = JSON.stringify([null, JSON.stringify(inner)]);
  return `f.req=${encodeURIComponent(fReq)}&at=TOKEN&`;
}

function decodeBody(body) {
  const m = /(?:^|&)f\.req=([^&]*)/.exec(body);
  const fReq = JSON.parse(decodeURIComponent(m[1].replace(/\+/g, ' ')));
  return JSON.parse(fReq[1]);
}

const baseSettings = {
  systemPromptEnabled: true,
  systemPrompt: 'You are ADAM.',
  injectionFrequency: 'always',
  toolTags: true,
  planMode: false,
  workspace: { path: '/tmp/ws', allowCommands: false }
};

test('injects into inner[0][0] and preserves other slots', () => {
  const inner = makeInner('hello world');
  const res = payload.mutateGeminiBody(makeBody(inner), baseSettings, []);
  assert.equal(res.changed, true);
  const out = decodeBody(res.body);
  assert.ok(out[0][0].startsWith('<ADAM>'));
  assert.ok(out[0][0].includes('hello world'));
  assert.deepEqual(out[1], ['en']);
  assert.deepEqual(out[17], [[0]]);
  assert.deepEqual(out[30], [4, 16, 19]);
  assert.ok(res.body.includes('at=TOKEN&'));
});

test('replaces an older injected block instead of duplicating it', () => {
  const inner = makeInner('<ADAM>\nold\n</ADAM>\n\nhello');
  const res = payload.mutateGeminiBody(makeBody(inner), baseSettings, []);
  assert.equal(res.changed, true);
  const out = decodeBody(res.body)[0][0];
  assert.ok(out.includes('hello'));
  assert.ok(!out.includes('\nold\n'));
  assert.equal((out.match(/<ADAM>/g) || []).length, 1);
});

test('first frequency injects turn 0 and skips later turns', () => {
  const settings = { ...baseSettings, injectionFrequency: 'first' };
  const first = payload.mutateGeminiBody(makeBody(makeInner('hi', 0)), settings, []);
  assert.equal(first.changed, true);
  const later = payload.mutateGeminiBody(makeBody(makeInner('hi', 2)), settings, []);
  assert.equal(later.changed, false);
});

test('interval frequency injects every Nth turn', () => {
  const settings = { ...baseSettings, injectionFrequency: 'interval', injectionInterval: 3 };
  assert.equal(payload.mutateGeminiBody(makeBody(makeInner('hi', 0)), settings, []).changed, true);
  assert.equal(payload.mutateGeminiBody(makeBody(makeInner('hi', 1)), settings, []).changed, false);
  assert.equal(payload.mutateGeminiBody(makeBody(makeInner('hi', 3)), settings, []).changed, true);
});

test('disabled prompt leaves body unchanged', () => {
  const body = makeBody(makeInner('hi'));
  const res = payload.mutateGeminiBody(body, { ...baseSettings, systemPromptEnabled: false }, []);
  assert.equal(res.changed, false);
  assert.equal(res.body, body);
});

test('always memory entries are included', () => {
  const res = payload.mutateGeminiBody(makeBody(makeInner('hi')), baseSettings, [
    { key: 'name', value: 'Adam', importance: 'always' },
    { key: 'temp', value: 'skip', importance: 'called' }
  ]);
  const prompt = decodeBody(res.body)[0][0];
  assert.ok(prompt.includes('name: Adam'));
  assert.ok(!prompt.includes('temp: skip'));
});

test('malformed body is returned unchanged', () => {
  const bad = 'f.req=%ZZ&at=x&';
  const res = payload.mutateGeminiBody(bad, baseSettings, []);
  assert.equal(res.changed, false);
  assert.equal(res.body, bad);
});

function pbVarint(n) {
  const out = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return Buffer.from(out);
}

function pbField(field, payload) {
  return Buffer.concat([pbVarint((field << 3) | 2), pbVarint(payload.length), payload]);
}

function makeProcessSessionBody(prompt, ofs = 1) {
  const promptField = pbField(1, Buffer.from(prompt, 'utf8'));
  const field9 = pbField(9, promptField);
  const outer2 = pbField(2, Buffer.concat([Buffer.from([0x08, 0x01]), field9]));
  return `count=1&ofs=${ofs}&req0___data__=${encodeURIComponent(outer2.toString('base64'))}`;
}

function decodeProcessSessionPrompt(body) {
  const m = /(?:^|&)req0___data__=([^&]*)/.exec(body);
  const decoded = Buffer.from(decodeURIComponent(m[1]), 'base64');
  const outer = payload.parseProtoFields(decoded);
  const f2 = outer.find((f) => f.field === 2 && f.wire === 2);
  const outerSub = payload.parseProtoFields(f2.value);
  const f9 = outerSub.find((f) => f.field === 9 && f.wire === 2);
  const sub = payload.parseProtoFields(f9.value);
  const f1 = sub.find((f) => f.field === 1 && f.wire === 2);
  return f1.value.toString('utf8');
}

test('processSession: injects system block into protobuf prompt message', () => {
  const body = makeProcessSessionBody('hay adam');
  const res = payload.mutateProcessSessionBody(body, baseSettings, [], 0);
  assert.equal(res.promptFound, true);
  assert.equal(res.changed, true);
  assert.ok(res.body.startsWith('count=1&ofs=1&req0___data__='));
  const prompt = decodeProcessSessionPrompt(res.body);
  assert.ok(prompt.startsWith('<ADAM>'));
  assert.ok(prompt.endsWith('\n\nhay adam'));
});

test('processSession: skips state-only ofs=0 request without prompt', () => {
  const stateOnly = `count=1&ofs=0&req0___data__=${encodeURIComponent(Buffer.from([0x0a, 0x02, 0x08, 0x01]).toString('base64'))}`;
  const res = payload.mutateProcessSessionBody(stateOnly, baseSettings, [], 0);
  assert.equal(res.promptFound, false);
  assert.equal(res.changed, false);
  assert.equal(res.body, stateOnly);
});

test('processSession: replaces an older injected prompt block', () => {
  const body = makeProcessSessionBody('<ADAM>\nold\n</ADAM>\n\nhai');
  const res = payload.mutateProcessSessionBody(body, baseSettings, [], 0);
  assert.equal(res.promptFound, true);
  assert.equal(res.changed, true);
  const out = decodeProcessSessionPrompt(res.body);
  assert.ok(out.endsWith('hai'));
  assert.ok(!out.includes('\nold\n'));
  assert.equal((out.match(/<ADAM>/g) || []).length, 1);
});

test('processSession: frequency uses provided turn counter', () => {
  const firstSettings = { ...baseSettings, injectionFrequency: 'first' };
  assert.equal(payload.mutateProcessSessionBody(makeProcessSessionBody('a'), firstSettings, [], 0).changed, true);
  assert.equal(payload.mutateProcessSessionBody(makeProcessSessionBody('a'), firstSettings, [], 1).changed, false);

  const intervalSettings = { ...baseSettings, injectionFrequency: 'interval', injectionInterval: 3 };
  assert.equal(payload.mutateProcessSessionBody(makeProcessSessionBody('a'), intervalSettings, [], 1).changed, false);
  assert.equal(payload.mutateProcessSessionBody(makeProcessSessionBody('a'), intervalSettings, [], 3).changed, true);
});

function makeExecuteGraphqlBody(prompt) {
  const req0 = {
    sessionRequest: {
      initialRequest: {
        sessionStart: { bard: { requestTemplate: { query: { text: prompt, isZeroStatePrompt: false } } } }
      }
    }
  };
  const req1 = {
    start: {
      variablesJson: JSON.stringify({
        input: { request: { query: { text: prompt, isZeroStatePrompt: false } } }
      })
    }
  };
  return (
    `count=2&ofs=0&req0___data__=${encodeURIComponent(JSON.stringify(req0))}` +
    `&req1___data__=${encodeURIComponent(JSON.stringify(req1))}&`
  );
}

test('executeGraphqlStream: injects into both sessionRequest and GraphQL variables query', () => {
  const res = payload.mutateExecuteGraphqlStreamBody(makeExecuteGraphqlBody('hai'), baseSettings, [], 0);
  assert.equal(res.promptFound, true);
  assert.equal(res.changed, true);
  const fields = payload.decodeFormBody(res.body);
  const req0 = JSON.parse(fields.find((f) => f.name === 'req0___data__').value);
  const req1 = JSON.parse(fields.find((f) => f.name === 'req1___data__').value);
  const q0 = req0.sessionRequest.initialRequest.sessionStart.bard.requestTemplate.query.text;
  const q1 = JSON.parse(req1.start.variablesJson).input.request.query.text;
  for (const prompt of [q0, q1]) {
    assert.ok(prompt.startsWith('<ADAM>'));
    assert.ok(prompt.endsWith('\n\nhai'));
  }
});

test('processSession: first frequency injects once per conversation key', () => {
  const settings = { ...baseSettings, injectionFrequency: 'first' };
  const injected = new Set();
  const first = payload.mutateProcessSessionBody(makeProcessSessionBody('a'), settings, [], 9, 'id:abc', injected);
  assert.equal(first.changed, true);
  injected.add('id:abc');
  const sameConv = payload.mutateProcessSessionBody(makeProcessSessionBody('b'), settings, [], 10, 'id:abc', injected);
  assert.equal(sameConv.changed, false);
  assert.match(sameConv.reason, /already injected/);
  const otherConv = payload.mutateProcessSessionBody(makeProcessSessionBody('c'), settings, [], 11, 'id:def', injected);
  assert.equal(otherConv.changed, true);
});

test('Hidden_Core_systemprompt is editable, defaults when absent, and separates extra prompt', () => {
  const defaults = payload.buildInjectionBlock({ ...baseSettings, systemPrompt: '' }, []);
  assert.ok(defaults.includes(payload.DEFAULT_CORE_SYSTEM_PROMPT));
  const custom = payload.buildInjectionBlock(
    { ...baseSettings, coreSystemPrompt: 'CORE-CUSTOM', systemPrompt: 'EXTRA-CUSTOM' },
    []
  );
  assert.ok(custom.includes('CORE-CUSTOM'));
  assert.ok(custom.includes('EXTRA-CUSTOM'));
  assert.ok(!custom.includes('enhanced AI assistant running inside ADAM_GEMINI'));
  const same = payload.buildInjectionBlock(
    { ...baseSettings, coreSystemPrompt: 'SAME', systemPrompt: 'SAME' },
    []
  );
  assert.equal(same.split('SAME').length - 1, 1);
});

test('tool instructions can be overridden while default generation remains available', () => {
  const generated = payload.buildToolDocs(baseSettings);
  assert.ok(generated.includes('<ADAM:list_dir'));
  const custom = payload.buildInjectionBlock(
    { ...baseSettings, toolInstructions: 'CUSTOM TOOLS ONLY' },
    []
  );
  assert.ok(custom.includes('CUSTOM TOOLS ONLY'));
  assert.ok(!custom.includes('<ADAM:list_dir'));
  const auto = payload.buildInjectionBlock({ ...baseSettings, toolInstructions: '' }, []);
  assert.ok(auto.includes(payload.buildToolDocs(baseSettings)));
});

test('tool prompt frames tags as a real working tool protocol', () => {
  const res = payload.mutateGeminiBody(makeBody(makeInner('hi')), baseSettings, []);
  const prompt = decodeBody(res.body)[0][0];
  assert.ok(prompt.includes('real, working tool protocol'));
  assert.ok(prompt.includes('You DO have live workspace access'));
  assert.ok(prompt.includes('Never say "I don\'t have a file-reading tool"'));
  assert.ok(prompt.includes('If any earlier assistant message in this conversation claimed you have no tools'));
});

test('plan mode tool docs exclude write/run tools', () => {
  const res = payload.mutateGeminiBody(makeBody(makeInner('hi')), { ...baseSettings, planMode: true }, []);
  const prompt = decodeBody(res.body)[0][0];
  assert.ok(prompt.includes('Plan mode is ON'));
  assert.ok(prompt.includes('list_dir'));
  assert.ok(!prompt.includes('write_file'));
  assert.ok(!prompt.includes('run_command'));
});

test('response style instructions are injected', () => {
  const settings = { ...baseSettings, responseStyle: 'concise' };
  const out = decodeBody(payload.mutateGeminiBody(makeBody(makeInner('hi')), settings, []).body);
  assert.match(out[0][0], /## Response style/);
  assert.match(out[0][0], /concise/i);
});

test('custom style is injected verbatim and empty custom style skipped', () => {
  const settings = { ...baseSettings, responseStyle: 'custom', customStyle: 'Talk like a pirate.' };
  const out = decodeBody(payload.mutateGeminiBody(makeBody(makeInner('hi')), settings, []).body);
  assert.match(out[0][0], /Talk like a pirate\./);
  const empty = { ...baseSettings, responseStyle: 'custom', customStyle: '   ' };
  const out2 = decodeBody(payload.mutateGeminiBody(makeBody(makeInner('hi')), empty, []).body);
  assert.doesNotMatch(out2[0][0], /## Response style/);
});

test('active project instructions and knowledge are injected', () => {
  const settings = {
    ...baseSettings,
    activeProjectId: 'p1',
    projects: [
      {
        id: 'p1',
        name: 'Client Site',
        instructions: 'Always answer with TypeScript examples.',
        knowledge: [{ name: 'spec.md', content: 'API lives at /v2/widgets.' }]
      },
      { id: 'p2', name: 'Other', instructions: 'IGNORE THIS PROJECT', knowledge: [] }
    ]
  };
  const out = decodeBody(payload.mutateGeminiBody(makeBody(makeInner('hi')), settings, []).body);
  const text = out[0][0];
  assert.match(text, /## Active Project: Client Site/);
  assert.match(text, /Always answer with TypeScript examples\./);
  assert.match(text, /#### spec\.md/);
  assert.match(text, /\/v2\/widgets/);
  assert.doesNotMatch(text, /IGNORE THIS PROJECT/);
});

test('project knowledge is capped and no section without active project', () => {
  const big = 'x'.repeat(20000);
  const settings = {
    ...baseSettings,
    activeProjectId: 'p1',
    projects: [{ id: 'p1', name: 'Big', instructions: '', knowledge: [{ name: 'big.txt', content: big }] }]
  };
  const out = decodeBody(payload.mutateGeminiBody(makeBody(makeInner('hi')), settings, []).body);
  assert.ok(out[0][0].length <= 16200);
  assert.doesNotMatch(out[0][0], new RegExp('x'.repeat(2501)));
  const noProject = { ...baseSettings, projects: [{ id: 'p1', name: 'Big', instructions: 'secret' }], activeProjectId: '' };
  const out2 = decodeBody(payload.mutateGeminiBody(makeBody(makeInner('hi')), noProject, []).body);
  assert.doesNotMatch(out2[0][0], /Active Project/);
});

test('reference memories are included with reference tag', () => {
  const res = payload.mutateGeminiBody(makeBody(makeInner('hi')), baseSettings, [
    { key: 'editor', value: 'Neovim', importance: 'called' }
  ]);
  const out = decodeBody(res.body);
  assert.match(out[0][0], /editor \(reference\): Neovim/);
});

test('enabled skills are injected and disabled skills are skipped', () => {
  const settings = {
    ...baseSettings,
    skills: [
      { id: 'a', name: 'Code reviewer', instructions: 'Rank bugs by severity.', enabled: true },
      { id: 'b', name: 'Disabled skill', instructions: 'Should not appear.', enabled: false }
    ]
  };
  const out = decodeBody(payload.mutateGeminiBody(makeBody(makeInner('hi')), settings, []).body)[0][0];
  assert.match(out, /## Active skills/);
  assert.match(out, /### Skill: Code reviewer/);
  assert.match(out, /Rank bugs by severity\./);
  assert.doesNotMatch(out, /Should not appear/);
});

test('research mode adds research instructions', () => {
  const settings = { ...baseSettings, researchMode: true };
  const out = decodeBody(payload.mutateGeminiBody(makeBody(makeInner('hi')), settings, []).body)[0][0];
  assert.match(out, /## Research mode/);
  assert.match(out, /Sources/);
});

test('temporary chat skips stored memory entries', () => {
  const memories = [{ key: 'user_name', value: 'Alex', importance: 'always' }];
  const normal = decodeBody(payload.mutateGeminiBody(makeBody(makeInner('hi')), baseSettings, memories).body)[0][0];
  assert.match(normal, /Persistent memory/);
  const temp = { ...baseSettings, temporaryChat: true };
  const hidden = decodeBody(payload.mutateGeminiBody(makeBody(makeInner('hi')), temp, memories).body)[0][0];
  assert.doesNotMatch(hidden, /Persistent memory/);
  assert.doesNotMatch(hidden, /user_name/);
});
