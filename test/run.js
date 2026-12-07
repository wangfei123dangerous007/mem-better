#!/usr/bin/env node

'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const PALACE = path.join(__dirname, '..', 'skills', 'better-mem', 'scripts', 'palace.js');
let passed = 0;
let failed = 0;

function freshHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'better-mem-test-'));
  return dir;
}

function run(home, args, { stdin } = {}) {
  const result = spawnSync(process.execPath, [PALACE, ...args], {
    env: { ...process.env, BETTER_MEM_HOME: home },
    input: stdin === undefined ? '' : stdin,
    encoding: 'utf-8',
  });
  let json = null;
  if (result.stdout && result.stdout.trim()) {
    json = JSON.parse(result.stdout);
  }
  return { code: result.status, json, stderr: result.stderr, raw: result.stdout };
}

function test(name, fn) {
  try {
    fn();
    passed += 1;
    process.stdout.write(`  ok   ${name}\n`);
  } catch (err) {
    failed += 1;
    process.stdout.write(`  FAIL ${name}\n       ${err.message}\n`);
  }
}

process.stdout.write('structure\n');

test('init creates palace.json', () => {
  const home = freshHome();
  const { json } = run(home, ['init']);
  assert.strictEqual(json.success, true);
  assert.strictEqual(json.data.created, true);
  assert.ok(fs.existsSync(path.join(home, 'palace.json')));
});

test('init is idempotent', () => {
  const home = freshHome();
  run(home, ['init']);
  const { json } = run(home, ['init']);
  assert.strictEqual(json.data.created, false);
});

test('wing-create then wing-list', () => {
  const home = freshHome();
  run(home, ['wing-create', '--name', '棉花']);
  const { json } = run(home, ['wing-list']);
  assert.strictEqual(json.data.count, 1);
  assert.strictEqual(json.data.wings[0].name, '棉花');
});

test('duplicate wing name is rejected', () => {
  const home = freshHome();
  run(home, ['wing-create', '--name', '棉花']);
  const { json, code } = run(home, ['wing-create', '--name', '棉花']);
  assert.strictEqual(json.success, false);
  assert.strictEqual(code, 1);
});

test('room-create then room-list', () => {
  const home = freshHome();
  run(home, ['wing-create', '--name', '棉花']);
  run(home, ['room-create', '--wing', '棉花', '--name', 'materials']);
  const { json } = run(home, ['room-list', '--wing', '棉花']);
  assert.strictEqual(json.data.rooms[0].name, 'materials');
});

test('room in a missing wing fails', () => {
  const home = freshHome();
  const { json } = run(home, ['room-create', '--wing', '不存在', '--name', 'x']);
  assert.strictEqual(json.success, false);
});

test('non-empty wing requires --force to delete', () => {
  const home = freshHome();
  run(home, ['wing-create', '--name', '棉花']);
  run(home, ['room-create', '--wing', '棉花', '--name', 'materials']);
  run(home, ['drawer-add', '--wing', '棉花', '--room', 'materials', '--content', '一条资料']);
  const refused = run(home, ['wing-delete', '--wing', '棉花']);
  assert.strictEqual(refused.json.success, false);
  const forced = run(home, ['wing-delete', '--wing', '棉花', '--force']);
  assert.strictEqual(forced.json.success, true);
});

process.stdout.write('drawers\n');

test('drawer-add stores content and tags', () => {
  const home = freshHome();
  run(home, ['wing-create', '--name', 'W']);
  run(home, ['room-create', '--wing', 'W', '--name', 'R']);
  const { json } = run(home, [
    'drawer-add', '--wing', 'W', '--room', 'R',
    '--content', 'ZY_pop 358份材料', '--tags', '材料,样本', '--weight', '0.8',
  ]);
  assert.strictEqual(json.success, true);
  const detail = run(home, ['drawer-get', '--id', json.data.drawer.id]);
  assert.strictEqual(detail.json.data.tags.length, 2);
  assert.strictEqual(detail.json.data.weight, 0.8);
});

test('drawer-search matches a CJK substring', () => {
  const home = freshHome();
  run(home, ['wing-create', '--name', 'W']);
  run(home, ['room-create', '--wing', 'W', '--name', 'R']);
  run(home, ['drawer-add', '--wing', 'W', '--room', 'R', '--content', 'A1/D1 亚基因组']);
  const { json } = run(home, ['drawer-search', '--query', '亚基']);
  assert.strictEqual(json.data.count, 1);
});

test('drawer-search is case-insensitive', () => {
  const home = freshHome();
  run(home, ['wing-create', '--name', 'W']);
  run(home, ['room-create', '--wing', 'W', '--name', 'R']);
  run(home, ['drawer-add', '--wing', 'W', '--room', 'R', '--content', 'RNA-seq at /data/raw']);
  const { json } = run(home, ['drawer-search', '--query', 'RNASEQ']);
  assert.strictEqual(json.data.count, 1);
});

test('drawer-search ranks tag hits above body hits', () => {
  const home = freshHome();
  run(home, ['wing-create', '--name', 'W']);
  run(home, ['room-create', '--wing', 'W', '--name', 'R']);
  run(home, ['drawer-add', '--wing', 'W', '--room', 'R', '--content', '体内容里提到高温']);
  run(home, ['drawer-add', '--wing', 'W', '--room', 'R', '--content', '另一条', '--tags', '高温']);
  const { json } = run(home, ['drawer-search', '--query', '高温']);
  assert.strictEqual(json.data.count, 2);
  assert.ok(json.data.results[0].score > json.data.results[1].score);
});

test('drawer-search misses cleanly', () => {
  const home = freshHome();
  run(home, ['wing-create', '--name', 'W']);
  run(home, ['room-create', '--wing', 'W', '--name', 'R']);
  const { json } = run(home, ['drawer-search', '--query', 'nothing-here']);
  assert.strictEqual(json.data.count, 0);
  assert.deepStrictEqual(json.data.results, []);
});

test('drawer-delete removes it', () => {
  const home = freshHome();
  run(home, ['wing-create', '--name', 'W']);
  run(home, ['room-create', '--wing', 'W', '--name', 'R']);
  const added = run(home, ['drawer-add', '--wing', 'W', '--room', 'R', '--content', 'x']);
  const del = run(home, ['drawer-delete', '--id', added.json.data.drawer.id]);
  assert.strictEqual(del.json.success, true);
  const list = run(home, ['drawer-list', '--wing', 'W', '--room', 'R']);
  assert.strictEqual(list.json.data.count, 0);
});

process.stdout.write('fragments\n');

test('fragment-add and fragment-search round-trip', () => {
  const home = freshHome();
  run(home, ['fragment-add', '--content', 'DREB2A 在高温下上调', '--category', 'research']);
  const { json } = run(home, ['fragment-search', '--query', 'DREB2A']);
  assert.strictEqual(json.data.count, 1);
});

test('fragment-search matches associations', () => {
  const home = freshHome();
  run(home, ['fragment-add', '--content', '某条碎片', '--associations', 'heat,thermo']);
  const { json } = run(home, ['fragment-search', '--query', 'thermo']);
  assert.strictEqual(json.data.count, 1);
});

process.stdout.write('hooks\n');

test('SessionStart emits hookSpecificOutput', () => {
  const home = freshHome();
  run(home, ['wing-create', '--name', 'W']);
  const { json, code } = run(home, ['hook', '--event', 'SessionStart'], { stdin: '{"source":"startup"}' });
  assert.strictEqual(code, 0);
  assert.strictEqual(json.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.ok(json.hookSpecificOutput.additionalContext.includes('BETTER-MEM'));
  assert.ok(json.hookSpecificOutput.additionalContext.includes('W'));
});

test('UserPromptSubmit nudges on a remember keyword', () => {
  const home = freshHome();
  const { json } = run(home, ['hook', '--event', 'UserPromptSubmit'], { stdin: '{"prompt":"记住这个路径"}' });
  assert.ok(json.hookSpecificOutput.additionalContext.includes('BETTER-MEM'));
});

test('UserPromptSubmit stays silent otherwise', () => {
  const home = freshHome();
  const { raw, code } = run(home, ['hook', '--event', 'UserPromptSubmit'], { stdin: '{"prompt":"今天天气不错"}' });
  assert.strictEqual(code, 0);
  assert.strictEqual(raw.trim(), '');
});

test('unknown hook event exits 0 and prints nothing', () => {
  const home = freshHome();
  const { raw, code } = run(home, ['hook', '--event', 'NotAnEvent'], { stdin: '{}' });
  assert.strictEqual(code, 0);
  assert.strictEqual(raw.trim(), '');
});

test('hook survives malformed stdin', () => {
  const home = freshHome();
  const { code } = run(home, ['hook', '--event', 'SessionStart'], { stdin: '{not json' });
  assert.strictEqual(code, 0);
});

test('hook survives a corrupt palace.json', () => {
  const home = freshHome();
  fs.writeFileSync(path.join(home, 'palace.json'), '{{{ utterly broken');
  const { code, raw } = run(home, ['hook', '--event', 'SessionStart'], { stdin: '{}' });
  assert.strictEqual(code, 0);
  assert.ok(raw.includes('BETTER-MEM'));
});

test('corrupt palace is backed up before replacement', () => {
  const home = freshHome();
  fs.writeFileSync(path.join(home, 'palace.json'), 'broken');
  run(home, ['stats']);
  const backups = fs.readdirSync(home).filter((f) => f.includes('.corrupt-'));
  assert.strictEqual(backups.length, 1);
});

process.stdout.write('robustness\n');

test('unknown command exits 1 with an error payload', () => {
  const home = freshHome();
  const { json, code } = run(home, ['nonsense']);
  assert.strictEqual(code, 1);
  assert.strictEqual(json.success, false);
});

test('concurrent writers lose no updates', () => {
  const home = freshHome();
  run(home, ['wing-create', '--name', 'W']);
  run(home, ['room-create', '--wing', 'W', '--name', 'R']);
  const N = 20;
  for (let i = 0; i < N; i += 1) {
    execFileSync(process.execPath, [PALACE, 'wing-list'], {
      env: { ...process.env, BETTER_MEM_HOME: home },
    });
  }
  const workers = [];
  for (let i = 0; i < N; i += 1) {
    workers.push(spawnSync(process.execPath, [PALACE, 'fragment-add', '--content', `c${i}`], {
      env: { ...process.env, BETTER_MEM_HOME: home },
      encoding: 'utf-8',
    }));
  }
  const { json } = run(home, ['stats']);
  assert.strictEqual(json.data.fragments, N);
  assert.ok(workers.every((w) => w.status === 0));
});

test('no lock or temp files are left behind', () => {
  const home = freshHome();
  run(home, ['wing-create', '--name', 'W']);
  const leftovers = fs.readdirSync(home).filter((f) => f.includes('.tmp-') || f.endsWith('.lock'));
  assert.deepStrictEqual(leftovers, []);
});

test('stats counts across the whole palace', () => {
  const home = freshHome();
  run(home, ['wing-create', '--name', 'W1']);
  run(home, ['room-create', '--wing', 'W1', '--name', 'R1']);
  run(home, ['drawer-add', '--wing', 'W1', '--room', 'R1', '--content', 'a']);
  run(home, ['fragment-add', '--content', 'b']);
  const { json } = run(home, ['stats']);
  assert.deepStrictEqual(
    { wings: json.data.wings, rooms: json.data.rooms, drawers: json.data.drawers, fragments: json.data.fragments },
    { wings: 1, rooms: 1, drawers: 1, fragments: 1 }
  );
});

process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
