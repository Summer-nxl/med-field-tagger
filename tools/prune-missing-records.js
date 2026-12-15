#!/usr/bin/env node
/* 把标注 json 里「磁盘上已经没有那张文件」的记录摘掉（孤儿记录）。
 * 只动 records：找不到对应文件的键删除；多页报告的「包含图片」里指向不存在文件的项也删掉。
 * 原始 json 备份到 .backup/prune-<时间戳>/。
 *
 * 用法：
 *   node tools/prune-missing-records.js <根目录> --dry
 *   node tools/prune-missing-records.js <根目录>
 */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const root = args.find(a => !a.startsWith('--'));
if (!root) { console.error('用法：node tools/prune-missing-records.js <根目录> [--dry]'); process.exit(1); }
const ROOT = path.resolve(root);
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
const BACKUP = path.join(__dirname, '..', '.backup', 'prune-' + stamp);

let scanned = 0, touched = 0;
const changes = [];

function walk(dir) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  ents.filter(d => d.isDirectory()).forEach(d => walk(path.join(dir, d.name)));
  const files = new Set(ents.filter(d => d.isFile()).map(d => d.name));
  ents.filter(d => d.isFile() && /\.json$/i.test(d.name)).forEach(d => {
    checked(path.join(dir, d.name), files);
  });
}

function checked(p, files) {
  scanned++;
  let raw, data;
  try { raw = fs.readFileSync(p, 'utf8'); data = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch (e) { return; }
  const recs = data && data.records;
  if (!recs || typeof recs !== 'object' || Array.isArray(recs)) return;
  const annName = path.basename(p);
  const dropped = [];
  Object.keys(recs).forEach(k => {
    if (k === annName) { delete recs[k]; dropped.push(k); return; }   // 标注文件自己不该在 records 里
    if (!files.has(k)) { delete recs[k]; dropped.push(k); }
  });
  // 「包含图片」里指向不存在文件的项
  const fixedPages = [];
  Object.keys(recs).forEach(k => {
    const r = recs[k];
    if (!r || typeof r !== 'object' || !Array.isArray(r['包含图片'])) return;
    const before = r['包含图片'].slice();
    const after = before.filter(n => typeof n === 'string' && files.has(n));
    if (after.length !== before.length) {
      if (after.length >= 2) { r['包含图片'] = after; r['报告页数'] = after.length; }
      else { delete r['包含图片']; delete r['报告页数']; }
      fixedPages.push(k + ': ' + before.filter(n => !after.includes(n)).join(','));
    }
  });
  if (!dropped.length && !fixedPages.length) return;
  touched++;
  changes.push({ file: p, dropped, fixedPages });
  if (DRY) return;
  const bak = path.join(BACKUP, path.relative(ROOT, p));
  fs.mkdirSync(path.dirname(bak), { recursive: true });
  fs.copyFileSync(p, bak);
  const tmp = p + '.tmp' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, p);
}

console.log('根目录：' + ROOT + (DRY ? '（演练，不改动任何文件）' : ''));
walk(ROOT);
changes.forEach(c => {
  const rel = path.relative(ROOT, c.file);
  console.log('\n' + rel);
  c.dropped.forEach(n => console.log('  - 删除记录：' + n + '（文件不存在）'));
  c.fixedPages.forEach(n => console.log('  - 从包含图片里摘掉：' + n));
});
console.log('\n检查 ' + scanned + ' 个 json，' + touched + ' 个需要清理。');
if (touched && !DRY) console.log('原始文件已备份到：' + BACKUP);
