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
  fs.writeFileSync(path.join(A, '张伟.json'), JSON.stringify({
    folder: '张伟',
    group: { '日期': '', '医院': '', '科室': '', '类型': '' },
    groupSource: 'auto',
    reports: [],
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
        async write(chunk) { chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk)); },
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
  const stWeb = await json(web.fetchApi('/api/stats?dir=' + enc(root)));
  /* 人工核算：2 个末级文件夹；张伟 3 份（notes.txt 已删）、李娜 1 份；解除关联后没有多页报告 */
  assert(stWeb.stats.groups === 2, '组数不对：' + JSON.stringify(stWeb.stats));
  assert(stWeb.stats.files === 4 && stWeb.stats.reports === 4, '文件/报告份数不对：' + JSON.stringify(stWeb.stats));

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

  console.log('✔ 全部通过：网页版与本地版一致（列目录 / 读标注 / 写标注 / 关联 / 裁掉已删文件 / 统计 / Range）');
  rmrf(WORK);
}

main().catch(function (e) {
  console.error(e && e.stack || e);
  process.exitCode = 1;
});
