'use strict';
/* ============ 工具函数 ============ */
const $ = (s) => document.querySelector(s);
const FIELDS = ['文件名称', '姓名', '报告时间', '医院', '科室', '报告名称', '报告类型'];
const GROUP_FIELDS = ['日期', '医院', '科室', '类型'];
const IMG_EXT = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg', 'ico', 'avif'];
const TEXT_EXT = ['txt', 'md', 'json', 'csv', 'log', 'xml', 'ini', 'yml', 'yaml', 'js', 'ts', 'html', 'css'];
const enc = encodeURIComponent;
let REPORT_TYPES = ['病历', '报告单', '处方', '费用清单', '其他'];
/* 一级 → 二级 对照（后端下发，用于下拉提示） */
let TYPE_LEVEL2 = {};

/* 后端读取时会把历史非法报告类型自动收敛成一级分类，这里提示一下，免得看着像数据被偷偷改了 */
function noteTypeFixed(data) {
  if (!data || !data.typeFixed) return;
  const list = Array.isArray(data.typeFixedDetail) ? data.typeFixedDetail : [];
  const sample = list.slice(0, 3).map(x => x.from + ' → ' + x.to).join('、');
  setStatus('已自动纠正 ' + data.typeFixed + ' 条旧报告类型' + (sample ? '（' + sample + '）' : '') + '，保存该文件后写回 json', 'ok');
}

/* 磁盘上已经没有的文件，后端不返回这条记录 → 提示一下，免得以为标注丢了 */
function noteDroppedMissing(data) {
  const list = data && Array.isArray(data.droppedMissing) ? data.droppedMissing : [];
  if (!list.length) return;
  setStatus('有 ' + list.length + ' 条记录对应的文件已不存在，已从标注里移除（' + list.slice(0, 3).join('、') + '）', 'ok');
}

function typeLevel2Text(t) {
  const l = TYPE_LEVEL2[t];
  return Array.isArray(l) ? l.join(' / ') : '';
}
function typeHintText(val) {
  if (val) {
    const lv2 = typeLevel2Text(val);
    return lv2 ? '二级：' + lv2 : '⚠ 不在五类里（旧值），建议改成 病历 / 报告单 / 处方 / 费用清单 / 其他';
  }
  return '二级示例：门诊病历 · 检验报告 · 门诊处方 · 门诊费用清单 · 检查申请单';
}

function extOf(name) { const m = /\.([^.\/\\]+)$/.exec(name || ''); return m ? m[1].toLowerCase() : ''; }
function basename(p) { const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/')); return i < 0 ? p : p.slice(i + 1); }
function dirname(p) {
  const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
  if (i < 0) return p;
  if (i === 2 && p[1] === ':') return p.slice(0, 3);
  if (i === 0) return p.slice(0, 1);
  return p.slice(0, i);
}
function joinPath(dir, name) {
  if (!dir) return name;
  if (/[\\/]$/.test(dir)) return dir + name;
  const sep = (dir.indexOf('\\') >= 0 || /^[A-Za-z]:/.test(dir)) ? '\\' : '/';
  return dir + sep + name;
}
function kindOf(name) {
  const e = extOf(name);
  if (IMG_EXT.includes(e)) return 'image';
  if (e === 'pdf') return 'pdf';
  if (['mp4', 'webm', 'mov', 'mkv'].includes(e)) return 'video';
  if (['mp3', 'wav', 'm4a', 'ogg'].includes(e)) return 'audio';
  if (TEXT_EXT.includes(e)) return 'text';
  return 'other';
}
function iconOf(name) {
  switch (kindOf(name)) {
    case 'image': return '🖼';
    case 'pdf': return '📕';
    case 'video': return '🎬';
    case 'audio': return '🎵';
    case 'text': return '📄';
    default: return '📎';
  }
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtSize(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (i === 0 ? v : v.toFixed(v < 10 ? 1 : 0)) + ' ' + u[i];
}
function fileUrl(p) { return '/file?path=' + enc(p); }
function debounce(fn, ms) { let t; return function () { clearTimeout(t); const a = arguments; t = setTimeout(() => fn.apply(null, a), ms); }; }
function getJSON(u) { return fetch(u).then(r => r.json().then(j => { if (!r.ok) throw new Error(j.error || r.statusText); return j; })); }
function postJSON(u, body) {
  return fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(r => r.json().then(j => { if (!r.ok) throw new Error(j.error || r.statusText); return j; }));
}
function setStatus(msg, kind) {
  const el = $('#status'); el.textContent = msg;
  el.className = 'status' + (kind === 'err' ? ' err' : kind === 'ok' ? ' ok' : '');
}

/* ============ 状态 ============ */
const state = {
  root: null,
  nodeMap: new Map(),
  folderFiles: new Map(),
  folderDirs: new Map(),
  current: null,
  sib: [], sibIdx: -1, sibKind: null,
  zoom: 1, panX: 0, panY: 0, rot: 0,   // rot 只用于显示（看图/PDF 共用），绝不触碰原文件
  pdf: { doc: null, docPath: null, page: 1, pages: 0, zoom: 1, busy: false },
  ann: {
    mode: 'empty',          // 'group' | 'file' | 'empty'
    dir: null, key: null, records: {}, dirty: false, timer: null,
    jsonName: null, exists: false, showJson: false,
    isJsonDoc: false, isLeaf: false,
    group: null, derived: null, groupSource: 'auto',
    pages: {},      // { 文件名: { anchor, page, total } }，由主图记录里的「包含图片」算出来
    linkBusy: false,
  },
  picker: { dir: null },
  reqSeq: 0,
  gTypeDocHandler: null,
  onlyUnmarked: false,   // 左侧树：只看未标注的文件
  filterTimer: null,
};

/* 记住每个文件夹里“已标注”的文件名，用于左侧树和中间卡片的「标」标记 */
const annMarked = new Map(); // dirPath -> Set(fileName)

async function ensureAnnMarks(dirPath, force) {
  if (!force && annMarked.has(dirPath)) return annMarked.get(dirPath);
  try {
    const data = await getJSON('/api/annotation?dir=' + enc(dirPath));
    const set = new Set(Object.keys(data.records || {}));
    annMarked.set(dirPath, set);
    return set;
  } catch (e) {
    const set = new Set();
    annMarked.set(dirPath, set);
    return set;
  }
}

function setFileMark(rec, marked) {
  if (!rec || !rec.item || rec.item.type !== 'file') return;
  if (marked) {
    rec.tag.textContent = '标';
    rec.tag.className = 'tag mark';
    rec.tag.style.display = '';
  } else {
    rec.tag.style.display = 'none';
  }
}

function refreshTreeBadges(dirPath) {
  const set = annMarked.get(dirPath);
  const rec = state.nodeMap.get(dirPath);
  if (!set || !rec || !rec.loaded) return;
  rec.kids.querySelectorAll('.row').forEach(row => {
    const p = row.dataset.path;
    const nrec = state.nodeMap.get(p);
    if (!nrec || !nrec.item || nrec.item.type !== 'file') return;
    setFileMark(nrec, set.has(basename(p)));
  });
  scheduleUnmarkedFilter();
}

/* ---------- 左侧树：只看未标注的文件 ---------- */
function isAnnotationJsonFile(item, dir) {
  if (!item || item.type !== 'file') return false;
  return item.name === ((basename(dir) || dir) + '.json');
}

function isUnmarkedFile(item) {
  const dir = dirname(item.path);
  if (isAnnotationJsonFile(item, dir)) return false;   // 标注 json 本身不算待标文件
  const set = annMarked.get(dir);
  if (!set) return true;                               // 标记还没读回来 → 先别藏
  return !set.has(item.name || basename(item.path));
}

function updateFilterEmpty(visibleFiles, allLoaded) {
  const tree = $('#tree');
  if (!tree) return;
  let el = document.getElementById('treeFilterEmpty');
  if (!el) {
    el = document.createElement('div');
    el.id = 'treeFilterEmpty';
    el.className = 'empty';
    tree.appendChild(el);
  }
  const show = !!state.onlyUnmarked && !!state.root && visibleFiles === 0 && allLoaded !== false;
  el.textContent = show ? '没有未标注的文件' : '';
  el.style.display = show ? '' : 'none';
}

/* 从下往上收：文件是否还在、文件夹底下还有没有可显示的文件 */
function applyUnmarkedFilter() {
  const tree = $('#tree');
  const rootRec = state.root ? state.nodeMap.get(state.root) : null;
  if (!tree || !rootRec) { updateFilterEmpty(0, false); return; }
  let visibleFiles = 0;
  let pending = 0;

  const walk = (rec, isRoot) => {
    if (!rec || !rec.item) return false;
    if (rec.item.type === 'file') {
      const show = !state.onlyUnmarked || isUnmarkedFile(rec.item);
      if (rec.el) rec.el.classList.toggle('filtered', !show);
      if (show) visibleFiles++;
      return show;
    }

    if (!rec.loaded) pending++;
    let any = false;
    Array.from(rec.kids.children).forEach(ch => {
      if (!ch.classList || !ch.classList.contains('node')) return;
      const row = ch.firstElementChild;
      const p = row && row.dataset ? row.dataset.path : '';
      const crec = p ? state.nodeMap.get(p) : null;
      if (crec && walk(crec, false)) any = true;
    });

    // 还没展开的文件夹先留着，等子项和标注标记加载后再收
    const show = !state.onlyUnmarked || isRoot || !rec.loaded || any;
    if (rec.el) rec.el.classList.toggle('filtered', !show);
    return show;
  };

  walk(rootRec, true);
  updateFilterEmpty(visibleFiles, pending === 0);
}

function scheduleUnmarkedFilter() {
  if (!state.onlyUnmarked) return;
  clearTimeout(state.filterTimer);
  state.filterTimer = setTimeout(applyUnmarkedFilter, 30);
}

function updateUnmarkedButton() {
  const btn = $('#btnUnmarked');
  if (!btn) return;
  btn.classList.toggle('on', !!state.onlyUnmarked);
  btn.setAttribute('aria-pressed', String(!!state.onlyUnmarked));
  btn.title = state.onlyUnmarked ? '正在只显示未标注的文件，点击恢复全部' : '只显示未标注的文件';
}

function toggleUnmarkedFilter() {
  state.onlyUnmarked = !state.onlyUnmarked;
  updateUnmarkedButton();
  applyUnmarkedFilter();
  if (!state.root) setStatus('还没打开目录', 'err');
  else setStatus(state.onlyUnmarked ? '只显示未标注的文件' : '已恢复显示全部文件', 'ok');
}

/* ---------- 保存标注后，左侧树自动补出本轮新增的 <文件夹名>.json ---------- */
const zhCollator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });

/**
 * 保证 <文件夹名>.json 出现在左侧树里（按中文文件名顺序排位）。
 * 只在“文件夹已经展开、但 json 节点还不存在”时真正插 DOM；未展开的交给下次 expandDir 自然带上。
 * @returns {boolean} 是否新插入了节点
 */
function ensureJsonNodeInTree(dirPath) {
  if (!dirPath) return false;
  const jsonName = (basename(dirPath) || dirPath) + '.json';
  const jsonPath = joinPath(dirPath, jsonName);
  const lcName = jsonName.toLowerCase();

  // 1) 同步文件缓存：之后重新展开、中间区统计、翻页都靠它
  const files = state.folderFiles.get(dirPath);
  if (files && !files.some(f => basename(f.path || f.name).toLowerCase() === lcName)) {
    files.push({ name: jsonName, path: jsonPath, type: 'file', ext: 'json', kind: 'text', size: 0, mtime: 0 });
    files.sort((a, b) => zhCollator.compare(a.name || basename(a.path), b.name || basename(b.path)));
  }

  const parent = state.nodeMap.get(dirPath);
  if (!parent || !parent.loaded) return false;  // 没展开：展开时自然会带出来
  if (state.nodeMap.has(jsonPath)) return false; // 已经在树里，不重复插

  // 2) 找插入位置：dirs 在前、files 在后且各自按中文名排序 → 插到第一个“更大的文件名”之前
  const node = makeNode({ path: jsonPath, name: jsonName, type: 'file', kind: 'text', size: 0 });
  let anchor = null;
  Array.from(parent.kids.children).forEach(child => {
    if (anchor || !child.classList || !child.classList.contains('node')) return;
    const row = child.firstElementChild;
    const p = row && row.dataset ? row.dataset.path : '';
    const nrec = state.nodeMap.get(p);
    if (!nrec || !nrec.item || nrec.item.type !== 'file') return;
    if (zhCollator.compare(nrec.item.name, jsonName) > 0) anchor = child;
  });
  // 空文件夹占位提示先撤掉
  Array.from(parent.kids.querySelectorAll('.more')).forEach(m => {
    if ((m.textContent || '').indexOf('空文件夹') >= 0) m.remove();
  });
  if (anchor) parent.kids.insertBefore(node, anchor);
  else {
    const more = parent.kids.querySelector('.more');       // 文件超过 500 条时的提示行
    if (more) parent.kids.insertBefore(node, more);
    else parent.kids.appendChild(node);
  }
  setFileMark(state.nodeMap.get(jsonPath), false);          // json 本身不是“已标注文件”，不打标
  scheduleUnmarkedFilter();

  // 3) 中间区正好开着这个文件夹 → 顺手刷新文件列表（含“标”小旗）
  if (state.current && state.current.type === 'dir' && state.current.path === dirPath) {
    renderFolder({
      path: dirPath,
      dirs: state.folderDirs.get(dirPath) || [],
      files: state.folderFiles.get(dirPath) || [],
      isLeaf: !!parent.isLeaf,
    });
  }
  return true;
}

/* ============ 目录树 ============ */
function makeNode(item) {
  const el = document.createElement('div');
  el.className = 'node';
  const row = document.createElement('div');
  row.className = 'row';
  row.dataset.path = item.path;
  row.title = item.path;

  const caret = document.createElement('span');
  caret.className = 'caret';
  caret.textContent = item.type === 'dir' ? '▸' : '';
  const ico = document.createElement('span');
  ico.className = 'ico';
  ico.textContent = item.type === 'dir' ? '📁' : iconOf(item.name);
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = item.name || item.path;
  const tag = document.createElement('span');
  tag.className = item.type === 'file' ? 'tag mark' : 'tag';
  tag.style.display = 'none';
  // 末级文件夹额外一个「标」位（组标注完成时显示）
  const gtag = document.createElement('span');
  gtag.className = 'tag mark grp';
  gtag.style.display = 'none';
  gtag.title = '组标注已完成';

  row.appendChild(caret); row.appendChild(ico); row.appendChild(name);
  // 文件夹：名字后面先放「标」（组标注完成时显示），再把「组」放到行尾
  if (item.type === 'dir') { row.appendChild(gtag); row.appendChild(tag); }
  else row.appendChild(tag);
  const kids = document.createElement('div');
  kids.className = 'children';
  el.appendChild(row); el.appendChild(kids);

  const rec = { el, row, kids, item, loaded: false, loading: false, tag, gtag, isLeaf: item.isLeaf };
  state.nodeMap.set(item.path, rec);

  if (item.type === 'dir') {
    if (item.hasChildren === false) { tag.textContent = '组'; tag.style.display = ''; }
    caret.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (el.classList.contains('open')) el.classList.remove('open');
      else expandDir(item.path);
    });
    row.addEventListener('click', () => { selectDir(item.path); });
  } else {
    row.addEventListener('click', () => { showFile(item.path); });
  }
  return el;
}

/* ---------- 组标注完成标记（末级文件夹名后面的「标」） ---------- */
const groupMarked = new Map(); // dirPath -> { path, exists, done, count }

function isGroupDone(g) {
  if (!g) return false;
  return GROUP_FIELDS.every(k => String(g[k] == null ? '' : g[k]).trim() !== '');
}

function applyGroupMark(dirPath) {
  const rec = state.nodeMap.get(dirPath);
  if (!rec || !rec.gtag) return;
  const st = groupMarked.get(dirPath);
  if (st && st.done) {
    rec.gtag.textContent = '标';
    rec.gtag.className = 'tag mark grp';
    rec.gtag.title = '组标注已完成' + (st.count ? '（本组 ' + st.count + ' 条文件记录）' : '');
    rec.gtag.style.display = '';
  } else {
    rec.gtag.style.display = 'none';
  }
}

async function ensureGroupStatus(dirs, force) {
  const list = [];
  dirs.forEach(d => {
    if (!d) return;
    if (!force && groupMarked.has(d)) return;
    if (!list.includes(d)) list.push(d);
  });
  if (!list.length) { dirs.forEach(applyGroupMark); return; }
  try {
    const res = await postJSON('/api/groupstatus', { dirs: list });
    (res.status || []).forEach(s => { if (s && s.path) groupMarked.set(s.path, s); });
    list.forEach(d => { if (!groupMarked.has(d)) groupMarked.set(d, { path: d, exists: false, done: false, count: 0 }); });
  } catch (e) {
    list.forEach(d => groupMarked.set(d, { path: d, exists: false, done: false, count: 0 }));
  }
  dirs.forEach(applyGroupMark);
}

function refreshGroupMark(dir, data) {
  if (!dir) return;
  const n = groupMarked.get(dir);
  const st = {
    path: dir,
    exists: data ? !!data.exists : false,
    done: data ? isGroupDone(data.group) : false,
    count: data ? Object.keys(data.records || {}).length : 0,
  };
  groupMarked.set(dir, st);
  applyGroupMark(dir);
  return st;
}

function clearTreeSel() { document.querySelectorAll('#tree .row.sel').forEach(r => r.classList.remove('sel')); }
function highlightTree(path) {
  clearTreeSel();
  const rec = state.nodeMap.get(path);
  if (rec) { rec.row.classList.add('sel'); rec.row.scrollIntoView({ block: 'nearest' }); }
}

async function expandDir(dirPath) {
  const rec = state.nodeMap.get(dirPath);
  if (!rec) return false;
  if (!rec.loaded && !rec.loading) {
    rec.loading = true;
    try {
      const info = await getJSON('/api/tree?dir=' + enc(dirPath));
      const frag = document.createDocumentFragment();
      info.dirs.forEach(d => frag.appendChild(makeNode({ path: d.path, name: d.name, type: 'dir', hasChildren: d.hasChildren })));
      const MAX = 500;
      info.files.slice(0, MAX).forEach(f => frag.appendChild(makeNode({ path: f.path, name: f.name, type: 'file', kind: f.kind, size: f.size })));
      if (info.files.length > MAX) {
        const m = document.createElement('div'); m.className = 'more';
        m.textContent = '… 还有 ' + (info.files.length - MAX) + ' 个文件（到中间查看区浏览）';
        frag.appendChild(m);
      }
      if (!info.dirs.length && !info.files.length) {
        const m = document.createElement('div'); m.className = 'more'; m.textContent = '（空文件夹）';
        frag.appendChild(m);
      }
      rec.kids.textContent = '';
      rec.kids.appendChild(frag);
      rec.loaded = true;
      rec.isLeaf = !info.dirs.length;
      state.folderFiles.set(dirPath, info.files);
      state.folderDirs.set(dirPath, info.dirs);
      if (rec.isLeaf) { rec.tag.textContent = '组'; rec.tag.style.display = ''; }
      // 文件列表出来后，异步补上「标」标记
      ensureAnnMarks(dirPath).then(() => refreshTreeBadges(dirPath));
      // 末级子文件夹的组标注完成情况（行内「标」）
      const leafKids = info.dirs.filter(d => !d.hasChildren).map(d => d.path);
      if (leafKids.length) ensureGroupStatus(leafKids);
      if (rec.isLeaf) ensureGroupStatus([dirPath]);
      scheduleUnmarkedFilter();
    } catch (e) {
      rec.kids.textContent = '';
      const m = document.createElement('div'); m.className = 'more'; m.textContent = '读取失败：' + e.message;
      rec.kids.appendChild(m);
      rec.loaded = true;
    }
    rec.loading = false;
  }
  rec.el.classList.add('open');
  return true;
}

async function ensureExpanded(dirPath) {
  if (!state.root) return;
  const chain = [];
  let cur = dirPath;
  let guard = 0;
  while (cur && cur !== state.root && guard++ < 80) {
    chain.unshift(cur);
    const par = dirname(cur);
    if (!par || par === cur) break;
    if (cur.length < state.root.length) break;
    cur = par;
  }
  for (const p of chain) await expandDir(p);
}

/* 默认把整棵树全部展开 */
const expandAllState = { running: false, count: 0 };
const EXPAND_LIMIT = 1500;

async function expandAll(rootPath) {
  if (expandAllState.running) return;
  if (!rootPath) return;
  expandAllState.running = true;
  expandAllState.count = 0;
  const queue = [rootPath];
  const BATCH = 8;
  const t0 = Date.now();
  let capped = false;
  setStatus('正在展开全部目录…');
  try {
    while (queue.length) {
      if (expandAllState.count >= EXPAND_LIMIT) { capped = true; break; }
      const batch = queue.splice(0, BATCH);
      await Promise.all(batch.map(async (p) => {
        if (!state.nodeMap.has(p)) return;
        await expandDir(p);
        expandAllState.count++;
        const kids = (state.folderDirs.get(p) || []);
        for (const d of kids) queue.push(d.path);
      }));
      if (expandAllState.count % 40 === 0) {
        setStatus('正在展开全部目录… 已展开 ' + expandAllState.count + ' 个文件夹');
      }
      await new Promise(r => setTimeout(r, 0)); // 让出主线程，界面不卡
    }
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    if (capped) setStatus('目录太多，只展开了前 ' + EXPAND_LIMIT + ' 个文件夹（可点箭头逐个展开）', 'err');
    else setStatus('全部展开完成：' + expandAllState.count + ' 个文件夹 · ' + secs + ' 秒', 'ok');
  } catch (e) {
    setStatus('展开目录出错：' + e.message, 'err');
  } finally {
    expandAllState.running = false;
    scheduleUnmarkedFilter();
  }
}

/* 切上下文前，把当前未落盘的内容先写掉（组标注 / 文件标注） */
async function flushPending() {
  clearTimeout(state.ann.timer);
  if (!state.ann.dirty) return;
  if (state.ann.mode === 'group') await saveGroup();
  else if (state.ann.mode === 'file') await saveAnnotation();
}

async function selectDir(dirPath) {
  clearTreeSel();
  const rec = state.nodeMap.get(dirPath);
  if (rec) rec.row.classList.add('sel');
  await flushPending();
  await expandDir(dirPath);
  const info = await showFolder(dirPath);
  if (info) await openGroup(info);
}

/* ============ 打开根目录 ============ */
/* opt.restore = true：刷新页面后自动恢复上次的目录，失败时给友好提示而不是覆盖成普通报错 */
async function openRoot(dir, opt) {
  const restore = !!(opt && opt.restore);
  dir = (dir || '').trim().replace(/^"|"$/g, '');
  if (!dir) { setStatus('请先输入目录路径', 'err'); return false; }
  setStatus(restore ? '正在恢复上次打开的目录…' : '正在读取目录…');
  try {
    const info = await getJSON('/api/tree?dir=' + enc(dir));
    state.root = info.path;
    state.nodeMap.clear();
    state.folderFiles.clear();
    state.folderDirs.clear();
    state.pdf = { doc: null, docPath: null, page: 1, pages: 0, zoom: 1, busy: false };
    const tree = $('#tree');
    tree.textContent = '';
    tree.appendChild(makeNode({ path: info.path, name: info.folderName || info.path, type: 'dir', hasChildren: info.dirs.length > 0, isLeaf: !info.dirs.length }));
    applyUnmarkedFilter();
    localStorage.setItem('lastDir', info.path);
    $('#dirInput').value = info.path;
    setStatus('已打开：' + info.path, 'ok');
    refreshStats();
    await expandDir(info.path);
    const rec = state.nodeMap.get(info.path);
    if (rec) rec.row.classList.add('sel');
    renderFolder(info);
    openGroup(info);
    expandAll(info.path); // 默认展开全部层级
    return true;
  } catch (e) {
    if (restore) {
      state.root = null;
      setStatsPending();
      $('#tree').innerHTML = '<div class="empty">上次打开的目录打不开了<br><small>' + esc(dir) +
        '<br>（可能被移动、删除，或盘符没连上）</small></div>';
      $('#viewer').innerHTML = '<div class="empty">点击左侧文件夹或文件查看内容</div>';
      $('#viewTitle').textContent = '查看区';
      $('#viewActions').innerHTML = '';
      setStatus('上次打开的目录不可用，请重新选择目录', 'err');
    } else {
      setStatus('打开失败：' + e.message, 'err');
    }
    return false;
  }
}

/* ============ 顶部统计：组数 / 报告份数 ============ */
/* 组 = 末级文件夹个数；报告 = 各组文件数，多页关联的多张图算一份 */
let statsSeq = 0;
function setStatsPending() {
  const box = $('#topStats');
  if (box) box.classList.add('pending');
  const g = $('#statGroups'), r = $('#statReports');
  if (g) g.textContent = '—';
  if (r) r.textContent = '—';
}
async function refreshStats() {
  const dir = state.root;
  if (!dir) { setStatsPending(); return; }
  const my = ++statsSeq;
  const box = $('#topStats');
  if (box) box.classList.add('pending');
  try {
    const data = await getJSON('/api/stats?dir=' + enc(dir));
    if (my !== statsSeq || state.root !== dir) return;   // 目录已切换 / 有更新的请求，丢弃这次结果
    const s = data.stats || {};
    const g = $('#statGroups'), r = $('#statReports');
    if (g) g.textContent = String(s.groups == null ? 0 : s.groups);
    if (r) r.textContent = String(s.reports == null ? 0 : s.reports);
    if (box) box.classList.remove('pending');
  } catch (e) {
    if (my === statsSeq) setStatsPending();
  }
}

/* 刷新页面后：有上次的目录就直接恢复，不用再点「选择目录」 */
async function restoreLastDir() {
  const last = localStorage.getItem('lastDir');
  if (!last) { setStatus('未打开目录'); return; }
  $('#dirInput').value = last;
  await openRoot(last, { restore: true });
}

async function showFolder(dirPath) {
  try {
    const info = await getJSON('/api/tree?dir=' + enc(dirPath));
    state.folderFiles.set(info.path, info.files);
    state.folderDirs.set(info.path, info.dirs);
    renderFolder(info);
    return info;
  } catch (e) {
    setStatus('读取失败：' + e.message, 'err');
    return null;
  }
}

/* 点击文件夹 = 选中一组（末级文件夹才有组标注），右侧显示组标注 */
function emptyGroup() {
  const o = {};
  GROUP_FIELDS.forEach(k => { o[k] = ''; });
  return o;
}

async function openGroup(info) {
  const dir = info.path;
  const leaf = !!info.isLeaf;
  state.ann.mode = 'group';
  state.ann.dir = dir;
  state.ann.key = null;
  state.ann.isJsonDoc = false;
  state.ann.isLeaf = leaf;
  state.ann.dirty = false;
  state.ann.showJson = false;
  state.ann.jsonName = (basename(dir) || dir) + '.json';
  if (!leaf) { state.ann.records = {}; renderAnnPanel(); return; } // 非末级：没有组标注
  try {
    const data = await getJSON('/api/annotation?dir=' + enc(dir));
    state.ann.records = data.records || {};
    state.ann.jsonName = data.fileName || state.ann.jsonName;
    state.ann.exists = !!data.exists;
    state.ann.pages = data.pages || {};
    state.ann.group = Object.assign(emptyGroup(), data.group || {});
    state.ann.derived = Object.assign(emptyGroup(), data.derived || data.group || {});
    state.ann.groupSource = data.groupSource === 'manual' ? 'manual' : 'auto';
    annMarked.set(dir, new Set(Object.keys(state.ann.records)));
    renderAnnPanel();
    refreshGroupMark(dir, data);
    scheduleUnmarkedFilter();
    noteTypeFixed(data);
  } catch (e) {
    state.ann.records = {};
    state.ann.group = emptyGroup();
    state.ann.derived = emptyGroup();
    state.ann.groupSource = 'auto';
    state.ann.exists = false;
    renderAnnPanel();
    setStatus('读取标注失败：' + e.message, 'err');
  }
}

/* ============ 查看区：文件夹 ============ */
function setViewer(mode) {
  const v = $('#viewer');
  v.className = 'viewer' + (mode === 'folder' || mode === 'text' ? ' pad' : '');
  v.style.overflow = (mode === 'image' || mode === 'pdf' || mode === 'media') ? 'hidden' : '';
}

function renderFolder(info) {
  state.current = { type: 'dir', path: info.path };
  state.sib = []; state.sibIdx = -1;
  setViewer('folder');
  const folderName = basename(info.path) || info.path;
  const jsonName = folderName + '.json';
  $('#viewTitle').textContent = folderName;
  $('#viewActions').innerHTML = '<span>' + info.dirs.length + ' 个文件夹 · ' + info.files.length + ' 个文件</span>' +
    (info.isLeaf ? '<span class="badge-ok">末级文件夹 · 标注文件 ' + esc(jsonName) + '</span>' : '');

  const v = $('#viewer');
  let html = '<div class="folder-crumb">' + esc(info.path) + '</div>';
  if (!info.dirs.length && !info.files.length) {
    html += '<div class="empty">这个文件夹是空的</div>';
  }
  if (info.dirs.length) {
    html += '<div class="sect-title">文件夹（' + info.dirs.length + '）</div><div class="grid">';
    info.dirs.forEach(d => {
      html += '<div class="tile dir" data-path="' + esc(d.path) + '" data-type="dir">' +
        '<div class="thumb">📁</div><div class="nm">' + esc(d.name) + '</div>' +
        '<div class="meta">' + (d.hasChildren ? '含子文件夹' : '末级文件夹') + '</div></div>';
    });
    html += '</div>';
  }
  if (info.files.length) {
    html += '<div class="sect-title">文件（' + info.files.length + '）</div><div class="grid">';
    info.files.forEach(f => {
      const kind = kindOf(f.name);
      const thumb = kind === 'image'
        ? '<img loading="lazy" data-wkimg="' + esc(f.path) + '" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="">'
        : '<span>' + iconOf(f.name) + '</span>';
      html += '<div class="tile file" data-path="' + esc(f.path) + '" data-type="file">' +
        '<div class="thumb">' + thumb + '</div><div class="nm">' + esc(f.name) + '</div>' +
        '<div class="meta">' + fmtSize(f.size) + '</div></div>';
    });
    html += '</div>';
  }
  v.innerHTML = html;
  v.scrollTop = 0;
  // 中间卡片上也标出“已标注”
  ensureAnnMarks(info.path).then(set => {
    const cur = $('#viewer');
    if (!cur || state.current === null || state.current.path !== info.path) return;
    cur.querySelectorAll('.tile.file').forEach(t => {
      if (!set.has(basename(t.dataset.path))) return;
      const meta = t.querySelector('.meta');
      if (meta && !meta.querySelector('.flag-mini')) {
        meta.insertAdjacentHTML('beforeend', ' <span class="flag-mini">标</span>');
      }
    });
  });
}

/* ============ 查看区：文件 ============ */
async function showFile(filePath) {
  const dir = dirname(filePath);
  let files = state.folderFiles.get(dir);
  if (!files) {
    try {
      const info = await getJSON('/api/list?dir=' + enc(dir));
      files = info.files;
      state.folderFiles.set(dir, files);
      state.folderDirs.set(dir, info.dirs);
    } catch (e) { files = []; }
  }
  const name = basename(filePath);
  const kind = kindOf(name);
  const meta = files.find(x => x.path === filePath) || { name, path: filePath, size: 0, kind };

  // 切文件前先把上一份未保存的标注落盘，避免串写
  await flushPending();

  state.current = { type: 'file', path: filePath, name, dir, kind };
  // 同类型文件保持上次的旋转方向（方便连续审核同朝向的扫描件）；换了类型就回正
  if (state.sibKind && state.sibKind !== kind) state.rot = 0;
  state.sibKind = kind;
  state.sib = files.filter(x => kindOf(x.name) === kind);
  state.sibIdx = state.sib.findIndex(x => x.path === filePath);
  state.zoom = 1; state.panX = 0; state.panY = 0;

  // 点的是本组的标注文件（<文件夹名>.json）→ 右侧只显示到「当前文件」，不给填字段
  const isJsonDoc = name.toLowerCase() === ((basename(dir) || '') + '.json').toLowerCase();

  $('#viewTitle').textContent = name;
  await ensureExpanded(dir);
  highlightTree(filePath);

  await loadAnnotation(dir, name, isJsonDoc);

  if (kind === 'image') renderImage(meta);
  else if (kind === 'pdf') renderPdf(meta);
  else if (kind === 'text') renderText(meta);
  else if (kind === 'video') renderMedia(meta, 'video');
  else if (kind === 'audio') renderMedia(meta, 'audio');
  else renderOther(meta);

  setStatus('已选：' + name);
}

/* ---- 图片 ---- */
function renderImage(meta) {
  setViewer('image');
  const v = $('#viewer');
  const nav = state.sib.length > 1;
  v.innerHTML =
    '<div class="imgstage" id="imgStage">' +
    '<img id="imgEl" data-wkimg="' + esc(meta.path) + '" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" draggable="false" alt="' + esc(meta.name) + '">' +
    (nav ? '<button class="navzone left" data-nav="-1" title="上一张"><span class="chip">‹</span></button>' +
           '<button class="navzone right" data-nav="1" title="下一张"><span class="chip">›</span></button>' : '') +
    '<div class="strip" id="imgStrip"></div>' +
    '</div>';

  $('#viewActions').innerHTML =
    '<button class="mini" id="iPrev" title="上一张（←）">‹ 上一张</button>' +
    '<span id="iIdx"></span>' +
    '<button class="mini" id="iNext" title="下一张（→）">下一张 ›</button>' +
    '<button class="mini" id="zOut">−</button><span id="zoomLabel">100%</span>' +
    '<button class="mini" id="zIn">＋</button>' +
    '<button class="mini" id="zFit">适应窗口</button>' +
    '<span class="vsep"></span>' +
    '<button class="mini" id="rRight" title="向右旋转 90°（R）">↻</button>' +
    '<button class="mini" id="rLeft" title="向左旋转 90°（Shift+R）">↺</button>' +
    '<span id="rotLabel" class="rotlabel" title="只影响显示，不改原文件；点击回正（按 0）">0°</span>' +
    '<span>滚轮缩放 · 拖拽平移 · R 旋转</span>';

  const stage = $('#imgStage'), img = $('#imgEl');
  updateImgStrip();

  let drag = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.navzone')) return;
    drag = { x: e.clientX, y: e.clientY, px: state.panX, py: state.panY };
    stage.classList.add('grabbing');
    try { stage.setPointerCapture(e.pointerId); } catch (_) {}
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag) return;
    state.panX = drag.px + (e.clientX - drag.x);
    state.panY = drag.py + (e.clientY - drag.y);
    applyImgTransform();
  });
  const endDrag = () => { drag = null; stage.classList.remove('grabbing'); };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  stage.addEventListener('pointerleave', endDrag);

  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    setZoom(state.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12));
  }, { passive: false });

  img.addEventListener('load', () => { state.zoom = 1; state.panX = 0; state.panY = 0; applyImgTransform(); });
  img.addEventListener('error', () => { v.innerHTML = '<div class="empty">图片加载失败：' + esc(meta.path) + '</div>'; });

  $('#zIn').onclick = () => setZoom(state.zoom * 1.2);
  $('#zOut').onclick = () => setZoom(state.zoom / 1.2);
  $('#zFit').onclick = () => { state.zoom = 1; state.panX = 0; state.panY = 0; applyImgTransform(); };
  $('#rRight').onclick = () => rotateImage(90);
  $('#rLeft').onclick = () => rotateImage(-90);
  $('#rotLabel').onclick = () => resetRotation();
  $('#iPrev').onclick = () => sibStep(-1);
  $('#iNext').onclick = () => sibStep(1);
  $('#iPrev').disabled = state.sibIdx <= 0;
  $('#iNext').disabled = state.sibIdx < 0 || state.sibIdx >= state.sib.length - 1;
  stage.querySelectorAll('.navzone').forEach(b => {
    b.onpointerdown = (e) => { e.stopPropagation(); };
    b.onclick = (e) => { e.stopPropagation(); e.preventDefault(); sibStep(parseInt(b.dataset.nav, 10)); };
  });
  applyImgTransform();
}

/* ---------- 只改显示的旋转（不改原文件） ---------- */
function normRot(r) { return (((r % 360) + 360) % 360); }
function rotText(r) { return normRot(r == null ? state.rot : r) + '°'; }

/* 转 90°/270° 后图片的外接矩形变了，按它自动等比缩小，保证整张图还在窗口内 */
function imgRotFit() {
  const st = $('#imgStage'), img = $('#imgEl');
  const r = normRot(state.rot);
  if (r % 180 === 0 || !st || !img) return 1;
  const iw = img.offsetWidth, ih = img.offsetHeight;   // offsetWidth 不含 transform，拿到的是“摆正时的布局尺寸”
  if (!iw || !ih) return 1;
  const sw = Math.max(1, st.clientWidth - 28), sh = Math.max(1, st.clientHeight - 28);
  return Math.min(1, sw / ih, sh / iw);                 // 旋转后占位是 ih 宽 × iw 高
}

function paintRotLabel() {
  const t = rotText();
  const rl = $('#rotLabel');
  if (rl) { rl.textContent = t; rl.classList.toggle('on', normRot(state.rot) !== 0); }
  const pr = $('#pRot');
  if (pr) { pr.textContent = t; pr.classList.toggle('on', normRot(state.rot) !== 0); }
}

function applyImgTransform() {
  const el = $('#imgEl');
  if (el) {
    const fit = imgRotFit();
    el.style.transform = 'translate(' + state.panX + 'px,' + state.panY + 'px) rotate(' + state.rot + 'deg) scale(' +
      (state.zoom * fit) + ')';
  }
  const zl = $('#zoomLabel');
  if (zl) zl.textContent = Math.round(state.zoom * 100) + '%';
  paintRotLabel();
}

/* 顺时针为正；只影响显示，不碰原文件 */
function rotateImage(delta) {
  state.rot = normRot(state.rot + delta);
  state.panX = 0; state.panY = 0;   // 旋转后旧位移看着会飘，归零
  applyImgTransform();
}
function rotatePdf(delta) {
  state.rot = normRot(state.rot + delta);
  renderPdfPage();
}
function resetRotation() {
  if (normRot(state.rot) === 0) return;
  state.rot = 0;
  state.panX = 0; state.panY = 0;
  if (state.current && state.current.kind === 'pdf') renderPdfPage();
  else applyImgTransform();
}
function rotateCurrent(delta) {
  const kind = state.current && state.current.kind;
  if (kind === 'pdf') rotatePdf(delta);
  else if (kind === 'image') rotateImage(delta);
}
function setZoom(z) {
  state.zoom = Math.min(12, Math.max(0.08, z));
  applyImgTransform();
}
function updateImgStrip() {
  const s = $('#imgStrip');
  if (s) {
    if (state.sib.length > 1 && state.sibIdx >= 0) s.textContent = (state.sibIdx + 1) + ' / ' + state.sib.length + '　' + state.sib[state.sibIdx].name;
    else if (state.sib.length === 1) s.textContent = '1 / 1';
    else s.textContent = '';
  }
  const idx = $('#iIdx');
  if (idx) idx.textContent = state.sib.length > 1 && state.sibIdx >= 0 ? (state.sibIdx + 1) + ' / ' + state.sib.length : '';
}

function sibStep(delta) {
  if (state.sibKind === 'pdf' && state.pdf.doc) { pdfGo(delta); return; }
  if (!state.sib.length) return;
  const next = state.sibIdx + delta;
  if (next < 0 || next >= state.sib.length) return;
  showFile(state.sib[next].path);
}

/* ---- PDF ---- */
function renderPdf(meta) {
  setViewer('pdf');
  const v = $('#viewer');
  if (typeof pdfjsLib === 'undefined') return renderPdfFallback(meta);

  v.innerHTML = '<div class="pdfwrap" id="pdfWrap"><canvas id="pdfCanvas"></canvas></div>';
  $('#viewActions').innerHTML =
    '<button class="mini" id="pPrev">‹ 上一页</button>' +
    '<input id="pInput" class="mini" style="width:46px;text-align:center" value="1">' +
    '<span id="pTotal">/ 0</span>' +
    '<button class="mini" id="pNext">下一页 ›</button>' +
    '<button class="mini" id="pOut">−</button><span id="pZoom">100%</span><button class="mini" id="pIn">＋</button>' +
    '<button class="mini" id="pFit">适应宽度</button>' +
    '<span class="vsep"></span>' +
    '<button class="mini" id="pRotR" title="向右旋转 90°（R）">↻</button>' +
    '<button class="mini" id="pRotL" title="向左旋转 90°（Shift+R）">↺</button>' +
    '<span id="pRot" class="rotlabel" title="只影响显示，不改原文件；点击回正（按 0）">0°</span>' +
    '<span>滚轮缩放 · ←/→ 翻页 · R 旋转</span>';

  $('#pPrev').onclick = () => pdfGo(-1);
  $('#pNext').onclick = () => pdfGo(1);
  $('#pIn').onclick = () => { state.pdf.zoom = Math.min(6, state.pdf.zoom * 1.15); renderPdfPage(); };
  $('#pOut').onclick = () => { state.pdf.zoom = Math.max(0.15, state.pdf.zoom / 1.15); renderPdfPage(); };
  $('#pFit').onclick = () => { state.pdf.zoom = 1; renderPdfPage(); };
  $('#pRotR').onclick = () => rotatePdf(90);
  $('#pRotL').onclick = () => rotatePdf(-90);
  $('#pRot').onclick = () => resetRotation();
  paintRotLabel();
  $('#pInput').onchange = (e) => {
    const n = parseInt(e.target.value, 10);
    if (n >= 1 && n <= state.pdf.pages) { state.pdf.page = n; renderPdfPage(); }
    else e.target.value = state.pdf.page;
  };
  const wrap = $('#pdfWrap');
  wrap.addEventListener('wheel', (e) => {
    if (e.shiftKey) return; // Shift+滚轮留给上下滚动
    e.preventDefault();
    state.pdf.zoom = Math.min(6, Math.max(0.15, state.pdf.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
    renderPdfPage();
  }, { passive: false });

  pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

  if (state.pdf.doc && state.pdf.docPath !== meta.path) { state.pdf.doc = null; }
  const load = state.pdf.doc
    ? Promise.resolve(state.pdf.doc)
    : fetch(fileUrl(meta.path)).then(function (r) { return r.arrayBuffer(); }).then(function (buf) { return pdfjsLib.getDocument({ data: buf }).promise; });

  setStatus('正在加载 PDF…');
  load.then(doc => {
    state.pdf.doc = doc;
    state.pdf.docPath = meta.path;
    state.pdf.pages = doc.numPages;
    state.pdf.page = 1;
    state.pdf.zoom = 1;
    $('#pTotal').textContent = '/ ' + doc.numPages;
    return renderPdfPage();
  }).catch(e => {
    v.innerHTML = '<div class="empty">PDF 解析失败：' + esc(e.message || e) +
      '<br><a data-wkfile="' + esc(meta.path) + '" href="#" target="_blank">用浏览器打开这个 PDF</a></div>';
    setStatus('PDF 解析失败', 'err');
  });
}

async function renderPdfPage() {
  const doc = state.pdf.doc;
  if (!doc) return;
  if (state.pdf.busy) { state.pdf.pending = true; return; }
  state.pdf.busy = true;
  try {
    if (state.pdf.page < 1) state.pdf.page = 1;
    if (state.pdf.page > state.pdf.pages) state.pdf.page = state.pdf.pages;
    const page = await doc.getPage(state.pdf.page);
    const wrap = $('#pdfWrap');
    const wrapW = Math.max(280, (wrap ? wrap.clientWidth : 800) - 56);
    // 旋转只进渲染参数（pdf.js 支持 rotation），不碰文件；page.rotate 是页面自带方向
    const rot = normRot((page.rotate || 0) + state.rot);
    const base = page.getViewport({ scale: 1, rotation: rot });
    const scale = (wrapW / base.width) * state.pdf.zoom;
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const vp = page.getViewport({ scale: scale * dpr, rotation: rot });
    const canvas = $('#pdfCanvas');
    if (!canvas) return;
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    canvas.style.width = Math.floor(vp.width / dpr) + 'px';
    canvas.style.height = Math.floor(vp.height / dpr) + 'px';
    const ctx = canvas.getContext('2d', { alpha: false });
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const pi = $('#pInput'), pt = $('#pTotal'), pz = $('#pZoom');
    if (pi) pi.value = state.pdf.page;
    if (pt) pt.textContent = '/ ' + state.pdf.pages;
    if (pz) pz.textContent = Math.round(state.pdf.zoom * 100) + '%';
    paintRotLabel();
    setStatus('PDF 第 ' + state.pdf.page + ' / ' + state.pdf.pages + ' 页 · Ctrl+滚轮缩放 · ←/→ 翻页');
  } catch (e) {
    console.error(e);
  } finally {
    state.pdf.busy = false;
    if (state.pdf.pending) { state.pdf.pending = false; renderPdfPage(); }
  }
}
function pdfGo(d) {
  if (!state.pdf.doc) { sibStepPdfFallback(d); return; }
  const n = state.pdf.page + d;
  if (n < 1 || n > state.pdf.pages) return;
  state.pdf.page = n;
  renderPdfPage();
}

/* PDF 兜底：浏览器内置阅读器（支持 #page=N） */
function renderPdfFallback(meta) {
  setViewer('pdf');
  const v = $('#viewer');
  state.pdf.doc = null;
  state.pdf.pages = 0;
  state.pdf.page = 1;
  v.innerHTML = '<div class="pdfwrap" id="pdfWrap"><iframe id="pdfFrame" style="width:100%;height:100%;border:0;border-radius:4px" data-wkfile="' + esc(meta.path) + '" src="about:blank"></iframe></div>';
  v.style.overflow = 'hidden';
  $('#viewActions').innerHTML =
    '<button class="mini" id="fPrev">‹ 上一页</button><span id="fPage">第 1 页</span>' +
    '<button class="mini" id="fNext">下一页 ›</button>' +
    '<a class="mini" data-wkfile="' + esc(meta.path) + '" href="#" target="_blank" style="text-decoration:none;line-height:22px;display:inline-block">新窗口打开</a>';
  $('#fPrev').onclick = () => sibStepPdfFallback(-1);
  $('#fNext').onclick = () => sibStepPdfFallback(1);
  setStatus('PDF.js 未加载，使用浏览器内置预览');
}
function sibStepPdfFallback(d) {
  const f = $('#pdfFrame');
  if (!f) return;
  state.pdf.page = Math.max(1, (state.pdf.page || 1) + d);
  f.src = f.src.replace(/#.*$/, '') + '#toolbar=0&page=' + state.pdf.page;
  const p = $('#fPage'); if (p) p.textContent = '第 ' + state.pdf.page + ' 页';
}

/* ---- 文本 ---- */
async function renderText(meta) {
  setViewer('text');
  $('#viewActions').innerHTML = '<span>' + fmtSize(meta.size) + '</span><a class="mini" data-wkfile="' + esc(meta.path) + '" href="#" target="_blank" style="text-decoration:none">新窗口打开</a>';
  const v = $('#viewer');
  v.innerHTML = '<div class="textview"><pre>读取中…</pre></div>';
  try {
    const r = await fetch(fileUrl(meta.path), { headers: { Range: 'bytes=0-599999' } });
    let txt = await r.text();
    if (meta.size > 600000) txt += '\n\n……文件较大，仅显示前 600 KB';
    if (extOf(meta.name) === 'json') { try { txt = JSON.stringify(JSON.parse(txt), null, 2); } catch (_) {} }
    v.innerHTML = '<div class="textview"><pre>' + esc(txt) + '</pre></div>';
  } catch (e) {
    v.innerHTML = '<div class="empty">读取失败：' + esc(e.message) + '</div>';
  }
}

/* ---- 音视频 ---- */
function renderMedia(meta, tag) {
  setViewer('media');
  const src = fileUrl(meta.path);
  $('#viewActions').innerHTML = '<span>' + fmtSize(meta.size) + '</span>';
  $('#viewer').innerHTML = '<div class="mediawrap">' +
    (tag === 'video'
      ? '<video data-wkfile="' + esc(meta.path) + '" controls autoplay style="max-width:100%;max-height:100%"></video>'
      : '<audio data-wkfile="' + esc(meta.path) + '" controls autoplay style="width:60%"></audio>') + '</div>';
}

/* ---- 其他类型 ---- */
function renderOther(meta) {
  setViewer('text');
  $('#viewActions').innerHTML = '<span>' + fmtSize(meta.size) + '</span>';
  $('#viewer').innerHTML = '<div class="otherbox"><div class="ic">' + iconOf(meta.name) + '</div>' +
    '<p>这个类型不支持直接预览</p><code>' + esc(meta.path) + '</code><br>' +
    '<a class="btn" style="display:inline-block;line-height:32px;text-decoration:none" data-wkfile="' + esc(meta.path) + '" href="#" target="_blank">下载 / 新窗口打开</a></div>';
}

/* ============ 右侧标注区 ============ */
async function loadAnnotation(dir, fileName, isJsonDoc) {
  state.ann.mode = 'file';
  state.ann.isJsonDoc = !!isJsonDoc;
  state.ann.isLeaf = false;
  try {
    const data = await getJSON('/api/annotation?dir=' + enc(dir));
    state.ann.dir = dir;
    state.ann.group = Object.assign(emptyGroup(), data.group || {});
    state.ann.derived = Object.assign(emptyGroup(), data.derived || data.group || {});
    state.ann.groupSource = data.groupSource === 'manual' ? 'manual' : 'auto';
    state.ann.records = data.records || {};
    state.ann.jsonName = data.fileName || (basename(dir) + '.json');
    state.ann.exists = !!data.exists;
    state.ann.key = fileName;
    state.ann.pages = data.pages || {};
    state.ann.dirty = false;
    state.ann.showJson = false;
    annMarked.set(dir, new Set(Object.keys(state.ann.records)));
    renderAnnPanel();
    refreshTreeBadges(dir);
    refreshGroupMark(dir, data);
    noteTypeFixed(data);
    noteDroppedMissing(data);
  } catch (e) {
    state.ann.dir = dir; state.ann.records = {}; state.ann.key = fileName;
    state.ann.jsonName = basename(dir) + '.json';
    renderAnnPanel();
    setStatus('读取标注失败：' + e.message, 'err');
  }
}

function renderAnnPanel() {
  const body = $('#annBody');
  const dir = state.ann.dir;
  if (state.ann.mode === 'group') { renderGroupPanel(); return; }
  if (!dir || !state.ann.key) {
    body.innerHTML = '<div class="empty">选择文件或文件夹后填写标注</div>';
    $('#annSub').textContent = '';
    return;
  }
  const rec = state.ann.records[state.ann.key] || {};
  const leafName = basename(dir) || dir;
  $('#annSub').textContent = leafName;

  const count = Object.keys(state.ann.records).length;
  let html = '';
  html += '<div class="ann-group">' +
    '<div class="glabel">标注组（末级文件夹）</div>' +
    '<div class="gname">🗂 ' + esc(leafName) + '</div>' +
    '<div class="jsonline">标注文件：<code>' + esc(state.ann.jsonName) + '</code>' +
    '<span class="' + (state.ann.exists ? 'badge-ok' : 'badge-new') + '">' + (state.ann.exists ? '已存在' : '首次创建') + '</span>' +
    '<button class="mini" id="btnJson" style="margin-left:auto">查看 JSON</button></div>' +
    (state.ann.group && (state.ann.group['类型'] || state.ann.group['医院'] || state.ann.group['日期'])
      ? '<div class="gsum">组标注：' + esc([
          state.ann.group['日期'], state.ann.group['医院'], state.ann.group['科室'], state.ann.group['类型']
        ].filter(Boolean).join(' · ')) + ' <button class="mini link" id="btnToGroup">查看组标注</button></div>'
      : '') +
    '</div>';

  html += '<div class="ann-current"><span>当前文件：<b>' + esc(state.ann.key) + '</b></span>' +
    (state.ann.isJsonDoc ? '' :
      '<button class="mini prelabel" id="btnPrelabel" title="调用模型自动识别这份报告的字段">✨ 模型预标</button>') + '</div>';

  // 点的是标注文件本身：右侧到「当前文件」为止，不给填字段
  if (state.ann.isJsonDoc) {
    html += '<div class="ann-note">这是本组的标注文件（数据本身），不需要填写标注字段。<br>' +
      '想看里面的内容，点上面「查看 JSON」，中间查看区也会直接显示全文。</div>';
    body.innerHTML = html;
    const jb = $('#btnJson');
    if (jb) jb.onclick = toggleJson;
    const gb = $('#btnToGroup');
    if (gb) gb.onclick = gotoGroup;
    return;
  }

  html += '<form id="annForm" onsubmit="return false">';
  FIELDS.forEach(k => {
    if (k === '文件名称') {
      // 新格式里「文件名称」是数组（一份报告的所有图名），由系统按页序维护，不让手改
      const pgInfo = (state.ann.pages || {})[state.ann.key] || null;
      const total = pgInfo ? pgInfo.total : 1;
      const hint = total > 1
        ? '<div class="fhint">这份报告共 ' + total + ' 张图，文件名按页序列在 json 的「文件名称」数组里，自动维护，不用手填</div>'
        : '';
      html += '<div class="field"><label>文件名称</label>' +
        '<input data-field="文件名称" class="ro" value="' + esc(state.ann.key) + '" readonly title="文件名自动带出，不用填">' +
        hint + '</div>';
      return;
    }
    const val = rec[k] != null ? rec[k] : '';
    const ph = { '姓名': '如：张三', '报告时间': '如：2024-05-20', '医院': '如：某某医院', '科室': '如：放射科', '报告名称': '如：胸部 CT 报告' }[k] || '';
    if (k === '报告类型') {
      let opts = '<option value="">（未填）</option>';
      const list = REPORT_TYPES.slice();
      if (val && !list.includes(val)) list.unshift(val); // 兼容不在枚举里的旧值
      list.forEach(t => {
        const lv2 = typeLevel2Text(t);
        const legacy = !REPORT_TYPES.includes(t); // 映射不动的历史值才会走到这里
        opts += '<option value="' + esc(t) + '"' + (t === val ? ' selected' : '') +
          (lv2 ? ' title="二级：' + esc(lv2) + '"' : ' title="旧值，建议改成五类之一"') + '>' +
          esc(t) + (legacy ? '（旧值）' : '') + '</option>';
      });
      html += '<div class="field"><label>' + k + '</label><select data-field="' + k + '">' + opts + '</select>' +
        '<div class="fhint" id="typeHint">' + esc(typeHintText(val)) + '</div></div>';
      return;
    }
    if (k === '报告名称') { html += reportNameFieldHTML(val, ph) + pagesInfoHTML(); return; }
    html += '<div class="field"><label>' + k + '</label><input data-field="' + k + '" value="' + esc(val) + '" placeholder="' + esc(ph) + '" spellcheck="false"></div>';
  });
  html += '</form>';

  html += '<div class="ann-foot"><span id="annState" class="ann-state">' +
    (state.ann.records[state.ann.key] ? '已读取本文件标注' : '本文件还没有标注') +
    '</span><button class="btn primary mini" id="btnSaveAnn">保存</button></div>';

  html += '<div class="ann-list" id="annList"></div>';

  body.innerHTML = html;

  body.querySelectorAll('[data-field]').forEach(inp => {
    const onChange = () => {
      markDirty();
      autoSaveSoon();
      renderAnnListOnly();
      if (inp.dataset.field === '报告类型') {
        const h = document.getElementById('typeHint');
        if (h) h.textContent = typeHintText(inp.value);
      }
    };
    // select 用 change，输入框用 input（都覆盖，重复调用无害）
    inp.addEventListener('input', onChange);
    inp.addEventListener('change', onChange);
    const isSelect = inp.tagName.toLowerCase() === 'select';
    if (!isSelect) {
      inp.addEventListener('blur', () => { if (state.ann.dirty) saveAnnotation(); });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveAnnotation(); } });
    }
  });
  $('#btnSaveAnn').onclick = () => saveAnnotation();
  $('#btnJson').onclick = toggleJson;
  const gb = $('#btnToGroup');
  if (gb) gb.onclick = gotoGroup;
  const pb = $('#btnPrelabel');
  if (pb) pb.onclick = prelabel;
  const lb = $('#btnLink');
  if (lb) lb.onclick = openLinkModal;
  const ub = $('#btnUnlink');
  if (ub) ub.onclick = () => saveLink(null);
  body.querySelectorAll('.pgchip').forEach(el => {
    el.onclick = () => {
      const n = el.dataset.page;
      if (!n || n === state.ann.key || !state.ann.dir) return;
      showFile(joinPath(state.ann.dir, n));
    };
  });
  renderAnnListOnly();
}

/* 「报告名称」这一行：右侧一个「关联」按钮。
 * 关联只记页序，报告名称照样自己填、能改；只要这张图参与了一份多页报告（是主图或是后续页），
 * 按钮就保持高亮（.on），一眼能看出「它有关联」。 */
function reportNameFieldHTML(val, ph) {
  const pg = (state.ann.pages || {})[state.ann.key] || null;
  const isMaster = !!(pg && pg.page === 1 && pg.total > 1);
  const isChild = !!(pg && pg.page > 1 && pg.anchor);
  const active = isMaster || isChild;
  const title = isMaster
    ? '这张是本报告的主图，共 ' + pg.total + ' 页，点这里继续加后续页'
    : isChild
      ? '这张是「' + pg.anchor + '」的第 ' + pg.page + ' 页，点这里可以改挂到别的主图'
      : '把这张图关联到同组的主图上（同一份报告的不同页）';
  const linkBtn = '<button type="button" class="mini linkbtn' + (active ? ' on' : '') + '" id="btnLink" title="' +
    esc(title) + '">🔗 关联</button>';
  const input = '<input data-field="报告名称" value="' + esc(val) + '" placeholder="' + esc(ph) + '" spellcheck="false">';
  let hint;
  if (isChild) {
    hint = '<div class="fhint linkhint" id="linkHint">🔗 这份报告的第 ' + pg.page + ' 页 / 共 ' + pg.total +
      ' 页（主图 <b>' + esc(pg.anchor) + '</b>），字段各填各的 <button type="button" class="mini" id="btnUnlink">解除关联</button></div>';
  } else if (isMaster) {
    hint = '<div class="fhint linkhint" id="linkHint">🔗 这是主图，这份报告共 ' + pg.total +
      ' 页，点「关联」继续加后续页</div>';
  } else {
    hint = '<div class="fhint" id="linkHint">一份报告有多张图？点「关联」把它们串成第 1 / 2 / 3 页</div>';
  }
  return '<div class="field" id="fReportName">' +
    '<div class="flabel"><label>报告名称</label>' + linkBtn + '</div>' + input + hint + '</div>';
}

/* 主图：显示「报告页数」和按顺序排的「包含图片」，点一下直接跳到那一页 */
function pagesInfoHTML() {
  const pg = (state.ann.pages || {})[state.ann.key] || null;
  if (!pg || pg.page !== 1 || pg.total < 2) return '';
  const rec = state.ann.records[state.ann.key] || {};
  const list = Array.isArray(rec['包含图片']) && rec['包含图片'].length ? rec['包含图片'] : [state.ann.key];
  const chips = list.map((n, i) =>
    '<button type="button" class="pgchip' + (i === 0 ? ' master' : '') + ((i === 0) ? ' on' : '') + '" data-page="' + esc(n) + '" title="' +
    (i === 0 ? '主图（第 1 页）' : '第 ' + (i + 1) + ' 页') + '">' + '<b>' + (i + 1) + '</b>' + esc(n) + '</button>'
  ).join('');
  return '<div class="field pagesinfo">' +
    '<div class="flabel"><label>报告页数</label><span class="pgcount">共 ' + list.length + ' 页</span></div>' +
    '<div class="flabel" style="margin-top:8px"><label>包含图片</label><span class="pgcount" style="font-weight:400">按关联先后排，主图在前</span></div>' +
    '<div class="pgchips">' + chips + '</div></div>';
}

/* ---------- 多页关联：同一份报告的多张图 ---------- */
function linkPageOf(name) { return (state.ann.pages || {})[name] || null; }

/* 可选的主图：本组内、同报告类型、还没被别的图关联过的文件 */
async function linkCandidates() {
  const dir = state.ann.dir;
  const out = { list: [], myType: '', reason: '' };
  if (!dir) return out;
  let files = state.folderFiles.get(dir);
  if (!files) {
    try {
      const info = await getJSON('/api/list?dir=' + enc(dir));
      files = info.files || [];
      state.folderFiles.set(dir, files);
      state.folderDirs.set(dir, info.dirs || []);
    } catch (e) { files = []; }
  }
  const recs = state.ann.records || {};
  const children = new Set(Object.keys(state.ann.pages || {}).filter(n => (state.ann.pages[n] || {}).page > 1)); // 已经是别人的后续页 → 不再作为候选
  const jsonName = ((basename(dir) || dir) + '.json').toLowerCase();
  const form = collectForm();
  out.myType = form ? String(form['报告类型'] || '').trim() : '';
  if (!out.myType) out.reason = '当前文件还没选「报告类型」，先列出本组所有未被关联的文件；选好类型后会自动只列同类型的';
  files.forEach(f => {
    const n = f.name;
    if (!n || n === state.ann.key) return;          // 排掉自己
    if (n.toLowerCase() === jsonName) return;        // 排掉标注 json
    if (children.has(n)) return;                     // 排掉已被关联的
    const r = recs[n] || {};
    const t = String(r['报告类型'] || '').trim();
    if (out.myType && t !== out.myType) return;      // 只给同类型
    const nm = String(r['报告名称'] || '').trim();
    out.list.push({ name: n, type: t, reportName: nm, hasName: !!nm });
  });
  return out;
}

async function openLinkModal() {
  if (state.ann.mode !== 'file' || !state.ann.dir || !state.ann.key) return;
  // 自己已经是别人的主图 → 不能再挂到别的图下面，否则页序会乱
  const myPg = linkPageOf(state.ann.key);
  const kidCount = myPg && myPg.page === 1 && myPg.total > 1 ? myPg.total - 1 : 0;
  if (kidCount) {
    setStatus('「' + state.ann.key + '」下面已经挂了 ' + kidCount + ' 张后续页，先把那些图的关联解除，才能把这张关联到别的图', 'err');
    return;
  }
  await flushPending();                              // 先把当前输入落盘，免得重渲染丢字
  const mask = $('#linkMask');
  if (!mask) return;
  mask.classList.remove('hidden');
  const body = $('#lkList');
  body.innerHTML = '<div class="empty" style="padding:16px 0;font-size:12px">正在读取本组文件…</div>';
  const info = await linkCandidates();
  const pg = linkPageOf(state.ann.key);
  const linked = !!(pg && pg.page > 1);
  $('#lkTitle').textContent = linked
    ? ('「' + state.ann.key + '」现在是「' + pg.anchor + '」的第 ' + pg.page + ' 页')
    : ('把「' + state.ann.key + '」关联到一份报告的主图');
  $('#lkNote').innerHTML = '只能关联<b>同一报告类型</b>、且<b>还没被关联</b>的图。关联只记录<b>页序关系</b>，两边的字段（含报告名称）互不影响、都能单独改；' +
    '页的顺序按关联先后排：主图算第 1 页，越晚关联的越靠后。' +
    (info.reason ? '<br>⚠ ' + esc(info.reason) : '');
  body.innerHTML = '';
  if (!info.list.length) {
    body.innerHTML = '<div class="empty" style="padding:16px 0;font-size:12px">没有可关联的文件' +
      (info.myType ? '（本组没有同类型、且还没被关联的图）' : '') + '</div>';
  } else {
    info.list.forEach(c => {
      const el = document.createElement('div');
      const cp = linkPageOf(c.name);
      el.className = 'lkitem' + (c.hasName ? '' : ' dis');
      el.innerHTML = '<span class="nm">' + esc(c.name) + '</span>' +
        '<span class="who">' + esc([c.reportName, c.type].filter(Boolean).join(' · ') || '（还没标注）') + '</span>' +
        (cp ? '<span class="pgn">共 ' + cp.total + ' 页</span>' : '');
      if (c.hasName) el.onclick = () => saveLink(c.name);
      else el.title = '这张还没填「报告名称」，关联过去没有名字可继承';
      body.appendChild(el);
    });
  }
  $('#lkFoot').textContent = '本组可选 ' + info.list.length + ' 个文件';
  $('#lkUnlink').style.display = linked ? '' : 'none';
}

function closeLinkModal() {
  const m = $('#linkMask');
  if (m) m.classList.add('hidden');
}

/* anchor 为空 = 解除关联 */
async function saveLink(anchor) {
  const dir = state.ann.dir, child = state.ann.key;
  if (!dir || !child || state.ann.linkBusy) return;
  state.ann.linkBusy = true;
  const ul = $('#lkUnlink');
  if (ul) ul.disabled = true;
  try {
    const res = await postJSON('/api/link', { dir, child, anchor: anchor || '' });
    state.ann.pages = res.pages || {};
    if (res.records) state.ann.records = res.records;
    if (res.group) state.ann.group = Object.assign(emptyGroup(), res.group);
    if (res.groupSource) state.ann.groupSource = res.groupSource === 'manual' ? 'manual' : 'auto';
    state.ann.exists = true;
    state.ann.dirty = false;
    // 被关联的文件可能刚生成第一条记录 → 左侧树的「标」要跟着变
    annMarked.set(dir, new Set(Object.keys(state.ann.records)));
    refreshTreeBadges(dir);
    ensureJsonNodeInTree(dir);
    refreshGroupMark(dir, { exists: true, group: state.ann.group, records: state.ann.records });
    closeLinkModal();
    renderAnnPanel();
    refreshStats();   // 关联/解绑会改变“报告份数”，统计跟着更新
    const pg = linkPageOf(child);
    setStatus(anchor
      ? ('「' + child + '」已关联到「' + anchor + '」' + (pg ? '，是第 ' + pg.page + ' 页 / 共 ' + pg.total + ' 页' : ''))
      : ('已解除「' + child + '」的关联，报告名称可以自己改了'), 'ok');
  } catch (e) {
    setStatus('关联失败：' + e.message, 'err');
    const n = $('#lkNote');
    if (n) n.innerHTML = n.innerHTML + '<br><b style="color:#c0392b">操作失败：' + esc(e.message) + '</b>';
  } finally {
    state.ann.linkBusy = false;
    if (ul) ul.disabled = false;
  }
}

/* ---- 组标注面板（点击末级文件夹时） ---- */
function renderGroupPanel() {
  const body = $('#annBody');
  const dir = state.ann.dir;
  if (!dir) {
    body.innerHTML = '<div class="empty">选择文件夹后查看组标注</div>';
    $('#annSub').textContent = '';
    return;
  }
  const leafName = basename(dir) || dir;
  $('#annSub').textContent = leafName;
  const count = Object.keys(state.ann.records || {}).length;

  let html = '<div class="ann-group">' +
    '<div class="glabel">标注组（末级文件夹）</div>' +
    '<div class="gname">🗂 ' + esc(leafName) + '</div>' +
    '<div class="jsonline">标注文件：<code>' + esc(state.ann.jsonName) + '</code>' +
    '<span class="' + (state.ann.exists ? 'badge-ok' : 'badge-new') + '">' + (state.ann.exists ? '已存在' : '首次创建') + '</span>' +
    '<button class="mini" id="btnJson" style="margin-left:auto">查看 JSON</button></div>' +
    '</div>';

  if (!state.ann.isLeaf) {
    html += '<div class="ann-note">这个文件夹下面还有子文件夹，不是末级文件夹，所以它本身不算一组数据。<br>' +
      '点开子文件夹（没有子文件夹的末级文件夹），右侧才会显示这一组的标注。</div>';
    body.innerHTML = html;
    const jb = $('#btnJson');
    if (jb) jb.onclick = toggleJson;
    return;
  }

  const src = state.ann.groupSource === 'manual' ? 'manual' : 'auto';
  html += '<div class="gsec">' +
    '<div class="gsec-head"><span>组标注</span>' +
    '<span id="gSrc" class="gstat ' + src + '">' + (src === 'manual' ? '手动填写' : '自动汇总') + '</span>' +
    '<span class="gcnt">本组文件标注 ' + count + ' 条</span></div>';

  html += '<form id="groupForm" onsubmit="return false">';
  GROUP_FIELDS.forEach(k => {
    const v = (state.ann.group && state.ann.group[k]) || '';
    if (k === '类型') { html += groupTypeWidgetHTML(v); return; }
    const ph = { '日期': '如：2026-08-31', '医院': '如：龙游杏林诊所', '科室': '如：内科' }[k] || '';
    html += '<div class="field"><label>' + k + '</label><input data-gfield="' + k + '" value="' + esc(v) + '" placeholder="' + esc(ph) + '" spellcheck="false"></div>';
  });
  html += '</form>';

  html += '<div class="glegend">自动规则：日期 / 医院 / 科室按 <b>病历 &gt; 报告单 &gt; 处方 &gt; 费用清单 &gt; 其他</b> 的优先级取值；' +
    '类型取本组所有报告类型的并集。<br>类型可多选；全部取消勾选 = 交回自动汇总。你手动改过的值会保留，不会被自动值覆盖。</div>';

  html += '<div class="ann-foot"><span id="gState" class="ann-state">' +
    (state.ann.exists
      ? (src === 'manual' ? '已读取组标注（手动填写）' : '已读取组标注（自动汇总）')
      : '这一组还没有标注文件') +
    '</span><button class="mini" id="btnRegen" title="清掉手动填写，按本组内文件的标注重新自动汇总">↻ 重新汇总</button>' +
    '<button class="btn primary mini" id="btnSaveGroup">保存</button></div>';

  html += '<div class="ann-list" id="annList"></div>';
  body.innerHTML = html;

  body.querySelectorAll('[data-gfield]').forEach(inp => {
    inp.addEventListener('input', () => { markGroupDirty(); autoSaveSoon(); });
    inp.addEventListener('blur', () => { if (state.ann.dirty) saveGroup(); });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveGroup(); } });
  });
  bindTypeWidget();
  $('#btnSaveGroup').onclick = saveGroup;
  $('#btnRegen').onclick = regenerateGroup;
  $('#btnJson').onclick = toggleJson;
  renderAnnListOnly();
}

/* ---- 组标注 · 类型多选下拉 ---- */
function splitTypes(v) {
  return String(v == null ? '' : v).split(/[、,，;；\/]+/).map(s => s.trim()).filter(Boolean);
}
function typeRank(t) {
  const i = REPORT_TYPES.indexOf(t);
  return i < 0 ? REPORT_TYPES.length : i;
}
function sortTypes(list) {
  const uniq = [];
  list.forEach(t => { if (t && !uniq.includes(t)) uniq.push(t); });
  return uniq.sort((a, b) => typeRank(a) - typeRank(b));
}
function groupTypeWidgetHTML(val) {
  const chosen = splitTypes(val);
  const all = sortTypes(REPORT_TYPES.concat(chosen)); // 兼容不在枚举里的历史值
  let opts = '';
  all.forEach(t => {
    const lv2 = typeLevel2Text(t);
    opts += '<label class="msel-opt"' + (lv2 ? ' title="二级：' + esc(lv2) + '"' : '') + '><input type="checkbox" value="' + esc(t) + '"' +
      (chosen.includes(t) ? ' checked' : '') + '><span>' + esc(t) + '</span></label>';
  });
  return '<div class="field"><label>类型</label>' +
    '<div class="msel" id="gTypeSel">' +
    '<input type="hidden" data-gfield="类型" id="gTypeHidden" value="' + esc(sortTypes(chosen).join('、')) + '">' +
    '<button type="button" class="msel-btn" id="gTypeBtn" aria-haspopup="listbox">' +
    '<span class="msel-val' + (chosen.length ? '' : ' demo') + '">' + (chosen.length ? esc(sortTypes(chosen).join('、')) : '未选') + '</span>' +
    '<span class="msel-caret">▾</span></button>' +
    '<div class="msel-pop hidden" id="gTypePop">' + opts + '</div>' +
    '</div></div>';
}

function bindTypeWidget() {
  const sel = $('#gTypeSel');
  if (!sel) return;
  const pop = $('#gTypePop'), btn = $('#gTypeBtn'), hidden = $('#gTypeHidden'), lab = btn.querySelector('.msel-val');

  const sync = () => {
    const vals = sortTypes(Array.from(pop.querySelectorAll('input:checked')).map(x => x.value));
    hidden.value = vals.join('、');
    lab.textContent = vals.length ? vals.join('、') : '未选';
    lab.classList.toggle('demo', !vals.length);
    markGroupDirty();
    autoSaveSoon();
  };

  btn.onclick = (e) => { e.stopPropagation(); pop.classList.toggle('hidden'); };
  pop.addEventListener('click', (e) => e.stopPropagation());
  pop.querySelectorAll('input[type=checkbox]').forEach(cb => cb.addEventListener('change', sync));
  hidden.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveGroup(); } });

  // 点面板外收起来（每次渲染重绑，先解掉上一次的）
  if (state.gTypeDocHandler) document.removeEventListener('click', state.gTypeDocHandler);
  state.gTypeDocHandler = () => { const p = $('#gTypePop'); if (p) p.classList.add('hidden'); };
  document.addEventListener('click', state.gTypeDocHandler);
}

function refreshTypeWidget(val) {
  const pop = $('#gTypePop');
  if (!pop) return;
  const chosen = splitTypes(val);
  pop.querySelectorAll('input[type=checkbox]').forEach(cb => { cb.checked = chosen.includes(cb.value); });
  const hidden = $('#gTypeHidden');
  if (hidden) hidden.value = sortTypes(chosen).join('、');
  const lab = $('#gTypeBtn .msel-val');
  if (lab) {
    lab.textContent = chosen.length ? sortTypes(chosen).join('、') : '未选';
    lab.classList.toggle('demo', !chosen.length);
  }
}

function collectGroupForm() {
  const obj = {};
  let found = false;
  GROUP_FIELDS.forEach(k => {
    const el = document.querySelector('[data-gfield="' + k + '"]');
    if (el) { obj[k] = el.value.trim(); found = true; }
  });
  return found ? obj : Object.assign(emptyGroup(), state.ann.group || {});
}

function syncGroupInputs(g) {
  GROUP_FIELDS.forEach(k => {
    const el = document.querySelector('[data-gfield="' + k + '"]');
    if (el && document.activeElement !== el) el.value = (g && g[k]) || '';
  });
  refreshTypeWidget((g && g['类型']) || '');
}

function updateGroupSource() {
  const el = $('#gSrc');
  if (!el) return;
  const src = state.ann.groupSource === 'manual' ? 'manual' : 'auto';
  el.className = 'gstat ' + src;
  el.textContent = src === 'manual' ? '手动填写' : '自动汇总';
}

function markGroupDirty() {
  state.ann.dirty = true;
  // 手动动过任何一个组字段，就转成“手动填写”，保存时不再被自动值覆盖
  state.ann.groupSource = 'manual';
  updateGroupSource();
  const s = $('#gState');
  if (s) { s.textContent = '未保存…'; s.className = 'ann-state dirty'; }
}

async function saveGroup() {
  if (!state.ann.dir || !state.ann.isLeaf) return;
  const g = collectGroupForm();
  const src = state.ann.groupSource === 'manual' ? 'manual' : 'auto';
  const st = $('#gState');
  if (st) { st.textContent = '保存中…'; st.className = 'ann-state'; }
  try {
    const res = await postJSON('/api/annotation', {
      dir: state.ann.dir,
      records: state.ann.records || {},
      group: g,
      groupSource: src,
    });
    state.ann.group = Object.assign(emptyGroup(), res.group || g);
    state.ann.groupSource = res.groupSource === 'manual' ? 'manual' : 'auto';
    state.ann.exists = true;
    state.ann.dirty = false;
    syncGroupInputs(state.ann.group);
    updateGroupSource();
    updateAnnBadge();
    refreshGroupMark(state.ann.dir, { exists: true, group: state.ann.group, records: state.ann.records });
    // 保存组标注也会创建 <文件夹名>.json → 左侧树立即补出来
    ensureJsonNodeInTree(state.ann.dir);
    const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    if (st) {
      st.textContent = '已保存 ' + t + (state.ann.groupSource === 'manual' ? '（手动填写）' : '（自动汇总）');
      st.className = 'ann-state saved';
    }
  } catch (e) {
    if (st) { st.textContent = '保存失败：' + e.message; st.className = 'ann-state dirty'; }
  }
}

async function regenerateGroup() {
  if (!state.ann.dir || !state.ann.isLeaf) return;
  state.ann.groupSource = 'auto';
  updateGroupSource();
  await saveGroup();
  if (state.ann.groupSource === 'auto') setStatus('已按本组内文件的标注重新汇总组标注', 'ok');
}

/* 从文件面板跳到本组标注：中间查看区不动，只切右侧 */
async function gotoGroup() {
  const dir = state.ann.dir;
  if (!dir) return;
  await flushPending();
  let isLeaf = true;
  if (state.folderDirs.has(dir)) isLeaf = state.folderDirs.get(dir).length === 0;
  else {
    try { const t = await getJSON('/api/tree?dir=' + enc(dir)); isLeaf = !t.dirs.length; } catch (e) { /* 忽略 */ }
  }
  await openGroup({ path: dir, isLeaf });
}

function renderAnnListOnly() {
  const list = $('#annList');
  if (!list) return;
  const recs = state.ann.records || {};
  const keys = Object.keys(recs);
  // 当前表单里的值也参与展示（未保存时）
  const curForm = state.ann.mode === 'file' ? collectForm() : null;
  const merged = Object.assign({}, recs);
  if (curForm && hasContent(curForm)) merged[state.ann.key] = curForm;
  const all = Object.keys(merged).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN', { numeric: true }));

  let html = '<div class="ann-list-head"><span>本组标注</span><b>' + all.length + ' 条</b></div>';
  if (!all.length) html += '<div class="empty" style="padding:14px 0;font-size:12px">还没有标注记录</div>';
  all.forEach(name => {
    const r = merged[name] || {};
    const who = [r['姓名'], r['报告名称']].filter(Boolean).join(' · ');
    const cur = name === state.ann.key ? ' cur' : '';
    const pg = linkPageOf(name);
    const pgt = pg ? (pg.page === 1 ? '共 ' + pg.total + ' 页' : '第 ' + pg.page + ' 页') : '';
    html += '<div class="ann-item' + cur + '" data-name="' + esc(name) + '" title="' +
      esc(name + (pg ? '（' + (pg.page === 1 ? '主图，共 ' + pg.total + ' 页' : '第 ' + pg.page + ' 页，主图：' + pg.anchor) + '）' : '')) + '">' +
      '<span class="dot"></span><span class="nmm">' + esc(name) + '</span>' +
      '<span class="who">' + esc(who) + '</span>' +
      (pgt ? '<span class="pgn">' + esc(pgt) + '</span>' : '') + '</div>';
  });
  list.innerHTML = html;
  list.querySelectorAll('.ann-item').forEach(it => {
    it.onclick = () => {
      const name = it.dataset.name;
      if (!state.ann.dir) return;
      showFile(joinPath(state.ann.dir, name)).then(() => ensureExpanded(state.ann.dir));
    };
  });
}

function hasContent(obj) {
  if (!obj) return false;
  return FIELDS.some(k => (obj[k] || '').trim() !== '');
}

function collectForm() {
  const obj = {};
  let found = false;
  FIELDS.forEach(k => {
    const el = document.querySelector('[data-field="' + k + '"]');
    if (el) { obj[k] = el.value.trim(); found = true; }
  });
  if (!found) return null;
  return obj;
}

function markDirty() {
  state.ann.dirty = true;
  const s = $('#annState');
  if (s) { s.textContent = '未保存…'; s.className = 'ann-state dirty'; }
}
function setAnnState(kind, msg) {
  const s = $('#annState');
  if (!s) return;
  if (kind === 'saved') { s.textContent = msg || '已保存'; s.className = 'ann-state saved'; }
  else if (kind === 'saving') { s.textContent = '保存中…'; s.className = 'ann-state'; }
  else if (kind === 'dirty') { s.textContent = msg || '未保存'; s.className = 'ann-state dirty'; }
}

function autoSaveSoon() {
  clearTimeout(state.ann.timer);
  state.ann.timer = setTimeout(() => {
    if (!state.ann.dirty) return;
    if (state.ann.mode === 'group') saveGroup();
    else saveAnnotation();
  }, 900);
}

function updateAnnBadge() {
  const g = $('#annBody .ann-group .jsonline');
  if (!g) return;
  let b = g.querySelector('.badge-ok, .badge-new');
  if (!b) return;
  b.className = state.ann.exists ? 'badge-ok' : 'badge-new';
  b.textContent = state.ann.exists ? '已存在' : '首次创建';
}

async function saveAnnotation() {
  if (state.ann.mode !== 'file' || !state.ann.dir || !state.ann.key) return;
  const form = collectForm();
  if (!form) return;
  // 一份报告只有一套字段：点后续页保存时也要写到主图那条，并同步同一份报告的所有页
  const key = state.ann.key;
  const pg = (state.ann.pages || {})[key] || null;
  const targetKey = (pg && pg.page > 1 && pg.anchor) ? pg.anchor : key;
  const base = state.ann.records[targetKey] || state.ann.records[key] || {};
  const merged = Object.assign({}, base, form);   // 保留主图那条里的「报告页数 / 包含图片」
  merged['文件名称'] = targetKey;                  // 文件名由服务端按页序重建，这里固定主图名
  state.ann.records[targetKey] = merged;
  Object.keys(state.ann.pages || {}).forEach(n => {
    const p = state.ann.pages[n];
    if (p && p.anchor === targetKey && n !== targetKey) {
      state.ann.records[n] = Object.assign({}, merged, { '文件名称': n });
    }
  });
  if (targetKey !== key) state.ann.records[key] = Object.assign({}, merged, { '文件名称': key });
  setAnnState('saving');
  try {
    const res = await postJSON('/api/annotation', {
      dir: state.ann.dir,
      records: state.ann.records,
      group: state.ann.group,
      groupSource: state.ann.groupSource,
    });
    state.ann.dirty = false;
    state.ann.exists = true;
    if (res.pages) state.ann.pages = res.pages;
    // 立即在本组缓存里打勾，左侧树马上出现「标」
    let set = annMarked.get(state.ann.dir);
    if (!set) { set = new Set(); annMarked.set(state.ann.dir, set); }
    set.add(state.ann.key);
    const nrec = state.nodeMap.get(joinPath(state.ann.dir, state.ann.key));
    setFileMark(nrec, true);
    // 首次保存会生成 <文件夹名>.json → 左侧树立即补出来，不用刷新
    ensureJsonNodeInTree(state.ann.dir);
    scheduleUnmarkedFilter();
    // 组标注可能是自动汇总的，文件记录变了就重算组状态
    ensureGroupStatus([state.ann.dir], true);
    updateAnnBadge();
    const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    setAnnState('saved', '已保存 ' + t);
    if (res.droppedMissing && res.droppedMissing.length) {
      setStatus('已保存，并移除 ' + res.droppedMissing.length + ' 条文件已不存在的记录（' + res.droppedMissing.slice(0, 3).join('、') + '）', 'ok');
    }
  } catch (e) {
    setAnnState('dirty', '保存失败：' + e.message);
  }
}

function toggleJson() {
  const body = $('#annBody');
  let pre = body.querySelector('#annJsonView');
  if (pre) { pre.remove(); return; }
  pre = document.createElement('pre');
  pre.id = 'annJsonView';
  pre.style.cssText = 'background:#1f2329;color:#d7dbe2;font-size:11px;line-height:1.5;border-radius:8px;padding:10px;overflow:auto;max-height:260px;margin:10px 0 0;white-space:pre-wrap;word-break:break-all';
  const g = state.ann.mode === 'group' ? collectGroupForm() : (state.ann.group || emptyGroup());
  const payload = {
    folder: basename(state.ann.dir),
    group: g,
    groupSource: state.ann.groupSource === 'manual' ? 'manual' : 'auto',
    reports: buildReportsPreview(),
  };
  pre.textContent = JSON.stringify(payload, null, 2);
  body.appendChild(pre);
}

/* 「查看 JSON」用：把内存 records 拼成落盘的 reports 数组（一份报告一条，文件名称是数组） */
function buildReportsPreview() {
  const recs = state.ann.records || {};
  const pages = state.ann.pages || {};
  const out = [];
  const done = new Set();
  Object.keys(recs).forEach(name => {
    if (done.has(name)) return;
    const pg = pages[name];
    if (pg && pg.page > 1) return;                 // 后续页由主图那条带出
    const rec = recs[name] || {};
    let names = [name];
    if (pg && pg.total > 1) {
      names = [name].concat((Array.isArray(rec['包含图片']) ? rec['包含图片'] : []).filter(n => n !== name));
    }
    names.forEach(n => done.add(n));
    const item = { '文件名称': names };
    FIELDS.forEach(f => {
      if (f === '文件名称') return;
      const v = rec[f];
      item[f] = v == null ? '' : String(v);
    });
    if (names.length > 1) item['报告页数'] = names.length;
    out.push(item);
  });
  return out;
}

/* ---------- 模型预标 ---------- */
function imageToDataUrl(p) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const MAX = 1600;
        const s = Math.min(1, MAX / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * s));
        c.height = Math.max(1, Math.round(img.naturalHeight * s));
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.9));
      } catch (e) { reject(e); }
    };
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = fileUrl(p);
  });
}

async function pdfPageToDataUrl() {
  const doc = state.pdf.doc;
  if (!doc) return null;
  const page = await doc.getPage(state.pdf.page || 1);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(2.2, 1800 / base.width);
  const vp = page.getViewport({ scale });
  const c = document.createElement('canvas');
  c.width = Math.round(vp.width);
  c.height = Math.round(vp.height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return c.toDataURL('image/jpeg', 0.9);
}

async function fetchTextSnippet(p) {
  const r = await fetch(fileUrl(p), { headers: { Range: 'bytes=0-199999' } });
  return (await r.text()).slice(0, 20000);
}

function applyModelFields(fields) {
  let filled = 0;
  FIELDS.forEach(k => {
    const el = document.querySelector('[data-field="' + k + '"]');
    if (!el || el.disabled) return;      // 只读控件（个别情况下）不让模型覆盖
    const v = String((fields && fields[k]) || '').trim();
    if (!v) return;
    if (el.tagName.toLowerCase() === 'select') {
      el.value = v;
      if (el.value !== v) { // 选项里没有这个值 → 补一个，避免静默丢失
        const o = document.createElement('option');
        o.value = v; o.textContent = v;
        el.appendChild(o);
        el.value = v;
      }
    } else {
      el.value = v;
    }
    filled++;
  });
  markDirty();
  renderAnnListOnly();
  const hint = document.getElementById('typeHint');
  const sel = document.querySelector('[data-field="报告类型"]');
  if (hint && sel) hint.textContent = typeHintText(sel.value);
  const s = $('#annState');
  if (s) { s.textContent = '模型已填充 ' + filled + ' 个字段，请审核后保存'; s.className = 'ann-state dirty'; }
  return filled;
}

async function prelabel() {
  if (!state.current || state.current.type !== 'file' || !state.ann.key) {
    setStatus('先选一个文件再点模型预标', 'err');
    return;
  }
  const btn = $('#btnPrelabel');
  const oldLabel = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '识别中…'; }
  setStatus('正在调用模型识别…');
  try {
    const cfg = await getJSON('/api/modelconfig');
    if (!cfg.configured) {
      throw new Error('还没配置模型，请打开工具目录下的 model-config.json 填写 baseUrl 和 apiKey');
    }
    const kind = state.current.kind;
    const parts = [];
    if (kind === 'image') {
      parts.push({ type: 'image', dataUrl: await imageToDataUrl(state.current.path) });
    } else if (kind === 'pdf') {
      const url = await pdfPageToDataUrl();
      if (!url) throw new Error('PDF 还没渲染好，稍等一下再点，或用浏览器内置预览的 PDF');
      parts.push({ type: 'image', dataUrl: url });
    } else if (kind === 'text') {
      parts.push({ type: 'text', text: await fetchTextSnippet(state.current.path) });
    } else {
      throw new Error('这种文件类型不支持模型预标（支持图片 / PDF / 文本）');
    }
    const r = await postJSON('/api/prelabel', {
      dir: state.ann.dir, name: state.ann.key, hint: state.current.name, parts,
    });
    if (!r.ok) throw new Error(r.error || '模型预标失败');
    const n = applyModelFields(r.fields || {});
    setStatus('模型预标完成，已填 ' + n + ' 个字段，请审核后保存', 'ok');
  } catch (e) {
    setStatus('模型预标失败：' + e.message, 'err');
    const s = $('#annState');
    if (s) { s.textContent = '预标失败：' + e.message; s.className = 'ann-state dirty'; }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = oldLabel; }
  }
}

/* ============ 目录选择弹窗 ============ */
function openPicker(startDir) {
  $('#modalMask').classList.remove('hidden');
  getJSON('/api/drives').then(d => {
    const box = $('#modalDrives');
    box.innerHTML = '';
    d.drives.forEach(dr => {
      const b = document.createElement('button');
      b.textContent = dr.name;
      b.onclick = () => pickerLoad(dr.path);
      box.appendChild(b);
    });
    const home = document.createElement('button');
    home.textContent = '🏠 用户目录';
    home.onclick = () => pickerLoad(d.home);
    box.appendChild(home);
    pickerLoad(startDir || $('#dirInput').value.trim() || d.home);
  }).catch(e => { $('#modalList').innerHTML = '<div class="empty">读取磁盘失败：' + esc(e.message) + '</div>'; });
}

async function pickerLoad(dirPath) {
  try {
    const info = await getJSON('/api/tree?dir=' + enc(dirPath));
    state.picker.dir = info.path;
    $('#modalPath').value = info.path;
    $('#modalCurrent').textContent = info.path;
    $('#modalUp').disabled = !info.parent;
    const list = $('#modalList');
    list.innerHTML = '';
    if (!info.dirs.length) list.innerHTML = '<div class="empty">这里没有子文件夹，可以直接选择此目录</div>';
    info.dirs.forEach(d => {
      const it = document.createElement('div');
      it.className = 'diritem';
      it.innerHTML = '<span>📁</span><span class="nm">' + esc(d.name) + '</span>' +
        '<span class="cnt">' + (d.hasChildren ? '含子文件夹' : '末级文件夹 · 组') + '</span>';
      it.onclick = () => pickerLoad(d.path);
      list.appendChild(it);
    });
    if (info.files.length) {
      const tip = document.createElement('div');
      tip.style.cssText = 'font-size:11px;color:#8f959e;padding:8px 9px';
      tip.textContent = '此目录下有 ' + info.files.length + ' 个文件';
      list.appendChild(tip);
    }
  } catch (e) {
    $('#modalList').innerHTML = '<div class="empty">读取失败：' + esc(e.message) + '</div>';
  }
}

/* ============ 事件绑定 ============ */
function init() {
  $('#btnOpen').onclick = () => openRoot($('#dirInput').value);
  $('#dirInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') openRoot($('#dirInput').value); });
  $('#btnPick').onclick = () => openPicker($('#dirInput').value.trim() || localStorage.getItem('lastDir'));
  $('#btnUnmarked').onclick = toggleUnmarkedFilter;
  updateUnmarkedButton();
  $('#btnRefresh').onclick = () => { if (state.root) openRoot(state.root); else setStatus('还没打开目录', 'err'); };

  $('#modalClose').onclick = () => $('#modalMask').classList.add('hidden');
  $('#modalMask').addEventListener('click', (e) => { if (e.target.id === 'modalMask') $('#modalMask').classList.add('hidden'); });
  $('#modalUp').onclick = () => { if (state.picker.dir) pickerLoad(dirname(state.picker.dir)); };
  $('#modalGo').onclick = () => { const p = $('#modalPath').value.trim(); if (p) pickerLoad(p); };
  $('#modalPath').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#modalGo').click(); });
  $('#modalOk').onclick = () => {
    const d = state.picker.dir || $('#modalPath').value.trim();
    $('#modalMask').classList.add('hidden');
    if (d) { $('#dirInput').value = d; openRoot(d); }
  };

  // 关联弹窗（多页图片）
  $('#lkClose').onclick = closeLinkModal;
  $('#linkMask').addEventListener('click', (e) => { if (e.target.id === 'linkMask') closeLinkModal(); });
  $('#lkUnlink').onclick = () => saveLink(null);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const m = $('#linkMask');
      if (m && !m.classList.contains('hidden')) { closeLinkModal(); e.stopPropagation(); }
    }
  });

  // 中间查看区：文件夹 / 文件瓦片
  $('#viewer').addEventListener('click', (e) => {
    const t = e.target.closest('.tile');
    if (!t) return;
    const p = t.dataset.path;
    if (t.dataset.type === 'dir') { selectDir(p); } else { showFile(p); }
  });

  // 键盘：左右翻页/翻图
  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
    if (!state.current || state.current.type !== 'file') return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); sibStep(-1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); sibStep(1); }
    const k = e.key;
    const kind = state.current.kind;
    if ((k === 'r' || k === 'R') && (kind === 'image' || kind === 'pdf')) {
      e.preventDefault();
      rotateCurrent(e.shiftKey ? -90 : 90);
    }
    if ((k === '0' || k === ')') && (kind === 'image' || kind === 'pdf')) {
      e.preventDefault();
      resetRotation();
    }
  });

  // 窗口尺寸变化 → PDF 重新适应；旋转过的图片重算“缩进窗口”的比例
  const onResize = debounce(() => {
    if (!state.current) return;
    if (state.current.kind === 'pdf' && state.pdf.doc) { state.pdf.zoom = 1; renderPdfPage(); }
    else if (state.current.kind === 'image' && normRot(state.rot) % 180 !== 0) applyImgTransform();
  }, 260);
  window.addEventListener('resize', onResize);

  // 刷新页面后自动恢复上次打开的目录（不用再点「选择目录」）
  restoreLastDir();

  // 报告类型选项/二级对照以后端为准（下拉、多选、模型预标共用同一份枚举）
  getJSON('/api/modelconfig').then(c => {
    if (Array.isArray(c.reportTypes) && c.reportTypes.length) REPORT_TYPES = c.reportTypes;
    if (c.typeLevel2 && typeof c.typeLevel2 === 'object') TYPE_LEVEL2 = c.typeLevel2;
    // 已经渲染过面板的话，选项可能还是旧的，刷新一次
    if (state.ann.mode === 'group' && state.ann.isLeaf) { if (!state.ann.dirty) renderAnnPanel(); }
    else if (state.ann.mode === 'file' && state.ann.key && !state.ann.dirty) renderAnnPanel();
  }).catch(() => {});
}

init();
