#!/usr/bin/env node

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const MARKER = 'better-mem';
const SCRIPT = path.join(__dirname, '..', 'skills', 'better-mem', 'scripts', 'palace.js');

function settingsPath() {
  return process.env.CLAUDE_SETTINGS || path.join(os.homedir(), '.claude', 'settings.json');
}

function readSettings(file) {
  if (!fs.existsSync(file)) return {};
  const raw = fs.readFileSync(file, 'utf-8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function isOurs(group) {
  const hooks = (group && group.hooks) || [];
  return hooks.some((h) => typeof h.command === 'string' && h.command.includes(MARKER));
}

const OUR_GROUPS = [
  {
    matcher: '^(startup|resume|clear|compact)$',
    hooks: [
      {
        type: 'command',
        command: `node "${SCRIPT}" hook --event SessionStart`,
        timeout: 15,
      },
    ],
  },
  {
    matcher: '',
    hooks: [
      {
        type: 'command',
        command: `node "${SCRIPT}" hook --event UserPromptSubmit`,
        timeout: 10,
      },
    ],
  },
];

function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const remove = argv.includes('--remove');
  const file = settingsPath();

  let settings;
  try {
    settings = readSettings(file);
  } catch (err) {
    process.stderr.write(`拒绝：${file} 不是合法 JSON（${err.message}）。先修好它。\n`);
    return 1;
  }

  settings.hooks = settings.hooks || {};
  settings.hooks.SessionStart = (settings.hooks.SessionStart || []).filter((g) => !isOurs(g));
  settings.hooks.UserPromptSubmit = (settings.hooks.UserPromptSubmit || []).filter((g) => !isOurs(g));

  if (!remove) {
    settings.hooks.SessionStart.push(OUR_GROUPS[0]);
    settings.hooks.UserPromptSubmit.push(OUR_GROUPS[1]);
  }

  if (!settings.hooks.SessionStart.length) delete settings.hooks.SessionStart;
  if (!settings.hooks.UserPromptSubmit.length) delete settings.hooks.UserPromptSubmit;

  const rendered = `${JSON.stringify(settings, null, 2)}\n`;
  if (dryRun) {
    process.stdout.write(rendered);
    return 0;
  }

  const tmp = `${file}.tmp-${process.pid}`;
  let mode = 0o600;
  try { mode = fs.statSync(file).mode & 0o777; } catch (_) {  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, rendered, { encoding: 'utf-8', mode });
  fs.renameSync(tmp, file);

  process.stdout.write(`${remove ? '已移除' : '已写入'} ${file}\n`);
  process.stdout.write(`脚本: ${SCRIPT}\n`);
  return 0;
}

process.exitCode = main();
