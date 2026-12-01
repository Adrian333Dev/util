#!/usr/bin/env node
'use strict';
/**
 * util claude tokens: how many tokens of Claude Code's context a text takes.
 *
 *   util claude tokens CLAUDE.md               one file
 *   util claude tokens docs/spec/*.md src/a.ts several, then their total
 *   cat notes.md | util claude tokens          stdin, read as markdown
 *   util claude tokens --code < main.ts        stdin, read as code
 *
 * An estimate from bytes, at the ratio measured on Opus 5.5 transcripts
 * (2026-11-30, `flow-v2/.flow/research/transcripts/2026-11-30-since-install/scripts/token-ratio.py`):
 * markdown and prose about 2.8 bytes a token, code about 2.4 (Read's line numbers
 * make both a little denser). The old rules of thumb are wrong here: 4 bytes a token
 * undercounts markdown by about 40%. Each line prints `tokens  bytes  path`.
 */

const fs = require('fs');
const path = require('path');

const ME = 'util claude tokens';
const PROSE = 2.8;
const CODE = 2.4;
const CODE_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.json', '.jsonl', '.sh',
  '.css', '.html', '.yml', '.yaml', '.toml', '.rs', '.go', '.java', '.c', '.h', '.cpp', '.sql']);

const argv = process.argv.slice(2);
require('../../lib/command').helpOrRun(__filename, argv);

let asCode = false;
const files = [];
for (const arg of argv) {
  if (arg === '--code') asCode = true;
  else if (arg.startsWith('-')) { process.stderr.write(`${ME}: unknown flag ${arg}\n`); process.exit(1); }
  else files.push(arg);
}

const ratio = (file) => (asCode || CODE_EXT.has(path.extname(file).toLowerCase()) ? CODE : PROSE);
const fmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

if (!files.length) {
  const bytes = fs.readFileSync(0).length;
  process.stdout.write(`${fmt(Math.ceil(bytes / (asCode ? CODE : PROSE)))}  ${bytes} bytes\n`);
  process.exit(0);
}
let total = 0;
for (const f of files) {
  let bytes;
  try { bytes = fs.statSync(f).isFile() ? fs.statSync(f).size : null; } catch { bytes = null; }
  if (bytes === null) { process.stderr.write(`${ME}: not a file: ${f}\n`); process.exitCode = 1; continue; }
  const t = Math.ceil(bytes / ratio(f));
  total += t;
  process.stdout.write(`${fmt(t).padStart(7)}  ${String(bytes).padStart(8)}  ${f}\n`);
}
if (files.length > 1) process.stdout.write(`${fmt(total).padStart(7)}  total\n`);
