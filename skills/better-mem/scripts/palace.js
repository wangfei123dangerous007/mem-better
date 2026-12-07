#!/usr/bin/env node

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const HOME = process.env.BETTER_MEM_HOME
  ? path.resolve(process.env.BETTER_MEM_HOME)
  : path.join(os.homedir(), '.better-mem');
const PALACE_PATH = path.join(HOME, 'palace.json');
const LOCK_PATH = path.join(HOME, 'palace.lock');
const LOCK_TIMEOUT_MS = 5000;
const LOCK_STALE_MS = 10000;

function nowISO() {
  return new Date().toISOString();
}

function emptyPalace() {
  return {
    version: 1,
    created: nowISO(),
    updated: nowISO(),
    wings: {},
    fragments: [],
    strict: {
      forbiddenCommands: [
        {
          id: 'no-rf-root',
          pattern: 'rm\\s+-rf\\s+/',
          description: '禁止递归删除根目录',
          severity: 'critical',
        },
        {
          id: 'no-format-drive',
          pattern: 'format\\s+[A-Za-z]:',
          description: '禁止格式化盘符',
          severity: 'critical',
        },
      ],
      rules: ['执行删除操作前必须确认路径'],
    },
  };
}

function ensureHome() {
  if (!fs.existsSync(HOME)) fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
}

function readPalace() {
  if (!fs.existsSync(PALACE_PATH)) return { palace: emptyPalace(), existed: false };
  const raw = fs.readFileSync(PALACE_PATH, 'utf-8');
  let palace;
  try {
    palace = JSON.parse(raw);
  } catch (err) {
    const backup = `${PALACE_PATH}.corrupt-${Date.now()}`;
    try { fs.copyFileSync(PALACE_PATH, backup); } catch (_) {  }
    process.stderr.write(`[better-mem] palace.json 解析失败，已备份到 ${backup}\n`);
    return { palace: emptyPalace(), existed: false };
  }

  if (!palace.wings || typeof palace.wings !== 'object') palace.wings = {};
  if (!Array.isArray(palace.fragments)) palace.fragments = [];
  if (!palace.strict) palace.strict = emptyPalace().strict;
  return { palace, existed: true };
}

function writePalace(palace) {
  ensureHome();
  palace.updated = nowISO();
  const tmp = `${PALACE_PATH}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(palace, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmp, PALACE_PATH);
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function withLock(fn) {
  ensureHome();
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  let fd = null;

  for (;;) {
    try {
      fd = fs.openSync(LOCK_PATH, 'wx', 0o600);
      fs.writeSync(fd, String(process.pid));
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      try {
        if (Date.now() - fs.statSync(LOCK_PATH).mtimeMs > LOCK_STALE_MS) {
          fs.unlinkSync(LOCK_PATH);
          continue;
        }
      } catch (_) {
        continue;
      }
      if (Date.now() > deadline) {
        process.stderr.write('[better-mem] 获取锁超时，继续执行（可能丢失一次并发写入）\n');
        break;
      }
      sleepSync(20);
    }
  }

  try {
    return fn();
  } finally {

    if (fd !== null) {
      try { fs.closeSync(fd); } catch (_) {  }
      try { fs.unlinkSync(LOCK_PATH); } catch (_) {  }
    }
  }
}

let idCounter = 0;

function genId(prefix) {

  idCounter = (idCounter + 1) % 1296;
  const ts = Date.now().toString(36);
  const rnd = Math.floor(Math.random() * 1296).toString(36).padStart(2, '0');
  return `${prefix}_${ts}${rnd}${idCounter.toString(36).padStart(2, '0')}`;
}

function findWing(palace, key) {
  if (!key) return null;
  if (palace.wings[key]) return palace.wings[key];
  const lower = String(key).toLowerCase();
  return Object.values(palace.wings).find((w) => w.name.toLowerCase() === lower) || null;
}

function findRoom(wing, key) {
  if (!wing || !key) return null;
  if (wing.rooms[key]) return wing.rooms[key];
  const lower = String(key).toLowerCase();
  return Object.values(wing.rooms).find((r) => r.name.toLowerCase() === lower) || null;
}

const SEPARATORS = /[-_/.]/g;

function views(text) {
  const lower = String(text || '').toLowerCase();
  const flat = lower.replace(SEPARATORS, '');
  return flat === lower ? [lower] : [lower, flat];
}

function tokenize(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const parts = q.split(/\s+/).filter(Boolean);
  if (!parts.includes(q)) parts.push(q);
  const expanded = [];
  for (const part of parts) {
    expanded.push(part);
    const flat = part.replace(SEPARATORS, '');
    if (flat && flat !== part) expanded.push(flat);
  }
  return Array.from(new Set(expanded));
}

function scoreText(haystack, tokens) {
  const haystackViews = views(haystack);
  let score = 0;
  for (const token of tokens) {
    if (token && haystackViews.some((view) => view.includes(token))) score += 2;
  }
  return score;
}

function renderWing(wing) {
  const rooms = Object.values(wing.rooms || {});
  const header = `Wing「${wing.name}」(${wing.id})${wing.description ? ` — ${wing.description}` : ''}`;
  if (!rooms.length) return `${header} — 尚无 room`;
  return [header, ...rooms.map((r) => `  Room ${r.name} (${r.drawers.length} 抽屉)`)].join('\n');
}

function buildWakeupContext(palace, maxFragments = 8) {
  const wings = Object.values(palace.wings || {});
  const fragments = (palace.fragments || [])
    .slice()
    .sort((a, b) => (b.weight || 0) - (a.weight || 0))
    .slice(0, maxFragments);

  const out = [
    '[BETTER-MEM] 长期记忆索引。',
    '用 `node <skill>/scripts/palace.js` 管理：drawer-search 找内容，drawer-add 存内容。',
  ];

  if (!wings.length) {
    out.push('', '还没有 wing。');
  } else {
    out.push('', `Wings (${wings.length}):`);
    for (const wing of wings) {
      const rooms = Object.values(wing.rooms || {}).map((r) => `${r.name}(${r.drawers.length})`);
      out.push(`- ${wing.name}: ${rooms.length ? rooms.join(', ') : '无 room'}`);
    }
  }

  if (fragments.length) {
    out.push('', '最近碎片:');
    for (const f of fragments) {
      out.push(`- ${f.content.length > 100 ? `${f.content.slice(0, 100)}…` : f.content}`);
    }
  }

  const rules = (palace.strict && palace.strict.rules) || [];
  const forbidden = (palace.strict && palace.strict.forbiddenCommands) || [];
  if (rules.length || forbidden.length) {
    out.push('', '严谨事项:');
    for (const rule of rules) out.push(`- ${rule}`);
    for (const cmd of forbidden) out.push(`- 禁区 ${cmd.description} (\`${cmd.pattern}\`)`);
  }

  out.push('[/BETTER-MEM]');
  return out.join('\n');
}

function ok(data) {
  return { success: true, data };
}

function fail(message) {
  return { success: false, error: message };
}

function collectDrawers(palace) {
  const rows = [];
  for (const wing of Object.values(palace.wings)) {
    for (const room of Object.values(wing.rooms)) {
      for (const drawer of room.drawers) rows.push({ wing, room, drawer });
    }
  }
  return rows;
}

const COMMANDS = {};

COMMANDS.init = (palace) => {
  ensureHome();
  if (fs.existsSync(PALACE_PATH)) return ok({ path: PALACE_PATH, created: false });
  writePalace(palace);
  return ok({ path: PALACE_PATH, created: true });
};

COMMANDS['wing-create'] = (palace, args) => {
  if (!args.name) return fail('用法: wing-create --name <名称> [--description <描述>]');
  if (findWing(palace, args.name)) return fail(`已存在同名 wing: ${args.name}`);
  const wing = {
    id: genId('wing'),
    name: String(args.name),
    description: args.description ? String(args.description) : '',
    created: nowISO(),
    rooms: {},
  };
  palace.wings[wing.id] = wing;
  return ok({ wing: { id: wing.id, name: wing.name } });
};

COMMANDS['wing-list'] = (palace) => {
  const wings = Object.values(palace.wings).map((w) => ({
    id: w.id,
    name: w.name,
    description: w.description,
    rooms: Object.keys(w.rooms).length,
    drawers: Object.values(w.rooms).reduce((n, r) => n + r.drawers.length, 0),
  }));
  return ok({ count: wings.length, wings });
};

COMMANDS['wing-delete'] = (palace, args) => {
  const wing = findWing(palace, args.wing);
  if (!wing) return fail(`找不到 wing: ${args.wing}`);
  const drawers = Object.values(wing.rooms).reduce((n, r) => n + r.drawers.length, 0);
  if (drawers > 0 && !args.force) {
    return fail(`wing 内还有 ${drawers} 个抽屉，确认后加 --force`);
  }
  delete palace.wings[wing.id];
  return ok({ deleted: wing.id, name: wing.name });
};

COMMANDS['room-create'] = (palace, args) => {
  const wing = findWing(palace, args.wing);
  if (!wing) return fail(`找不到 wing: ${args.wing}`);
  if (!args.name) {
    return fail('用法: room-create --wing <wing> --name <房间名> [--description <描述>]');
  }
  if (findRoom(wing, args.name)) return fail(`该 wing 内已存在同名 room: ${args.name}`);
  const room = {
    id: genId('room'),
    name: String(args.name),
    description: args.description ? String(args.description) : '',
    created: nowISO(),
    drawers: [],
  };
  wing.rooms[room.id] = room;
  return ok({ room: { id: room.id, name: room.name, wing: wing.name } });
};

COMMANDS['room-list'] = (palace, args) => {
  const wing = findWing(palace, args.wing);
  if (!wing) return fail(`找不到 wing: ${args.wing}`);
  const rooms = Object.values(wing.rooms).map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    drawers: r.drawers.length,
  }));
  return ok({ wing: wing.name, count: rooms.length, rooms });
};

COMMANDS['drawer-add'] = (palace, args) => {
  const wing = findWing(palace, args.wing);
  if (!wing) return fail(`找不到 wing: ${args.wing}`);
  const room = findRoom(wing, args.room);
  if (!room) return fail(`找不到 room: ${args.room}`);
  const content = String(args.content || '').trim();
  if (!content) {
    return fail('用法: drawer-add --wing <wing> --room <room> --content <内容> [--tags a,b] [--type note]');
  }
  const drawer = {
    id: genId('drw'),
    content,
    type: args.type ? String(args.type) : 'note',
    tags: args.tags
      ? String(args.tags).split(',').map((s) => s.trim()).filter(Boolean)
      : [],
    weight: Number.isFinite(args.weight) ? args.weight : 0.5,
    revision: 1,
    created: nowISO(),
    updated: nowISO(),
    access_count: 0,
    last_recalled: null,
  };
  room.drawers.push(drawer);
  return ok({ drawer: { id: drawer.id, wing: wing.name, room: room.name } });
};

COMMANDS['drawer-search'] = (palace, args) => {
  const tokens = tokenize(args.query);
  if (!tokens.length) return fail('用法: drawer-search --query <关键词> [--wing <wing>] [--limit N]');
  let rows = collectDrawers(palace);
  if (args.wing) {
    const wing = findWing(palace, args.wing);
    if (!wing) return fail(`找不到 wing: ${args.wing}`);
    rows = rows.filter((r) => r.wing.id === wing.id);
  }
  const hits = rows
    .map((row) => {
      const body = String(row.drawer.content || '').toLowerCase();
      const tags = (row.drawer.tags || []).join(' ').toLowerCase();
      return { ...row, score: scoreText(body, tokens) + scoreText(tags, tokens) * 1.5 };
    })
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Number.isFinite(args.limit) ? args.limit : 10);

  return ok({
    query: args.query,
    count: hits.length,
    results: hits.map((h) => ({
      wing: h.wing.name,
      room: h.room.name,
      drawer: h.drawer.id,
      score: h.score,
      content: h.drawer.content,
      tags: h.drawer.tags,
    })),
  });
};

COMMANDS['drawer-list'] = (palace, args) => {
  const wing = findWing(palace, args.wing);
  if (!wing) return fail(`找不到 wing: ${args.wing}`);
  const room = findRoom(wing, args.room);
  if (!room) return fail(`找不到 room: ${args.room}`);
  return ok({
    wing: wing.name,
    room: room.name,
    count: room.drawers.length,
    drawers: room.drawers.map((d) => ({
      id: d.id,
      type: d.type,
      tags: d.tags,
      weight: d.weight,
      preview: d.content.length > 80 ? `${d.content.slice(0, 80)}…` : d.content,
    })),
  });
};

COMMANDS['drawer-get'] = (palace, args) => {
  if (!args.id) return fail('用法: drawer-get --id <drawer_id>');
  const row = collectDrawers(palace).find((r) => r.drawer.id === args.id);
  if (!row) return fail(`找不到抽屉: ${args.id}`);
  return ok({ wing: row.wing.name, room: row.room.name, ...row.drawer });
};

COMMANDS['drawer-delete'] = (palace, args) => {
  if (!args.id) return fail('用法: drawer-delete --id <drawer_id>');
  for (const wing of Object.values(palace.wings)) {
    for (const room of Object.values(wing.rooms)) {
      const idx = room.drawers.findIndex((d) => d.id === args.id);
      if (idx !== -1) {
        const [deleted] = room.drawers.splice(idx, 1);
        return ok({ deleted: deleted.id, wing: wing.name, room: room.name });
      }
    }
  }
  return fail(`找不到抽屉: ${args.id}`);
};

COMMANDS['fragment-add'] = (palace, args) => {
  const content = String(args.content || '').trim();
  if (!content) return fail('用法: fragment-add --content <内容> [--category <分类>] [--weight 0..1]');
  const fragment = {
    id: genId('frag'),
    content,
    category: args.category ? String(args.category) : '',
    associations: args.associations
      ? String(args.associations).split(',').map((s) => s.trim()).filter(Boolean)
      : [],
    weight: Number.isFinite(args.weight) ? args.weight : 0.5,
    layer: args.layer ? String(args.layer) : 'surface',
    created: nowISO(),
  };
  palace.fragments.push(fragment);
  return ok({ fragment: { id: fragment.id } });
};

COMMANDS['fragment-search'] = (palace, args) => {
  const tokens = tokenize(args.query);
  if (!tokens.length) return fail('用法: fragment-search --query <关键词> [--limit N]');
  const hits = (palace.fragments || [])
    .map((fragment) => {
      const hay = `${fragment.content} ${(fragment.associations || []).join(' ')} ${fragment.category}`;
      return { fragment, score: scoreText(hay.toLowerCase(), tokens) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Number.isFinite(args.limit) ? args.limit : 10);
  return ok({ query: args.query, count: hits.length, results: hits.map((x) => x.fragment) });
};

COMMANDS['fragment-delete'] = (palace, args) => {
  if (!args.id) return fail('用法: fragment-delete --id <frag_id>');
  const idx = palace.fragments.findIndex((f) => f.id === args.id);
  if (idx === -1) return fail(`找不到碎片: ${args.id}`);
  const [deleted] = palace.fragments.splice(idx, 1);
  return ok({ deleted: deleted.id });
};

COMMANDS.wakeup = (palace) => ok({ context: buildWakeupContext(palace) });

COMMANDS.export = (palace) => ok({ palace });

COMMANDS.stats = (palace) => {
  const wings = Object.values(palace.wings);
  return ok({
    path: PALACE_PATH,
    exists: fs.existsSync(PALACE_PATH),
    wings: wings.length,
    rooms: wings.reduce((n, w) => n + Object.keys(w.rooms).length, 0),
    drawers: wings.reduce(
      (n, w) => n + Object.values(w.rooms).reduce((m, r) => m + r.drawers.length, 0),
      0
    ),
    fragments: (palace.fragments || []).length,
  });
};

COMMANDS.view = (palace) => {
  const lines = [];
  const wings = Object.values(palace.wings);
  if (!wings.length) lines.push('宫殿为空。');
  for (const wing of wings) lines.push(renderWing(wing));
  if ((palace.fragments || []).length) {
    lines.push('', `碎片 ${palace.fragments.length} 条`);
  }
  return ok({ rendered: lines.join('\n'), path: PALACE_PATH });
};

const MEMORY_KEYWORD_PATTERNS = [
  /记住/,
  /\bremember\b/i,
  /save\s+this/i,
  /别忘/,
  /不要忘/,
  /一直用/,
  /总是用/,
  /偏好/,
  /以后都/,
];

const NUDGE = [
  '[BETTER-MEM] 检测到“记住”类措辞。',
  '如果这条信息值得跨会话保留，用 Bash 调用：',
  '  node <skill>/scripts/palace.js fragment-add --content "<一句话>" --category <分类>',
  '或归档进宫殿：',
  '  node <skill>/scripts/palace.js drawer-add --wing <wing> --room <room> --content "<内容>"',
  '不值得记就直接忽略。',
].join('\n');

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf-8');
  } catch (_) {
    return '';
  }
}

function runHook(args) {
  const event = String(args.event || '');
  const raw = readStdin();
  let payload = {};
  if (raw.trim()) {
    try { payload = JSON.parse(raw); } catch (_) { payload = {}; }
  }

  const { palace } = readPalace();

  if (event === 'SessionStart') {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: buildWakeupContext(palace),
      },
    }));
    return;
  }

  if (event === 'UserPromptSubmit') {
    const prompt = String(payload.prompt || '');
    if (!MEMORY_KEYWORD_PATTERNS.some((re) => re.test(prompt))) return;
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: NUDGE,
      },
    }));
  }
}

const READ_ONLY = new Set([
  'view', 'stats', 'export', 'wakeup',
  'wing-list', 'room-list', 'drawer-list', 'drawer-get',
  'drawer-search', 'fragment-search',
]);

function parseArgs(argv) {
  const args = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      positional.push(token);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  for (const numeric of ['limit', 'weight']) {
    if (args[numeric] !== undefined) args[numeric] = Number(args[numeric]);
  }
  return { args, positional };
}

function main() {
  const [command, ...rest] = process.argv.slice(2);

  if (!command || command === 'help' || command === '-h' || command === '--help') {
    process.stdout.write(`${JSON.stringify(ok({
      usage: 'node palace.js <command> [--key value ...]',
      commands: Object.keys(COMMANDS).sort(),
      hook: 'node palace.js hook --event <SessionStart|UserPromptSubmit>   (reads stdin JSON)',
    }), null, 2)}\n`);
    return 0;
  }

  if (command === 'hook') {
    try {
      runHook(parseArgs(rest).args);
    } catch (err) {
      process.stderr.write(`[better-mem] hook 失败: ${err.message}\n`);
    }
    return 0;
  }

  const handler = COMMANDS[command];
  if (!handler) {
    process.stdout.write(`${JSON.stringify(fail(`未知命令: ${command}`), null, 2)}\n`);
    return 1;
  }

  try {
    if (READ_ONLY.has(command)) {
      const { palace } = readPalace();
      const result = handler(palace, parseArgs(rest).args);
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return result.success ? 0 : 1;
    }

    const result = withLock(() => {
      const { palace } = readPalace();
      const out = handler(palace, parseArgs(rest).args);
      if (out.success) writePalace(palace);
      return out;
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return result.success ? 0 : 1;
  } catch (err) {
    process.stdout.write(`${JSON.stringify(fail(err.message))}\n`);
    return 1;
  }
}

process.exitCode = main();
