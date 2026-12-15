#!/usr/bin/env node
/* 把老的「顶层 links」多页格式就地迁移成新格式：
 *   - 关联关系挪进主图记录：报告页数 + 包含图片（数组顺序 = 页序，主图第一）
 *   - 顶层 links 删掉
 *   - 子页记录保留自己的 7 个字段，报告名称跟随主图
 *
 * 用法：
 *   node tools/migrate-links.js <根目录>          # 递归扫描并改写
 *   node tools/migrate-links.js <根目录> --dry    # 只看会改什么，不落盘
 */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const root = args.find(a => !a.startsWith('--'));
if (!root) { console.error('用法：node tools/migrate-links.js <根目录> [--dry]'); process.exit(1); }
const ROOT = path.resolve(root);

const FIELDS = ['文件名称', '姓名', '报告时间', '医院', '科室', '报告名称', '报告类型'];
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
const BACKUP = path.join(__dirname, '..', '.backup', 'links-migrate-' + stamp);

let scanned = 0, migrated = 0, skipped = 0, warned = 0;
const report = [];

function isAnnotation(data) {
  return data && typeof data === 'object' && data.records && typeof data.records === 'object' && !Array.isArray(data.records);
}

/* 老 links → 主图的「包含图片」：链式关联上溯到根、防环 */
function linksToPictures(links, records) {
  const touched = new Map();   // 主图 → 有序子页数组
  Object.keys(links).forEach(child => {
    const anchor = links[child];
    if (!child || !anchor || typeof anchor !== 'string' || child === anchor) return;
    let cur = anchor, guard = 0;
    const seen = new Set([child]);
    while (links[cur] && guard++ < 64) {
      if (seen.has(cur)) { console.warn('  ! 关联成环，跳过：' + child); return; }
      seen.add(cur);
      cur = links[cur];
    }
    if (!cur || cur === child) return;
    if (!touched.has(cur)) touched.set(cur, []);
    const list = touched.get(cur);
    if (!list.includes(child)) list.push(child);
  });
  touched.forEach((kids, master) => {
    const rec = records[master] || (records[master] = emptyRecord(master));
    const out = [master].concat(kids);
    delete rec['报告页数'];
    delete rec['包含图片'];
    rec['报告页数'] = out.length;
    rec['包含图片'] = out;
  });
  return touched.size;
}

function emptyRecord(name) {
  const r = {};
  FIELDS.forEach(k => { r[k] = k === '文件名称' ? name : ''; });
  return r;
}

function migrateOne(file, data) {
  const dir = path.dirname(file);
  let fileSet = null;
  try { fileSet = new Set(fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isFile()).map(d => d.name)); } catch (e) { fileSet = null; }
  const records = data.records;

  const masters = linksToPictures(data.links, records);
  delete data.links;

  // 收拾：去重 / 主图第一 / 丢掉不存在的文件 / 子页补记录 / 报告名称跟随主图
  const claimed = new Set();
  Object.keys(records).forEach(master => {
    const rec = records[master];
    if (!rec || !Array.isArray(rec['包含图片'])) return;
    if (claimed.has(master)) { delete rec['报告页数']; delete rec['包含图片']; return; }
    const out = [master];
    if (fileSet && !fileSet.has(master)) out.length = 0;
    if (out.length) rec['包含图片'].forEach(n => {
      if (typeof n !== 'string') return;
      const name = n.trim();
      if (!name || out.includes(name)) return;
      if (fileSet && !fileSet.has(name)) { console.warn('  ! 文件不存在，摘掉关联：' + name); return; }
      if (claimed.has(name)) return;
      out.push(name);
    });
    if (out.length < 2) { delete rec['报告页数']; delete rec['包含图片']; return; }
    out.forEach(n => claimed.add(n));
    delete rec['报告页数'];
    delete rec['包含图片'];
    rec['报告页数'] = out.length;
    rec['包含图片'] = out;
    // 子页：只保证有记录可填字段，**不搬运任何值**（关联只记页序）
    out.slice(1).forEach(name => {
      if (!records[name] || typeof records[name] !== 'object') records[name] = emptyRecord(name);
    });
  });
  return masters;
}

function walk(dir) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  ents.forEach(d => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) { walk(p); return; }
    if (!/\.json$/i.test(d.name)) return;
    scanned++;
    let raw, data;
    try { raw = fs.readFileSync(p, 'utf8'); data = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch (e) { return; }
    if (!isAnnotation(data)) return;
    if (!data.links || typeof data.links !== 'object' || Array.isArray(data.links) || !Object.keys(data.links).length) { skipped++; return; }
    try {
      const masters = migrateOne(p, data);
      if (!masters) { skipped++; return; }
      const out = JSON.stringify(data, null, 2);
      report.push({ file: p, masters });
      migrated++;
      if (!DRY) {
        const rel = path.relative(ROOT, p);
        const bak = path.join(BACKUP, rel);
        fs.mkdirSync(path.dirname(bak), { recursive: true });
        fs.copyFileSync(p, bak);
        const tmp = p + '.tmp' + process.pid;
        fs.writeFileSync(tmp, out, 'utf8');
        fs.renameSync(tmp, p);
      }
    } catch (e) {
      warned++;
      console.warn('  ! 迁移失败（已跳过，原文件没动）：' + p + ' → ' + e.message);
    }
  });
}

console.log('扫描根目录：' + ROOT + (DRY ? '（演练，不写盘）' : ''));
walk(ROOT);
console.log('\n共扫描 ' + scanned + ' 个 json，其中标注文件有 links 的 ' + migrated + ' 个，无需迁移 ' + skipped + ' 个' + (warned ? '，失败 ' + warned + ' 个' : ''));
report.forEach(r => {
  console.log('  · ' + path.relative(ROOT, r.file) + ' → ' + r.masters + ' 份多页报告');
});
if (migrated && !DRY) console.log('\n原始文件已备份到：' + BACKUP);
