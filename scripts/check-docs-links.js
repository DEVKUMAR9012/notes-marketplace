'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'build', 'dist', 'uploads', '.claude', '.cursor', '.vibecheck', 'workflows']);

function collectMarkdown(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectMarkdown(full, out);
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) out.push(full);
  }
  return out;
}

const files = collectMarkdown(ROOT).sort();
const broken = [];
const linkRe = /!?\[[^\]]*\]\(([^)]+)\)/g;

for (const file of files) {
  const relFile = path.relative(ROOT, file).replace(/\\/g, '/');
  // Strip fenced code blocks before scanning links
  const raw = fs.readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '');
  let match;
  while ((match = linkRe.exec(raw)) !== null) {
    let target = match[1].trim().split(/\s+/)[0];
    if (
      !target ||
      target.startsWith('http://') ||
      target.startsWith('https://') ||
      target.startsWith('mailto:') ||
      target.startsWith('#') ||
      target.startsWith('data:')
    ) {
      continue;
    }
    target = target.split('#')[0].split('?')[0];
    if (!target) continue;
    const decoded = decodeURIComponent(target);
    const resolved = path.resolve(path.dirname(file), decoded);
    if (!fs.existsSync(resolved)) {
      broken.push({ file: relFile, target });
    }
  }
}

console.log(`Checked ${files.length} Markdown file(s). Broken internal links: ${broken.length}`);
if (broken.length > 0) {
  for (const b of broken) console.error(`  BROKEN: ${b.file} -> ${b.target}`);
  process.exit(1);
}
