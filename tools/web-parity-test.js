'use strict';
/**
 * 网页版 ⇄ 本地版 逻辑一致性测试（不碰真实数据）
 * ------------------------------------------------------------------
 * 做法：现场生成一份假数据目录（不读任何真实数据，仓库里也不存示例数据），
 * 复制两份，一份用浏览器文件系统适配层（web/wk-fs.js，跑在 vm 里 + 假句柄）读写，
 * 另一份用 server-core.js 直接读写，然后逐项比对：
 *   · 列目录 / 统计 / 组标注状态
 *   · 读标注、写标注（非法报告类型收敛、删掉文件后的记录裁剪）
 *   · 多页关联 / 解除关联
 *   · /file 的 Range 分段读取
 * 用法：node tools/web-parity-test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const CORE = require(path.join(ROOT, 'server-core.js'));

const WORK = path.join(ROOT, 'tools', 'tmp', 'web-parity');
function rmrf(p) { if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true }); }

/* 现场生成假数据（占位文件名 + 占位字节，不引用任何真实报告） */
function makeFixture(dst) {
  const A = path.join(dst, '内科', '张伟');
  const B = path.join(dst, '内科', '李娜');
  fs.mkdirSync(A, { recursive: true });
  fs.mkdirSync(B, { recursive: true });
  fs.writeFileSync(path.join(A, 'notes.txt'), '这是一份测试文本文件。\n第二行内容。');
  fs.writeFileSync(path.join(A, '片子1.png'), Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(1024, 7)]));
  fs.writeFileSync(path.join(A, '胸部CT报告.pdf'), Buffer.from('%PDF-1.4\n% dummy pdf for parity test\n%%EOF\n'));
  fs.writeFileSync(path.join(A, '血常规报告.pdf'), Buffer.from('%PDF-1.4\n% dummy pdf for parity test\n%%EOF\n'));
  fs.writeFileSync(path.join(B, '病理报告.pdf'), Buffer.from('%PDF-1.4\n% dummy pdf for parity test\n%%EOF\n'));
  fs.writeFileSync(path.join(B, '药盒1.png'), Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(512, 9)]));
  fs.writeFileSync(path.join(B, '药盒2.pdf'), Buffer.from('%PDF-1.4\n% dummy pdf for parity test\n%%EOF\n'));
  fs.writeFileSync(path.join(A, '张伟.json'), JSON.stringify({
    folder: '张伟',
    group: { '日期': '', '医院': '', '科室': '', '类型': '' },
    groupSource: 'auto',
    reports: [],
  }, null, 2));
  /* 药盒标注（一份多图、一份单图；李娜那份带同名不同品牌的药，用来验证跨组去重计数） */
  fs.writeFileSync(path.join(A, '张伟.med.json'), JSON.stringify({
    folder: '张伟',
    medicines: [
      { '文件名称': ['片子1.png', '胸部CT报告.pdf'], '药名': '阿莫西林胶囊', '品牌': '联邦', '截止有效期': '2026-08', '数量': 2, '规格': '0.25g/粒', '包装规格': '24粒/盒', '批准文号': '国药准字H20033212', '生产企业': '联邦制药有限公司', '专用标识': 'OTC' },
      { '文件名称': ['血常规报告.pdf'], '药名': '布洛芬缓释胶囊', '品牌': '芬必得', '截止有效期': '2025-12', '数量': 1, '规格': '0.3g/粒', '包装规格': '20粒/盒', '批准文号': '国药准字H10900089', '生产企业': '中美天津史克制药有限公司', '专用标识': 'OTC' },
    ],
  }, null, 2));
  fs.writeFileSync(path.join(B, '李娜.med.json'), JSON.stringify({
    folder: '李娜',
    medicines: [
      { '文件名称': ['病理报告.pdf'], '药名': '阿莫西林胶囊', '品牌': '联邦', '截止有效期': '', '数量': 1, '规格': '', '包装规格': '', '批准文号': '', '生产企业': '', '专用标识': '' },
      { '文件名称': ['药盒1.png'], '药名': '阿莫西林胶囊', '品牌': '华北', '截止有效期': '', '数量': 1, '规格': '', '包装规格': '', '批准文号': '', '生产企业': '', '专用标识': '' },
    ],
  }, null, 2));
}

/* ---------------- 假 FileSystemHandle（盖在真实磁盘目录上） ---------------- */
function mkFileHandle(diskPath) {
  return {
    kind: 'file',
    name: path.basename(diskPath),
    diskPath,
    async getFile() {
      const st = fs.statSync(diskPath);
      return new File([fs.readFileSync(diskPath)], path.basename(diskPath), { lastModified: st.mtimeMs });
    },
    async createWritable() {
      const chunks = [];
      return {
        async write(chunk) {
          if (typeof chunk === 'string') chunks.push(Buffer.from(chunk, 'utf8'));
          else if (Buffer.isBuffer(chunk)) chunks.push(chunk);
          else if (chunk instanceof ArrayBuffer) chunks.push(Buffer.from(chunk));
          else if (ArrayBuffer.isView(chunk)) chunks.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength));
          else if (typeof Blob !== 'undefined' && chunk instanceof Blob) chunks.push(Buffer.from(await chunk.arrayBuffer()));
          else chunks.push(Buffer.from(String(chunk)));
        },
        async close() { fs.writeFileSync(diskPath, Buffer.concat(chunks)); },
      };
    },
  };
}
function mkDirHandle(diskPath) {
  return {
    kind: 'directory',
    name: path.basename(diskPath),
    diskPath,
    async *entries() {
      const ents = fs.readdirSync(diskPath, { withFileTypes: true });
      for (const ent of ents) {
        const full = path.join(diskPath, ent.name);
        yield [ent.name, ent.isDirectory() ? mkDirHandle(full) : mkFileHandle(full)];
      }
    },
    async getDirectoryHandle(name) {
      const full = path.join(diskPath, name);
      if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) {
        const e = new Error('NotFoundError: ' + name); e.name = 'NotFoundError'; throw e;
      }
      return mkDirHandle(full);
    },
    async getFileHandle(name, opts) {
      const full = path.join(diskPath, name);
      if (!fs.existsSync(full)) {
        if (opts && opts.create) fs.writeFileSync(full, '');
        else { const e = new Error('NotFoundError: ' + name); e.name = 'NotFoundError'; throw e; }
      }
      return mkFileHandle(full);
    },
    async removeEntry(name) {
      const full = path.join(diskPath, name);
      if (!fs.existsSync(full)) { const e = new Error('NotFoundError: ' + name); e.name = 'NotFoundError'; throw e; }
      fs.rmSync(full, { recursive: true, force: true });
    },
  };
}

/* ---------------- 在 vm 里加载网页版适配层 ---------------- */
function loadWebFs(rootDiskPath) {
  const code = fs.readFileSync(path.join(ROOT, 'web', 'wk-fs.js'), 'utf8');
  const windowObj = {};
  const ctx = {
    window: windowObj,
    location: { href: 'https://example.github.io/annotation-tool/' },
    document: { querySelector() { return null; } },
    console,
    setTimeout,
    clearTimeout,
    URL,
    Response,
    Headers,
    Blob,
    File,
    Intl,
    Promise,
  };
  ctx.window = windowObj;
  ctx.window.fetch = function () { return Promise.reject(new Error('no network in test')); };
  ctx.window.showDirectoryPicker = null;
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: 'wk-fs.js' });
  const WK = windowObj.WK;
  WK.rootHandle = mkDirHandle(rootDiskPath);
  WK.rootName = path.basename(rootDiskPath);
  WK.handles.set(WK.rootName, WK.rootHandle);
  const fetchApi = function (u, init) { return windowObj.fetch(u, init); };
  return { WK, fetchApi, rootPath: WK.rootName };
}

function assert(cond, msg) { if (!cond) throw new Error('✗ ' + msg); }
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function json(resPromise) {
  return resPromise.then(function (r) {
    return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; });
  });
}
const enc = encodeURIComponent;

async function main() {
  rmrf(WORK);
  const WEB_ROOT = path.join(WORK, 'web', '报告2024');
  const SVR_ROOT = path.join(WORK, 'server', '报告2024');
  fs.mkdirSync(path.dirname(WEB_ROOT), { recursive: true });
  fs.mkdirSync(path.dirname(SVR_ROOT), { recursive: true });
  makeFixture(WEB_ROOT);
  makeFixture(SVR_ROOT);

  const web = loadWebFs(WEB_ROOT);
  const root = web.rootPath;
  const leaves = ['内科/张伟', '内科/李娜'].map(function (p) { return root + '/' + p; });

  /* 1) 列目录 */
  const t = await json(web.fetchApi('/api/tree?dir=' + enc(root)));
  const tCore = CORE.listDir(WEB_ROOT);
  assert(t.isLeaf === false, '根目录不该是末级');
  assert(same(t.dirs.map(function (d) { return d.name; }), tCore.dirs.map(function (d) { return d.name; })), '子文件夹列表不一致');
  assert(same(t.files.map(function (f) { return f.name; }), tCore.files.map(function (f) { return f.name; })), '文件列表不一致');
  assert(t.dirs.every(function (d) { return typeof d.hasChildren === 'boolean'; }), '缺 hasChildren');

  /* 2) 读标注：和本地版逐字段一致 */
  const aWeb = await json(web.fetchApi('/api/annotation?dir=' + enc(leaves[0])));
  const aSvr = CORE.readAnnotation(path.join(SVR_ROOT, '内科', '张伟'));
  ['folder', 'fileName', 'exists', 'groupSource', 'group', 'derived'].forEach(function (k) {
    assert(same(aWeb[k], aSvr[k]), '读标注字段 ' + k + ' 不一致');
  });
  assert(same(Object.keys(aWeb.records || {}), Object.keys(aSvr.records || {})), '读标注 records 键不一致');
  assert(same(aWeb.pages || {}, aSvr.pages || {}), '读标注 pages 不一致');

  /* 3) 写标注：非法类型收敛 + json 结构一致（同一份输入两个实现各写一份同名文件夹） */
  const input = {
    '片子1.png': { '文件名称': '片子1.png', '姓名': '张伟', '报告时间': '2024-05-20', '医院': '市一院', '科室': '放射科', '报告名称': '胸部 CT', '报告类型': '发票' },
    '胸部CT报告.pdf': { '文件名称': '胸部CT报告.pdf', '姓名': '张伟', '报告时间': '2024-05-20', '医院': '市一院', '科室': '放射科', '报告名称': '胸部 CT 平扫', '报告类型': '报告单' },
    'notes.txt': { '文件名称': 'notes.txt', '姓名': '', '报告时间': '', '医院': '', '科室': '', '报告名称': '备注', '报告类型': '其他' },
  };
  const webDir = leaves[0];
  const svrDir = path.join(SVR_ROOT, '内科', '张伟');
  await json(web.fetchApi('/api/annotation', { method: 'POST', body: JSON.stringify({ dir: webDir, records: JSON.parse(JSON.stringify(input)), group: {}, groupSource: 'auto' }) }));
  CORE.writeAnnotation(svrDir, JSON.parse(JSON.stringify(input)), {}, 'auto');
  const webJson = JSON.parse(fs.readFileSync(path.join(WEB_ROOT, '内科', '张伟', '张伟.json'), 'utf8'));
  const svrJson = JSON.parse(fs.readFileSync(path.join(svrDir, '张伟.json'), 'utf8'));
  assert(same(webJson, svrJson), '写出的 json 与本地版不一致\nweb=' + JSON.stringify(webJson) + '\nsvr=' + JSON.stringify(svrJson));
  assert(webJson.reports.some(function (r) { return r['报告类型'] === '费用清单'; }), '发票没有收敛成费用清单');

  /* 4) 多页关联 / 解除 */
  await json(web.fetchApi('/api/link', { method: 'POST', body: JSON.stringify({ dir: webDir, child: '血常规报告.pdf', anchor: '胸部CT报告.pdf' }) }));
  CORE.writeAnnotation(svrDir, JSON.parse(JSON.stringify(input)), {}, 'auto');   // 先回到同一基线
  (function () {
    const cur = CORE.readAnnotation(svrDir);
    const recs = cur.records;
    recs['胸部CT报告.pdf']['包含图片'] = ['胸部CT报告.pdf', '血常规报告.pdf'];
    CORE.writeAnnotation(svrDir, recs, cur.group, cur.groupSource);
  })();
  const linkWeb = JSON.parse(fs.readFileSync(path.join(WEB_ROOT, '内科', '张伟', '张伟.json'), 'utf8'));
  const linkSvr = JSON.parse(fs.readFileSync(path.join(svrDir, '张伟.json'), 'utf8'));
  assert(same(linkWeb, linkSvr), '关联后的 json 与本地版不一致');
  const pages = (await json(web.fetchApi('/api/annotation?dir=' + enc(webDir)))).pages;
  assert(pages['血常规报告.pdf'] && pages['血常规报告.pdf'].page === 2, '关联后应该是第 2 页');

  await json(web.fetchApi('/api/link', { method: 'POST', body: JSON.stringify({ dir: webDir, child: '血常规报告.pdf', anchor: '' }) }));
  /* 本地版同口径的解除：把这张图从主图的「包含图片」里摘掉后重写 */
  (function () {
    const cur = CORE.readAnnotation(svrDir);
    const recs = cur.records;
    Object.keys(recs).forEach(function (k) {
      if (Array.isArray(recs[k]['包含图片'])) {
        recs[k]['包含图片'] = recs[k]['包含图片'].filter(function (n) { return n !== '血常规报告.pdf'; });
      }
    });
    CORE.writeAnnotation(svrDir, recs, cur.group, cur.groupSource);
  })();
  const afterUnlink = JSON.parse(fs.readFileSync(path.join(WEB_ROOT, '内科', '张伟', '张伟.json'), 'utf8'));
  const unlinkSvr = JSON.parse(fs.readFileSync(path.join(svrDir, '张伟.json'), 'utf8'));
  assert(same(afterUnlink, unlinkSvr), '解除关联后的 json 与本地版不一致');
  assert(afterUnlink.reports.every(function (r) { return !r['报告页数']; }), '解除关联后不该再有多页字段');
  const pagesAfter = (await json(web.fetchApi('/api/annotation?dir=' + enc(webDir)))).pages;
  assert(!pagesAfter['血常规报告.pdf'], '解除关联后不该还算第 2 页');

  /* 5) 磁盘上不存在的文件 → 记录被裁掉（读的时候写回） */
  fs.unlinkSync(path.join(WEB_ROOT, '内科', '张伟', 'notes.txt'));
  const afterDel = await json(web.fetchApi('/api/annotation?dir=' + enc(webDir)));
  assert(!afterDel.records['notes.txt'], '已删除文件的记录还在返回');
  assert((afterDel.droppedMissing || []).indexOf('notes.txt') >= 0, 'droppedMissing 里应该有 notes.txt');

  /* 6) 组标注状态 / 统计 */
  const gs = await json(web.fetchApi('/api/groupstatus', { method: 'POST', body: JSON.stringify({ dirs: leaves }) }));
  assert(gs.status.length === 2 && typeof gs.status[0].done === 'boolean', 'groupstatus 返回结构不对');
  /* 药盒状态：拿本地版函数在同一份磁盘数据上算出期望值，逐项核对 */
  for (const d of leaves) {
    const diskLeaf = path.join(WEB_ROOT, d.slice(root.length + 1));
    const st = gs.status.find(function (x) { return x.path === d; });
    const info = CORE.readAnnotation(diskLeaf);
    const med = CORE.readMedAnnotation(diskLeaf);
    const done = !!info.exists && CORE.GROUP_FIELDS.every(function (k) { return String((info.group || {})[k] == null ? '' : info.group[k]).trim() !== ''; });
    assert(st.done === done && st.count === Object.keys(info.records || {}).length, 'groupstatus 报告字段不一致：' + d);
    assert(st.medCount === med.medicines.length && st.medDone === (med.medicines.length > 0), 'groupstatus 药盒字段不一致：' + d);
  }
  const stWeb = await json(web.fetchApi('/api/stats?dir=' + enc(root)));
  const stRef = CORE.computeDirStats(WEB_ROOT);
  assert(same(stWeb.stats, JSON.parse(JSON.stringify(stRef))), '统计与本地版不一致\nweb=' + JSON.stringify(stWeb.stats) + '\nsvr=' + JSON.stringify(stRef));
  /* 人工核算：2 个末级文件夹；报告栏 = 张伟标过 3 份（解除关联后子图仍保留独立记录）；4 条药跨组去重后 3 种 */
  assert(stWeb.stats.groups === 2, '组数不对：' + JSON.stringify(stWeb.stats));
  assert(stWeb.stats.files === 6 && stWeb.stats.reports === 6, '文件/报告总数不对：' + JSON.stringify(stWeb.stats));
  assert(stWeb.stats.repGroups === 1 && stWeb.stats.repFiles === 3 && stWeb.stats.repReports === 3, '报告栏统计不对：' + JSON.stringify(stWeb.stats));
  assert(stWeb.stats.medGroups === 2 && stWeb.stats.medRaw === 4, '药盒组数/原始条数不对：' + JSON.stringify(stWeb.stats));
  assert(stWeb.stats.medicines === 3 && stWeb.stats.medDup === 1, '种药跨组去重不对：' + JSON.stringify(stWeb.stats));
  assert(stWeb.stats.medFiles === 5, '药盒涉及图片数不对：' + JSON.stringify(stWeb.stats));

  /* 7) /file 的分段读取 */
  const fileRes = await web.fetchApi('/file?path=' + enc(root + '/内科/张伟/胸部CT报告.pdf'), { headers: { Range: 'bytes=0-9' } });
  assert(fileRes.status === 206, '/file Range 应该返回 206，实际 ' + fileRes.status);
  const buf = Buffer.from(await fileRes.arrayBuffer());
  assert(buf.equals(fs.readFileSync(path.join(WEB_ROOT, '内科', '张伟', '胸部CT报告.pdf')).subarray(0, 10)), 'Range 内容不对');
  const noRange = await web.fetchApi('/file?path=' + enc(root + '/内科/张伟/胸部CT报告.pdf'));
  assert(noRange.status === 200, '不带 Range 应该 200');

  /* 8) 标注文件不存在时的空壳结构 */
  const empty = await json(web.fetchApi('/api/annotation?dir=' + enc(root + '/内科/李娜')));
  assert(empty.exists === true || empty.exists === false, 'exists 缺失');
  const expectedKeys = ['folder', 'fileName', 'jsonPath', 'exists', 'groupSource', 'group', 'derived', 'records', 'pages'];
  expectedKeys.forEach(function (k) { assert(k in empty, '空壳结构缺少 ' + k); });

  /* ============ 药盒侧 ============ */
  const webZhang = root + '/内科/张伟';
  const diskZhang = path.join(WEB_ROOT, '内科', '张伟');
  const diskSvrZhang = path.join(SVR_ROOT, '内科', '张伟');

  /* 9) 读药盒标注：和本地版在同一份磁盘数据上比对（含字段来源的合并口径） */
  const medWebRead = await json(web.fetchApi('/api/med/annotation?dir=' + enc(webZhang)));
  const medSvrRead = CORE.readMedAnnotation(diskZhang);
  ['folder', 'fileName', 'exists'].forEach(function (k) { assert(same(medWebRead[k], medSvrRead[k]), '药盒读字段 ' + k + ' 不一致'); });
  assert(same(medWebRead.medicines, JSON.parse(JSON.stringify(medSvrRead.medicines))), '药盒读 medicines 不一致');
  const medSvrRead2 = CORE.readMedAnnotation(diskSvrZhang);
  assert(same(medSvrRead2.medicines, medSvrRead.medicines), '两份初始药盒 json 应完全一致');

  /* 10) 写药盒标注：数量字符串→数字、同名不同图不合并、同名同图合并、缺失图丢弃 —— 两边各写一份比对 */
  const medInput = [
    /* 多图、字段齐全 */
    { '文件名称': ['片子1.png', '胸部CT报告.pdf'], '药名': '阿莫西林胶囊', '品牌': '联邦', '截止有效期': '2027-01', '数量': '3', '规格': '0.25g/粒', '包装规格': '24粒/盒', '批准文号': '国药准字H20033212', '生产企业': '联邦制药有限公司', '专用标识': 'OTC' },
    /* 同名 + 图片有交集 → 应合并进上一条（空字段互补、图取并集） */
    { '文件名称': ['血常规报告.pdf', '胸部CT报告.pdf'], '药名': '阿莫西林胶囊', '品牌': '', '截止有效期': '', '数量': 1, '规格': '', '包装规格': '', '批准文号': '', '生产企业': '', '专用标识': '' },
    /* 同名但图片不重叠 → 独立一条 */
    { '文件名称': ['blood-orphan.png'], '药名': '阿莫西林胶囊', '品牌': '华北', '截止有效期': '', '数量': 2, '规格': '', '包装规格': '', '批准文号': '', '生产企业': '', '专用标识': '' },
    /* 磁盘上不存在 → 整条丢弃 */
    { '文件名称': ['已删除.png'], '药名': '测试缺失药', '品牌': '', '截止有效期': '', '数量': 1, '规格': '', '包装规格': '', '批准文号': '', '生产企业': '', '专用标识': '' },
  ];
  /* 先给两份数据各补一张图 blood-orphan.png，保证「同名不同图」那条能活下来 */
  [path.join(WEB_ROOT, '内科', '张伟'), path.join(SVR_ROOT, '内科', '张伟')].forEach(function (d) {
    fs.writeFileSync(path.join(d, 'blood-orphan.png'), Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64, 3)]));
  });
  const medSaveWeb = await json(web.fetchApi('/api/med/annotation', { method: 'POST', body: JSON.stringify({ dir: webZhang, medicines: JSON.parse(JSON.stringify(medInput)) }) }));
  const medSaveSvr = CORE.writeMedAnnotation(diskSvrZhang, JSON.parse(JSON.stringify(medInput)));
  assert(same(JSON.parse(fs.readFileSync(path.join(diskZhang, '张伟.med.json'), 'utf8')), JSON.parse(fs.readFileSync(path.join(diskSvrZhang, '张伟.med.json'), 'utf8'))), '写出的药盒 json 与本地版不一致');
  assert(same(medSaveWeb.medicines, JSON.parse(JSON.stringify(medSaveSvr.medicines))), '写药盒返回的 medicines 与本地版不一致');
  assert(medSaveWeb.dropped === medSaveSvr.dropped && medSaveWeb.merged === medSaveSvr.merged, 'dropped/merged 计数不一致');
  const saved = JSON.parse(fs.readFileSync(path.join(diskZhang, '张伟.med.json'), 'utf8'));
  assert(saved.medicines.length === 2, '应剩 2 条（同名同图并成一条 + 缺失图那条丢弃）：' + JSON.stringify(saved.medicines.map(function (m) { return m['药名']; })));
  assert(saved.medicines[0]['数量'] === 3, '数量应存成数字 3');
  assert(same(saved.medicines[0]['文件名称'], ['片子1.png', '胸部CT报告.pdf', '血常规报告.pdf']), '同名同图合并后图应取并集：' + JSON.stringify(saved.medicines[0]['文件名称']));
  assert(saved.medicines.every(function (m) { return !('字段来源' in m); }), '落盘 json 里不该有「字段来源」');
  /* '血常规报告.pdf' 本来没标过药，现在挂进阿莫西林那一条 → 各图「有没有药标」跟着变 */
  const namesZhang = await json(web.fetchApi('/api/med/names?dir=' + enc(webZhang)));
  const medRef = CORE.readMedAnnotation(diskZhang);
  const expectNames = [];
  medRef.medicines.forEach(function (m) { (Array.isArray(m['文件名称']) ? m['文件名称'] : []).forEach(function (n) { if (expectNames.indexOf(n) < 0) expectNames.push(n); }); });
  assert(same(namesZhang.names.slice().sort(), expectNames.slice().sort()), 'med/names 与本地版口径不一致');

  /* 11) 按药名改名：文件名 = 药名1+药名2，撞名自动 (2)，并同步两份 json 里的引用 */
  fs.copyFileSync(path.join(diskZhang, '张伟.json'), path.join(diskSvrZhang, '张伟.json'));   // 对齐报告侧基线（第 5 步只动了 web 侧）
  const renameWeb = await json(web.fetchApi('/api/med/rename', { method: 'POST', body: JSON.stringify({ dir: webZhang, from: '血常规报告.pdf', names: ['阿莫西林胶囊', '布洛芬缓释胶囊'] }) }));
  const renameSvr = CORE.renameImageByNames(diskSvrZhang, '血常规报告.pdf', ['阿莫西林胶囊', '布洛芬缓释胶囊']);
  assert(renameWeb.ok === renameSvr.ok && renameWeb.to === renameSvr.to && renameWeb.changed === renameSvr.changed, '改名结果不一致：web=' + JSON.stringify(renameWeb) + ' svr=' + JSON.stringify(renameSvr));
  assert(renameWeb.to === '阿莫西林胶囊+布洛芬缓释胶囊.pdf', '改名拼法不对：' + renameWeb.to);
  assert(fs.existsSync(path.join(diskZhang, renameWeb.to)) && !fs.existsSync(path.join(diskZhang, '血常规报告.pdf')), '改名后磁盘状态不对');
  assert(same(JSON.parse(fs.readFileSync(path.join(diskZhang, '张伟.med.json'), 'utf8')), JSON.parse(fs.readFileSync(path.join(diskSvrZhang, '张伟.med.json'), 'utf8'))), '改名后药盒 json 引用没同步一致');
  assert(fs.existsSync(path.join(diskZhang, '张伟.med.json')) && JSON.stringify(fs.readFileSync(path.join(diskZhang, '张伟.med.json'), 'utf8')).indexOf('血常规报告.pdf') < 0, '药盒 json 里还留着旧文件名');

  /* 12) 撞名序号（李娜文件夹里两份 pdf）：先改成「阿莫西林胶囊.pdf」，第二份自动加「 (2)」 */
  const webLi = root + '/内科/李娜';
  const diskLi = path.join(WEB_ROOT, '内科', '李娜');
  const diskSvrLi = path.join(SVR_ROOT, '内科', '李娜');
  const li1Web = await json(web.fetchApi('/api/med/rename', { method: 'POST', body: JSON.stringify({ dir: webLi, from: '病理报告.pdf', names: ['阿莫西林胶囊'] }) }));
  const li1Svr = CORE.renameImageByNames(diskSvrLi, '病理报告.pdf', ['阿莫西林胶囊']);
  assert(li1Web.to === '阿莫西林胶囊.pdf' && li1Web.to === li1Svr.to, '第一份改名不对：web=' + li1Web.to + ' svr=' + li1Svr.to);
  const li2Web = await json(web.fetchApi('/api/med/rename', { method: 'POST', body: JSON.stringify({ dir: webLi, from: '药盒2.pdf', names: ['阿莫西林胶囊'] }) }));
  const li2Svr = CORE.renameImageByNames(diskSvrLi, '药盒2.pdf', ['阿莫西林胶囊']);
  assert(li2Web.to === '阿莫西林胶囊 (2).pdf', '撞名序号不对：' + li2Web.to);
  assert(li2Web.to === li2Svr.to && li2Web.changed === li2Svr.changed, '撞名结果与本地版不一致');
  assert(same(JSON.parse(fs.readFileSync(path.join(diskLi, '李娜.med.json'), 'utf8')), JSON.parse(fs.readFileSync(path.join(diskSvrLi, '李娜.med.json'), 'utf8'))), '改名后李娜药盒 json 引用不一致');
  /* 已经是「(2)」这张再存一次盘，序号不能一路往上爬 */
  const againWeb = await json(web.fetchApi('/api/med/rename', { method: 'POST', body: JSON.stringify({ dir: webLi, from: '阿莫西林胶囊 (2).pdf', names: ['阿莫西林胶囊'] }) }));
  const againSvr = CORE.renameImageByNames(diskSvrLi, '阿莫西林胶囊 (2).pdf', ['阿莫西林胶囊']);
  assert(againWeb.changed === false && againSvr.changed === false && againWeb.to === '阿莫西林胶囊 (2).pdf', '重复改名把序号改坏了：' + JSON.stringify(againWeb));

  /* 13) 不存在的目录：和本地版一样直接报错，而不是给空壳 */
  const medBad = await web.fetchApi('/api/med/annotation?dir=' + enc(root + '/outside'));
  assert(medBad.status === 400, '不存在的目录应返回 400，实际 ' + medBad.status);

  console.log('✔ 全部通过：网页版与本地版一致（列目录 / 读标注 / 写标注 / 关联 / 裁掉已删文件 / 组状态 / 统计 / 药盒读写改名 / Range）');
  rmrf(WORK);
}

main().catch(function (e) {
  console.error(e && e.stack || e);
  process.exitCode = 1;
});
