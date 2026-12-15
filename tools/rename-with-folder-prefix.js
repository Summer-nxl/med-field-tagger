#!/usr/bin/env node
/* 批量给「末级文件夹」里的文件加 `<末级文件夹名>_` 前缀，并同步更新标注 json。
 *
 * 规则：
 *   - 只处理**末级目录**（它自己不含子目录）
 *   - 文件跳过该目录的标注文件 `<末级文件夹名>.json`
 *   - 已经带这个前缀的不重复加
 *   - 目标已存在 → 跳过并报冲突
 *   - json 里：新结构改「文件名称」数组里的每个名字；老结构改 records 的键、每条记录的「文件名称」、多页报告的「包含图片」
 *   - 原始 json 备份到工具目录 .backup/rename-<时间戳>/，并留一份 old→new 的改名日志（可反悔）
 *
 * 用法：
 *   node tools/rename-with-folder-prefix.js <根目录> --dry   # 演练，只列计划
 *   node tools/rename-with-folder-prefix.js <根目录>         # 真正执行
 *   node tools/rename-with-folder-prefix.js --undo <日志csv> # 按日志改回去
 */
const fs = require('fs');
const path = require('path');
const core = require(path.join(__dirname, '..', 'server-core.js'));

/* 按 old→new 映射改写一份标注数据（新结构 / 老结构都支持）。原地改 data，返回改动处数 */
function patchJsonData(data, map) {
  let changed = 0;
  // 新结构：reports 数组，改「文件名称」数组里的每一项
  if (data && Array.isArray(data.reports)) {
    data.reports.forEach(item => {
      if (!item || typeof item !== 'object') return;
      const old = core.splitImageNames(item['文件名称']);
      if (!old.length) return;
      const now = old.map(n => map[n] || n);
      if (JSON.stringify(now) !== JSON.stringify(old)) changed++;
      item['文件名称'] = now;
    });
    return changed;
  }
  // 老结构：records 对象
  const recs = (data && data.records) || {};
  const out = {};
  Object.keys(recs).forEach(k => {
    const rec = recs[k] && typeof recs[k] === 'object' ? recs[k] : {};
    const nk = map[k] || k;
    if (k !== nk) { rec['文件名称'] = nk; changed++; }
    if (Array.isArray(rec['包含图片'])) {
      rec['包含图片'] = rec['包含图片'].map(n => map[n] || n);
      changed++;
    }
    out[nk] = rec;
  });
  if (data) data.records = out;
  return changed;
}

const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const undoIdx = args.indexOf('--undo');

if (undoIdx >= 0) {
  const log = args[undoIdx + 1];
  if (!log) { console.error('用法：--undo <日志csv>'); process.exit(1); }
  undo(log);
  return;
}

const root = args.find(a => !a.startsWith('--'));
if (!root) { console.error('用法：node tools/rename-with-folder-prefix.js <根目录> [--dry]'); process.exit(1); }
const ROOT = path.resolve(root);

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
const BACKUP = path.join(__dirname, '..', '.backup', 'rename-' + stamp);
const LOG = path.join(__dirname, '..', '.backup', 'rename-' + stamp + '.csv');

const rows = [];      // { dir, leaf, oldName, newName, jsonDir, jsonUpdated }
const problems = [];

function isLeafDir(dir) {
  try { return !fs.readdirSync(dir, { withFileTypes: true }).some(d => d.isDirectory()); } catch (e) { return false; }
}

function walk(dir) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  if (isLeafDir(dir)) { planLeaf(dir); return; }
  ents.filter(d => d.isDirectory()).forEach(d => walk(path.join(dir, d.name)));
}

function planLeaf(dir) {
  const leaf = path.basename(dir);
  const prefix = leaf + '_';
  const annName = leaf + '.json';
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  const names = new Set(ents.map(d => d.name));
  ents.filter(d => d.isFile()).forEach(d => {
    const oldName = d.name;
    if (oldName === annName) return;                 // 标注文件本身不加前缀
    if (oldName.startsWith(prefix)) return;          // 已经加过
    const newName = prefix + oldName;
    if (names.has(newName)) { problems.push('冲突：' + path.join(dir, newName) + ' 已存在，跳过'); return; }
    rows.push({ dir, leaf, oldName, newName });
  });
}

/* 按 old→new 映射改写标注 json（原地，调用前已备份） */
function patchAnnotation(dir, leaf, map) {
  const p = path.join(dir, leaf + '.json');
  if (!fs.existsSync(p)) return null;
  let data;
  try { data = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { problems.push('json 解析失败：' + p + ' → ' + e.message); return null; }
  const jsonChanged = patchJsonData(data, map);
  const bak = path.join(BACKUP, path.relative(ROOT, p));
  fs.mkdirSync(path.dirname(bak), { recursive: true });
  fs.copyFileSync(p, bak);
  const tmp = p + '.tmp' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, p);
  return { changed: jsonChanged, path: p };
}

console.log('根目录：' + ROOT + (DRY ? '（演练，不改动任何文件）' : ''));
walk(ROOT);

if (!rows.length) { console.log('\n没有需要改名的文件。'); process.exit(0); }

const byDir = new Map();
rows.forEach(r => { if (!byDir.has(r.dir)) byDir.set(r.dir, []); byDir.get(r.dir).push(r); });

let total = 0;
byDir.forEach((list, dir) => {
  const leaf = list[0].leaf;
  console.log('\n[' + path.relative(ROOT, dir) + ']（' + list.length + ' 个文件）');
  list.forEach(r => { console.log('  ' + r.oldName + '  →  ' + r.newName); total++; });
});

problems.forEach(p => console.log('\n⚠ ' + p));
console.log('\n合计 ' + total + ' 个文件，涉及 ' + byDir.size + ' 个末级文件夹。');

if (DRY) {
  console.log('\n（演练结束，没有改动任何文件。确认无误后去掉 --dry 再跑一次）');
  process.exit(0);
}

/* ---- 执行：先改 json（内存里算好），再搬文件 ---- */
fs.mkdirSync(path.dirname(LOG), { recursive: true });
const logLines = ['dir,oldName,newName'];

byDir.forEach((list, dir) => {
  const leaf = list[0].leaf;
  const map = {};
  list.forEach(r => { map[r.oldName] = r.newName; });
  // 1) 重新计算 json 内容并备份（不落盘）——先算，确保映射齐全
  const annPath = path.join(dir, leaf + '.json');
  let patched = null;
  if (fs.existsSync(annPath)) {
    try {
      const raw = fs.readFileSync(annPath, 'utf8');
      const data = JSON.parse(raw.replace(/^\uFEFF/, ''));
      patchJsonData(data, map);
      patched = { path: annPath, text: JSON.stringify(data, null, 2) };
    } catch (e) { problems.push('json 处理失败（这个目录的文件不改名）：' + annPath + ' → ' + e.message); return; }
  }
  // 2) 搬文件
  let moved = 0;
  list.forEach(r => {
    try { fs.renameSync(path.join(dir, r.oldName), path.join(dir, r.newName)); moved++; logLines.push([r.dir, r.oldName, r.newName].map(csvCell).join(',')); }
    catch (e) { problems.push('改名失败：' + path.join(dir, r.oldName) + ' → ' + e.message); }
  });
  // 3) 写回 json（备份 + 覆盖）
  if (patched && moved) {
    const bak = path.join(BACKUP, path.relative(ROOT, patched.path));
    fs.mkdirSync(path.dirname(bak), { recursive: true });
    fs.copyFileSync(patched.path, bak);
    const tmp = patched.path + '.tmp' + process.pid;
    fs.writeFileSync(tmp, patched.text, 'utf8');
    fs.renameSync(tmp, patched.path);
    console.log('  ↻ 已更新标注文件：' + path.relative(ROOT, patched.path));
  }
});

fs.writeFileSync(LOG, logLines.join('\n') + '\n', 'utf8');
console.log('\n改名日志：' + LOG + '\n原始 json 备份：' + BACKUP);
problems.forEach(p => console.log('⚠ ' + p));
console.log('完成：' + total + ' 个文件已加前缀。');

function csvCell(s) { const v = String(s); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }

function undo(logFile) {
  const lines = fs.readFileSync(logFile, 'utf8').split(/\r?\n/).filter(Boolean).slice(1);
  let done = 0, failn = 0;
  lines.forEach(line => {
    const m = line.match(/^(?:"([^"]*)"|([^,]*)),(?:"([^"]*)"|([^,]*)),(?:"([^"]*)"|([^,]*))$/);
    if (!m) return;
    const dir = m[1] !== undefined ? m[1] : m[2];
    const oldName = m[3] !== undefined ? m[3] : m[4];
    const newName = m[5] !== undefined ? m[5] : m[6];
    const f = path.join(dir, newName), t = path.join(dir, oldName);
    try { if (fs.existsSync(f) && !fs.existsSync(t)) { fs.renameSync(f, t); done++; } } catch (e) { failn++; }
  });
  console.log('撤销完成：' + done + ' 个' + (failn ? '，失败 ' + failn : ''));
  console.log('注意：标注 json 没有自动回滚，如需回滚请从 .backup/rename-* 复制回去。');
}
