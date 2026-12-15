'use strict';
/**
 * 把标注 json 从老结构转成新结构（默认只演练，不动文件）
 *
 * 老结构：{ folder, group, groupSource, records: { "文件名": {7 字段, 报告页数, 包含图片} } }
 * 新结构：{ folder, group, groupSource, reports: [ { "文件名称": ["A","B"], "报告页数": 2, 6 个字段 } ] }
 *
 * 跑法：
 *   node tools/migrate-json-format.js "E:\...\测试集"          ← 演练，只打印
 *   node tools/migrate-json-format.js "E:\...\测试集" --apply   ← 真改（先整体备份到 .backup）
 */
const fs = require('fs');
const path = require('path');
const core = require(path.join(__dirname, '..', 'server-core.js'));

const ROOT = path.resolve(process.argv[2] || '');
const APPLY = process.argv.includes('--apply');
const APP_ROOT = path.resolve(__dirname, '..');
const STAMP = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const BACKUP = path.join(APP_ROOT, '.backup', 'json-format-' + STAMP);

if (!process.argv[2]) {
  console.log('用法：node tools/migrate-json-format.js "<目录>" [--apply]');
  process.exit(1);
}
if (!core.isDir(ROOT)) {
  console.log('目录不存在：' + ROOT);
  process.exit(1);
}

function isLeaf(d) {
  try { return !fs.readdirSync(d, { withFileTypes: true }).some(e => e.isDirectory()); }
  catch (e) { return false; }
}

function rawManualGroup(p) {
  try {
    const d = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
    return core.normalizeGroup(d && d.group);
  } catch (e) { return core.emptyGroup(); }
}

function looksMigrated(data) {
  return !!(data && Array.isArray(data.reports) && !(data.records && typeof data.records === 'object'));
}

const stat = { leaves: 0, noJson: 0, alreadyNew: 0, toMigrate: 0, errors: 0, reportsBefore: 0, reportsAfter: 0 };
const samples = [];

function collect(d, out) {
  if (!isLeaf(d)) {
    fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory()).forEach(e => collect(path.join(d, e.name), out));
    return;
  }
  out.push(d);
}

const leaves = [];
collect(ROOT, leaves);

leaves.forEach(dir => {
  stat.leaves++;
  const p = core.annPathFor(dir);
  if (!fs.existsSync(p)) { stat.noJson++; return; }
  let data;
  try { data = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) { stat.errors++; console.log('  ✘ 解析失败：' + p + '（' + e.message + '）'); return; }

  if (looksMigrated(data)) { stat.alreadyNew++; return; }

  let info;
  try { info = core.readAnnotation(dir); }
  catch (e) { stat.errors++; console.log('  ✘ 读取失败：' + p + '（' + e.message + '）'); return; }

  const fileSet = core.existingFileSet(dir);
  const reports = core.recordsToReportsArray(info.records, info.pages, fileSet);
  const groupSource = data && data.groupSource === 'manual' ? 'manual' : 'auto';
  const group = groupSource === 'manual' ? rawManualGroup(p) : core.deriveGroup(info.records);
  const payload = {
    folder: data && data.folder ? data.folder : path.basename(dir),
    group,
    groupSource,
    reports,
  };

  const before = data && data.records && typeof data.records === 'object' ? Object.keys(data.records).length : 0;
  stat.toMigrate++;
  stat.reportsBefore += before;
  stat.reportsAfter += reports.length;
  if (samples.length < 3) {
    samples.push({ file: p, before, after: reports.length, preview: JSON.stringify(payload, null, 2) });
  }

  if (APPLY) {
    const rel = path.relative(ROOT, p).replace(/[\\/]/g, '__');
    const bak = path.join(BACKUP, rel);
    try {
      fs.mkdirSync(path.dirname(bak), { recursive: true });
      fs.copyFileSync(p, bak);
      const tmp = p + '.tmp' + process.pid;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
      fs.renameSync(tmp, p);
    } catch (e) {
      stat.errors++;
      console.log('  ✘ 写入失败：' + p + '（' + e.message + '）');
    }
  } else if (samples.length === 1) {
    // 只打印第一条完整结构
    console.log('\n---- 第一条转换后的样子（' + p + '）----');
    console.log(samples[0].preview);
  }
});

console.log('\n========== 汇总 ==========');
console.log('模式        ：' + (APPLY ? '真改（已备份）' : '演练（未改任何文件）'));
console.log('末级文件夹  ：' + stat.leaves);
console.log('没有 json   ：' + stat.noJson);
console.log('已是新格式  ：' + stat.alreadyNew);
console.log('待转换      ：' + stat.toMigrate);
console.log('老记录总数  ：' + stat.reportsBefore + ' → 新报告条数：' + stat.reportsAfter);
console.log('错误        ：' + stat.errors);
if (APPLY) console.log('备份目录    ：' + BACKUP);
if (!APPLY && stat.toMigrate) console.log('\n确认没问题就加 --apply 真改（会先备份到 .backup）');
