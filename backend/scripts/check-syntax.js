'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const skipDirs = new Set(['node_modules', 'uploads', '.git', 'dist', 'build', 'coverage']);

function collectJsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectJsFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const files = collectJsFiles(root).sort();
let failures = 0;

for (const file of files) {
  const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (res.status !== 0) {
    failures++;
    console.error(`SYNTAX ERROR: ${path.relative(root, file)}\n${res.stderr}`);
  }
}

console.log(`Syntax checked ${files.length} JS file(s). Failures: ${failures}`);
if (failures > 0) process.exit(1);
