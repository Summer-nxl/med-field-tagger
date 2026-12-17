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
/* 药盒标注字段（一个末级文件夹 = 一组，组里按「药品种类」去重） */
const MED_FIELDS = ['药名', '品牌', '截止有效期', '数量', '规格', '包装规格', '批准文号', '生产企业', '专用标识'];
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
/* 药盒标注文件：同目录、<文件夹名>.med.json */
function medJsonNameFor(dir) { return path.basename(dir) + '.med.json'; }
function medPathFor(dir) { return path.join(dir, medJsonNameFor(dir)); }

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
 * 同一组里，有关联关系（多页报告）的多张图只算一份，其余文件各自算一份；.json 一律不算。
 * 药品种类**跨组去重**：药名 + 品牌都一致才算同一种（同一个药出现在好几个组只算 1 种）。 */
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
  let ann = null;
  try { ann = readAnnotation(dir); } catch (e) { ann = null; }
  const pages = (ann && ann.pages) || {};
  let nonMaster = 0;
  Object.keys(pages).forEach(n => {
    const pg = pages[n];
    if (pg && pg.page > 1 && pg.total > 1) nonMaster += 1;
  });
  acc.files += counts;
  acc.reports += Math.max(0, counts - nonMaster);
  // ★ 「报告」那一栏只算标注过的：标了文件的组才算一组，份数按标注文件折（多页关联算一份）
  const marked = Object.keys((ann && ann.records) || {}).length;
  if (marked) {
    acc.repGroups += 1;
    acc.repFiles += marked;
    acc.repReports += Math.max(0, marked - nonMaster);
  }
  // 药盒这边：只算标过药的组；药品种类**跨组也去重**（药名 + 品牌 都一致才算同一种）
  try {
    const med = readMedAnnotation(dir);
    const list = med.medicines || [];
    if (list.length) {
      acc.medGroups += 1;
      acc.medRaw += list.length;   // ★ 未去重的原始条数（各组相加），用来算「去掉了几个重复」
      list.forEach(m => {
        // ★ 判重不好把品牌漏掉：不同厂家的同名药是两种药（药名、品牌各自忽略空格后比）
        if (!acc.medKeys) acc.medKeys = new Set();
        acc.medKeys.add(medNameKey(m && m['药名']) + '\u0000' + medNameKey(m && m['品牌']));
      });
      // 这个组一共有多少张图参与药盒标注（去重，含主图和附图）
      const imgs = new Set();
      list.forEach(m => (Array.isArray(m['文件名称']) ? m['文件名称'] : []).forEach(x => x && imgs.add(x)));
      acc.medFiles += imgs.size;
    }
  } catch (e) { /* 读不出来就不算 */ }
}

function computeDirStats(dir) {
  const acc = { groups: 0, files: 0, reports: 0, medicines: 0, medGroups: 0, medFiles: 0, medRaw: 0, medDup: 0, repGroups: 0, repFiles: 0, repReports: 0, medKeys: null };
  if (dir && isDir(dir)) countReportsInLeaves(dir, acc);
  // 种药 = 整个目录里「药名 + 品牌」去重后的种类数（同名不同品牌算两种）
  acc.medicines = acc.medKeys ? acc.medKeys.size : 0;
  // 「已去重几种」= 各组相加 - 去重后；0 就是没有跨组重复
  acc.medDup = Math.max(0, acc.medRaw - acc.medicines);
  delete acc.medKeys;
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

/* ---------------- 药盒标注（一个末级文件夹 = 一组，组里是按药品名称去重后的清单） ----------------
 * 落盘格式：
 *   { "folder": "LJ-Record1",
 *     "medicines": [
 *       { "文件名称": ["A.jpg","B.jpg","C.jpg"], "药名": "...", "品牌": "...", "截止有效期": "", "数量": 2,
 *         "规格": "", "包装规格": "", "批准文号": "", "生产企业": "", "专用标识": "OTC" }
 *     ] }
 *   ★ 文件里**不写**「字段来源」：这份 json 是给别人看的标注文件，来源只是本工具在标注时自己记的
 *     内存线索（谁最先给了这个值 → 界面上分主图/附图、以主图为准全靠它）。落盘时剔掉、接口照旧返回，
 *     所以你这边存一次盘、界面上该灰的该亮的都不受影响；重开工具后来源自然忘掉，一切按「值有没有」来显示。
 *
 * 和报告的差别：
 *   - 一份报告 = 一个对象，图只能在它下面；药品可以「一张图多种药、一种药多张图」，
 *     同一张图（公用图）允许出现在多条药品的「文件名称」里。
 *   - 文件名称[0] = 主图：第一次标注这种药的那张图；后面的是关联图，关联图不再单独标注。
 *   - 组里按「药名」去重（忽略空格），同名药的图合并、空字段互通。
 */
function emptyMedicine(names) {
  const m = { '文件名称': Array.isArray(names) ? names.slice() : (names ? [String(names)] : []) };
  MED_FIELDS.forEach(k => { m[k] = ''; });
  return m;
}

function medNameKey(v) { return String(v == null ? '' : v).replace(/[\s　]+/g, ''); }

/* ---- 字段来源：这个值是「哪张图」最早给的（主图 or 附图） --------------------
 * 为什么非要记：一种药的 8 个字段只有一份（多图共用），填完保存后谁都看得出这个字段有值，
 * 但看不出这个值是最初在主图上写的、还是在附图上补的。界面上「主图」标记 + 以主图为准的锁定，
 * 都只能依据这个来源来做 —— 否则用户自己在附图上补的值，一保存就被标成主图、还改不动了。
 * 存法：{ "规格": "B.jpg" }，只记有值的字段、只记还在这条药图片列表里的图。
 * ★ 只在内存里转（接口返回带着它），**绝不进 json**：那份文件是给别人看的标注文件。
 */
function setMedSource(m, k, img) {
  if (!m || !k || !img) return;
  if (!m['字段来源'] || typeof m['字段来源'] !== 'object') m['字段来源'] = {};
  m['字段来源'][k] = String(img);
}
function pruneMedSources(m) {
  if (!m || !m['字段来源'] || typeof m['字段来源'] !== 'object') return;
  const names = Array.isArray(m['文件名称']) ? m['文件名称'] : [];
  const src = m['字段来源'];
  Object.keys(src).forEach(k => {
    const v = String(src[k] == null ? '' : src[k]).trim();
    // 字段空了 / 图已经不在那条药里了 → 这条来源没意义了
    if (!MED_FIELDS.includes(k) || !v || !names.includes(v) || !String(m[k] == null ? '' : m[k]).trim()) delete src[k];
  });
  if (!Object.keys(src).length) delete m['字段来源'];
}

/* 一条药品：字段收敛成字符串，图片名裁干净；数量是纯数字时存成数字，方便统计 */
function normalizeMedicine(raw) {
  const item = emptyMedicine([]);
  if (!raw || typeof raw !== 'object') return item;
  item['文件名称'] = splitImageNames(raw['文件名称']);
  MED_FIELDS.forEach(k => {
    const v = raw[k];
    item[k] = v == null ? '' : String(v).trim();
  });
  if (/^\d+$/.test(item['数量'])) item['数量'] = Number(item['数量']);
  const src = raw['字段来源'];
  if (src && typeof src === 'object' && !Array.isArray(src)) {
    MED_FIELDS.forEach(k => {
      const v = String(src[k] == null ? '' : src[k]).trim();
      if (v && item['文件名称'].includes(v) && String(item[k] == null ? '' : item[k]).trim()) setMedSource(item, k, v);
    });
    pruneMedSources(item);
  }
  return item;
}

/* 收拾药品清单：
 *   1) 图片去重；磁盘上已不存在的图直接扔掉
 *   2) 药名相同（忽略空格）**且图片有交集**的合并成一条：图并进来、空字段互相补
 *      ★ 同名但各管各的图 = 两种药，各留各的（比如你在新图上手动新增了一条同名药、
 *        就不该被别的主图吞掉；想挂上去用「🔗 关联药品」手动挂，挂上后自然就并成一条）
 *   3) 一张图都没有的、全字段空的，直接丢掉
 * fileSet 为 null 表示目录读不出来 → 不删图
 */
function mergeMedicines(list, fileSet) {
  const out = [];
  const byKey = {};          // 药名key → [记录, ...]：同名可以有好几条，各管自己那几张图
  let dropped = 0, merged = 0;
  (Array.isArray(list) ? list : []).forEach(raw => {
    const item = normalizeMedicine(raw);
    let names = item['文件名称'];
    if (fileSet) {
      const kept = names.filter(n => fileSet.has(n));
      dropped += names.length - kept.length;
      names = kept;
    }
    const seen = new Set();
    names = names.filter(n => { if (!n || seen.has(n)) { dropped++; return false; } seen.add(n); return true; });
    item['文件名称'] = names;
    pruneMedSources(item);   // 图被掏掉（磁盘上没了 / 重复）→ 指到它的来源也一起清掉
    if (!names.length) { dropped++; return; }
    const key = medNameKey(item['药名']);
    let ex = null;
    if (key) {
      const cands = byKey[key] || (byKey[key] = []);
      // ★ 只并「图片有交集」的那条 —— 一条药 = 一组图；两组图不重叠就是两条药
      ex = cands.filter(c => c['文件名称'].some(n => names.includes(n)))[0] || null;
    }
    if (ex) {
      merged++;
      item['文件名称'].forEach(n => { if (!ex['文件名称'].includes(n)) ex['文件名称'].push(n); });
      const itemSrc = (item['字段来源'] && typeof item['字段来源'] === 'object') ? item['字段来源'] : {};
      MED_FIELDS.forEach(k => {
        if (!String(ex[k] || '').trim() && String(item[k] || '').trim()) {
          ex[k] = item[k];
          if (itemSrc[k]) setMedSource(ex, k, itemSrc[k]);   // 值是谁给的，来源就是谁
        }
      });
      pruneMedSources(ex);
      return;
    }
    if (key) byKey[key].push(item);
    out.push(item);
  });
  return { medicines: out, dropped, merged };
}

function readMedAnnotation(dir) {
  const p = medPathFor(dir);
  const folder = path.basename(dir) || dir;
  const fileName = medJsonNameFor(dir);
  const st = statOrNull(p);
  if (!st) return { folder, fileName, jsonPath: p, exists: false, medicines: [] };
  try {
    const data = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
    const rawList = Array.isArray(data && data.medicines) ? data.medicines
      : Array.isArray(data && data['药品']) ? data['药品'] : [];
    const fileSet = existingFileSet(dir);
    const r = mergeMedicines(rawList, fileSet);
    // 读了才发现：有图丢了 / 有重名要合并 / 老文件里还留着「字段来源」→ 顺手写回，别等下一次保存
    const hadSrc = rawList.some(hasMedSource);
    const repaired = !!(r.dropped || r.merged || hadSrc);
    if (repaired) writeMedAnnotation(dir, r.medicines);
    return { folder, fileName, jsonPath: p, exists: true, medicines: r.medicines, repaired };
  } catch (e) {
    return { folder, fileName, jsonPath: p, exists: true, medicines: [], error: 'JSON 解析失败：' + e.message };
  }
}

/* 落盘用的副本：把「字段来源」剔掉。
 * json 是交给别人看的标注文件，里面只该有药名和 8 个字段的取值；来源是工具的内存线索，
 * 写进文件既没用（别人不看）又显得像残留字段。接口返回的那份**保持原样**，界面要靠它分主图/附图。 */
function medForDisk(m) {
  if (!m || typeof m !== 'object') return m;
  const out = {};
  Object.keys(m).forEach(k => { if (k !== '字段来源') out[k] = m[k]; });
  return out;
}
function hasMedSource(m) {
  const src = m && typeof m === 'object' ? m['字段来源'] : null;
  return !!(src && typeof src === 'object' && Object.keys(src).length);
}

function writeMedAnnotation(dir, medicines) {
  const p = medPathFor(dir);
  const folder = path.basename(dir) || dir;
  const r = mergeMedicines(medicines, existingFileSet(dir));
  // 磁盘上不带来源，内存/接口返回的那份带着
  const payload = { folder, medicines: r.medicines.map(medForDisk) };
  const tmp = p + '.tmp' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmp, p);
  return { payload, medicines: r.medicines, dropped: r.dropped, merged: r.merged };
}

/* ---------------- 药盒：标注完按药名给图片改名 ----------------
 * 规则：文件名 = 这张图里所有药名（去重、按标注顺序）用「+」连接 + 原扩展名。
 * 例：A 图里有 头孢克肟胶囊、布洛芬缓释胶囊 → 「头孢克肟胶囊+布洛芬缓释胶囊.jpg」
 * 重名不覆盖，自动加「 (2)」；改完同步两份 json 里的文件名（不改的话下次读会被当成“文件已删除”清掉）。
 */
const WIN_BAD_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;

function sanitizeMedName(s) {
  let v = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  v = v.replace(WIN_BAD_CHARS, '_');
  v = v.replace(/^[.\s]+|[.\s]+$/g, '');        // Windows 不允许结尾是点或空格
  v = v.replace(/\+/g, '＋');                    // 药名里的 + 换成全角，免得跟分隔符混淆
  return v.slice(0, 80);
}

/* 几个药名拼成一个文件名主体（自动去重、去空、控制总长度） */
function joinMedNames(names, maxLen) {
  const uniq = [];
  (Array.isArray(names) ? names : []).forEach(n => {
    const s = sanitizeMedName(n);
    if (s && !uniq.includes(s)) uniq.push(s);
  });
  const limit = maxLen || 150;
  let out = '';
  for (let i = 0; i < uniq.length; i++) {
    const s = uniq[i];
    if (!out) { out = s; continue; }
    if (out.length + 1 + s.length > limit) break;
    out += '+' + s;
  }
  return out;
}

function readJsonRaw(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { return null; }
}
function writeJsonRaw(p, obj) {
  const tmp = p + '.tmp' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, p);
}
function replaceInList(arr, from, to) {
  if (!Array.isArray(arr)) return false;
  let hit = false;
  for (let i = 0; i < arr.length; i++) if (arr[i] === from) { arr[i] = to; hit = true; }
  return hit;
}

/* 直接改 json 原文，不走 read/write 那套（它们会按磁盘现状淘汰“不存在的图”，
 * 而 from 刚刚才改名、to 刚出现，走那套会把刚改好的引用当成孤儿删掉） */
function fixRefsAfterRename(dir, from, to) {
  let medFixed = 0, reportFixed = 0;

  const mp = medPathFor(dir);
  if (statOrNull(mp)) {
    const data = readJsonRaw(mp);
    if (data) {
      const legacy = Array.isArray(data.medicines) ? null : (Array.isArray(data['药品']) ? data['药品'] : null);
      const list = Array.isArray(data.medicines) ? data.medicines : legacy;
      if (Array.isArray(list)) {
        let changed = false;
        list.forEach(m => {
          if (!m || typeof m !== 'object') return;
          let hit = replaceInList(m['文件名称'], from, to);
          // 落盘文件里不留「字段来源」：老版本写进去的顺手清掉（图改了名也不必再跟着改）
          if (Object.prototype.hasOwnProperty.call(m, '字段来源')) { delete m['字段来源']; hit = true; }
          if (hit) { changed = true; medFixed++; }
        });
        if (legacy) { data.medicines = list; delete data['药品']; changed = true; }
        if (changed) writeJsonRaw(mp, data);
      }
    }
  }

  const ap = annPathFor(dir);
  if (statOrNull(ap)) {
    const data = readJsonRaw(ap);
    if (data) {
      let changed = false;
      if (Array.isArray(data.reports)) {
        data.reports.forEach(r => {
          if (!r || typeof r !== 'object') return;
          let hit = replaceInList(r['文件名称'], from, to);
          if (replaceInList(r['包含图片'], from, to)) hit = true;
          if (hit) { changed = true; reportFixed++; }
        });
      }
      // 老格式 records 对象：键也要跟着换
      if (data.records && typeof data.records === 'object' && !Array.isArray(data.records)) {
        const rec = data.records[from];
        if (rec) {
          const order = Object.keys(data.records);
          const next = {};
          order.forEach(k => {
            if (k === from) { next[to] = rec; return; }
            next[k] = data.records[k];
          });
          data.records = next;
          replaceInList(rec['文件名称'], from, to);
          replaceInList(rec['包含图片'], from, to);
          changed = true; reportFixed++;
        }
      }
      if (changed) writeJsonRaw(ap, data);
    }
  }
  return { medFixed, reportFixed };
}

/* 把一张图按药名改名（真正动磁盘上的文件） */
function renameImageByNames(dir, fromName, names) {
  const from = String(fromName == null ? '' : fromName).trim();
  if (!from || /[\\/]/.test(from) || from === '.' || from === '..') return { ok: false, error: '文件名不合法：' + from };
  const fromPath = path.join(dir, from);
  let st = null;
  try { st = fs.statSync(fromPath); } catch (e) { /* 不存在 */ }
  if (!st || !st.isFile()) return { ok: false, error: '原图不存在：' + from };

  const ext = path.extname(from);
  const base = joinMedNames(names, 150);
  if (!base) return { ok: true, changed: false, from, to: from, reason: '还没有药名，不改名' };
  if (base + ext === from) return { ok: true, changed: false, from, to: from, reason: '名字已经是这个样子' };

  // ★ 撞不撞名不能把这张图自己算进去：否则叫「X (2).jpg」的图再存一次盘，就会被判成
  //   「跟它自己撞名」→ 序号一路上爬 (2) → (3) → (4)…，明明文件夹里只有两张同名图。
  const nameKey = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const selfKey = nameKey(fromPath);
  const clash = (name) => {
    const p = path.join(dir, name);
    return nameKey(p) !== selfKey && fs.existsSync(p);
  };

  let target = base + ext;
  let seq = 1;
  while (clash(target)) {
    seq++;
    if (seq > 99) return { ok: false, error: '同名文件太多，改不了名' };
    target = base + ' (' + seq + ')' + ext;
  }
  // 转一圈发现最合适的名字就是它现在的名字（自己已经是「X (2).jpg」这种）→ 不用动，序号不再涨
  if (nameKey(path.join(dir, target)) === selfKey) {
    return { ok: true, changed: false, from, to: from, reason: '已经是同名文件里的这一份（' + from + '）' };
  }
  try { fs.renameSync(fromPath, path.join(dir, target)); }
  catch (e) { return { ok: false, error: '改名失败：' + e.message }; }

  let fixed = { medFixed: 0, reportFixed: 0 };
  try { fixed = fixRefsAfterRename(dir, from, target); } catch (e) { /* json 改不动也不影响文件已改名 */ }
  return { ok: true, changed: true, from, to: target, file: target, medFixed: fixed.medFixed, reportFixed: fixed.reportFixed };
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

/* ---------- 药盒「规格 / 包装规格」的写法标准化 ---------- */
/* 模型常写口语：每袋6克 / 一盒12片 / 12片每盒 / 每盒12片 …
 * 统一成「数值+单位/单位」这种规整写法：6g/袋、0.25g/片、12片/盒、30粒/瓶。
 * kind = 'spec' → 规格（数值是含量，分母是片/袋/粒/支…）；
 * kind = 'pack' → 包装规格（数值是件数，分母是盒/瓶/罐…）。
 * 认不出来的原样返回（只去首尾空格和全角），绝不瞎猜。 */
const QTY_CN_DIGIT = { '零': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
const QTY_UNITS = ['万单位', '毫克', '毫升', '微克', '片', '粒', '袋', '支', '丸', '贴', '枚', '板', '盒', '瓶', '罐', '包', '箱', '克', '升', 'ml', 'mg', 'μg', 'ug', 'g', 'l', 'iu'];
const QTY_U = '(?:' + QTY_UNITS.join('|') + ')';
const QTY_N = '(\\d+(?:\\.\\d+)?)';

function qtyCnToNum(str) {
  if (!str || !/^[零一两二三四五六七八九十百]+$/.test(str)) return '';
  let total = 0, num = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charAt(i);
    if (QTY_CN_DIGIT[ch] != null) num = QTY_CN_DIGIT[ch];
    else if (ch === '十') { total += (num || 1) * 10; num = 0; }
    else if (ch === '百') { total += (num || 1) * 100; num = 0; }
  }
  return String(total + num);
}

/* 单个单位收敛：克→g、毫克→mg、毫升→ml、微克/μg/mcg→ug、盒装→盒、大写→小写 */
function qtyFixUnit(u) {
  let s = String(u == null ? '' : u).trim();
  if (!s) return '';
  s = s.replace(/(盒|瓶|罐|包|箱|袋|支|片|粒|丸|贴|枚|板)装$/, '$1');
  if (/^[\u4e00-\u9fa5]+$/.test(s)) {
    if (s === '微克') return 'ug';
    if (s === '毫克') return 'mg';
    if (s === '克') return 'g';
    if (s === '毫升') return 'ml';
    if (s === '升') return 'l';
    return s;
  }
  const low = s.toLowerCase();
  if (low === 'μg' || low === 'mcg' || low === 'ug') return 'ug';
  if (low === 'u') return 'iu';
  if (low === 'mg' || low === 'g' || low === 'ml' || low === 'l' || low === 'iu') return low;
  return s;
}

function qtyIsUnit(s) {
  const ok = new RegExp('^(?:' + QTY_UNITS.join('|') + ')$', 'i');
  return ok.test(String(s || ''));
}

/* 分母：去掉「装」「（）里的备注」，必须正好是一个已知单位才认，否则返回空 */
function qtyDen(x) {
  const t = String(x || '').replace(/装$/, '').replace(/[（(][^）)]*[）)]/g, '').trim();
  return qtyIsUnit(t) ? qtyFixUnit(t) : '';
}

function normMedQty(raw, kind) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  s = s.replace(/[\uFF01-\uFF5E]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))   // 全角 → 半角
       .replace(/[\s\u3000]+/g, '')
       .replace(/／/g, '/')
       .replace(/^(?:净含量|规格|包装规格|装量|含量)[:：]?/, '')
       .replace(/^(?:约|大约|大概)/, '')
       .replace(/(?:约|左右|上下)$/, '');
  if (!s) return '';
  // 一盒12片 → 每盒12片（这条记录自己的「数量」字段另有，这里只关心/盒 这种分母）
  s = s.replace(new RegExp('^[一1两](' + QTY_U + ')(?=[0-9])'), '每$1');
  // 中文数字 → 阿拉伯数字（十二片 → 12片）
  s = s.replace(new RegExp('[零一两二三四五六七八九十百]+(?=[0-9]|' + QTY_U + ')'), t => qtyCnToNum(t) || t);

  let m;
  // 0) 2盒100粒 → 100粒/盒（前面先说装了几盒，后面才是一盒的量）
  m = new RegExp('^' + QTY_N + '(盒|瓶|罐|包|箱|兜|板)' + QTY_N + '(' + QTY_U + ')$').exec(s);
  if (m) return m[3] + qtyFixUnit(m[4]) + '/' + qtyFixUnit(m[2]);
  // 1) 已经是 a/b：只收拾单位和分母（6g/袋、100mg/片、12片/盒、30粒/瓶）
  m = new RegExp('^' + QTY_N + '(' + QTY_U + ')/(.+)$').exec(s);
  if (m) {
    const den = qtyDen(m[3]);
    if (den) return m[1] + qtyFixUnit(m[2]) + '/' + den;
  }
  // 2) 每袋6克 → 6g/袋；每片0.25g → 0.25g/片；每盒12片 → 12片/盒
  m = new RegExp('^每(' + QTY_U + ')' + QTY_N + '(' + QTY_U + ')?$').exec(s);
  if (m) {
    const unit = qtyFixUnit(m[3] || '');
    const den = qtyFixUnit(m[1]);
    return unit ? m[2] + unit + '/' + den : m[2] + den;
  }
  // 3) 12片每盒 / 12片盒 → 12片/盒
  m = new RegExp('^' + QTY_N + '(' + QTY_U + ')(?:每|一)?(' + QTY_U + ')$').exec(s);
  if (m) return m[1] + qtyFixUnit(m[2]) + '/' + qtyFixUnit(m[3]);
  // 4) 单个量：6克 → 6g（分母认不出来就不编）
  m = new RegExp('^' + QTY_N + '(' + QTY_U + ')$').exec(s);
  if (m) return m[1] + qtyFixUnit(m[2]);
  // 5) 认不出来 → 原样（只做过上面的清洗）
  return s;
}

const MED_SYSTEM_PROMPT = [
  '你是药品包装识别助手。阅读用户提供的图片，抽取图片里出现的所有药品（一种药一条记录）。',
  '要求：',
  '1. 只输出一个 JSON 对象，格式必须是：{"药品":[ {...}, {...} ]}，不要输出任何解释、前后缀或代码块标记；',
  '2. 数组里每条记录必须包含这 9 个键：药名、品牌、截止有效期、数量、规格、包装规格、批准文号、生产企业、专用标识；',
  '3. 一张图里同时出现几种药，就输出几条记录，每种药一条；同一种药在一张图里有多盒/多罐，只输出一条；',
  '4. 找不到的字段填空字符串 ""；',
  '5. 药名照包装上的商品名 / 通用名原样抄，不要自行补全、翻译或猜成分；',
  '6. 品牌照包装上的商标 / 品牌名抄（如 云南白药、芬必得、999）；生产企业不是品牌，别把厂名当品牌；看不清留空；',
  '7. 截止有效期照包装上的日期抄，能规范成 YYYY-MM-DD 或 YYYY-MM 就规范化；看不清留空；',
  '8. 数量只数这一张图里能数出来的盒数 / 罐数（例如 2），跨图片不累计，也不要把一盒拆成几板去数；',
  '9. 规格写「含量+单位/最小包装」这种规整格式（如 6g/袋、0.25g/片、10mg/粒、5ml/支），不要写「每袋6克」这类口语，也不是整盒总量；看不清留空；',
  '10. 包装规格写「件数+片/粒/袋 + /盒|/瓶|/罐」这种规整格式（如 12片/盒、30粒/瓶、20袋/盒），不要和规格搞混，也不要写成含量（如 6g）；看不清留空；',
  '11. 批准文号照抄（如 国药准字H20060360），生产企业照抄包装上的全称；',
  '12. 专用标识优先写 OTC 或 Rx（处方药写 Rx）、非处方药写 OTC；包装上还有其他强制标识（外用、精神药品、麻醉药品）也照抄；没有就留空；',
  '13. 这张图里没有任何药品包装（比如只是说明书的一部分），返回 {"药品":[]}。',
].join('\n');

const MED_FIELD_ALIAS = {
  'name': '药名', 'drugname': '药名', 'drug_name': '药名', 'medname': '药名', '药品名': '药名', '名称': '药名', '通用名': '药名',
  'brand': '品牌', 'brandname': '品牌', 'brand_name': '品牌', 'trademark': '品牌', '商标': '品牌', '品牌名': '品牌', '牌号': '品牌', '产品品牌': '品牌',
  'expiry': '截止有效期', 'exp': '截止有效期', 'expire': '截止有效期', 'expiration': '截止有效期', 'expirydate': '截止有效期', '有效期': '截止有效期', '失效日期': '截止有效期', '失效期': '截止有效期',
  'count': '数量', 'qty': '数量', 'quantity': '数量', 'amount': '数量', '盒数': '数量',
  'spec': '规格', 'strength': '规格', '含量': '规格',
  'packagespec': '包装规格', 'package_spec': '包装规格', 'package': '包装规格', 'packing': '包装规格', '包装': '包装规格', '每盒数量': '包装规格',
  'approval': '批准文号', 'approvalnumber': '批准文号', 'approval_number': '批准文号', '批文号': '批准文号', '注册证号': '批准文号', '国药准字': '批准文号',
  'manufacturer': '生产企业', 'factory': '生产企业', 'company': '生产企业', '生产厂家': '生产企业', '厂商': '生产企业',
  'otc': '专用标识', 'mark': '专用标识', 'flag': '专用标识', '标识': '专用标识', '处方类型': '专用标识',
};

/* 模型返回 → 药品数组：只留 9 个字段，空记录的丢掉 */
function parseMedFields(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '').trim();
  const i = s.indexOf('{'), j = s.lastIndexOf('}');
  const ai = s.indexOf('['), aj = s.lastIndexOf(']');
  let arr = null;
  if (ai >= 0 && aj > ai && (i < 0 || ai < i)) {
    try { arr = JSON.parse(s.slice(ai, aj + 1)); } catch (e) { arr = null; }
  }
  if (!arr) {
    if (i < 0 || j <= i) throw new Error('模型返回内容里没有 JSON 对象');
    const obj = JSON.parse(s.slice(i, j + 1));
    ['药品', 'medicines', 'drugs', 'items', 'list', 'data'].some(k => {
      if (Array.isArray(obj[k])) { arr = obj[k]; return true; }
      return false;
    });
    if (!arr && MED_FIELDS.some(k => k in obj)) arr = [obj];   // 只识别出一种药，模型直接给了单条
  }
  const out = [];
  (Array.isArray(arr) ? arr : []).forEach(item => {
    if (!item || typeof item !== 'object') return;
    const m = {};
    let any = false;
    MED_FIELDS.forEach(k => {
      const v = item[k];
      m[k] = v == null ? '' : String(v).trim();
      if (m[k]) any = true;
    });
    // 中文键没给、只给了英文别名（spec / approval / manufacturer …）→ 再按别名补空位；两边都有时以中文为准
    Object.keys(item).forEach(k => {
      if (MED_FIELDS.includes(k)) return;
      const target = MED_FIELD_ALIAS[k] || MED_FIELD_ALIAS[String(k).toLowerCase()];
      if (!target || m[target]) return;
      const v = item[k];
      if (v == null) return;
      m[target] = String(v).trim();
      if (m[target]) any = true;
    });
    if (!any) return;
    // 规格 / 包装规格统一成「数值+单位/单位」（6g/袋、12片/盒）；模型写口语也能扳回来
    m['规格'] = normMedQty(m['规格'], 'spec');
    m['包装规格'] = normMedQty(m['包装规格'], 'pack');
    if (/^\d+$/.test(m['数量'])) m['数量'] = Number(m['数量']);
    out.push(m);
  });
  if (!out.length) throw new Error('模型返回的 JSON 里没有识别到药品');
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

    if (p === '/api/med/annotation' && req.method === 'GET') {
      const dir = u.searchParams.get('dir');
      if (!dir || !isDir(dir)) return sendJson(res, 400, { error: '目录不存在' });
      return sendJson(res, 200, readMedAnnotation(dir));
    }

    if (p === '/api/med/annotation' && req.method === 'POST') {
      const body = await readBody(req);
      const dir = body.dir;
      if (!dir || !isDir(dir)) return sendJson(res, 400, { error: '目录不存在：' + dir });
      const list = Array.isArray(body.medicines) ? body.medicines : [];
      const saved = writeMedAnnotation(dir, list);
      return sendJson(res, 200, {
        ok: true, jsonPath: medPathFor(dir), count: saved.medicines.length,
        medicines: saved.medicines, dropped: saved.dropped || 0, merged: saved.merged || 0,
      });
    }

    /* 药盒：按药名给图片改名（多个药名用 + 连接），真的动磁盘 */
    if (p === '/api/med/rename' && req.method === 'POST') {
      const body = await readBody(req);
      const dir = body.dir;
      if (!dir || !isDir(dir)) return sendJson(res, 400, { error: '目录不存在：' + dir });
      const r = renameImageByNames(dir, body.from, body.names);
      return sendJson(res, r.ok === false ? 400 : 200, r);
    }

    /* 药盒：这些图已经参与过药品标注（给左侧树打「标」用） */
    if (p === '/api/med/names') {
      const dir = u.searchParams.get('dir');
      if (!dir || !isDir(dir)) return sendJson(res, 400, { error: '目录不存在' });
      const info = readMedAnnotation(dir);
      const names = [];
      (info.medicines || []).forEach(m => splitImageNames(m['文件名称']).forEach(n => {
        if (!names.includes(n)) names.push(n);
      }));
      return sendJson(res, 200, {
        dir, exists: !!info.exists, count: (info.medicines || []).length, names,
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
          if (!d || !isDir(d)) return { path: d, exists: false, done: false, count: 0, medDone: false, medCount: 0 };
          const info = readAnnotation(d);
          const g = info.group || {};
          const done = !!info.exists && GROUP_FIELDS.every(k => String(g[k] == null ? '' : g[k]).trim() !== '');
          let medCount = 0;
          try { medCount = (readMedAnnotation(d).medicines || []).length; } catch (e) { /* 忽略 */ }
          return {
            path: d, exists: !!info.exists, done, count: Object.keys(info.records || {}).length,
            medCount, medDone: medCount > 0,
          };
        } catch (e) {
          return { path: d, exists: false, done: false, count: 0, medDone: false, medCount: 0, error: e.message };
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
      const isMed = body.mode === 'med';
      const content = [];
      const hint = String(body.hint || body.name || '');
      if (hint) content.push({ type: 'text', text: '文件名（仅供参考，可能不准确）：' + hint });
      const parts = Array.isArray(body.parts) ? body.parts : [];
      let hasImage = false, hasText = false;
      for (const pt of parts) {
        if (!pt || typeof pt !== 'object') continue;
        if (pt.type === 'text' && pt.text) {
          content.push({ type: 'text', text: (isMed ? '包装上的文字内容：\n' : '报告文本内容：\n') + String(pt.text).slice(0, 20000) });
          hasText = true;
        } else if (pt.type === 'image' && pt.dataUrl) {
          content.push({ type: 'image_url', image_url: { url: String(pt.dataUrl) } });
          hasImage = true;
        }
      }
      if (!hasImage && !hasText) content.push({ type: 'text', text: '（用户没有提供图片或文本，请只依据文件名推断，无法判断的一律留空）' });

      const extra = String(cfg.extraPrompt || '').trim();
      const basePrompt = isMed ? MED_SYSTEM_PROMPT : SYSTEM_PROMPT;
      const messages = [
        { role: 'system', content: basePrompt + (extra ? '\n补充要求：' + extra : '') },
        { role: 'user', content },
      ];

      try {
        const raw = await callModel(messages, cfg);
        if (isMed) {
          let medicines = null, perr = null;
          try { medicines = parseMedFields(raw); } catch (e) { perr = e.message; }
          if (!medicines) return sendJson(res, 200, { ok: false, mode: 'med', error: '模型返回解析失败：' + perr, raw: String(raw).slice(0, 1500) });
          return sendJson(res, 200, { ok: true, mode: 'med', medicines, model: cfg.model || '' });
        }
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
  readMedAnnotation, writeMedAnnotation, mergeMedicines, normalizeMedicine, emptyMedicine,
  medPathFor, medJsonNameFor, MED_FIELDS, parseMedFields, MED_SYSTEM_PROMPT, normMedQty,
  renameImageByNames, joinMedNames, sanitizeMedName, setMedSource, pruneMedSources,
  computeDirStats,
};

