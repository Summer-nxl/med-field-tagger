'use strict';
/**
 * 本地目录浏览 + 标注工具 —— 后端服务
 * 纯 Node 内置模块，无第三方依赖。
 * 启动：node server.js    默认 http://127.0.0.1:7788
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 7788);
const HOST = '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.xml': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

const IMG_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.svg', '.ico', '.avif']);
const TEXT_EXT = new Set(['.txt', '.md', '.json', '.csv', '.log', '.xml', '.html', '.js', '.ts', '.ini', '.yml', '.yaml']);
const ANN_FIELDS = ['文件名称', '姓名', '报告时间', '医院', '科室', '报告名称', '报告类型'];
/* 组标注字段（汇总到末级文件夹级别） */
const GROUP_FIELDS = ['日期', '医院', '科室', '类型'];

/* ---------------- 小工具 ---------------- */
function sendJson(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
  res.end(body);
}
function statOrNull(p) { try { return fs.statSync(p); } catch (e) { return null; } }
function isDir(p) { const s = statOrNull(p); return !!(s && s.isDirectory()); }
function extOf(name) { return path.extname(name).toLowerCase(); }
function jsonNameFor(dir) { return path.basename(dir) + '.json'; }
function annPathFor(dir) { return path.join(dir, jsonNameFor(dir)); }

function listDrives() {
  const out = [];
  if (process.platform === 'win32') {
    for (const L of 'CDEFGHIJKLMNOPQRSTUVWXYZAB') {
      const root = L + ':\\';
      if (isDir(root)) out.push({ name: L + ':', path: root });
    }
  } else {
    out.push({ name: '/', path: '/' });
    try {
      for (const u of fs.readdirSync('/mnt')) if (isDir('/mnt/' + u)) out.push({ name: u, path: '/mnt/' + u });
    } catch (e) {}
  }
  return out;
}

function listDir(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const dirs = [], files = [];
  for (const ent of entries) {
    if (ent.name.startsWith('$') && ent.name !== '$RECYCLE.BIN') { /* keep, but skip system-ish later */ }
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      let childCount = 0, hasChildren = false;
      try {
        const kids = fs.readdirSync(full, { withFileTypes: true });
        for (const k of kids) { if (k.isDirectory()) { hasChildren = true; childCount++; } }
        childCount += kids.length - childCount;
      } catch (e) { hasChildren = false; }
      dirs.push({ name: ent.name, path: full, type: 'dir', hasChildren });
    } else if (ent.isFile()) {
      let st = null; try { st = fs.statSync(full); } catch (e) {}
      const ext = extOf(ent.name);
      files.push({
        name: ent.name, path: full, type: 'file', ext,
        kind: IMG_EXT.has(ext) ? 'image' : ext === '.pdf' ? 'pdf' : TEXT_EXT.has(ext) ? 'text' : 'other',
        size: st ? st.size : 0, mtime: st ? st.mtimeMs : 0,
      });
    }
  }
  const collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });
  dirs.sort((a, b) => collator.compare(a.name, b.name));
  files.sort((a, b) => collator.compare(a.name, b.name));
  return { dirs, files };
}

/** 判断目录是否为“末级文件夹”（内部没有子文件夹） */
function isLeafDir(dir) {
  try {
    const kids = fs.readdirSync(dir, { withFileTypes: true });
    return !kids.some(k => k.isDirectory());
  } catch (e) { return true; }
}

function emptyGroup() {
  const g = {};
  GROUP_FIELDS.forEach(k => { g[k] = ''; });
  return g;
}

/** 组标注：从组内各文件的标注结果汇总出来 */
function deriveGroup(records) {
  const list = Object.keys(records || {})
    .map(name => ({ name, rec: records[name] || {} }))
    .filter(x => x.rec);

  const rank = (r) => {
    const i = REPORT_TYPES.indexOf(String(r['报告类型'] || '').trim());
    return i < 0 ? REPORT_TYPES.length : i; // 认不出的排最后
  };
  const sorted = list.slice().sort((a, b) => rank(a.rec) - rank(b.rec));

  const pick = (field) => {
    for (const x of sorted) {
      const v = String(x.rec[field] || '').trim();
      if (v) return v;
    }
    return '';
  };

  // 类型：组内出现过的类型去重，按优先级排序，顿号连接
  const seen = [];
  sorted.forEach(x => {
    const t = String(x.rec['报告类型'] || '').trim();
    if (t && !seen.includes(t)) seen.push(t);
  });

  return {
    '日期': pick('报告时间'),
    '医院': pick('医院'),
    '科室': pick('科室'),
    '类型': seen.join('、'),
  };
}

function normalizeGroup(g) {
  const out = emptyGroup();
  if (g && typeof g === 'object') {
    GROUP_FIELDS.forEach(k => {
      const v = g[k];
      out[k] = v == null ? '' : String(v).trim();
    });
  }
  return out;
}

/** 手动值优先，空的回落到自动汇总值 */
function mergeGroup(manual, derived) {
  const out = emptyGroup();
  GROUP_FIELDS.forEach(k => {
    const m = manual && manual[k] ? String(manual[k]).trim() : '';
    out[k] = m || derived[k] || '';
  });
  return out;
}

/* ---------------- 多页报告：同一份报告的多张图 ----------------
 * 落盘格式（一个末级文件夹 = 一次就诊记录 Record，里面是多份「报告」）：
 *   "reports": [
 *     {
 *       "文件名称": ["CT_1.jpg", "CT_2.jpg", "CT_3.jpg"],   ← 数组顺序 = 页顺序，主图永远排第一
 *       "报告页数": 3,                                      ← 只有多页报告才带
 *       "姓名": "", "报告时间": "", "医院": "", "科室": "", "报告名称": "", "报告类型": ""
 *     }
 *   ]
 * 一份多页报告只保留主图那一套字段，后续页的标注直接丢掉。
 * 内存里仍然按文件名索引（records[文件名]，带「包含图片 / 报告页数」），页面逻辑不用改。
 */
function emptyRecord(name) {
  return { '文件名称': name, '姓名': '', '报告时间': '', '医院': '', '科室': '', '报告名称': '', '报告类型': '' };
}

/* 「文件名称」在新格式里是数组；兼容手写的单字符串（顿号 / 逗号 / 分号 / 换行 / 竖线分隔） */
function splitImageNames(v) {
  if (Array.isArray(v)) return v.map(n => String(n == null ? '' : n).trim()).filter(Boolean);
  if (typeof v === 'string') return v.split(/[、,，;；\n\r|]+/).map(n => n.trim()).filter(Boolean);
  return [];
}

/* 落盘数组 → 内存里按文件名索引的 records（「包含图片 / 报告页数」只在内存里，给页面用） */
function recordsFromReportsArray(arr) {
  const out = {};
  (Array.isArray(arr) ? arr : []).forEach(item => {
    if (!item || typeof item !== 'object') return;
    const names = splitImageNames(item['文件名称']);
    if (!names.length) return;
    const anchor = names[0];
    const rec = emptyRecord(anchor);
    ANN_FIELDS.forEach(f => {
      if (f === '文件名称') return;
      const v = item[f];
      rec[f] = v == null ? '' : String(v);
    });
    if (names.length > 1) {
      rec['报告页数'] = names.length;
      rec['包含图片'] = names.slice();
    }
    if (!out[anchor]) out[anchor] = rec;
    else Object.assign(out[anchor], rec);   // 同一个主图重复出现 → 合并
  });
  return out;
}

/* 内存 records（已同步过页序）→ 落盘数组：一份报告 = 一个对象，文件名称列出所有页 */
function recordsToReportsArray(records, pages, fileSet) {
  const out = [];
  const done = new Set();
  Object.keys(records || {}).forEach(name => {
    if (done.has(name)) return;
    const pg = pages && pages[name];
    if (pg && pg.page > 1) return;                 // 后续页由主图那条统一带出
    const rec = records[name] || {};
    let names = [name];
    if (pg && pg.total > 1) {
      names = [name].concat((Array.isArray(rec['包含图片']) ? rec['包含图片'] : []).filter(n => n !== name));
    }
    if (fileSet) names = names.filter(n => fileSet.has(n));
    if (!names.length) return;
    names.forEach(n => done.add(n));
    const item = { '文件名称': names };
    ANN_FIELDS.forEach(f => {
      if (f === '文件名称') return;
      const v = rec[f];
      item[f] = v == null ? '' : String(v);
    });
    if (names.length > 1) item['报告页数'] = names.length;   // 多页报告保留页数
    out.push(item);
  });
  return out;
}

/* 把每条记录里的「包含图片」收拾干净：去重、主图排第一、丢掉已删文件、不足两页就摘掉这两个字段。
 * 返回 每张图的页序：{ 文件名: { anchor, page, total } } */
function syncPages(records, fileSet) {
  const pages = {};
  const claimed = new Set();        // 已经被某份报告占用的文件名，保证一张图不会同属两份报告
  Object.keys(records).forEach(anchor => {
    const rec = records[anchor];
    if (!rec || typeof rec !== 'object' || !Array.isArray(rec['包含图片'])) return;
    if (claimed.has(anchor)) {                              // 自己已经是别人的后续页 → 不能再当主图
      delete rec['报告页数'];
      delete rec['包含图片'];
      return;
    }
    const out = [anchor];
    if (fileSet && !fileSet.has(anchor)) out.length = 0;       // 主图自己没了 → 整份报告作废
    if (out.length) rec['包含图片'].forEach(n => {
      if (typeof n !== 'string') return;
      const name = n.trim();
      if (!name || out.includes(name)) return;
      if (fileSet && !fileSet.has(name)) return;            // 文件没了 → 关联自动作废
      if (claimed.has(name)) return;
      out.push(name);
    });
    if (out.length < 2) {                                   // 只剩一页 → 不再算多页报告
      delete rec['报告页数'];
      delete rec['包含图片'];
      return;
    }
    out.forEach(n => claimed.add(n));
    const total = out.length;
    // 先删再按顺序写 → json 里是「报告页数」在前、「包含图片」在后，读起来顺
    delete rec['报告页数'];
    delete rec['包含图片'];
    rec['报告页数'] = total;
    rec['包含图片'] = out;
    pages[anchor] = { anchor, page: 1, total: out.length };
    out.slice(1).forEach((n, i) => { pages[n] = { anchor, page: i + 2, total: out.length }; });
  });
  return pages;
}

/* 老格式（顶层 links: { 子页: 主图 }）→ 收敛到主图的「包含图片」，顺链上溯取根、防环 */
function migrateLegacyLinks(data, records) {
  const links = data && data.links;
  if (!links || typeof links !== 'object' || Array.isArray(links)) return false;
  let touched = 0;
  Object.keys(links).forEach(child => {
    const anchor = links[child];
    if (!child || !anchor || typeof anchor !== 'string' || child === anchor) return;
    let root = anchor, guard = 0;
    const seen = new Set([child]);
    while (links[root] && guard++ < 64) {
      if (seen.has(root)) return;                           // 环
      seen.add(root);
      root = links[root];
    }
    if (!root || typeof root !== 'string' || root === child) return;
    const rec = records[root];
    if (!rec || typeof rec !== 'object') return;
    const list = Array.isArray(rec['包含图片']) ? rec['包含图片'] : (rec['包含图片'] = [root]);
    if (!list.includes(child)) { list.push(child); touched++; }
  });
  return touched > 0;
}

/* 后续页不单独存一份标注：永远显示主图那份（新格式里一份报告只有一套字段） */
function ensureChildRecords(records, pages) {
  Object.keys(pages).forEach(name => {
    const p = pages[name];
    if (!p || p.page <= 1) return;
    const anchorRec = records[p.anchor] && typeof records[p.anchor] === 'object' ? records[p.anchor] : null;
    if (!records[name] || typeof records[name] !== 'object') {
      records[name] = anchorRec ? assignRecordFields({ '文件名称': name }, anchorRec) : emptyRecord(name);
    } else if (anchorRec) {
      assignRecordFields(records[name], anchorRec);
      records[name]['文件名称'] = name;
    }
  });
}

/* 只搬 7 个字段里除「文件名称」以外的值 */
function assignRecordFields(target, src) {
  ANN_FIELDS.forEach(f => {
    if (f === '文件名称') return;
    const v = src[f];
    target[f] = v == null ? '' : String(v);
  });
  return target;
}

/* 关联只记「这张图是同一份报告的第几页」，**不搬运任何字段值**：
 * 后续页的姓名 / 报告时间 / 医院 / 科室 / 报告名称 / 报告类型 各填各的，互不覆盖。 */

/* 找出所有已经从磁盘消失的引用：记录键本身，以及「包含图片」里指向的文件 */
function missingAnnotationFiles(records, fileSet, annName) {
  const missing = new Set();
  if (!fileSet) return missing;                       // 目录读不出来时别乱删
  Object.keys(records).forEach(name => {
    if (annName && name === annName) { missing.add(name); return; }  // 标注文件自己不算业务记录
    if (!fileSet.has(name)) missing.add(name);
    const rec = records[name];
    if (!rec || !Array.isArray(rec['包含图片'])) return;
    rec['包含图片'].forEach(n => {
      if (typeof n !== 'string') return;
      const ref = n.trim();
      if (ref && !fileSet.has(ref)) missing.add(ref);
    });
  });
  return missing;
}

/* 读的时候发现文件已经没了 → 顺手把清理后的结果写回磁盘，而不是等下一次保存 */
function persistAnnotationRepair(p, folder, data, records, groupSource, derived, fileSet, pages) {
  // manual 组标注保留原始手写值：空的字段下次读时仍能回落到自动值，不能把回落值固化进来
  const group = groupSource === 'manual'
    ? normalizeGroup(data && data.group)
    : derived;
  const payload = { folder, group, groupSource, reports: recordsToReportsArray(records, pages, fileSet) };
  const tmp = p + '.tmp' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmp, p);
}

/* 磁盘上已经没有的文件，记录不该留在 json 里 → 直接摘掉（把摘掉的名字返回给前端提示） */
function pruneMissingRecords(records, fileSet, annName) {
  const dropped = [];
  if (!fileSet) return dropped;                       // 目录读不出来时别乱删
  Object.keys(records).forEach(name => {
    if (annName && name === annName) { delete records[name]; return; }  // 标注文件自己绝不入 records
    if (!fileSet.has(name)) { delete records[name]; dropped.push(name); }
  });
  return dropped;
}

/* 读文件里已有的页序（普通保存时前端可能没带回来，别把关联丢掉）。兼容新旧两种格式 */
function readExistingPagesMeta(p) {
  const out = {};
  try {
    const data = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
    let recs = {};
    if (data && Array.isArray(data.reports)) recs = recordsFromReportsArray(data.reports);
    else if (data && data.records && typeof data.records === 'object') recs = data.records;
    Object.keys(recs).forEach(n => {
      const r = recs[n];
      if (r && typeof r === 'object' && Array.isArray(r['包含图片'])) out[n] = r['包含图片'];
    });
  } catch (e) { /* 没有 / 坏文件：没有可保留的 */ }
  return out;
}

/* 目录里实际存在的文件名集合，用来淘汰指向已删除文件的关联 */
function existingFileSet(dir) {
  try { return new Set(listDir(dir).files.map(f => f.name)); } catch (e) { return null; }
}


function readAnnotation(dir) {
  const p = annPathFor(dir);
  const folder = path.basename(dir) || dir;
  const fileName = jsonNameFor(dir);
  const st = statOrNull(p);
  if (!st) {
    const derived = emptyGroup();
    return { folder, fileName, jsonPath: p, exists: false, groupSource: 'auto', group: derived, derived, records: {}, pages: {} };
  }
  try {
    const raw = fs.readFileSync(p, 'utf8');
    const data = JSON.parse(raw.replace(/^\uFEFF/, ''));
    // 新格式 reports 数组；老格式 records 对象。两种都能读，落盘统一写新格式。
    const legacyRecs = (data && data.records && typeof data.records === 'object' && !Array.isArray(data.records))
      ? data.records : null;
    const records = legacyRecs || recordsFromReportsArray(data && data.reports);

    // 把历史上存下来的非法报告类型（发票 / CT …）就地收敛成五个一级分类
    let typeFixed = 0;
    const fixedDetail = [];
    Object.keys(records).forEach(fn => {
      const rec = records[fn];
      if (!rec || typeof rec !== 'object') return;
      const cur = String(rec['报告类型'] || '').trim();
      if (!cur || REPORT_TYPES.includes(cur)) return;
      const mapped = normalizeType(cur);
      if (mapped) { rec['报告类型'] = mapped; typeFixed++; fixedDetail.push({ file: fn, from: cur, to: mapped }); }
    });

    // 多页报告：老格式 links 先并进主图的「包含图片」，再收拾页序（页序字段互不搬运）
    migrateLegacyLinks(data, records);
    const fileSet = existingFileSet(dir);
    const groupSource = data && data.groupSource === 'manual' ? 'manual' : 'auto';
    // 记录键 / 包含图片里已经指向不存在的文件 → 读的时候就写回清理后的 json
    const missing = missingAnnotationFiles(records, fileSet, fileName);
    // 磁盘上已经没有的文件 → 记录不返回、也不留在磁盘的 json 里
    const droppedMissing = pruneMissingRecords(records, fileSet, fileName);
    const pages = syncPages(records, fileSet);
    if (missing.size) {
      persistAnnotationRepair(p, folder, data, records, groupSource, deriveGroup(records), fileSet, pages);
    }
    ensureChildRecords(records, pages);

    const derived = deriveGroup(records);
    const group = groupSource === 'manual'
      ? mergeGroup(normalizeGroup(data.group), derived)
      : derived;
    return { folder, fileName, jsonPath: p, exists: true, groupSource, group, derived, records, pages, typeFixed, typeFixedDetail: fixedDetail, droppedMissing };
  } catch (e) {
    const derived = emptyGroup();
    return {
      folder, fileName, jsonPath: p, exists: true, groupSource: 'auto', group: derived, derived,
      records: {}, pages: {}, error: 'JSON 解析失败：' + e.message,
    };
  }
}

/* ---- 目录统计：组数 = 末级文件夹个数；报告数 = 各组的独立报告份数 ----
 * 同一组里，有关联关系（多页报告）的多张图只算一份，其余文件各自算一份；.json 一律不算。 */
function countReportsInLeaves(dir, acc) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch (e) { return; }
  const subdirs = entries.filter(e => e.isDirectory());
  if (subdirs.length) {
    for (const d of subdirs) countReportsInLeaves(path.join(dir, d.name), acc);
    return;
  }
  // 末级文件夹 = 一组
  acc.groups += 1;
  // 只数真正的报告文件：所有 .json 都不算（标注文件本身就不该占份数）
  const counts = entries.filter(e => e.isFile() && extOf(e.name) !== '.json').length;
  let pages = {};
  try { pages = readAnnotation(dir).pages || {}; } catch (e) { /* 读不出来就当作没有关联 */ }
  let nonMaster = 0;
  Object.keys(pages).forEach(n => {
    const pg = pages[n];
    if (pg && pg.page > 1 && pg.total > 1) nonMaster += 1;
  });
  acc.files += counts;
  acc.reports += Math.max(0, counts - nonMaster);
}

function computeDirStats(dir) {
  const acc = { groups: 0, files: 0, reports: 0 };
  if (dir && isDir(dir)) countReportsInLeaves(dir, acc);
  return acc;
}

/* 读已有文件里的 group（用于“手动填写”时没传 group 的兜底，避免把手工值抹掉） */
function readExistingGroup(p) {
  try {
    const data = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
    if (data && data.group && typeof data.group === 'object') return data.group;
  } catch (e) { /* 忽略 */ }
  return null;
}

function writeAnnotation(dir, records, group, groupSource) {
  const p = annPathFor(dir);
  const folder = path.basename(dir) || dir;
  // 落盘前也把非法类型收敛一次，避免旧值再被写回去
  Object.keys(records).forEach(fn => {
    const rec = records[fn];
    if (!rec || typeof rec !== 'object') return;
    const cur = String(rec['报告类型'] || '').trim();
    if (cur && !REPORT_TYPES.includes(cur)) {
      const mapped = normalizeType(cur);
      if (mapped) rec['报告类型'] = mapped;
    }
  });

  // 多页报告：只收拾主图的「包含图片 / 报告页数」，记录里各字段原样落盘
  // 关联只在 /api/link 里改；普通保存时若某条记录没带「包含图片」，沿用文件里已有的
  const fileSet = existingFileSet(dir);
  // 磁盘上不存在的文件不写进 json（顺带清掉历史遗留的孤儿记录）
  const droppedMissing = pruneMissingRecords(records, fileSet, jsonNameFor(dir));
  const diskMeta = readExistingPagesMeta(p);
  Object.keys(diskMeta).forEach(anchor => {
    const rec = records[anchor];
    if (!rec || typeof rec !== 'object') return;
    if (!Array.isArray(rec['包含图片'])) rec['包含图片'] = diskMeta[anchor].slice();
  });
  const pages = syncPages(records, fileSet);
  ensureChildRecords(records, pages);

  const derived = deriveGroup(records);
  const src = groupSource === 'manual' ? 'manual' : 'auto';
  // 手动模式下没传 group（或传了空对象）→ 沿用文件里已有的手写值
  let manualInput = group && typeof group === 'object' ? group : null;
  if (!manualInput) manualInput = readExistingGroup(p);
  const g = src === 'manual' ? mergeGroup(normalizeGroup(manualInput), derived) : derived;
  const payload = { folder, group: g, groupSource: src, reports: recordsToReportsArray(records, pages, fileSet) };
  const tmp = p + '.tmp' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmp, p);
  return { payload, records, pages, droppedMissing };
}

/* ---------------- 模型预标（读 model-config.json，key 只在内存里用于请求头） ---------------- */
const MODEL_CONFIG_FILE = path.join(__dirname, 'model-config.json');

/* 报告类型只有这五个一级分类；「其他」只收检查申请单 / 护理记录 / 无法识别单据这三类 */
const REPORT_TYPES = ['病历', '报告单', '处方', '费用清单', '其他'];

const TYPE_LEVEL2 = {
  '病历': ['门诊病历', '住院病案首页', '入院记录', '病程记录', '出院小结', '出院记录',
          '手术记录', '麻醉记录', '诊断证明', '诊断证明书', '转诊单'],
  '报告单': ['检验报告', '检验报告单', '影像报告', '影像诊断报告', '功能检查报告',
            '内镜报告', '病理报告', '体检报告'],
  '处方': ['门诊处方', '长期医嘱单', '临时医嘱单', '医嘱单', '输液单', '注射单', '输液/注射单'],
  '费用清单': ['门诊费用清单', '住院费用清单', '费用清单', '收费票据', '收费明细'],
  '其他': ['检查申请单', '护理记录', '无法识别单据'],
};

/* 二级 → 一级 反查表 */
const TYPE_MAP = (() => {
  const m = {};
  Object.keys(TYPE_LEVEL2).forEach(lv1 => {
    TYPE_LEVEL2[lv1].forEach(lv2 => { m[lv2] = lv1; });
    m[lv1] = lv1;
  });
  return m;
})();

/* 把任意说法（一级名 / 二级名 / 化验名 / CT 之类）收敛成五个一级分类之一，认不出返回 '' */
function normalizeType(raw) {
  const s = String(raw == null ? '' : raw).replace(/[\s　]+/g, '');
  if (!s) return '';
  if (REPORT_TYPES.includes(s)) return s;
  // 二级分类优先按“长的先匹配”，避免「长期医嘱单」被「处方」之类的短词抢先
  const keys = Object.keys(TYPE_MAP).sort((a, b) => b.length - a.length);
  for (const k of keys) {
    if (k.length >= 2 && s.includes(k)) return TYPE_MAP[k];
  }
  // 关键词兜底
  if (/费用|收费|票据|明细|清单|结算|发票/.test(s)) return '费用清单';
  if (/医嘱|处方|用药|注射|输液|外敷/.test(s)) return '处方';
  if (/病历|病案|入院|出院|病程|手术|麻醉|诊断证明|转诊|首页/.test(s)) return '病历';
  if (/报告|检验|化验|检查|影像|内镜|病理|体检|超声|彩超|B超|心电图|CT|MR|X光|DR|放射|核磁|血常规|尿常规|便常规|生化|血型|凝血|培养/.test(s)) return '报告单';
  return '';
}

const SYSTEM_PROMPT = [
  '你是医疗文书分类与信息抽取助手。阅读用户提供的图片或文本，抽取以下字段：',
  '文件名称、姓名、报告时间、医院、科室、报告名称、报告类型。',
  '要求：',
  '1. 只输出一个 JSON 对象，不要输出任何解释、前后缀或代码块标记；',
  '2. 键名必须是上面这 7 个中文名，一个都不能少；',
  '3. 找不到的字段填空字符串 ""；',
  '4. 报告时间尽量规范为 YYYY-MM-DD；',
  '5. 报告类型只能填一级分类，且只能取「病历」「报告单」「处方」「费用清单」「其他」之一（必须原样复制）：',
  '   【病历】二级：门诊病历、住院病案首页、入院记录、病程记录、出院小结、手术记录、麻醉记录、诊断证明、转诊单',
  '   【报告单】二级：检验报告、影像报告、功能检查报告、内镜报告、病理报告、体检报告',
  '   【处方】二级：门诊处方、长期医嘱单、输液/注射单',
  '   【费用清单】二级：门诊费用清单、住院费用清单、收费票据',
  '   【其他】二级：检查申请单、护理记录、无法识别单据',
  '   先判断文书属于哪个二级分类，再填它对应的一级分类。不要填“CT”“X光”“超声”“血常规”“CT报告”这类具体检查名；',
  '   检查申请单、护理记录、无法识别单据统一填“其他”；其他实在无法归入以上任一类时留空字符串 ""。',
  '6. 文件名称若无法从内容判断，留空。',
].join('\n');

const FIELD_ALIAS = {
  'filename': '文件名称', 'file_name': '文件名称', 'fileName': '文件名称', 'title': '文件名称',
  'name': '姓名', 'patient': '姓名', 'patientName': '姓名', '患者姓名': '姓名',
  'date': '报告时间', 'reportDate': '报告时间', 'datetime': '报告时间', '检查时间': '报告时间',
  'hospital': '医院', 'institution': '医院',
  'department': '科室', 'dept': '科室',
  'reportName': '报告名称', 'examName': '报告名称', '检查名称': '报告名称',
  'reportType': '报告类型', 'examType': '报告类型', 'type': '报告类型',
};

function loadModelConfig() {
  const st = statOrNull(MODEL_CONFIG_FILE);
  if (!st) return { config: null, exists: false, error: '没有找到 model-config.json' };
  try {
    const raw = fs.readFileSync(MODEL_CONFIG_FILE, 'utf8').replace(/^\uFEFF/, '');
    const cfg = JSON.parse(raw);
    return { config: cfg, exists: true };
  } catch (e) {
    return { config: null, exists: true, error: 'model-config.json 不是合法 JSON：' + e.message };
  }
}

function normalizeEndpoint(baseUrl) {
  let u = String(baseUrl || '').trim();
  if (!u) return '';
  if (/\/chat\/completions\/?$/i.test(u)) return u;
  if (/\/v1\/?$/i.test(u)) return u.replace(/\/+$/, '') + '/chat/completions';
  if (/\/v1\/.+/.test(u)) return u;
  return u.replace(/\/+$/, '') + '/chat/completions';
}

async function callModel(messages, cfg) {
  const url = normalizeEndpoint(cfg.baseUrl);
  if (!url) throw new Error('baseUrl 为空');
  const headers = { 'Content-Type': 'application/json' };
  if (cfg.authHeader) headers['Authorization'] = String(cfg.authHeader).replace('KEY', cfg.apiKey);
  else headers['Authorization'] = 'Bearer ' + cfg.apiKey;

  const payload = { model: cfg.model, messages, temperature: 0, stream: false };
  if (cfg.maxTokens) payload.max_tokens = Number(cfg.maxTokens);

  const ac = new AbortController();
  const timeout = Number(cfg.timeoutMs) || 90000;
  const timer = setTimeout(() => ac.abort(), timeout);
  try {
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal: ac.signal });
    const text = await res.text();
    if (!res.ok) throw new Error('模型接口返回 HTTP ' + res.status + '：' + text.slice(0, 400));
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('模型返回不是 JSON：' + text.slice(0, 300)); }
    const msg = data && data.choices && data.choices[0] && data.choices[0].message;
    let content = msg ? msg.content : '';
    if (Array.isArray(content)) content = content.map(c => (typeof c === 'string' ? c : c && c.text) || '').join('');
    if (!content && data.output_text) content = data.output_text;
    return String(content || '');
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('模型请求超时（' + timeout + 'ms）');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function parseModelFields(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '').trim();
  const i = s.indexOf('{'), j = s.lastIndexOf('}');
  if (i < 0 || j <= i) throw new Error('模型返回内容里没有 JSON 对象');
  const obj = JSON.parse(s.slice(i, j + 1));
  const out = {};
  ANN_FIELDS.forEach(k => { out[k] = ''; });
  Object.keys(obj).forEach(k => {
    const v = obj[k];
    if (v == null) return;
    const target = ANN_FIELDS.includes(k) ? k : FIELD_ALIAS[k] || FIELD_ALIAS[String(k).toLowerCase()];
    if (target && !out[target]) out[target] = String(v).trim();
  });
  // 报告类型收敛到五个一级分类（模型给二级名/检查名也能映射过去）
  if (out['报告类型']) out['报告类型'] = normalizeType(out['报告类型']);
  if (!Object.keys(out).some(k => out[k])) throw new Error('模型返回的 JSON 里没有可识别的字段');
  return out;
}

function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.split('?')[0]);
  if (rel === '/' || rel === '') rel = '/index.html';
  const full = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^([/\\])+/, ''));
  if (!full.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: 'forbidden' });
  const st = statOrNull(full);
  if (!st || !st.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('404 Not Found: ' + rel);
  }
  const mime = MIME[extOf(full)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': mime, 'Content-Length': st.size, 'Cache-Control': 'no-cache' });
  fs.createReadStream(full).pipe(res);
}

function serveLocalFile(req, res, filePath) {
  const st = statOrNull(filePath);
  if (!st || !st.isFile()) return sendJson(res, 404, { error: '文件不存在' });
  const mime = MIME[extOf(filePath)] || 'application/octet-stream';
  const total = st.size;
  const range = req.headers.range;
  if (range && /bytes=/.test(range)) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = m[1] ? parseInt(m[1], 10) : 0;
    let end = m[2] ? parseInt(m[2], 10) : total - 1;
    if (isNaN(start) || start < 0) start = 0;
    if (isNaN(end) || end >= total) end = total - 1;
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${total}` }); return res.end(); }
    res.writeHead(206, {
      'Content-Type': mime, 'Content-Length': end - start + 1,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache',
    });
    return fs.createReadStream(filePath, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': mime, 'Content-Length': total, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
  fs.createReadStream(filePath).pipe(res);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const bufs = [];
    let size = 0;
    req.on('data', c => { size += c.length; if (size > 24 * 1024 * 1024) { reject(new Error('body too large')); req.destroy(); } bufs.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(bufs).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

/* ---------------- 路由 ---------------- */
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const p = u.pathname;

  try {
    if (p === '/api/drives') {
      return sendJson(res, 200, {
        platform: process.platform, home: require('os').homedir(), cwd: __dirname, drives: listDrives(),
      });
    }

    if (p === '/api/tree') {
      const dir = u.searchParams.get('dir');
      if (!dir) return sendJson(res, 400, { error: '缺少 dir 参数' });
      if (!isDir(dir)) return sendJson(res, 404, { error: '目录不存在或不可访问：' + dir });
      const { dirs, files } = listDir(dir);
      return sendJson(res, 200, {
        path: dir,
        parent: path.dirname(dir) === dir ? null : path.dirname(dir),
        isLeaf: !dirs.length,
        folderName: path.basename(dir),
        jsonFile: jsonNameFor(dir),
        dirs, files,
      });
    }

    if (p === '/api/list') {
      const dir = u.searchParams.get('dir');
      if (!dir || !isDir(dir)) return sendJson(res, 404, { error: '目录不存在' });
      const { dirs, files } = listDir(dir);
      return sendJson(res, 200, {
        path: dir, parent: path.dirname(dir) === dir ? null : path.dirname(dir),
        dirs, files, isLeaf: !dirs.length,
      });
    }

    if (p === '/api/annotation' && req.method === 'GET') {
      const dir = u.searchParams.get('dir');
      if (!dir || !isDir(dir)) return sendJson(res, 400, { error: '目录不存在' });
      return sendJson(res, 200, readAnnotation(dir));
    }

    if (p === '/api/annotation' && req.method === 'POST') {
      const body = await readBody(req);
      const dir = body.dir;
      if (!dir || !isDir(dir)) return sendJson(res, 400, { error: '目录不存在：' + dir });
      const records = (body.records && typeof body.records === 'object') ? body.records : {};
      const saved = writeAnnotation(dir, records, body.group, body.groupSource);
      return sendJson(res, 200, {
        ok: true, jsonPath: annPathFor(dir), group: saved.payload.group, groupSource: saved.payload.groupSource,
        count: Object.keys(records).length, pages: saved.pages, droppedMissing: saved.droppedMissing || [],
      });
    }

    /* 多页报告：{dir, child, anchor} —— anchor 为空 = 解除关联 */
    if (p === '/api/link' && req.method === 'POST') {
      const body = await readBody(req);
      const dir = body.dir;
      if (!dir || !isDir(dir)) return sendJson(res, 400, { error: '目录不存在：' + dir });
      const child = String(body.child || '').trim();
      const anchorRaw = String(body.anchor || '').trim();
      const fileSet = existingFileSet(dir);
      if (!child || (fileSet && !fileSet.has(child))) return sendJson(res, 400, { error: '当前文件不存在：' + child });

      const cur = readAnnotation(dir);
      const records = cur.records || {};
      const pages = cur.pages || {};
      const childPg = pages[child] || null;

      if (!anchorRaw || anchorRaw === child) {
        // 解除关联：从主图的「包含图片」里摘掉，报告名称解锁、值保持原样
        if (childPg && childPg.page > 1) {
          const master = records[childPg.anchor];
          if (master && Array.isArray(master['包含图片'])) {
            master['包含图片'] = master['包含图片'].filter(n => n !== child);
          }
        }
      } else {
        if (fileSet && !fileSet.has(anchorRaw)) return sendJson(res, 400, { error: '关联目标不存在：' + anchorRaw });
        // 自己已经是主图（下面挂了后续页）→ 不能反过来变成别人的后续页，否则页序会乱
        if (childPg && childPg.page === 1 && childPg.total > 1) {
          return sendJson(res, 400, { error: '这张图下面已经挂了 ' + (childPg.total - 1) + ' 张后续页，先把它们解除关联，才能把这张关联到别的图' });
        }
        // 目标是别人的后续页 → 收敛到它的主图
        const root = (pages[anchorRaw] && pages[anchorRaw].anchor) || anchorRaw;
        if (root === child) return sendJson(res, 400, { error: '不能关联到自己的后续页' });
        if (!records[root] || typeof records[root] !== 'object') records[root] = emptyRecord(root);
        const master = records[root];
        // 先从别的主图里摘出来（改挂时不能同时挂在两份报告下）
        Object.keys(records).forEach(k => {
          if (k === root) return;
          const r = records[k];
          if (!r || !Array.isArray(r['包含图片'])) return;
          if (r['包含图片'].includes(child)) r['包含图片'] = r['包含图片'].filter(n => n !== child);
        });
        const list = Array.isArray(master['包含图片']) ? master['包含图片'] : (master['包含图片'] = [root]);
        if (!list.includes(root)) list.unshift(root);
        if (!list.includes(child)) list.push(child);          // 追加到末尾 → 页序按关联先后
        if (!records[child] || typeof records[child] !== 'object') records[child] = emptyRecord(child);
      }

      const saved = writeAnnotation(dir, records, cur.group, cur.groupSource);
      return sendJson(res, 200, {
        ok: true, jsonPath: annPathFor(dir), pages: saved.pages,
        records: saved.records, group: saved.payload.group, groupSource: saved.payload.groupSource,
      });
    }

    /* 批量查一组文件夹的“组标注是否完成”，供左侧树打「标」 */
    if (p === '/api/groupstatus' && req.method === 'POST') {
      const body = await readBody(req);
      const list = Array.isArray(body.dirs) ? body.dirs.slice(0, 500) : [];
      const status = list.map(d => {
        try {
          if (!d || !isDir(d)) return { path: d, exists: false, done: false, count: 0 };
          const info = readAnnotation(d);
          const g = info.group || {};
          const done = !!info.exists && GROUP_FIELDS.every(k => String(g[k] == null ? '' : g[k]).trim() !== '');
          return { path: d, exists: !!info.exists, done, count: Object.keys(info.records || {}).length };
        } catch (e) {
          return { path: d, exists: false, done: false, count: 0, error: e.message };
        }
      });
      return sendJson(res, 200, { status });
    }

    if (p === '/api/leafinfo') {
      const fileDir = u.searchParams.get('dir');
      if (!fileDir || !isDir(fileDir)) return sendJson(res, 400, { error: '目录不存在' });
      let leaf = fileDir;
      // 向上找最近的“末级文件夹”（当前目录若已无子文件夹则用它自己）
      let guard = 0;
      while (!isLeafDir(leaf) && guard++ < 64) {
        const parent = path.dirname(leaf);
        if (parent === leaf) break;
        leaf = parent;
        break; // 只向上走一层：文件所在文件夹若含子文件夹，则仍归当前文件夹
      }
      return sendJson(res, 200, { leafDir: fileDir, isLeaf: isLeafDir(fileDir), jsonPath: annPathFor(fileDir), jsonFile: jsonNameFor(fileDir) });
    }

    if (p === '/api/stats') {
      const dir = u.searchParams.get('dir');
      if (!dir) return sendJson(res, 400, { error: '缺少 dir 参数' });
      if (!isDir(dir)) return sendJson(res, 404, { error: '目录不存在或不可访问：' + dir });
      return sendJson(res, 200, { path: dir, stats: computeDirStats(dir) });
    }

    if (p === '/api/modelconfig') {
      const info = loadModelConfig();
      const cfg = info.config || {};
      return sendJson(res, 200, {
        configured: !!(cfg.baseUrl && cfg.apiKey),
        hasBaseUrl: !!cfg.baseUrl,
        hasKey: !!cfg.apiKey,
        model: cfg.model || '',
        file: 'model-config.json',
        exists: info.exists,
        reportTypes: REPORT_TYPES,
        typeLevel2: TYPE_LEVEL2,
        error: info.error || null,
      });
    }

    if (p === '/api/prelabel' && req.method === 'POST') {
      const info = loadModelConfig();
      const cfg = info.config;
      if (!cfg) return sendJson(res, 400, { ok: false, error: info.error || '没有找到 model-config.json' });
      if (!cfg.baseUrl || !cfg.apiKey) return sendJson(res, 400, { ok: false, error: 'model-config.json 里 baseUrl 或 apiKey 还没填' });

      const body = await readBody(req);
      const content = [];
      const hint = String(body.hint || body.name || '');
      if (hint) content.push({ type: 'text', text: '文件名（仅供参考，可能不准确）：' + hint });
      const parts = Array.isArray(body.parts) ? body.parts : [];
      let hasImage = false, hasText = false;
      for (const pt of parts) {
        if (!pt || typeof pt !== 'object') continue;
        if (pt.type === 'text' && pt.text) { content.push({ type: 'text', text: '报告文本内容：\n' + String(pt.text).slice(0, 20000) }); hasText = true; }
        else if (pt.type === 'image' && pt.dataUrl) { content.push({ type: 'image_url', image_url: { url: String(pt.dataUrl) } }); hasImage = true; }
      }
      if (!hasImage && !hasText) content.push({ type: 'text', text: '（用户没有提供图片或文本，请只依据文件名推断，无法判断的一律留空）' });

      const extra = String(cfg.extraPrompt || '').trim();
      const messages = [
        { role: 'system', content: SYSTEM_PROMPT + (extra ? '\n补充要求：' + extra : '') },
        { role: 'user', content },
      ];

      try {
        const raw = await callModel(messages, cfg);
        let fields = null, parseError = null;
        try { fields = parseModelFields(raw); } catch (e) { parseError = e.message; }
        if (!fields) return sendJson(res, 200, { ok: false, error: '模型返回解析失败：' + parseError, raw: String(raw).slice(0, 1500) });
        return sendJson(res, 200, { ok: true, fields, model: cfg.model || '' });
      } catch (e) {
        let msg = e.message || String(e);
        const hint = /image|multi-?modal|vision|图片|不支持|unsupported|invalid.content/i.test(msg)
          ? '（提示：当前 model 可能不支持图片输入，换成多模态模型再试，比如 Qwen-VL 系列）' : '';
        return sendJson(res, 502, { ok: false, error: msg + hint });
      }
    }

    if (p === '/file' && req.method === 'GET') {
      const fp = u.searchParams.get('path');
      if (!fp) return sendJson(res, 400, { error: '缺少 path' });
      return serveLocalFile(req, res, fp);
    }

    if (p === '/api/mkdir') {
      const body = await readBody(req);
      if (!body.dir) return sendJson(res, 400, { error: '缺少 dir' });
      fs.mkdirSync(body.dir, { recursive: true });
      return sendJson(res, 200, { ok: true });
    }

    return serveStatic(req, res, p);
  } catch (err) {
    return sendJson(res, 500, { error: err.message });
  }
});

/* 直接 node server-core.js 才监听端口；被别的脚本 require 时只提供工具函数 */
if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log('');
    console.log('  本地目录标注工具已启动');
    console.log('  地址：http://' + HOST + ':' + PORT);
    console.log('  按 Ctrl+C 停止');
    console.log('');
  });
}

module.exports = {
  readAnnotation, writeAnnotation, deriveGroup, normalizeGroup, emptyGroup, emptyRecord,
  recordsFromReportsArray, recordsToReportsArray, splitImageNames, syncPages,
  existingFileSet, annPathFor, jsonNameFor, isDir, listDir, ANN_FIELDS, GROUP_FIELDS,
};

