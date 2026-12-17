'use strict';
/* =========================================================================
 * 网页版（GitHub Pages）适配层
 * -------------------------------------------------------------------------
 * 本地版靠 Node 服务读写磁盘；网页版用浏览器 File System Access API
 * （Chrome / Edge 桌面版）直接拿用户授权的文件夹句柄，读写同一套标注 json。
 *
 * 设计原则：
 *  1) 前端 app.js 一行不用改它的业务逻辑 —— 这里把 window.fetch 接过来，
 *     /api/* 与 /file?path= 全部改为在浏览器里算。
 *  2) 标注 json 的结构、字段收敛规则（normalizeType / syncPages / 组汇总 …
 *     ）与 server-core.js 保持同一口径，落盘格式完全一致。
 *  3) 路径用「根文件夹名 + / 子级」这种合成路径（例：优优医伴/2024/张伟），
 *     只在本页面内有意义；真实磁盘路径不会出现在网页里。
 * ========================================================================= */
(function () {
  if (window.__WK_FS__) return;
  window.__WK_FS__ = true;

  const WK = (window.WK = {
    rootHandle: null,
    rootName: '',          // 选择器里选中的根文件夹名（合成路径的第一段）
    handles: new Map(),    // 合成路径 -> FileSystemDirectoryHandle
    blobUrls: new Map(),   // 合成文件路径 -> blob: URL（图片 / 视频预览用）
    annCache: new Map(),   // 合成路径 -> { mtime, raw, data }
    collator: new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' }),
  });

  /* ---------------- 常量（与 server-core.js 一致） ---------------- */
  const IMG_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.svg', '.ico', '.avif']);
  const TEXT_EXT = new Set(['.txt', '.md', '.json', '.csv', '.log', '.xml', '.html', '.js', '.ts', '.ini', '.yml', '.yaml']);
  const ANN_FIELDS = ['文件名称', '姓名', '报告时间', '医院', '科室', '报告名称', '报告类型'];
  const GROUP_FIELDS = ['日期', '医院', '科室', '类型'];
  const REPORT_TYPES = ['病历', '报告单', '处方', '费用清单', '其他'];
  const MED_FIELDS = ['药名', '品牌', '截止有效期', '数量', '规格', '包装规格', '批准文号', '生产企业', '专用标识'];
  const TYPE_LEVEL2 = {
    '病历': ['门诊病历', '住院病案首页', '入院记录', '病程记录', '出院小结', '出院记录',
             '手术记录', '麻醉记录', '诊断证明', '诊断证明书', '转诊单'],
    '报告单': ['检验报告', '检验报告单', '影像报告', '影像诊断报告', '功能检查报告',
               '内镜报告', '病理报告', '体检报告'],
    '处方': ['门诊处方', '长期医嘱单', '临时医嘱单', '医嘱单', '输液单', '注射单', '输液/注射单'],
    '费用清单': ['门诊费用清单', '住院费用清单', '费用清单', '收费票据', '收费明细'],
    '其他': ['检查申请单', '护理记录', '无法识别单据'],
  };
  const TYPE_MAP = (function () {
    const m = {};
    Object.keys(TYPE_LEVEL2).forEach(function (lv1) {
      TYPE_LEVEL2[lv1].forEach(function (lv2) { m[lv2] = lv1; });
      m[lv1] = lv1;
    });
    return m;
  })();
  function normalizeType(raw) {
    const s = String(raw == null ? '' : raw).replace(/[\s　]+/g, '');
    if (!s) return '';
    if (REPORT_TYPES.includes(s)) return s;
    const keys = Object.keys(TYPE_MAP).sort(function (a, b) { return b.length - a.length; });
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k.length >= 2 && s.indexOf(k) >= 0) return TYPE_MAP[k];
    }
    if (/费用|收费|票据|明细|清单|结算|发票/.test(s)) return '费用清单';
    if (/医嘱|处方|用药|注射|输液|外敷/.test(s)) return '处方';
    if (/病历|病案|入院|出院|病程|手术|麻醉|诊断证明|转诊|首页/.test(s)) return '病历';
    if (/报告|检验|化验|检查|影像|内镜|病理|体检|超声|彩超|B超|心电图|CT|MR|X光|DR|放射|核磁|血常规|尿常规|便常规|生化|血型|凝血|培养/.test(s)) return '报告单';
    return '';
  }

  /* ---------------- 路径小工具（合成路径） ---------------- */
  function normPath(p) {
    return String(p == null ? '' : p).replace(/\\/g, '/').replace(/\/+$/, '');
  }
  function baseName(p) {
    p = normPath(p);
    const i = p.lastIndexOf('/');
    return i < 0 ? p : p.slice(i + 1);
  }
  function parentPath(p) {
    p = normPath(p);
    const i = p.lastIndexOf('/');
    if (i < 0) return null;
    return i === 0 ? '/' : p.slice(0, i);
  }
  function joinPath(dir, name) { return normPath(dir) + '/' + name; }
  function extOfW(name) {
    const m = /\.([^.\/\\]+)$/.exec(String(name || ''));
    return m ? '.' + m[1].toLowerCase() : '';
  }

  /* ---------------- 目录句柄解析 + 列目录 ---------------- */
  async function dirHandleAt(p) {
    if (!WK.rootHandle) throw new Error('还没有选择目录');
    p = normPath(p);
    const root = normPath(WK.rootName);
    if (p === root) return WK.rootHandle;
    if (!root || p.indexOf(root + '/') !== 0) throw new Error('目录不存在或不可访问：' + p);
    let cur = WK.rootHandle, acc = root;
    const segs = p.slice(root.length + 1).split('/').filter(Boolean);
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      const next = acc + '/' + seg;
      let h = WK.handles.get(next);
      if (!h) {
        try { h = await cur.getDirectoryHandle(seg); }
        catch (e) { throw new Error('目录不存在或不可访问：' + next); }
        WK.handles.set(next, h);
      }
      cur = h; acc = next;
    }
    return cur;
  }
  async function hasChildDir(handle) {
    try {
      for await (const [name, h] of handle.entries()) {   // eslint-disable-line no-unused-vars
        if (h.kind === 'directory') return true;
      }
    } catch (e) { /* 读不出来当没有子目录 */ }
    return false;
  }
  async function listDir(p) {
    p = normPath(p);
    const handle = await dirHandleAt(p);
    const dirs = [], files = [];
    for await (const [name, h] of handle.entries()) {
      if (h.kind === 'directory') {
        const cp = p + '/' + name;
        WK.handles.set(cp, h);
        dirs.push({ name: name, path: cp, type: 'dir', hasChildren: await hasChildDir(h) });
      } else {
        let size = 0, mtime = 0;
        try { const f = await h.getFile(); size = f.size; mtime = f.lastModified; } catch (e) { /* 忽略 */ }
        const ext = extOfW(name);
        files.push({
          name: name, path: p + '/' + name, type: 'file', ext: ext,
          kind: IMG_EXT.has(ext) ? 'image' : ext === '.pdf' ? 'pdf' : TEXT_EXT.has(ext) ? 'text' : 'other',
          size: size, mtime: mtime,
        });
      }
    }
    const c = WK.collator;
    dirs.sort(function (a, b) { return c.compare(a.name, b.name); });
    files.sort(function (a, b) { return c.compare(a.name, b.name); });
    return { dirs: dirs, files: files };
  }
  function fileSetOf(files) {
    const s = new Set();
    files.forEach(function (f) { s.add(f.name); });
    return s;
  }
  async function existingFileSet(p) {
    try { return fileSetOf((await listDir(p)).files); } catch (e) { return null; }
  }

  /* ---------------- 单文件读写 ---------------- */
  async function fileHandleAt(filePath, create) {
    const dir = parentPath(filePath);
    const dh = await dirHandleAt(dir);
    try { return await dh.getFileHandle(baseName(filePath), { create: !!create }); }
    catch (e) { throw new Error('文件不存在：' + normPath(filePath)); }
  }
  async function readTextFile(filePath) {
    const fh = await fileHandleAt(filePath, false);
    const f = await fh.getFile();
    return f.text();
  }
  async function writeTextFile(filePath, text) {
    const fh = await fileHandleAt(filePath, true);
    const w = await fh.createWritable();
    await w.write(text);
    await w.close();
  }
  async function fileExists(filePath) {
    try { await fileHandleAt(filePath, false); return true; } catch (e) { return false; }
  }
  /* 页面里 <img>/<video>/<iframe>/<a> 用的 blob URL（真实文件内容出不了本机） */
  function fileUrlFor(filePath) {
    const key = normPath(filePath);
    if (WK.blobUrls.has(key)) return Promise.resolve(WK.blobUrls.get(key));
    return fileHandleAt(key, false).then(function (fh) { return fh.getFile(); }).then(function (f) {
      const u = URL.createObjectURL(f);
      WK.blobUrls.set(key, u);
      return u;
    });
  }

  /* ---------------- 标注：读写与收敛（照 server-core.js 口径） ---------------- */
  function emptyGroup() {
    const g = {};
    GROUP_FIELDS.forEach(function (k) { g[k] = ''; });
    return g;
  }
  function deriveGroup(records) {
    const list = Object.keys(records || {}).map(function (name) { return { name: name, rec: records[name] || {} }; });
    function rank(r) {
      const i = REPORT_TYPES.indexOf(String(r['报告类型'] || '').trim());
      return i < 0 ? REPORT_TYPES.length : i;
    }
    const sorted = list.slice().sort(function (a, b) { return rank(a.rec) - rank(b.rec); });
    function pick(field) {
      for (let i = 0; i < sorted.length; i++) {
        const v = String(sorted[i].rec[field] || '').trim();
        if (v) return v;
      }
      return '';
    }
    const seen = [];
    sorted.forEach(function (x) {
      const t = String(x.rec['报告类型'] || '').trim();
      if (t && seen.indexOf(t) < 0) seen.push(t);
    });
    return { '日期': pick('报告时间'), '医院': pick('医院'), '科室': pick('科室'), '类型': seen.join('、') };
  }
  function normalizeGroup(g) {
    const out = emptyGroup();
    if (g && typeof g === 'object') {
      GROUP_FIELDS.forEach(function (k) { out[k] = g[k] == null ? '' : String(g[k]).trim(); });
    }
    return out;
  }
  function mergeGroup(manual, derived) {
    const out = emptyGroup();
    GROUP_FIELDS.forEach(function (k) {
      const m = manual && manual[k] ? String(manual[k]).trim() : '';
      out[k] = m || (derived && derived[k]) || '';
    });
    return out;
  }
  function emptyRecord(name) {
    return { '文件名称': name, '姓名': '', '报告时间': '', '医院': '', '科室': '', '报告名称': '', '报告类型': '' };
  }
  function splitImageNames(v) {
    if (Array.isArray(v)) return v.map(function (n) { return String(n == null ? '' : n).trim(); }).filter(Boolean);
    if (typeof v === 'string') return v.split(/[、,，;；\n\r|]+/).map(function (n) { return n.trim(); }).filter(Boolean);
    return [];
  }
  function recordsFromReportsArray(arr) {
    const out = {};
    (Array.isArray(arr) ? arr : []).forEach(function (item) {
      if (!item || typeof item !== 'object') return;
      const names = splitImageNames(item['文件名称']);
      if (!names.length) return;
      const anchor = names[0];
      const rec = emptyRecord(anchor);
      ANN_FIELDS.forEach(function (f) {
        if (f === '文件名称') return;
        const v = item[f];
        rec[f] = v == null ? '' : String(v);
      });
      if (names.length > 1) { rec['报告页数'] = names.length; rec['包含图片'] = names.slice(); }
      if (!out[anchor]) out[anchor] = rec;
      else Object.assign(out[anchor], rec);
    });
    return out;
  }
  function recordsToReportsArray(records, pages, fileSet) {
    const out = [];
    const done = new Set();
    Object.keys(records || {}).forEach(function (name) {
      if (done.has(name)) return;
      const pg = pages && pages[name];
      if (pg && pg.page > 1) return;
      const rec = records[name] || {};
      let names = [name];
      if (pg && pg.total > 1) {
        names = [name].concat((Array.isArray(rec['包含图片']) ? rec['包含图片'] : []).filter(function (n) { return n !== name; }));
      }
      if (fileSet) names = names.filter(function (n) { return fileSet.has(n); });
      if (!names.length) return;
      names.forEach(function (n) { done.add(n); });
      const item = { '文件名称': names };
      ANN_FIELDS.forEach(function (f) {
        if (f === '文件名称') return;
        const v = rec[f];
        item[f] = v == null ? '' : String(v);
      });
      if (names.length > 1) item['报告页数'] = names.length;
      out.push(item);
    });
    return out;
  }
  function syncPages(records, fileSet) {
    const pages = {};
    const claimed = new Set();
    Object.keys(records).forEach(function (anchor) {
      const rec = records[anchor];
      if (!rec || typeof rec !== 'object' || !Array.isArray(rec['包含图片'])) return;
      if (claimed.has(anchor)) { delete rec['报告页数']; delete rec['包含图片']; return; }
      const out = [anchor];
      if (fileSet && !fileSet.has(anchor)) out.length = 0;
      if (out.length) rec['包含图片'].forEach(function (n) {
        if (typeof n !== 'string') return;
        const name = n.trim();
        if (!name || out.indexOf(name) >= 0) return;
        if (fileSet && !fileSet.has(name)) return;
        if (claimed.has(name)) return;
        out.push(name);
      });
      if (out.length < 2) { delete rec['报告页数']; delete rec['包含图片']; return; }
      out.forEach(function (n) { claimed.add(n); });
      const total = out.length;
      delete rec['报告页数']; delete rec['包含图片'];
      rec['报告页数'] = total;
      rec['包含图片'] = out;
      pages[anchor] = { anchor: anchor, page: 1, total: out.length };
      out.slice(1).forEach(function (n, i) { pages[n] = { anchor: anchor, page: i + 2, total: out.length }; });
    });
    return pages;
  }
  function migrateLegacyLinks(data, records) {
    const links = data && data.links;
    if (!links || typeof links !== 'object' || Array.isArray(links)) return false;
    let touched = 0;
    Object.keys(links).forEach(function (child) {
      const anchor = links[child];
      if (!child || !anchor || typeof anchor !== 'string' || child === anchor) return;
      let root = anchor, guard = 0;
      const seen = new Set([child]);
      while (links[root] && guard++ < 64) {
        if (seen.has(root)) return;
        seen.add(root);
        root = links[root];
      }
      if (!root || typeof root !== 'string' || root === child) return;
      const rec = records[root];
      if (!rec || typeof rec !== 'object') return;
      const list = Array.isArray(rec['包含图片']) ? rec['包含图片'] : (rec['包含图片'] = [root]);
      if (list.indexOf(child) < 0) { list.push(child); touched++; }
    });
    return touched > 0;
  }
  function assignRecordFields(target, src) {
    ANN_FIELDS.forEach(function (f) {
      if (f === '文件名称') return;
      const v = src[f];
      target[f] = v == null ? '' : String(v);
    });
    return target;
  }
  function ensureChildRecords(records, pages) {
    Object.keys(pages).forEach(function (name) {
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
  function missingAnnotationFiles(records, fileSet, annName) {
    const missing = new Set();
    if (!fileSet) return missing;
    Object.keys(records).forEach(function (name) {
      if (annName && name === annName) { missing.add(name); return; }
      if (!fileSet.has(name)) missing.add(name);
      const rec = records[name];
      if (!rec || !Array.isArray(rec['包含图片'])) return;
      rec['包含图片'].forEach(function (n) {
        if (typeof n !== 'string') return;
        const ref = n.trim();
        if (ref && !fileSet.has(ref)) missing.add(ref);
      });
    });
    return missing;
  }
  function pruneMissingRecords(records, fileSet, annName) {
    const dropped = [];
    if (!fileSet) return dropped;
    Object.keys(records).forEach(function (name) {
      if (annName && name === annName) { delete records[name]; return; }
      if (!fileSet.has(name)) { delete records[name]; dropped.push(name); }
    });
    return dropped;
  }
  async function readExistingPagesMeta(jsonPath) {
    const out = {};
    try {
      const data = JSON.parse((await readTextFile(jsonPath)).replace(/^\uFEFF/, ''));
      let recs = {};
      if (data && Array.isArray(data.reports)) recs = recordsFromReportsArray(data.reports);
      else if (data && data.records && typeof data.records === 'object') recs = data.records;
      Object.keys(recs).forEach(function (n) {
        const r = recs[n];
        if (r && typeof r === 'object' && Array.isArray(r['包含图片'])) out[n] = r['包含图片'];
      });
    } catch (e) { /* 没有 / 坏文件 */ }
    return out;
  }
  async function readExistingGroup(jsonPath) {
    try {
      const data = JSON.parse((await readTextFile(jsonPath)).replace(/^\uFEFF/, ''));
      if (data && data.group && typeof data.group === 'object') return data.group;
    } catch (e) { /* 忽略 */ }
    return null;
  }
  async function persistAnnotationRepair(jsonPath, folder, data, records, groupSource, derived, fileSet, pages) {
    const group = groupSource === 'manual' ? normalizeGroup(data && data.group) : derived;
    const payload = { folder: folder, group: group, groupSource: groupSource, reports: recordsToReportsArray(records, pages, fileSet) };
    await writeTextFile(jsonPath, JSON.stringify(payload, null, 2));
  }
  function annPathsFor(dirPath) {
    const folder = baseName(dirPath);
    const fileName = folder + '.json';
    return { folder: folder, fileName: fileName, jsonPath: joinPath(dirPath, fileName) };
  }

  async function readAnnotation(dirPath) {
    const P = annPathsFor(dirPath);
    let exists = false;
    try { exists = await fileExists(P.jsonPath); } catch (e) { exists = false; }
    if (!exists) {
      const dg = emptyGroup();
      return { folder: P.folder, fileName: P.fileName, jsonPath: P.jsonPath, exists: false, groupSource: 'auto', group: dg, derived: dg, records: {}, pages: {} };
    }
    let data;
    try {
      const raw = await readTextFile(P.jsonPath);
      data = JSON.parse(raw.replace(/^\uFEFF/, ''));
    } catch (e) {
      const dg = emptyGroup();
      return { folder: P.folder, fileName: P.fileName, jsonPath: P.jsonPath, exists: true, groupSource: 'auto', group: dg, derived: dg, records: {}, pages: {}, error: 'JSON 解析失败：' + e.message };
    }
    const legacyRecs = (data && data.records && typeof data.records === 'object' && !Array.isArray(data.records)) ? data.records : null;
    const records = legacyRecs || recordsFromReportsArray(data && data.reports);

    let typeFixed = 0;
    const fixedDetail = [];
    Object.keys(records).forEach(function (fn) {
      const rec = records[fn];
      if (!rec || typeof rec !== 'object') return;
      const cur = String(rec['报告类型'] || '').trim();
      if (!cur || REPORT_TYPES.indexOf(cur) >= 0) return;
      const mapped = normalizeType(cur);
      if (mapped) { rec['报告类型'] = mapped; typeFixed++; fixedDetail.push({ file: fn, from: cur, to: mapped }); }
    });

    migrateLegacyLinks(data, records);
    const fileSet = await existingFileSet(dirPath);
    const groupSource = data && data.groupSource === 'manual' ? 'manual' : 'auto';
    const missing = missingAnnotationFiles(records, fileSet, P.fileName);
    const droppedMissing = pruneMissingRecords(records, fileSet, P.fileName);
    const pages = syncPages(records, fileSet);
    if (missing.size) {
      try { await persistAnnotationRepair(P.jsonPath, P.folder, data, records, groupSource, deriveGroup(records), fileSet, pages); } catch (e) { /* 修不作为致命错误 */ }
    }
    ensureChildRecords(records, pages);

    const derived = deriveGroup(records);
    const group = groupSource === 'manual' ? mergeGroup(normalizeGroup(data.group), derived) : derived;
    return {
      folder: P.folder, fileName: P.fileName, jsonPath: P.jsonPath, exists: true, groupSource: groupSource,
      group: group, derived: derived, records: records, pages: pages,
      typeFixed: typeFixed, typeFixedDetail: fixedDetail, droppedMissing: droppedMissing,
    };
  }

  async function writeAnnotation(dirPath, records, group, groupSource) {
    const P = annPathsFor(dirPath);
    Object.keys(records).forEach(function (fn) {
      const rec = records[fn];
      if (!rec || typeof rec !== 'object') return;
      const cur = String(rec['报告类型'] || '').trim();
      if (cur && REPORT_TYPES.indexOf(cur) < 0) {
        const mapped = normalizeType(cur);
        if (mapped) rec['报告类型'] = mapped;
      }
    });
    const fileSet = await existingFileSet(dirPath);
    const droppedMissing = pruneMissingRecords(records, fileSet, P.fileName);
    const diskMeta = await readExistingPagesMeta(P.jsonPath);
    Object.keys(diskMeta).forEach(function (anchor) {
      const rec = records[anchor];
      if (!rec || typeof rec !== 'object') return;
      if (!Array.isArray(rec['包含图片'])) rec['包含图片'] = diskMeta[anchor].slice();
    });
    const pages = syncPages(records, fileSet);
    ensureChildRecords(records, pages);

    const derived = deriveGroup(records);
    const src = groupSource === 'manual' ? 'manual' : 'auto';
    let manualInput = group && typeof group === 'object' ? group : null;
    if (!manualInput) manualInput = await readExistingGroup(P.jsonPath);
    const g = src === 'manual' ? mergeGroup(normalizeGroup(manualInput), derived) : derived;
    const payload = { folder: P.folder, group: g, groupSource: src, reports: recordsToReportsArray(records, pages, fileSet) };
    await writeTextFile(P.jsonPath, JSON.stringify(payload, null, 2));
    return { payload: payload, records: records, pages: pages, droppedMissing: droppedMissing };
  }

  async function linkAnnotation(dirPath, child, anchorRaw) {
    const fileSet = await existingFileSet(dirPath);
    if (!child || (fileSet && !fileSet.has(child))) throw new Error('当前文件不存在：' + child);
    const cur = await readAnnotation(dirPath);
    const records = cur.records || {};
    const pages = cur.pages || {};
    const childPg = pages[child] || null;

    if (!anchorRaw || anchorRaw === child) {
      if (childPg && childPg.page > 1) {
        const master = records[childPg.anchor];
        if (master && Array.isArray(master['包含图片'])) {
          master['包含图片'] = master['包含图片'].filter(function (n) { return n !== child; });
        }
      }
    } else {
      if (fileSet && !fileSet.has(anchorRaw)) throw new Error('关联目标不存在：' + anchorRaw);
      if (childPg && childPg.page === 1 && childPg.total > 1) {
        throw new Error('这张图下面已经挂了 ' + (childPg.total - 1) + ' 张后续页，先把它们解除关联，才能把这张关联到别的图');
      }
      const root = (pages[anchorRaw] && pages[anchorRaw].anchor) || anchorRaw;
      if (root === child) throw new Error('不能关联到自己的后续页');
      if (!records[root] || typeof records[root] !== 'object') records[root] = emptyRecord(root);
      const master = records[root];
      Object.keys(records).forEach(function (k) {
        if (k === root) return;
        const r = records[k];
        if (!r || !Array.isArray(r['包含图片'])) return;
        if (r['包含图片'].indexOf(child) >= 0) r['包含图片'] = r['包含图片'].filter(function (n) { return n !== child; });
      });
      const list = Array.isArray(master['包含图片']) ? master['包含图片'] : (master['包含图片'] = [root]);
      if (list.indexOf(root) < 0) list.unshift(root);
      if (list.indexOf(child) < 0) list.push(child);
      if (!records[child] || typeof records[child] !== 'object') records[child] = emptyRecord(child);
    }

    const saved = await writeAnnotation(dirPath, records, cur.group, cur.groupSource);
    return {
      ok: true, jsonPath: annPathsFor(dirPath).jsonPath, pages: saved.pages,
      records: saved.records, group: saved.payload.group, groupSource: saved.payload.groupSource,
    };
  }

  /* ================= 药盒标注（与 server-core.js 同一口径） ================= */
  function medPathsFor(dirPath) {
    const folder = baseName(dirPath);
    const fileName = folder + '.med.json';
    return { folder: folder, fileName: fileName, jsonPath: joinPath(dirPath, fileName) };
  }
  function emptyMedicine(names) {
    const m = { '文件名称': Array.isArray(names) ? names.slice() : (names ? [String(names)] : []) };
    MED_FIELDS.forEach(function (k) { m[k] = ''; });
    return m;
  }
  function medNameKey(v) { return String(v == null ? '' : v).replace(/[\s　]+/g, ''); }
  /* 字段来源：值是哪张图最早给的。只在内存里转，绝不进 json */
  function setMedSource(m, k, img) {
    if (!m || !k || !img) return;
    if (!m['字段来源'] || typeof m['字段来源'] !== 'object') m['字段来源'] = {};
    m['字段来源'][k] = String(img);
  }
  function pruneMedSources(m) {
    if (!m || !m['字段来源'] || typeof m['字段来源'] !== 'object') return;
    const names = Array.isArray(m['文件名称']) ? m['文件名称'] : [];
    const src = m['字段来源'];
    Object.keys(src).forEach(function (k) {
      const v = String(src[k] == null ? '' : src[k]).trim();
      if (MED_FIELDS.indexOf(k) < 0 || !v || names.indexOf(v) < 0 || !String(m[k] == null ? '' : m[k]).trim()) delete src[k];
    });
    if (!Object.keys(src).length) delete m['字段来源'];
  }
  function hasMedSource(m) {
    const src = m && typeof m === 'object' ? m['字段来源'] : null;
    return !!(src && typeof src === 'object' && Object.keys(src).length);
  }
  function normalizeMedicine(raw) {
    const item = emptyMedicine([]);
    if (!raw || typeof raw !== 'object') return item;
    item['文件名称'] = splitImageNames(raw['文件名称']);
    MED_FIELDS.forEach(function (k) {
      const v = raw[k];
      item[k] = v == null ? '' : String(v).trim();
    });
    if (/^\d+$/.test(item['数量'])) item['数量'] = Number(item['数量']);
    const src = raw['字段来源'];
    if (src && typeof src === 'object' && !Array.isArray(src)) {
      MED_FIELDS.forEach(function (k) {
        const v = String(src[k] == null ? '' : src[k]).trim();
        if (v && item['文件名称'].indexOf(v) >= 0 && String(item[k] == null ? '' : item[k]).trim()) setMedSource(item, k, v);
      });
      pruneMedSources(item);
    }
    return item;
  }
  /* 收拾药品清单：图片去重、丢掉已不存在的图；同名且图片有交集的合并；空的一律丢 */
  function mergeMedicines(list, fileSet) {
    const out = [];
    const byKey = {};
    let dropped = 0, merged = 0;
    (Array.isArray(list) ? list : []).forEach(function (raw) {
      const item = normalizeMedicine(raw);
      let names = item['文件名称'];
      if (fileSet) {
        const kept = names.filter(function (n) { return fileSet.has(n); });
        dropped += names.length - kept.length;
        names = kept;
      }
      const seen = new Set();
      names = names.filter(function (n) { if (!n || seen.has(n)) { dropped++; return false; } seen.add(n); return true; });
      item['文件名称'] = names;
      pruneMedSources(item);
      if (!names.length) { dropped++; return; }
      const key = medNameKey(item['药名']);
      let ex = null;
      if (key) {
        const cands = byKey[key] || (byKey[key] = []);
        ex = cands.filter(function (c) { return c['文件名称'].some(function (n) { return names.indexOf(n) >= 0; }); })[0] || null;
      }
      if (ex) {
        merged++;
        item['文件名称'].forEach(function (n) { if (ex['文件名称'].indexOf(n) < 0) ex['文件名称'].push(n); });
        const itemSrc = (item['字段来源'] && typeof item['字段来源'] === 'object') ? item['字段来源'] : {};
        MED_FIELDS.forEach(function (k) {
          if (!String(ex[k] || '').trim() && String(item[k] || '').trim()) {
            ex[k] = item[k];
            if (itemSrc[k]) setMedSource(ex, k, itemSrc[k]);
          }
        });
        pruneMedSources(ex);
        return;
      }
      if (key) byKey[key].push(item);
      out.push(item);
    });
    return { medicines: out, dropped: dropped, merged: merged };
  }
  function medForDisk(m) {
    if (!m || typeof m !== 'object') return m;
    const out = {};
    Object.keys(m).forEach(function (k) { if (k !== '字段来源') out[k] = m[k]; });
    return out;
  }
  async function readMedAnnotation(dirPath) {
    const P = medPathsFor(dirPath);
    let exists = false;
    try { exists = await fileExists(P.jsonPath); } catch (e) { exists = false; }
    if (!exists) return { folder: P.folder, fileName: P.fileName, jsonPath: P.jsonPath, exists: false, medicines: [] };
    try {
      const data = JSON.parse((await readTextFile(P.jsonPath)).replace(/^\uFEFF/, ''));
      const rawList = Array.isArray(data && data.medicines) ? data.medicines
        : Array.isArray(data && data['药品']) ? data['药品'] : [];
      const fileSet = await existingFileSet(dirPath);
      const r = mergeMedicines(rawList, fileSet);
      const hadSrc = rawList.some(hasMedSource);
      const repaired = !!(r.dropped || r.merged || hadSrc);
      if (repaired) await writeMedAnnotation(dirPath, r.medicines);
      return { folder: P.folder, fileName: P.fileName, jsonPath: P.jsonPath, exists: true, medicines: r.medicines, repaired: repaired };
    } catch (e) {
      return { folder: P.folder, fileName: P.fileName, jsonPath: P.jsonPath, exists: true, medicines: [], error: 'JSON 解析失败：' + e.message };
    }
  }
  async function writeMedAnnotation(dirPath, medicines) {
    const P = medPathsFor(dirPath);
    const r = mergeMedicines(medicines, await existingFileSet(dirPath));
    const payload = { folder: P.folder, medicines: r.medicines.map(medForDisk) };
    await writeTextFile(P.jsonPath, JSON.stringify(payload, null, 2));
    return { payload: payload, medicines: r.medicines, dropped: r.dropped, merged: r.merged };
  }

  /* ---- 药盒：按药名给图片改名（文件名 = 药名1+药名2 + 原扩展名） ---- */
  const WIN_BAD_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;
  function sanitizeMedName(s) {
    let v = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    v = v.replace(WIN_BAD_CHARS, '_');
    v = v.replace(/^[.\s]+|[.\s]+$/g, '');
    v = v.replace(/\+/g, '＋');
    return v.slice(0, 80);
  }
  function joinMedNames(names, maxLen) {
    const uniq = [];
    (Array.isArray(names) ? names : []).forEach(function (n) {
      const s = sanitizeMedName(n);
      if (s && uniq.indexOf(s) < 0) uniq.push(s);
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
  function replaceInList(arr, from, to) {
    if (!Array.isArray(arr)) return false;
    let hit = false;
    for (let i = 0; i < arr.length; i++) if (arr[i] === from) { arr[i] = to; hit = true; }
    return hit;
  }
  /* 改名后把两份 json 里的文件名引用同步过去（否则下次读会被当成“文件已删除”清掉） */
  async function fixRefsAfterRename(dirPath, from, to) {
    let medFixed = 0, reportFixed = 0;

    const mp = medPathsFor(dirPath).jsonPath;
    if (await fileExists(mp)) {
      let data = null;
      try { data = JSON.parse((await readTextFile(mp)).replace(/^\uFEFF/, '')); } catch (e) { data = null; }
      if (data) {
        const legacy = Array.isArray(data.medicines) ? null : (Array.isArray(data['药品']) ? data['药品'] : null);
        const list = Array.isArray(data.medicines) ? data.medicines : legacy;
        if (Array.isArray(list)) {
          let changed = false;
          list.forEach(function (m) {
            if (!m || typeof m !== 'object') return;
            let hit = replaceInList(m['文件名称'], from, to);
            if (Object.prototype.hasOwnProperty.call(m, '字段来源')) { delete m['字段来源']; hit = true; }
            if (hit) { changed = true; medFixed++; }
          });
          if (legacy) { data.medicines = list; delete data['药品']; changed = true; }
          if (changed) await writeTextFile(mp, JSON.stringify(data, null, 2));
        }
      }
    }

    const ap = annPathsFor(dirPath).jsonPath;
    if (await fileExists(ap)) {
      let data = null;
      try { data = JSON.parse((await readTextFile(ap)).replace(/^\uFEFF/, '')); } catch (e) { data = null; }
      if (data) {
        let changed = false;
        if (Array.isArray(data.reports)) {
          data.reports.forEach(function (r) {
            if (!r || typeof r !== 'object') return;
            let hit = replaceInList(r['文件名称'], from, to);
            if (replaceInList(r['包含图片'], from, to)) hit = true;
            if (hit) { changed = true; reportFixed++; }
          });
        }
        const recs = data.records;
        if (recs && typeof recs === 'object' && !Array.isArray(recs) && recs[from]) {
          const order = Object.keys(recs);
          const next = {};
          order.forEach(function (k) {
            if (k === from) { next[to] = recs[k]; return; }
            next[k] = recs[k];
          });
          data.records = next;
          changed = true;
          reportFixed++;
        }
        if (changed) await writeTextFile(ap, JSON.stringify(data, null, 2));
      }
    }
    return { medFixed: medFixed, reportFixed: reportFixed };
  }
  async function renameImageByNames(dirPath, fromName, names) {
    const from = String(fromName == null ? '' : fromName).trim();
    if (!from || /[\\/]/.test(from) || from === '.' || from === '..') return { ok: false, error: '文件名不合法：' + from };
    const dh = await dirHandleAt(dirPath);
    let srcFile = null;
    try { srcFile = await (await dh.getFileHandle(from)).getFile(); } catch (e) { srcFile = null; }
    if (!srcFile) return { ok: false, error: '原图不存在：' + from };

    const ext = extOfW(from);
    const base = joinMedNames(names, 150);
    if (!base) return { ok: true, changed: false, from: from, to: from, reason: '还没有药名，不改名' };
    if (base + ext === from) return { ok: true, changed: false, from: from, to: from, reason: '名字已经是这个样子' };

    // 撞名检查不把这张图自己算进去（同 server-core.js）
    const existing = await existingFileSet(dirPath);
    const clash = function (name) { return !!existing && existing.has(name) && name !== from; };
    let target = base + ext;
    let seq = 1;
    while (clash(target)) {
      seq++;
      if (seq > 99) return { ok: false, error: '同名文件太多，改不了名' };
      target = base + ' (' + seq + ')' + ext;
    }
    if (target === from) return { ok: true, changed: false, from: from, to: from, reason: '已经是同名文件里的这一份（' + from + '）' };

    try {
      const dest = await dh.getFileHandle(target, { create: true });
      const w = await dest.createWritable();
      await w.write(srcFile);
      await w.close();
      await dh.removeEntry(from);
      WK.handles.delete(joinPath(dirPath, from));
    } catch (e) {
      return { ok: false, error: '改名失败：' + (e && e.message ? e.message : e) };
    }
    /* 改名后让这张图的 blob URL 与新路径对应上，避免预览还是旧的 */
    const oldBlob = WK.blobUrls.get(joinPath(dirPath, from));
    if (oldBlob) {
      WK.blobUrls.delete(joinPath(dirPath, from));
      WK.blobUrls.set(joinPath(dirPath, target), oldBlob);
    }

    let fixed = { medFixed: 0, reportFixed: 0 };
    try { fixed = await fixRefsAfterRename(dirPath, from, target); } catch (e) { fixed = { medFixed: 0, reportFixed: 0 }; }
    return { ok: true, changed: true, from: from, to: target, file: target, medFixed: fixed.medFixed, reportFixed: fixed.reportFixed };
  }

  /* ---------------- 目录统计（组 / 报告份数 / 药品种类） ---------------- */
  async function computeStats(dir) {
    const acc = { groups: 0, files: 0, reports: 0, medicines: 0, medGroups: 0, medFiles: 0, medRaw: 0, medDup: 0, repGroups: 0, repFiles: 0, repReports: 0, medKeys: null };
    async function walk(p) {
      const list = await listDir(p);
      if (list.dirs.length) {
        for (let i = 0; i < list.dirs.length; i++) await walk(list.dirs[i].path);
        return;
      }
      acc.groups += 1;
      const counts = list.files.filter(function (f) { return extOfW(f.name) !== '.json'; }).length;
      let ann = null;
      try { ann = await readAnnotation(p); } catch (e) { ann = null; }
      const pages = (ann && ann.pages) || {};
      let nonMaster = 0;
      Object.keys(pages).forEach(function (n) {
        const pg = pages[n];
        if (pg && pg.page > 1 && pg.total > 1) nonMaster += 1;
      });
      acc.files += counts;
      acc.reports += Math.max(0, counts - nonMaster);
      // 报告栏只算标注过的组（多页关联算一份）
      const marked = Object.keys((ann && ann.records) || {}).length;
      if (marked) {
        acc.repGroups += 1;
        acc.repFiles += marked;
        acc.repReports += Math.max(0, marked - nonMaster);
      }
      // 药盒栏：只算标过药的组；种药按「药名+品牌」跨组去重
      try {
        const med = await readMedAnnotation(p);
        const list2 = med.medicines || [];
        if (list2.length) {
          acc.medGroups += 1;
          acc.medRaw += list2.length;
          list2.forEach(function (m) {
            if (!acc.medKeys) acc.medKeys = new Set();
            acc.medKeys.add(medNameKey(m && m['药名']) + '\u0000' + medNameKey(m && m['品牌']));
          });
          const imgs = new Set();
          list2.forEach(function (m) {
            (Array.isArray(m['文件名称']) ? m['文件名称'] : []).forEach(function (x) { if (x) imgs.add(x); });
          });
          acc.medFiles += imgs.size;
        }
      } catch (e) { /* 读不出来就不算 */ }
    }
    if (dir) await walk(dir);
    acc.medicines = acc.medKeys ? acc.medKeys.size : 0;
    acc.medDup = Math.max(0, acc.medRaw - acc.medicines);
    delete acc.medKeys;
    return acc;
  }

  /* ---------------- 选目录 ---------------- */
  async function pickDirectory() {
    if (typeof window.showDirectoryPicker !== 'function') {
      throw new Error('这个浏览器不支持直接读取本地文件夹，请用 Chrome / Edge 桌面版打开，或去用本地版（start.bat）');
    }
    const handle = await window.showDirectoryPicker({ id: 'wk-report-dir', mode: 'readwrite' });
    let perm = await handle.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') perm = await handle.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') throw new Error('没有拿到这个文件夹的读写权限（标注文件要写回同一目录）');
    WK.rootHandle = handle;
    WK.rootName = handle.name;
    WK.handles.clear();
    WK.blobUrls.clear();
    WK.handles.set(handle.name, handle);
    return handle.name;
  }

  /* ---------------- /file：真实内容返回给 <img>/fetch ---------------- */
  const MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
    '.csv': 'text/plain; charset=utf-8', '.log': 'text/plain; charset=utf-8', '.xml': 'text/plain; charset=utf-8',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.bmp': 'image/bmp',
    '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.avif': 'image/avif',
    '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  };
  function mimeOf(name) { return MIME[extOfW(name)] || 'application/octet-stream'; }

  async function serveFile(urlObj, init) {
    const p = normPath(urlObj.searchParams.get('path') || '');
    if (!p) return jsonRes(400, { error: '缺少 path' });
    let file;
    try { file = await (await fileHandleAt(p, false)).getFile(); }
    catch (e) { return jsonRes(404, { error: '文件不存在：' + p }); }
    const type = mimeOf(baseName(p));
    let range = null;
    try { range = new Headers((init && init.headers) || {}).get('Range'); } catch (e) { range = null; }
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (m) {
        const start = m[1] === '' ? Math.max(0, file.size - Number(m[2])) : Number(m[1]);
        const end = m[1] === '' ? file.size - 1 : (m[2] === '' ? file.size - 1 : Math.min(Number(m[2]), file.size - 1));
        const chunk = file.slice(start, end + 1);
        return new Response(chunk, {
          status: 206,
          headers: {
            'Content-Type': type, 'Content-Length': String(chunk.size),
            'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + start + '-' + end + '/' + file.size,
            'Cache-Control': 'no-store',
          },
        });
      }
    }
    return new Response(file, {
      status: 200,
      headers: { 'Content-Type': type, 'Content-Length': String(file.size), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' },
    });
  }

  /* ---------------- /api/* 路由 ---------------- */
  function jsonRes(status, obj) {
    return new Response(JSON.stringify(obj), {
      status: status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  function readBody(init) {
    try {
      const raw = init && init.body;
      if (!raw) return {};
      if (typeof raw === 'string') return JSON.parse(raw || '{}');
    } catch (e) { /* 落到下面 */ }
    return {};
  }

  async function handleApi(urlObj, init) {
    const p = urlObj.pathname;
    const method = ((init && init.method) || 'GET').toUpperCase();
    const needRoot = function () {
      if (!WK.rootHandle) throw new Error('还没有选择目录，先点「选择目录…」选一个本地文件夹');
    };

    if (p === '/api/drives') {
      return jsonRes(200, { platform: 'web', home: WK.rootName || '', cwd: '', drives: [] });
    }

    if (p === '/api/tree') {
      needRoot();
      const dir = normPath(urlObj.searchParams.get('dir') || '');
      if (!dir) return jsonRes(400, { error: '缺少 dir 参数' });
      const list = await listDir(dir);
      return jsonRes(200, {
        path: dir, parent: dir === normPath(WK.rootName) ? null : parentPath(dir),
        isLeaf: !list.dirs.length, folderName: baseName(dir), jsonFile: baseName(dir) + '.json',
        dirs: list.dirs, files: list.files,
      });
    }

    if (p === '/api/list') {
      needRoot();
      const dir = normPath(urlObj.searchParams.get('dir') || '');
      const list = await listDir(dir);
      return jsonRes(200, {
        path: dir, parent: dir === normPath(WK.rootName) ? null : parentPath(dir),
        dirs: list.dirs, files: list.files, isLeaf: !list.dirs.length,
      });
    }

    if (p === '/api/annotation' && method === 'GET') {
      needRoot();
      const dir = normPath(urlObj.searchParams.get('dir') || '');
      if (!dir) return jsonRes(400, { error: '目录不存在' });
      return jsonRes(200, await readAnnotation(dir));
    }

    if (p === '/api/annotation' && method === 'POST') {
      needRoot();
      const body = readBody(init);
      const dir = normPath(body.dir || '');
      if (!dir) return jsonRes(400, { error: '目录不存在：' + dir });
      const records = (body.records && typeof body.records === 'object') ? body.records : {};
      const saved = await writeAnnotation(dir, records, body.group, body.groupSource);
      return jsonRes(200, {
        ok: true, jsonPath: annPathsFor(dir).jsonPath, group: saved.payload.group,
        groupSource: saved.payload.groupSource, count: Object.keys(records).length,
        pages: saved.pages, droppedMissing: saved.droppedMissing || [],
      });
    }

    if (p === '/api/med/annotation' && method === 'GET') {
      needRoot();
      const dir = normPath(urlObj.searchParams.get('dir') || '');
      if (!dir) return jsonRes(400, { error: '目录不存在' });
      try { await dirHandleAt(dir); } catch (e) { return jsonRes(400, { error: '目录不存在' }); }
      return jsonRes(200, await readMedAnnotation(dir));
    }

    if (p === '/api/med/annotation' && method === 'POST') {
      needRoot();
      const body = readBody(init);
      const dir = normPath(body.dir || '');
      if (!dir) return jsonRes(400, { error: '目录不存在：' + dir });
      try { await dirHandleAt(dir); } catch (e) { return jsonRes(400, { error: '目录不存在：' + dir }); }
      const list = Array.isArray(body.medicines) ? body.medicines : [];
      const saved = await writeMedAnnotation(dir, list);
      return jsonRes(200, {
        ok: true, jsonPath: medPathsFor(dir).jsonPath, count: saved.medicines.length,
        medicines: saved.medicines, dropped: saved.dropped || 0, merged: saved.merged || 0,
      });
    }

    if (p === '/api/med/rename' && method === 'POST') {
      needRoot();
      const body = readBody(init);
      const dir = normPath(body.dir || '');
      if (!dir) return jsonRes(400, { error: '目录不存在：' + dir });
      const r = await renameImageByNames(dir, body.from, body.names);
      return jsonRes(r.ok === false ? 400 : 200, r);
    }

    if (p === '/api/med/names') {
      needRoot();
      const dir = normPath(urlObj.searchParams.get('dir') || '');
      if (!dir) return jsonRes(400, { error: '目录不存在' });
      const info = await readMedAnnotation(dir);
      const names = [];
      (info.medicines || []).forEach(function (m) {
        splitImageNames(m['文件名称']).forEach(function (n) { if (names.indexOf(n) < 0) names.push(n); });
      });
      return jsonRes(200, { dir: dir, exists: !!info.exists, count: (info.medicines || []).length, names: names });
    }

    if (p === '/api/link' && method === 'POST') {
      needRoot();
      const body = readBody(init);
      const dir = normPath(body.dir || '');
      if (!dir) return jsonRes(400, { error: '目录不存在：' + dir });
      const res = await linkAnnotation(dir, String(body.child || '').trim(), String(body.anchor || '').trim());
      return jsonRes(200, res);
    }

    if (p === '/api/groupstatus' && method === 'POST') {
      needRoot();
      const body = readBody(init);
      const list = Array.isArray(body.dirs) ? body.dirs.slice(0, 500) : [];
      const status = [];
      for (let i = 0; i < list.length; i++) {
        const d = normPath(list[i] || '');
        try {
          if (!d) { status.push({ path: d, exists: false, done: false, count: 0, medDone: false, medCount: 0 }); continue; }
          await dirHandleAt(d);
          const info = await readAnnotation(d);
          const g = info.group || {};
          const done = !!info.exists && GROUP_FIELDS.every(function (k) { return String(g[k] == null ? '' : g[k]).trim() !== ''; });
          let medCount = 0;
          try { medCount = ((await readMedAnnotation(d)).medicines || []).length; } catch (e) { medCount = 0; }
          status.push({
            path: d, exists: !!info.exists, done: done, count: Object.keys(info.records || {}).length,
            medCount: medCount, medDone: medCount > 0,
          });
        } catch (e) {
          status.push({ path: d, exists: false, done: false, count: 0, medDone: false, medCount: 0, error: e.message });
        }
      }
      return jsonRes(200, { status: status });
    }

    if (p === '/api/leafinfo') {
      needRoot();
      const dir = normPath(urlObj.searchParams.get('dir') || '');
      const list = await listDir(dir);
      return jsonRes(200, { leafDir: dir, isLeaf: !list.dirs.length, jsonPath: annPathsFor(dir).jsonPath, jsonFile: baseName(dir) + '.json' });
    }

    if (p === '/api/stats') {
      needRoot();
      const dir = normPath(urlObj.searchParams.get('dir') || '');
      return jsonRes(200, { path: dir, stats: await computeStats(dir) });
    }

    if (p === '/api/modelconfig') {
      return jsonRes(200, {
        configured: false, hasBaseUrl: false, hasKey: false, model: '', file: 'model-config.json',
        exists: false, reportTypes: REPORT_TYPES, typeLevel2: TYPE_LEVEL2,
        error: '在线版不带模型预标：本地版才配 model-config.json（key 只留在自己电脑上）',
      });
    }

    if (p === '/api/prelabel') {
      return jsonRes(400, { ok: false, error: '在线版不调用模型预标：请在本地版（start.bat）里用，key 只留在自己电脑上' });
    }

    if (p === '/api/mkdir') {
      return jsonRes(400, { error: '在线版不能新建目录，请在资源管理器里建好' });
    }

    return jsonRes(404, { error: '接口不存在：' + p });
  }

  /* ---------------- fetch 接管 ---------------- */
  const nativeFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    let url = '';
    if (typeof input === 'string') url = input;
    else if (input && typeof input.url === 'string') url = input.url;
    let u = null;
    if (/^\/?api\//.test(url) || /^\/?file\?path=/.test(url)) {
      try { u = new URL(url, location.href); } catch (e) { u = null; }
    }
    if (!u) return nativeFetch(input, init);   // 外部地址 / 静态资源照旧
    const isApi = u.pathname.indexOf('/api/') === 0;
    const task = isApi ? handleApi(u, init) : serveFile(u, init);
    return task.catch(function (e) { return jsonRes(500, { error: (e && e.message) || String(e) }); });
  };

  /* 暴露给界面层 */
  WK.pickDirectory = pickDirectory;
  WK.fileUrlFor = fileUrlFor;
  WK.readAnnotation = readAnnotation;
  WK.writeAnnotation = writeAnnotation;
  WK.readMedAnnotation = readMedAnnotation;
  WK.writeMedAnnotation = writeMedAnnotation;
  WK.listDir = listDir;
  WK.constants = { REPORT_TYPES: REPORT_TYPES, TYPE_LEVEL2: TYPE_LEVEL2, GROUP_FIELDS: GROUP_FIELDS, ANN_FIELDS: ANN_FIELDS, MED_FIELDS: MED_FIELDS };
})();
