'use strict';
/* ============ 工具函数 ============ */
const $ = (s) => document.querySelector(s);
const FIELDS = ['文件名称', '姓名', '报告时间', '医院', '科室', '报告名称', '报告类型'];
const GROUP_FIELDS = ['日期', '医院', '科室', '类型'];
/* 药盒标注字段（配方顺序 = 面板显示顺序 = json 落盘顺序） */
const MED_FIELDS = ['药名', '品牌', '截止有效期', '数量', '规格', '包装规格', '批准文号', '生产企业', '专用标识'];
const MED_PH = {
  '药名': '如：头孢克肟胶囊',
  '品牌': '如：云南白药',
  '截止有效期': '如：2027-08',
  '数量': '如：2',
  '规格': '如：6g/袋',
  '包装规格': '如：12片/盒',
  '批准文号': '如：国药准字H20060360',
  '生产企业': '如：某某制药有限公司',
  '专用标识': '如：OTC',
};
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
  renameMap: new Map(),    // 旧路径 → 新路径：药盒按药名给图片改名后，之前抓到的旧路径还能找到它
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
  /* 药盒：一个末级文件夹 = 一组，medicines 是按药名去重后的清单 */
  med: {
    loadedDir: null, medicines: [], exists: false, jsonName: null,
    dirty: false, saving: false, pending: false, pendingRename: false, timer: null,
    // 模型预标后记下的「这张图识别到的药，别的图里已经标过」→ 只在点「可关联」确认后才挂上去
    // img = 预标的那一刻看的图；byKey = { 药名key: { src: 早就标过它的那张图, fields: 识别到的字段 } }
    recog: { img: '', byKey: {} },
  },
  tab: (function () { try { return localStorage.getItem('annTab') === 'med' ? 'med' : 'report'; } catch (e) { return 'report'; } })(),
  stats: null,
  picker: { dir: null },
  reqSeq: 0,
  gTypeDocHandler: null,
  onlyUnmarked: false,   // 左侧树：只看未标注的文件
  filterTimer: null,
};

/* 记住每个文件夹里“已标注”的文件名，用于左侧树和中间卡片的「标」标记。
 * 报告、药盒各记一套：切 tab 时「标」跟着换，互不干扰。 */
const annMarked = new Map(); // dirPath -> Set(fileName)  报告
const medMarked = new Map(); // dirPath -> Set(fileName)  药盒

function marksFor(dirPath) { return state.tab === 'med' ? medMarked.get(dirPath) : annMarked.get(dirPath); }

function medImageNames(list) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach(m => {
    (Array.isArray(m && m['文件名称']) ? m['文件名称'] : []).forEach(n => { if (n && !out.includes(n)) out.push(n); });
  });
  return out;
}

function folderJsonName(dirPath) { return (basename(dirPath) || dirPath) + '.json'; }
function folderMedJsonName(dirPath) { return (basename(dirPath) || dirPath) + '.med.json'; }

async function ensureAnnMarks(dirPath, force) {
  if (!force && annMarked.has(dirPath) && medMarked.has(dirPath)) return marksFor(dirPath) || new Set();
  try {
    const [data, med] = await Promise.all([
      getJSON('/api/annotation?dir=' + enc(dirPath)).catch(() => ({ records: {} })),
      getJSON('/api/med/names?dir=' + enc(dirPath)).catch(() => ({ names: [] })),
    ]);
    annMarked.set(dirPath, new Set(Object.keys(data.records || {})));
    medMarked.set(dirPath, new Set(med.names || []));
  } catch (e) {
    annMarked.set(dirPath, new Set());
    medMarked.set(dirPath, new Set());
  }
  return marksFor(dirPath) || new Set();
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
  const set = marksFor(dirPath);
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

/* 切 tab：全树的「标」跟着换一套（报告标 vs 药盒标） */
function refreshAllTreeBadges() {
  state.nodeMap.forEach((rec, p) => {
    if (rec && rec.loaded && rec.item && rec.item.type === 'dir') refreshTreeBadges(p);
  });
}

/* 中间查看区的卡片小旗也跟着 tab 换 */
function refreshTileMarks() {
  if (!state.current || state.current.type !== 'dir') return;
  const dir = state.current.path;
  const set = marksFor(dir);
  const cur = $('#viewer');
  if (!set || !cur) return;
  cur.querySelectorAll('.tile.file').forEach(t => {
    const meta = t.querySelector('.meta');
    if (!meta) return;
    const has = set.has(basename(t.dataset.path));
    const flag = meta.querySelector('.flag-mini');
    if (has && !flag) meta.insertAdjacentHTML('beforeend', ' <span class="flag-mini">标</span>');
    else if (!has && flag) flag.remove();
  });
}

/* ---------- 左侧树：只看未标注的文件 ---------- */
function isAnnotationJsonFile(item, dir) {
  if (!item || item.type !== 'file') return false;
  const base = basename(dir) || dir;
  const n = item.name || basename(item.path);
  return n === base + '.json' || n === base + '.med.json';
}

function isUnmarkedFile(item) {
  const dir = dirname(item.path);
  if (isAnnotationJsonFile(item, dir)) return false;   // 标注 json 本身不算待标文件
  const set = marksFor(dir);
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

/* ---------- 左侧树的显示顺序：第一次看到的顺序就定住 ----------
 * 痛点：文件标注完会按药名改名（变成中文名），下次展开/刷新时如果按新名字重排，
 * 那一行就跳到别处去了，找不着刚才标到哪。这里把「第一次看到的顺序」按文件夹记下来：
 *   · 改名 → 在原来的位置换个名字，绝不重排
 *   · 新出现的文件（包括首次生成的标注 json）→ 追加到后面
 *   · 已经不在磁盘上的名字 → 自动丢掉
 * 存 localStorage，关掉工具再打开也还是这个顺序。
 */
/* ==== treeOrder helpers ==== */
const TREE_ORDER_KEY = 'treeOrder.v1';
let treeOrderCache = null;
function treeOrderLoad() {
  if (treeOrderCache) return treeOrderCache;
  treeOrderCache = {};
  try {
    const ls = (typeof localStorage !== 'undefined') ? localStorage : null;
    const raw = ls ? ls.getItem(TREE_ORDER_KEY) : null;
    if (raw) { const o = JSON.parse(raw); if (o && typeof o === 'object' && !Array.isArray(o)) treeOrderCache = o; }
  } catch (e) { treeOrderCache = {}; }
  return treeOrderCache;
}
function treeOrderSave() {
  try {
    const ls = (typeof localStorage !== 'undefined') ? localStorage : null;
    if (ls) ls.setItem(TREE_ORDER_KEY, JSON.stringify(treeOrderCache || {}));
  } catch (e) { /* 存不下就算了，最多下回退化成按名字排 */ }
}
function treeOrderGet(dir, kind) {
  const m = treeOrderLoad();
  const k = dir + '::' + kind;
  return Array.isArray(m[k]) ? m[k].slice() : null;
}
function treeOrderSet(dir, kind, arr) {
  treeOrderLoad();
  treeOrderCache[dir + '::' + kind] = arr.slice();
  treeOrderSave();
}
/* 排序：先按记下的顺序，没见过的按传进来的顺序（server 已按中文名排好）接在后面 */
function stableNames(dir, kind, names) {
  const list = Array.isArray(names) ? names : [];
  const saved = treeOrderGet(dir, kind) || [];
  const out = [];
  saved.forEach(n => { if (list.indexOf(n) >= 0 && out.indexOf(n) < 0) out.push(n); });
  list.forEach(n => { if (out.indexOf(n) < 0) out.push(n); });
  const same = out.length === saved.length && out.every((n, i) => n === saved[i]);
  if (!same) treeOrderSet(dir, kind, out);
  return out;
}
/* 改名 = 同一个位置上换个名字（不重排） */
function treeOrderRename(dir, kind, from, to) {
  const saved = treeOrderGet(dir, kind);
  if (!saved) return false;
  const i = saved.indexOf(from);
  if (i < 0) return false;
  saved[i] = to;
  treeOrderSet(dir, kind, saved);
  return true;
}
/* 新增一个名字：接在最后 */
function treeOrderAdd(dir, kind, name) {
  const saved = treeOrderGet(dir, kind);
  if (!saved) return false;
  if (saved.indexOf(name) >= 0) return false;
  saved.push(name);
  treeOrderSet(dir, kind, saved);
  return true;
}
/* ==== treeOrder helpers end ==== */

/* ---------- 保存标注后，左侧树自动补出本轮新增的 <文件夹名>.json ---------- */
/**
 * 保证 <文件夹名>.json / <文件夹名>.med.json 出现在左侧树里（接在该文件夹显示顺序的最后，
 * 不插到按名字排序的位置，免得下面的已标注文件整体下移）。
 * 只在“文件夹已经展开、但 json 节点还不存在”时真正插 DOM；未展开的交给下次 expandDir 自然带上。
 * @param {string} dirPath
 * @param {string} [jsonNameOverride] 不传就是报告标注文件；保存药盒时传 <文件夹名>.med.json
 * @returns {boolean} 是否新插入了节点
 */
function ensureJsonNodeInTree(dirPath, jsonNameOverride) {
  if (!dirPath) return false;
  const jsonName = jsonNameOverride || folderJsonName(dirPath);
  const jsonPath = joinPath(dirPath, jsonName);
  const lcName = jsonName.toLowerCase();

  // 1) 同步文件缓存：之后重新展开、中间区统计、翻页都靠它（接在最后，不按名字重排）
  const files = state.folderFiles.get(dirPath);
  if (files && !files.some(f => basename(f.path || f.name).toLowerCase() === lcName)) {
    files.push({ name: jsonName, path: jsonPath, type: 'file', ext: 'json', kind: 'text', size: 0, mtime: 0 });
  }

  const parent = state.nodeMap.get(dirPath);
  if (!parent || !parent.loaded) return false;  // 没展开：展开时自然会带出来
  if (state.nodeMap.has(jsonPath)) return false; // 已经在树里，不重复插

  // 2) 直接接在最后（原来按中文名插到中间 → 下面那些已标注文件会整体往下挪，看着像「位置变了」）
  const node = makeNode({ path: jsonPath, name: jsonName, type: 'file', kind: 'text', size: 0 });
  // 空文件夹占位提示先撤掉
  Array.from(parent.kids.querySelectorAll('.more')).forEach(m => {
    if ((m.textContent || '').indexOf('空文件夹') >= 0) m.remove();
  });
  const more = parent.kids.querySelector('.more');            // 文件超过 500 条时的提示行
  if (more) parent.kids.insertBefore(node, more);
  else parent.kids.appendChild(node);
  treeOrderAdd(dirPath, 'files', jsonName);                   // 记住它在显示顺序的最后
  setFileMark(state.nodeMap.get(jsonPath), false);            // json 本身不是“已标注文件”，不打标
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
  const med = state.tab === 'med';
  const done = med ? !!(st && st.medDone) : !!(st && st.done);
  if (st && done) {
    rec.gtag.textContent = '标';
    rec.gtag.className = 'tag mark grp';
    rec.gtag.title = med
      ? '药盒标注：本组 ' + (st.medCount || 0) + ' 种药'
      : '组标注已完成' + (st.count ? '（本组 ' + st.count + ' 条文件记录）' : '');
    rec.gtag.style.display = '';
  } else {
    rec.gtag.style.display = 'none';
  }
}

/* 切 tab 时，末级文件夹行尾的「标」跟着换判定（报告组标注 vs 药盒有药） */
function refreshAllGroupMarks() {
  state.nodeMap.forEach((rec, p) => {
    if (rec && rec.gtag && rec.item && rec.item.type === 'dir') applyGroupMark(p);
  });
}

async function ensureGroupStatus(dirs, force) {
  const list = [];
  dirs.forEach(d => {
    if (!d) return;
    // 药盒 tab 下还要求这条缓存里有 medDone（老缓存没有就重查）
    if (!force && groupMarked.has(d)) {
      const c = groupMarked.get(d);
      if (state.tab !== 'med' || Object.prototype.hasOwnProperty.call(c, 'medDone')) return;
    }
    if (!list.includes(d)) list.push(d);
  });
  if (!list.length) { dirs.forEach(applyGroupMark); return; }
  try {
    const res = await postJSON('/api/groupstatus', { dirs: list });
    (res.status || []).forEach(s => { if (s && s.path) groupMarked.set(s.path, s); });
    list.forEach(d => {
      if (!groupMarked.has(d)) groupMarked.set(d, { path: d, exists: false, done: false, count: 0, medDone: false, medCount: 0 });
    });
  } catch (e) {
    list.forEach(d => groupMarked.set(d, { path: d, exists: false, done: false, count: 0, medDone: false, medCount: 0 }));
  }
  dirs.forEach(applyGroupMark);
}

/* 刷新页面后 / 保存后：切到药盒时把已知末级文件夹的药盒状态补一遍，让行尾「标」是对的 */
function refreshGroupStatusForTab() {
  const leaves = [];
  state.nodeMap.forEach((rec, p) => {
    if (rec && rec.item && rec.item.type === 'dir' && rec.isLeaf) leaves.push(p);
  });
  if (leaves.length) ensureGroupStatus(leaves, true);
}

function refreshGroupMark(dir, data, medInfo) {
  if (!dir) return;
  const prev = groupMarked.get(dir) || {};
  const st = Object.assign({}, prev, {
    path: dir,
    exists: data ? !!data.exists : prev.exists,
    done: data ? isGroupDone(data.group) : !!prev.done,
    count: data ? Object.keys(data.records || {}).length : (prev.count || 0),
  });
  if (medInfo) {
    st.medCount = medInfo.count || 0;
    st.medDone = (medInfo.count || 0) > 0;
  }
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
      // 按「第一次展开时记下的顺序」摆，不按当前名字重排 —— 改名不会把这一行挪到别处
      const dByName = {};
      info.dirs.forEach(d => { dByName[d.name] = d; });
      stableNames(dirPath, 'dirs', info.dirs.map(d => d.name)).forEach(n => {
        const d = dByName[n];
        if (d) frag.appendChild(makeNode({ path: d.path, name: d.name, type: 'dir', hasChildren: d.hasChildren }));
      });
      const MAX = 500;
      const fByName = {};
      info.files.forEach(f => { fByName[f.name] = f; });
      const orderedFiles = stableNames(dirPath, 'files', info.files.map(f => f.name));
      // 缓存也换成同一个顺序：上一张/下一张、翻页都跟着树的顺序走
      info.files = orderedFiles.map(n => fByName[n]).filter(Boolean);
      orderedFiles.slice(0, MAX).forEach(n => {
        const f = fByName[n];
        if (f) frag.appendChild(makeNode({ path: f.path, name: f.name, type: 'file', kind: f.kind, size: f.size }));
      });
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

/* 切上下文前，把当前未落盘的内容先写掉（组标注 / 文件标注 / 药盒） */
async function flushPending() {
  clearTimeout(state.ann.timer);
  clearTimeout(state.med.timer);
  // 药盒：切走之前先把内容写掉，顺便按药名把刚标过的图改成「药名1+药名2.jpg」
  if (state.tab === 'med' && state.ann.mode === 'file' && state.med.loadedDir && state.med.loadedDir === state.ann.dir) {
    await saveMed({ rename: true });
  } else if (state.med.dirty) {
    await saveMed({ rename: false });
  }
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

/* ============ 顶部统计：组数 / 报告份数·药品种数（跟 tab 切换） ============ */
/* 「组」和后面的数都跟着 tab 走，**只算这个 tab 下标注过的**：
 *   报告 tab → 组 = 有报告标注的末级文件夹；份 = 标注过的文件折成报告（多页关联算一份）
 *   药盒 tab → 组 = 有药盒标注的末级文件夹；数 = 这些组按药名去重后的药品种类合计
 * 一个文件都没标的组不算 —— 统计要回答的是「我标了多少」，不是「目录里有多少」。 */
let statsSeq = 0;

function statValue(s, key) { return String(s && s[key] == null ? 0 : (s ? s[key] : 0)); }

function applyStats() {
  const s = state.stats;
  const g = $('#statGroups'), r = $('#statReports'), u = $('#statUnit'), box = $('#topStats'), dupEl = $('#statDup');
  const med = state.tab === 'med';
  if (g) g.textContent = s ? statValue(s, med ? 'medGroups' : 'repGroups') : '—';
  if (r) r.textContent = s ? statValue(s, med ? 'medicines' : 'repReports') : '—';
  if (u) u.textContent = med ? '种药' : '份报告';
  // ★ 药盒这边多说一句「去掉了几个重复」：各组加起来 120、去重后 115 →（已去重5种）
  if (dupEl) {
    const dup = med && s ? Number(s.medDup || 0) : 0;
    dupEl.textContent = dup > 0 ? '（已去重' + dup + '种）' : '';
    dupEl.classList.toggle('hidden', !(dup > 0));
  }
  if (box) {
    box.classList.toggle('pending', !s);
    box.title = med
      ? '只算有药盒标注的组。组 = 标过药的末级文件夹数；种药 = 整个目录按「药名 + 品牌」去重后的种类（同一个药出现在好几个组只算 1 种）' +
        (s && s.medDup ? '，本次去掉了 ' + s.medDup + ' 种跨组重复' : '') +
        (s && s.medFiles ? '（涉及 ' + s.medFiles + ' 张图）' : '')
      : '只算有报告标注的组。组 = 标过报告的末级文件夹数；份报告 = 标注过的文件、多页关联算一份' +
        (s && s.repFiles ? '（标注了 ' + s.repFiles + ' 个文件）' : '');
  }
}

function setStatsPending() {
  state.stats = null;
  applyStats();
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
    state.stats = data.stats || {};
    applyStats();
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
  state.ann.jsonName = folderJsonName(dir);
  if (!leaf) { state.ann.records = {}; renderAnnPane(); return; } // 非末级：没有组标注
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
    renderAnnPane();
    refreshGroupMark(dir, data);
    scheduleUnmarkedFilter();
    noteTypeFixed(data);
  } catch (e) {
    state.ann.records = {};
    state.ann.group = emptyGroup();
    state.ann.derived = emptyGroup();
    state.ann.groupSource = 'auto';
    state.ann.exists = false;
    renderAnnPane();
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
    // 和左侧树一个顺序：改名不挪位置（这里只是显示，排序用的也是那份记录）
    const fByName = {};
    info.files.forEach(f => { fByName[f.name] = f; });
    const ordered = stableNames(info.path, 'files', info.files.map(f => f.name));
    html += '<div class="sect-title">文件（' + info.files.length + '）</div><div class="grid">';
    ordered.forEach(n => {
      const f = fByName[n];
      if (!f) return;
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
  // 这张图可能刚被药盒的「按药名改名」换过名字，先换成新路径
  filePath = state.renameMap.get(filePath) || filePath;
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

  // 点的是本组的标注文件（<文件夹名>.json / <文件夹名>.med.json）→ 右侧不给填字段
  const ln = name.toLowerCase();
  const isJsonDoc = ln === folderJsonName(dir).toLowerCase() || ln === folderMedJsonName(dir).toLowerCase();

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
    renderAnnPane();
    refreshTreeBadges(dir);
    refreshGroupMark(dir, data);
    noteTypeFixed(data);
    noteDroppedMissing(data);
  } catch (e) {
    state.ann.dir = dir; state.ann.records = {}; state.ann.key = fileName;
    state.ann.jsonName = folderJsonName(dir);
    renderAnnPane();
    setStatus('读取标注失败：' + e.message, 'err');
  }
}

/* ---------------- 标注类型切换：报告 / 药盒 ---------------- */
function applyTabUI() {
  document.querySelectorAll('#annTabs .ann-tab').forEach(b => {
    const on = b.dataset.tab === state.tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  });
  // 两套数都在上一次的 stats 里 → 换 tab 当场换成那一套，不用等接口回来
  applyStats();
}

async function switchTab(t) {
  t = t === 'med' ? 'med' : 'report';
  if (t === state.tab) return;
  await flushPending();                 // 换 tab 前先把当前没落盘的内容写掉
  state.tab = t;
  try { localStorage.setItem('annTab', t); } catch (e) { /* 隐私模式 */ }
  applyTabUI();
  refreshAllTreeBadges();      // 报告标 / 药盒标 两套，跟着 tab 换
  refreshAllGroupMarks();      // 末级文件夹行尾的「标」也换判定
  refreshTileMarks();
  scheduleUnmarkedFilter();
  refreshStats();
  renderAnnPane();
  refreshGroupStatusForTab();  // 药盒判定要靠新字段，后台补一遍（不阻塞）
  setStatus(t === 'med'
    ? '已切到「药盒」：按药品种类标注（一张图可含多种药，一种药可含多张图）'
    : '已切到「报告」：按报告逐份标注', 'ok');
}

/* ============ 目录栏宽度：按住「目录」和「查看区」之间那条缝左右拖 ============
 * · 拖的时候只改 treePane 的 flex-basis，松手才写 localStorage（关掉工具再开还是这个宽度）
 * · 双击那条缝 = 回到默认 300px
 * · 上限按窗口实时算：给查看区至少留 320px、标注区 344px，别让目录把内容挤没 */
const TREE_W_DEFAULT = 300, TREE_W_MIN = 200, TREE_W_FLOOR = 700;
const treeDrag = { on: false, x: 0, w: 0 };
let treeWant = TREE_W_DEFAULT;      // 你「想要」的宽度：窗口变小只是临时压缩，变大还会还给你

function treePaneEl() { return $('#treePane'); }

function treeWidth() {
  const p = treePaneEl();
  const w = p ? parseInt(String(p.style.flexBasis || ''), 10) : NaN;
  return Number.isFinite(w) ? w : TREE_W_DEFAULT;
}

function treeWidthMax() {
  const vw = (typeof window !== 'undefined' && window.innerWidth) ? window.innerWidth : 1400;
  return Math.max(TREE_W_MIN, Math.min(760, vw - TREE_W_FLOOR));
}

/* 把一个宽度真写到 pane 上（不做上下限判断，调用方先夹好） */
function applyTreeWidth(n) {
  const p = treePaneEl();
  if (!p) return n;
  p.style.flex = '0 0 ' + n + 'px';
  p.style.flexBasis = n + 'px';
  return n;
}

function setTreeWidth(w, save) {
  const n = Math.round(Math.max(TREE_W_MIN, Math.min(treeWidthMax(), Number(w) || TREE_W_DEFAULT)));
  if (!treePaneEl()) return n;
  applyTreeWidth(n);
  if (save) {
    treeWant = n;
    try { localStorage.setItem('treeWidth', String(n)); } catch (e) { /* 隐私模式 */ }
  }
  return n;
}

/* 按「想要的宽度」重排一次：窗口变窄就先压着，变宽了自动还回去（不会把你上次拖的值改掉） */
function treeRestoreWidth() {
  return applyTreeWidth(Math.round(Math.max(TREE_W_MIN, Math.min(treeWidthMax(), treeWant))));
}

function treeSplitDown(ev) {
  if (!ev || (ev.button != null && ev.button !== 0) || !treePaneEl()) return false;
  treeDrag.on = true;
  treeDrag.x = Number(ev.clientX) || 0;
  treeDrag.w = treeWidth();
  const bar = $('#treeSplit');
  if (bar && bar.classList) bar.classList.add('dragging');
  if (document && document.body && document.body.classList) document.body.classList.add('vsdrag');
  if (ev.preventDefault) ev.preventDefault();
  return true;
}

function treeSplitMove(ev) {
  if (!treeDrag.on || !ev) return null;
  return setTreeWidth(treeDrag.w + ((Number(ev.clientX) || 0) - treeDrag.x), false);
}

function treeSplitUp(ev) {
  if (!treeDrag.on) return null;
  treeDrag.on = false;
  const bar = $('#treeSplit');
  if (bar && bar.classList) bar.classList.remove('dragging');
  if (document && document.body && document.body.classList) document.body.classList.remove('vsdrag');
  if (ev && ev.preventDefault) ev.preventDefault();
  return setTreeWidth(treeWidth(), true);      // 松手才落盘
}

function initTreeSplit() {
  const bar = $('#treeSplit');
  if (!bar) return;
  try {
    const saved = parseInt(localStorage.getItem('treeWidth') || '', 10);
    if (Number.isFinite(saved)) treeWant = saved;
  } catch (e) { /* 隐私模式 */ }
  treeRestoreWidth();          // 记住上次拖出来的宽度（窗口太窄就先压着）
  const move = (ev) => { treeSplitMove(ev); };
  const up = (ev) => {
    treeSplitUp(ev);
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
  };
  bar.addEventListener('mousedown', (ev) => {
    if (!treeSplitDown(ev)) return;
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  });
  bar.addEventListener('dblclick', () => { setTreeWidth(TREE_W_DEFAULT, true); });
  // 窗口变宽像窄：窄了先压着（别把查看区挤没），宽回来再还给你拖出来的宽度
  window.addEventListener('resize', () => { treeRestoreWidth(); });
}

/* 右栏统一渲染入口：报告走原来的面板，药盒走新面板 */
function renderAnnPane() {
  applyTabUI();
  if (state.tab === 'med') return renderMedPane();
  return renderAnnPanel();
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
    const isMedJson = state.ann.key.toLowerCase() === folderMedJsonName(dir).toLowerCase();
    html += '<div class="ann-note">这是本组的<b>' + (isMedJson ? '「药盒」' : '「报告」') + '</b>标注文件（数据本身），不需要填写标注字段。<br>' +
      (isMedJson ? '想看药盒字段，切到上方「💊 药盒」tab。<br>' : '') +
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
    renderAnnPane();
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

/* ============ 药盒标注（右栏 tab = 药盒） ============
 * 一个末级文件夹 = 一组；组里是按「药名」去重后的药品种类清单。
 * 一种药 = 一套 9 个字段 + 1..N 张图（文件名称[0] 是主图）。
 * 一张图可以出现在多条药里（公用图），所以这里不像报告那样“一张图只能属于一份”。
 */
let medSeq = 0;
const medLink = { dir: '', here: '', src: '', srcs: [], links: new Set(), orig: new Set(), recogKey: '' };
/* 单味药「重新预标」：药卡右上角 ⟳ 打开的弹窗状态
 * i = 这条药；dataUrl = 你上传/粘贴的图（缩到 1600px）；busy = 正在问模型
 * 结果不留着核对：点「开始预标」→ 弹窗关掉 → 认出来的值直接覆盖这条药（药名也一起重读）
 * 弹窗关了以后看不到进度 → 用卡上那颗 ⟳ 报：busyKey 对应的那颗转起来，标完 doneKey 那颗变绿
 * （按药名 key 记而不是按下标记：标完一落盘，state.med.medicines 里的对象就被换成新的了） */
const medReflow = {
  i: -1, name: '', file: '', dataUrl: '', busy: false,
  target: null, busyKey: '', doneKey: '', done: '',
};

/* 药卡上 ⟳ 该是什么状态：'' 平常 / 'spin' 正在预标 / 'ok' 刚标完 / 'fail' 失败了 */
function medReflowBtnState(m) {
  if (!m || m.__ph) return '';
  const key = medNameKey(m['药名']);
  const mine = medReflow.target === m ||
    (!!key && key === medReflow.busyKey) ||
    (!!key && key === medReflow.doneKey);
  if (!mine) return '';
  if (medReflow.busy) return 'spin';
  if (!medReflow.done) return '';
  return medReflow.done === 'err' ? 'fail' : 'ok';
}

function medNameKey(v) { return String(v == null ? '' : v).replace(/[\s　]+/g, ''); }
function medNameOf(m) { return String((m && m['药名']) || '').trim(); }
function medTitle(m) { return medNameOf(m) || '（未命名药品）'; }
function medNamesOf(m) { return Array.isArray(m && m['文件名称']) ? m['文件名称'].slice() : []; }

function emptyMed() {
  const m = {};
  MED_FIELDS.forEach(k => { m[k] = ''; });
  return m;
}

/* 一个字都没填的卡 = 占位卡（点文件时用来把那 9 个字段摆出来），保存时不算药品 */
function isBlankMed(m) {
  return MED_FIELDS.every(k => !String(m && m[k] != null ? m[k] : '').trim());
}

/* ---- 字段来源：这个值是「哪张图」最早给的 --------------------------------
 * 一种药不管有几张图，9 个字段只存一份。所以填完保存之后，"这个字段有值"这件事
 * 说明不了它是最初在主图上写的、还是在附图上补的 —— 而界面上「主图」标记、以主图为准的
 * 灰度锁定，全靠来源来判断。不记来源的后果：在附图上自己补的值，一保存就被标成「主图」、
 * 还改不动了（真发生过）。存法：{ "规格": "B.jpg" }，只记有值的字段、只记还在这条药里的图。
 * ★ 只在内存里转（发给服务端只是为了保存完还认得出来），json 里不写它：
 *   那份文件是给别人看的标注文件，来源是工具自己的线索。
 */
function medSourceMap(m) {
  const s = m && m['字段来源'];
  return (s && typeof s === 'object' && !Array.isArray(s)) ? s : null;
}
function medSourceOf(m, k) {
  const s = medSourceMap(m);
  return (s && s[k]) ? String(s[k]) : '';
}
function setMedSource(m, k, img) {
  if (!m || !k || !img) return;
  if (!medSourceMap(m)) m['字段来源'] = {};
  m['字段来源'][k] = String(img);
}
function dropMedSource(m, k) {
  const s = medSourceMap(m);
  if (s) delete s[k];
}
/* 你在哪张图上改的值，来源就记成哪张图（空值 → 清掉来源） */
function noteMedFieldSource(m, k, value, imgName) {
  if (!m || !k || !imgName) return;
  if (String(value == null ? '' : value).trim()) setMedSource(m, k, imgName);
  else dropMedSource(m, k);
}

/* 占位卡：点文件时如果这张图还没有药，就先摆一张空卡把 9 个字段亮出来（和报告面板一样）。
 * 带 __ph 标记的卡由工具自己管（不进 json、不显示删除按钮），你一填内容它就变成正常记录。 */
function ensureMedPlaceholder(cur) {
  if (!cur) return;
  state.med.medicines = state.med.medicines.filter(m => !(m.__ph && isBlankMed(m)));
  if (!state.med.medicines.some(m => medNamesOf(m).includes(cur))) {
    state.med.medicines.push(Object.assign({ '文件名称': [cur] }, emptyMed(), { __ph: true }));
  }
}
function dropMedPlaceholders() {
  state.med.medicines = state.med.medicines.filter(m => !(m.__ph && isBlankMed(m)));
}

async function folderFileList(dir) {
  let files = state.folderFiles.get(dir);
  if (!files) {
    try {
      const info = await getJSON('/api/list?dir=' + enc(dir));
      files = info.files || [];
      state.folderFiles.set(dir, files);
      state.folderDirs.set(dir, info.dirs || []);
    } catch (e) { files = []; }
  }
  return files;
}

/* 换目录后才需要重新读；读完自己再渲染，不阻塞界面 */
async function loadMed(dir) {
  if (!dir) return;
  const token = ++medSeq;
  try {
    const data = await getJSON('/api/med/annotation?dir=' + enc(dir));
    if (token !== medSeq || state.ann.dir !== dir) return;
    state.med.loadedDir = dir;
    state.med.medicines = Array.isArray(data.medicines) ? data.medicines : [];
    state.med.recog = { img: '', byKey: {} };   // 换了目录，上一组的「可关联」线索作废
    state.med.exists = !!data.exists;
    state.med.jsonName = data.fileName || folderMedJsonName(dir);
    state.med.dirty = false;
    medMarked.set(dir, new Set(medImageNames(state.med.medicines)));
    refreshTreeBadges(dir);
    scheduleUnmarkedFilter();
    if (data.error) setStatus('药盒标注文件读取失败：' + data.error, 'err');
  } catch (e) {
    if (token !== medSeq || state.ann.dir !== dir) return;
    state.med.loadedDir = dir;
    state.med.medicines = [];
    state.med.exists = false;
    state.med.jsonName = folderMedJsonName(dir);
    setStatus('读取药盒标注失败：' + e.message, 'err');
  }
  renderAnnPane(); // 期间可能已经切回「报告」tab，用统一入口让它按当前 tab 画
}

function renderMedPane() {
  const body = $('#annBody');
  const dir = state.ann.dir;
  if (!dir) {
    body.innerHTML = '<div class="empty">选择文件或文件夹后填写药盒标注</div>';
    $('#annSub').textContent = '';
    return;
  }
  if (state.med.loadedDir !== dir) { loadMed(dir); return; }
  renderMedPanel();
}

function renderMedPanel() {
  const body = $('#annBody');
  const dir = state.ann.dir;
  const leafName = basename(dir) || dir;
  $('#annSub').textContent = leafName;
  const isFile = state.ann.mode === 'file' && !!state.ann.key && !state.ann.isJsonDoc;
  const cur = state.ann.key;
  // 点的是文件：一定保证这张图有一张卡（哪怕一个字没填）——
  // 和报告面板一样，字段永远摆在那儿，不然用户根本找不到从哪填
  if (isFile) {
    ensureMedPlaceholder(cur);
  } else {
    dropMedPlaceholders();
  }
  const live = state.med.medicines.filter(m => !isBlankMed(m));
  const idxList = [];
  state.med.medicines.forEach((m, i) => {
    if (isFile && !medNamesOf(m).includes(cur)) return;
    idxList.push(i);
  });
  // 「这张图里几种药」只数真填了的，占位卡不算
  const curCount = idxList.filter(i => !isBlankMed(state.med.medicines[i])).length;
  const imgCount = medImageNames(live).length;

  let html = '<div class="ann-group">' +
    '<div class="glabel">标注组（末级文件夹）</div>' +
    '<div class="gname">🗂 ' + esc(leafName) + '</div>' +
    '<div class="jsonline">标注文件：<code>' + esc(state.med.jsonName || folderMedJsonName(dir)) + '</code>' +
    '<span class="' + (state.med.exists ? 'badge-ok' : 'badge-new') + '">' + (state.med.exists ? '已存在' : '首次创建') + '</span>' +
    '<button class="mini" id="btnMedJson" style="margin-left:auto">查看 JSON</button></div>' +
    '<div class="gsum">本组 <b>' + live.length + '</b> 种药 · ' + imgCount + ' 张图参与</div>' +
    '</div>';

  // 只有「点文件夹看整组」这一种情况才需要判断是不是末级；点的是文件时文件所在目录是什么就是什么，
  // 不能因为 state.ann.isLeaf 没被算成 true 就把字段和模型预标藏起来
  if (state.ann.mode === 'group' && !state.ann.isLeaf) {
    html += '<div class="ann-note">这个文件夹下面还有子文件夹，不是末级文件夹，所以它本身不算一组。<br>' +
      '点开末级文件夹，右侧才会显示这一组的药品清单。</div>';
    body.innerHTML = html;
    const jb0 = document.getElementById('btnMedJson');
    if (jb0) jb0.onclick = toggleMedJson;
    return;
  }

  // 「当前文件」这一行：和报告面板同一套样式，右边是模型预标
  if (isFile) {
    html += '<div class="ann-current"><span>当前图片：<b>' + esc(cur) + '</b> · 这张图里 ' + curCount + ' 种药</span>' +
      '<span class="cur-acts">' +
      '<button class="mini prelabel" id="btnMedPrelabel" title="调用模型识别这张图里的所有药品">✨ 模型预标</button>' +
      '<button class="mini link" id="btnMedLink" title="这张图里还有别的图上标过的药？从那张图里把药勾过来">🔗 关联药品</button>' +
      '<button class="mini addmed" id="btnMedAdd" title="这张图里还有别的药？再加一张卡">＋ 新增药品</button></span></div>';
  } else if (state.ann.isJsonDoc) {
    html += '<div class="ann-current"><span>当前文件：<b>' + esc(cur) + '</b></span></div>';
  }

  // 预标认出「这张图上的药，别的图上已经标过」但还没挂上去 → 摆一条提示：
  // 点「可关联 ›」→ 弹窗停到那张图、这种药自动打钩 → 你点「确定」才真正关联
  if (isFile) {
    const recs = medRecogList();
    if (recs.length) {
      html += '<div class="medrecog">';
      recs.forEach(r => {
        const vals = MED_FIELDS.filter(k => k !== '药名' && String(r.fields[k] == null ? '' : r.fields[k]).trim())
          .map(k => k + ' ' + esc(String(r.fields[k]))).join(' · ');
        html += '<div class="recogrow">✨ 这张图识别到 <b>' + esc(r.name) + '</b>，它在「' + esc(r.src) + '」上已经标过（药 ' + (r.i + 1) + '）。' +
          // 不想关联就别打扰：这条提示直接划掉（药本身不动，想挂时还能用「🔗 关联药品」）
          '<button type="button" class="mini recogx" data-recgx="' + esc(r.key) + '" title="不再提示这条（想关联时随时点「🔗 关联药品」手动挂）">✕</button>' +
          '<button type="button" class="mini linkhintbtn" data-medrecog="' + esc(r.key) + '" title="打钩点「确定」之后，这张图才会挂到「' + esc(r.src) + '」的这条药上">可关联 ›</button>' +
          (vals ? '<div class="recogvals">识别到：' + vals + '</div>' : '') +
          '<div class="recognote">还没关联 —— 点「可关联 ›」进去打钩、点「确定」才会挂上去；识别到的字段会补到这条药空着的地方（已有的以主图为准）。</div>' +
          '</div>';
      });
      html += '</div>';
    }
  }

  // 点的是标注文件本身：和报告一样，到「当前文件」为止，不给填字段
  if (state.ann.isJsonDoc) {
    html += '<div class="ann-note">这是本组的<b>「药盒」</b>标注文件（数据本身），不需要填写标注字段。<br>' +
      '想看字段，点上面「查看 JSON」，中间查看区也会直接显示全文。</div>';
    body.innerHTML = html;
    const jb = $('#btnMedJson');
    if (jb) jb.onclick = toggleMedJson;
    return;
  }

  html += '<div id="medCards">';
  if (!idxList.length) {
    html += '<div class="empty" style="padding:18px 8px;font-size:12px">这一组还没有药品标注<br><small>点一张图片开始标注</small></div>';
  } else {
    idxList.forEach((i, n) => { html += medCardHTML(i, n + 1); });
  }
  html += '</div>';

  html += '<div class="ann-foot"><span id="medState" class="ann-state">' +
    (state.med.exists ? '已读取药盒标注' : '这一组还没有药盒标注文件') +
    '</span><button class="btn primary mini" id="btnSaveMed">保存</button></div>';

  html += '<div class="ann-list" id="medList"></div>';

  body.innerHTML = html;
  bindMedEvents();
  renderMedListOnly();
}

/* 底部「本组标注」：和报告面板那张列表一样，点一条就跳到那张图 */
function renderMedListOnly() {
  const list = $('#medList');
  if (!list) return;
  const live = state.med.medicines.filter(m => !isBlankMed(m));
  let html = '<div class="ann-list-head"><span>本组标注</span><b>' + live.length + ' 种药</b></div>';
  if (!live.length) html += '<div class="empty" style="padding:14px 0;font-size:12px">还没有药品标注</div>';
  live.forEach(m => {
    const names = medNamesOf(m);
    const master = names[0] || '';
    const cur = (state.ann.mode === 'file' && names.includes(state.ann.key)) ? ' cur' : '';
    const who = [medNameOf(m), [m['规格'], m['包装规格']].filter(Boolean).join(' ')].filter(Boolean).slice(1).join(' · ');
    const imgn = names.length > 1 ? names.length + ' 张图' : '';
    html += '<div class="ann-item' + cur + '" data-medgo="' + esc(master) + '" title="' + esc(names.join('\n')) + '">' +
      '<span class="dot"></span><span class="nmm">' + esc(medTitle(m)) + '</span>' +
      '<span class="who">' + esc(who) + '</span>' +
      (imgn ? '<span class="pgn">' + esc(imgn) + '</span>' : '') + '</div>';
  });
  list.innerHTML = html;
  list.querySelectorAll('.ann-item').forEach(it => {
    it.onclick = () => {
      const n = it.dataset.medgo;
      if (!n || !state.ann.dir) return;
      showFile(joinPath(state.ann.dir, n));
    };
  });
}

/* 当前正在看的是哪张图（组模式下没有图 → 空，这时候不记来源） */
function medCurrentImg() {
  return (state.ann.mode === 'file' && !state.ann.isJsonDoc && state.ann.key) ? state.ann.key : '';
}

/* 这张图模型识别出来的药，在别的图上是不是已经标过？命中但还没挂上 → 返回这个列表，
 * 面板上就给一条「可关联 ›」提示：点开 = 打开关联药品弹窗 + 跳到那张图 + 这种药自动打钩，
 * 点「确定」之后才真的挂上去（预标本身不自动挂）。 */
function medRecogList() {
  const r = state.med.recog;
  const img = medCurrentImg();
  if (!r || !img || r.img !== img) return [];
  const out = [];
  Object.keys(r.byKey || {}).forEach(key => {
    const it = r.byKey[key] || {};
    // 同名药可能不止一条（模型预标一条 + 你自己「＋ 新增药品」又写了一条一模一样的）
    // 空占位卡不算（它的药名是空的，根本匹配不到 key）；填了药名的占位卡算 —— 那说明你正在标它
    const same = state.med.medicines.filter(x => x && medNameKey(x['药名']) === key);
    if (!same.length) return;
    // ★ 这张图上已经有这个药名了 —— 不管是你手打的还是预标出来的，都不用再提醒关联
    if (same.some(x => medNamesOf(x).includes(img))) return;
    const m = same.find(x => !x.__ph) || same[0];
    const src = (it.src && medNamesOf(m).includes(it.src)) ? it.src : '';
    if (!src) return;                                           // 那张图已经不挂这种药了 → 别乱提示
    out.push({ i: state.med.medicines.indexOf(m), key: key, src: src, name: String(m['药名'] || '').trim(), fields: it.fields || {} });
  });
  return out;
}

/* 「这条不用关联」：把一条「可关联」提示从内存里划掉。
 * 划掉的是*提示线索*，不是药本身 —— 药一个字不动，想关联随时还能点「🔗 关联药品」手动挂。
 * key 为空 = 这张图上的提示全清；返回清掉几条。 */
function dismissMedRecog(key) {
  const rec = state.med.recog;
  if (!rec || !rec.byKey) return 0;
  if (key) {
    if (!rec.byKey[key]) return 0;
    delete rec.byKey[key];
    return 1;
  }
  const n = Object.keys(rec.byKey).length;
  rec.byKey = {};
  return n;
}

/* 弹窗底部的「放弃关联」：
 *   · 从某条「可关联 ›」点进来 → 只放弃这一条
 *   · 直接点「🔗 关联药品」进来   → 放弃这张图上所有还没挂的提示 */
function abandonMedLink() {
  const key = medLink.recogKey || '';
  const n = dismissMedRecog(key);
  closeMedLink();
  renderMedPane();
  if (!n) { setStatus('关掉了（这张图本来就没有待确认的关联提示）', ''); return; }
  setStatus(key
    ? '不再提示这条「可关联」了 —— 想关联随时点「🔗 关联药品」手动挂'
    : '这张图上的「可关联」提示都关掉了 —— 想关联随时点「🔗 关联药品」手动挂', 'ok');
}

/* 你正在药名框里打字时顺手把「不该再出现」的可关联提示摘掉：
 * 不整块重画（那会把光标弄丢），只对提示区做几行 DOM 增删。
 * 判据和面板渲染完全一致（都走 medRecogList），所以不会出现「面板上没了、这里还留着」。 */
function syncRecogRows() {
  if (typeof document === 'undefined' || !document.querySelector) return;
  const box = document.querySelector('#annBody .medrecog');
  if (!box) return;
  const list = medRecogList();
  const keep = {};
  list.forEach(r => { keep[r.key] = true; });
  const isRow = (el) => !!(el && el.classList && el.classList.contains && el.classList.contains('recogrow'));
  const btns = box.querySelectorAll('[data-recgx]') || [];
  for (let i = 0; i < btns.length; i++) {
    const b = btns[i];
    const key = (b && b.dataset) ? (b.dataset.recgx || '') : '';
    if (keep[key]) continue;
    let row = b, up = 0;
    while (row && !isRow(row) && up++ < 4) row = row.parentNode || null;
    if (isRow(row) && row.parentNode) row.parentNode.removeChild(row);
  }
  if (!list.length && box.parentNode) box.parentNode.removeChild(box);
}

/* 只有「这张图还有待确认的提示」时，弹窗里才出现「放弃关联」 */
function syncMedLinkAbandon() {
  const b = $('#mdAbandon');
  if (!b) return;
  const rec = state.med.recog;
  const has = !!(rec && rec.img && rec.img === medLink.here && rec.byKey && Object.keys(rec.byKey).length);
  if (b.classList && b.classList.toggle) b.classList.toggle('hidden', !has);
  else b.hidden = !has;
}

function medCardHTML(i, no) {
  const m = state.med.medicines[i] || {};
  const names = medNamesOf(m);
  const blank = isBlankMed(m);
  // 当前看的这张图是不是这条药的主图？不是就说明它是「附图」：
  // 药名继承主图；凡是「不是本图补的值」一律照主图的数显示 + 置灰（本图补的才留着可改）
  const curImg = medCurrentImg();
  const master = names[0] || '';
  const attached = !!curImg && !!master && master !== curImg && names.includes(curImg);
  const has = (k) => String(m[k] == null ? '' : m[k]).trim() !== '';
  const ownVal = (k) => !!curImg && medSourceOf(m, k) === curImg;   // 这个值是本图最早给的
  // 附图上的字段：有值又不是本图补的 → 显示主图（或最初那张图）的值，置灰不可改
  const byOther = (k) => attached && k !== '药名' && has(k) && !ownVal(k);
  // ★ 主图上的「别人的值」：这个值是别的图补的 → 本图取值框留空，不把附图的值摆到主图上。
  //   值仍在内存/json 里（这条药只有一份），只是显示分开。来源不明的老数据、来源图已不在本药的，
  //   一律照旧显示 —— 宁可不藏，也不能把已有的值悄悄埋掉。
  const fromOther = (k) => !attached && !!curImg && k !== '药名' && has(k) &&
    !!medSourceOf(m, k) && medSourceOf(m, k) !== curImg && names.includes(medSourceOf(m, k));
  const fromOthers = MED_FIELDS.filter(fromOther);
  // ★ 这条药上还挂着「别的图」吗？挂着 → 右上角 ✕ = 只取消本图关联（本图留一条同样的药，能接着改）；
  //   一张都没有（本图是它唯一的图）→ ✕ 才是「删掉这种药」
  const others = curImg ? names.filter(n => n !== curImg) : [];
  const related = !!curImg && others.length > 0;
  const fld = (k, extra) => {
    const nameLock = attached && k === '药名';        // 药名 = 继承主图，永远不能在这里改
    const masterLock = byOther(k);                   // 附图上看别人的值 → 以原图为准，置灰只读
    const srcName = medSourceOf(m, k);
    const fo = fromOther(k);                         // 主图上：值是别的图补的 → 只留空位，不显示取值
    const ro = nameLock || masterLock || fo;
    const val = fo ? '' : (m[k] == null ? '' : String(m[k]));
    const fromTip = '这个值是「' + esc(srcName) + '」补的，只在「' + esc(srcName) + '」那张图上显示；' +
      '主图这里不摆别人的取值。点这句话跳到那张图去改';
    const masterTip = srcName && srcName !== master
      ? '这个值最早是「' + esc(srcName) + '」给的，不是本图的贡献；要改请到那张图上改'
      : '这个值是主图「' + esc(master) + '」填的（不是本图补的），以主图为准；要改请到主图上改';
    const badge = nameLock
      ? ' <span class="fvbadge inh" title="这条药的药名来自主图「' + esc(master) + '」，不能在这张附图上改">继承</span>'
      : (masterLock ? ' <span class="fvbadge pinm" title="' + masterTip + '">主图</span>' : '') +
        (fo ? ' <span class="fvbadge fromsrc" data-medsrc="' + esc(srcName) + '" title="' + fromTip + '">本图没填 ›</span>' : '');
    return '<div class="field' + (ro ? ' locked' : '') + '"><label>' + k + badge + (extra || '') + '</label>' +
      '<input data-mfield="' + k + '" data-mi="' + i + '" value="' + esc(val) +
      '" placeholder="' + esc(fo ? '' : (MED_PH[k] || '')) + '" spellcheck="false"' +
      (fo ? ' data-msup="' + esc(srcName) + '"' : '') +
      (ro ? ' readonly' : '') +
      (nameLock ? ' title="药名继承主图「' + esc(master) + '」，到主图上改"' : (masterLock ? ' title="' + masterTip + '"' : (fo ? ' title="' + fromTip + '"' : ''))) +
      '></div>';
  };
  const chips = names.map((n, k) =>
    '<button type="button" class="pgchip' + (k === 0 ? ' master' : '') + '" data-medimg="' + esc(n) + '" title="' +
    esc((k === 0 ? '主图（第一次标注这种药的那张图）' : '第 ' + (k + 1) + ' 张关联图') + '\n' + n) + '">' +
    '<b>' + (k + 1) + '</b>' + esc(n) + '</button>').join('');
  return '<div class="medcard' + (blank ? ' blank' : '') + '" data-mi="' + i + '">' +
    '<div class="medhead"><span class="medno">药 ' + (no || i + 1) + '</span>' +
    '<span class="medttl" title="' + esc(medTitle(m)) + '">' + esc(medTitle(m)) + '</span>' +
    (attached ? '<span class="fvbadge att" title="这张图是「' + esc(medTitle(m)) + '」的附图">附图</span>' : '') +
    (m.__ph ? '' :
      // ⟳ = 只给这一种药重新预标（上传/粘贴一张图，模型只看这张图，结果直接覆盖）
      // 弹窗一点就关，所以卡上的 ⟳ 得负责报进度：转=正在预标，绿=标完了，红=失败了
      (function () {
        const st = medReflowBtnState(m);
        const cls = 'mini refresh' + (st ? ' ' + st : '');
        const tip = st === 'spin' ? '正在重新预标「' + medTitle(m) + '」…（模型只看你传的那张图）'
          : st === 'ok' ? '「' + medTitle(m) + '」刚按你传的图重标完 —— 点一下还能再重标一次'
            : st === 'fail' ? '上次重新预标没成功（看底部状态栏），点一下重试'
              : '重新预标：上传或粘贴一张这张药的照片，模型只看这张图，把 9 个字段（含药名）重认一遍，认出来的值直接覆盖这条药（图片列表不动）';
        return '<button type="button" class="' + cls + '" data-medreflow="' + i + '"' + (st === 'spin' ? ' disabled' : '') +
          ' title="' + esc(tip) + '"><span class="rf-ico">⟳</span></button>';
      })() +
      (related
      // 只要还挂着别的图，✕ 就不是删药：只把本图从这条药里脱出来，本图留一条一模一样的（信息都在、可以接着改）
      ? '<button type="button" class="mini del unlink" data-medunlink="' + i + '" title="只取消这张图和「' + esc(others[0]) + (others.length > 1 ? ' 等 ' + (others.length + 1) + ' 张' : '') + '」的关联：本图留一条同样的药，字段都在、可以接着改；别的主图的标注不动">✕</button>'
      : '<button type="button" class="mini del" data-meddel="' + i + '" title="删掉这种药">✕</button>')) + '</div>' +
    (attached ? '<div class="medhint">这张图是<b>附图</b>：药名继承自主图「' + esc(master) +
      '」；不是本图补的字段一律显示原值、置灰不可改，本图补的值随时可以再改。' +
      '右上角 ✕ 是<b>取消关联</b>：本图留一条同样的药（字段都在、可以接着改），「' + esc(others[0] || master) + '」那边的标注不动。</div>'
      : (related
        ? '<div class="medhint">这张图是<b>主图</b>。右上角 ✕ 是<b>取消关联</b>：本图会留一条同样的药（9 个字段都在，可以接着改），' +
          '「' + esc(others[0]) + '」' + (others.length > 1 ? ' 等 ' + (others.length + 1) + ' 张图' : '') + '那边的标注一个字不动。' +
          '真想删掉这种药，取消关联以后再点新那张卡的 ✕。' +
          (fromOthers.length ? '取值框只显示<b>本图</b>填的字段：<b>' + esc(fromOthers.join('、')) +
            '</b> 是别的图补的，这里留空不显示 —— 点「本图没填 ›」跳到那张图改。' : '') + '</div>'
        : (fromOthers.length ? '<div class="medhint">这张图是<b>主图</b>：取值框只显示<b>本图</b>自己填的字段。' +
          '<b>' + esc(fromOthers.join('、')) + '</b> 是别的图补的，这里留空不显示 —— ' +
          '点字段右边那句「本图没填 ›」跳到那张图去看/改；json 里这些值照样补在这条药上。</div>' : ''))) +
    fld('药名') +
    fld('品牌') +
    '<div class="medrow">' + fld('截止有效期') + fld('数量') + '</div>' +
    '<div class="medrow">' + fld('规格') + fld('包装规格') + '</div>' +
    fld('批准文号') +
    fld('生产企业') +
    fld('专用标识') +
    '<div class="field medimgs"><label>图片（' + names.length + ' 张 · 第 1 张是主图）</label>' +
    '<div class="medchips">' + (chips || '<span class="badge-new">还没有图</span>') + '</div></div>' +
    '</div>';
}

function bindMedEvents() {
  const body = $('#annBody');
  const jb = document.getElementById('btnMedJson');
  if (jb) jb.onclick = toggleMedJson;
  const pb = document.getElementById('btnMedPrelabel');
  if (pb) pb.onclick = prelabelMed;
  const ab = document.getElementById('btnMedAdd');
  if (ab) ab.onclick = addMedCard;
  const lb = document.getElementById('btnMedLink');
  if (lb) lb.onclick = openMedLink;
  const sb = document.getElementById('btnSaveMed');
  if (sb) sb.onclick = () => saveMed();

  body.querySelectorAll('[data-mfield]').forEach(inp => {
    inp.addEventListener('input', () => {
      const i = Number(inp.dataset.mi);
      const m = state.med.medicines[i];
      if (!m) return;
      const k = inp.dataset.mfield;
      m[k] = inp.value;
      // 你正在哪张图上改，这个值的最初来源就是哪张图（空值 = 来源清掉）
      noteMedFieldSource(m, k, inp.value, medCurrentImg());
      if (k === '药名') {
        const t = body.querySelector('.medcard[data-mi="' + i + '"] .medttl');
        if (t) t.textContent = inp.value.trim() || '（未命名药品）';
        // 药名一写上，这张图就「有这个名字」了 → 面板上那条「可关联」当场摘掉，不用等保存
        try { syncRecogRows(); } catch (e) { /* DOM 结构变了也不影响你继续打字 */ }
      }
      markMedDirty();
      autoSaveMedSoon();
    });
    inp.addEventListener('blur', () => { if (state.med.dirty) saveMed(); });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); saveMed(); }
      if (e.key === 'Escape') inp.blur();
    });
  });
  body.querySelectorAll('[data-meddel]').forEach(b => { b.onclick = () => delMed(Number(b.dataset.meddel)); });
  body.querySelectorAll('[data-medunlink]').forEach(b => { b.onclick = () => unlinkMed(Number(b.dataset.medunlink)); });
  body.querySelectorAll('[data-medreflow]').forEach(b => { b.onclick = () => openMedReflow(Number(b.dataset.medreflow)); });
  // 「可关联 ›」：= 打开关联药品弹窗 + 跳到早就标过这种药的那张图 + 这种药自动打钩。
  // 打钩只是提前帮你勾上，真正挂上去是你在弹窗里点「确定」那一下。
  body.querySelectorAll('[data-medrecog]').forEach(b => {
    b.onclick = () => {
      const key = b.dataset.medrecog || '';
      const hit = medRecogList().find(r => r.key === key);
      if (!hit) { setStatus('这张图现在没有可关联的药品', 'err'); return; }
      openMedLink({ src: hit.src, md: hit.i, key: hit.key });
    };
  });
  // 提示条上的 ✕：这条不用关联（药本身不动，想挂时还能用「🔗 关联药品」）
  body.querySelectorAll('[data-recgx]').forEach(b => {
    b.onclick = () => {
      const key = b.dataset.recgx || '';
      const n = dismissMedRecog(key);
      renderMedPane();
      if (n) setStatus('这条「可关联」不再提示了 —— 想关联随时点「🔗 关联药品」手动挂', 'ok');
    };
  });
  body.querySelectorAll('[data-medimg]').forEach(b => {
    b.onclick = () => {
      const n = b.dataset.medimg;
      if (!n || !state.ann.dir) return;
      showFile(joinPath(state.ann.dir, n));
    };
  });
  // 主图上「本图没填 ›」：跳到真正补了这个字段的那张图（值在那边改）
  body.querySelectorAll('[data-medsrc]').forEach(b => {
    b.onclick = (e) => {
      if (e && e.preventDefault) e.preventDefault();   // 别让点击穿透到 label 上把输入框点亮
      const n = b.dataset.medsrc;
      if (!n || !state.ann.dir) return;
      showFile(joinPath(state.ann.dir, n));
    };
  });
}

function markMedDirty() {
  state.med.dirty = true;
  const s = $('#medState');
  if (s) { s.textContent = '未保存…'; s.className = 'ann-state dirty'; }
}

function autoSaveMedSoon() {
  clearTimeout(state.med.timer);
  // 打字停顿的自动保存：只存内容，不改文件名（不然边打边改名，图片名会一直变）
  state.med.timer = setTimeout(() => { if (state.med.dirty) saveMed({ rename: false }); }, 900);
}

function updateMedBadge() {
  const g = $('#annBody .ann-group .jsonline');
  if (!g) return;
  const b = g.querySelector('.badge-ok, .badge-new');
  if (!b) return;
  b.className = state.med.exists ? 'badge-ok' : 'badge-new';
  b.textContent = state.med.exists ? '已存在' : '首次创建';
}

/* 从面板 + 内存收药品清单：面板上看得见的以输入框为准，看不见的（别的图的药）用内存值 */
function collectMedicines() {
  const map = {};
  document.querySelectorAll('#annBody [data-mfield]').forEach(inp => {
    const i = Number(inp.dataset.mi);
    if (!Number.isInteger(i) || i < 0) return;
    // 主图上「别人的值」是留白的（框里本来就没显示）→ 跳过，否则保存时会把附图补的值洗成空
    if (inp.dataset.msup) return;
    map[i] = map[i] || {};
    map[i][inp.dataset.mfield] = inp.value.trim();
  });
  const out = state.med.medicines.map((m, i) => {
    const o = { '文件名称': medNamesOf(m) };
    MED_FIELDS.forEach(k => {
      o[k] = (map[i] && Object.prototype.hasOwnProperty.call(map[i], k))
        ? map[i][k]
        : (m[k] == null ? '' : String(m[k]));
    });
    // 「字段来源」：这是界面自己的内存线索（谁最先给了这个值 → 主图/附图、以主图为准全靠它）。
    // 发给服务端是为了保存回来后还认得出哪张图给的；**落盘时服务端会把它剔掉**，
    // json 是给别人看的标注文件，里面只有药名和 8 个字段的取值。
    // 只留「字段有值 + 来源图还在这条药里」的，别拿一堆失效指认去搅和服务端。
    const src = medSourceMap(m);
    if (src) {
      const clean = {};
      MED_FIELDS.forEach(k => {
        const v = String(src[k] == null ? '' : src[k]).trim();
        if (v && String(o[k] == null ? '' : o[k]).trim() && o['文件名称'].includes(v)) clean[k] = v;
      });
      if (Object.keys(clean).length) o['字段来源'] = clean;
    }
    return o;
  }).filter(o => !isBlankMed(o));
  // 一个字没填的占位卡不算药品，保存时直接丢掉（不然 json 里会多出空记录）
  return out;
}

/* opts.rename === false：只是安静存一下（打字停顿的自动保存），不改文件名 */
async function saveMed(opts) {
  opts = opts || {};
  const dir = state.ann.dir;
  const fileAtSave = (state.ann.mode === 'file' && state.ann.key) ? state.ann.key : null;
  const wantRename = opts.rename !== false;
  if (!dir || state.med.loadedDir !== dir) return;
  clearTimeout(state.med.timer);
  if (state.med.saving) {
    state.med.pending = true;
    state.med.pendingRename = state.med.pendingRename || wantRename;
    return;
  }
  const st = $('#medState');
  const todo = collectMedicines();
  // 什么都没填就别写文件（点文件时会有一张空卡占位，别把它当成一条药存下去）
  if (!todo.length && !state.med.exists) {
    state.med.dirty = false;
    if (st) { st.textContent = '还没填内容，没有保存'; st.className = 'ann-state'; }
    return;
  }
  if (st) { st.textContent = '保存中…'; st.className = 'ann-state'; }
  state.med.saving = true;
  let saved = false, savedList = null;
  try {
    const before = state.med.medicines.length;
    const res = await postJSON('/api/med/annotation', { dir, medicines: todo });
    state.med.medicines = Array.isArray(res.medicines) ? res.medicines : state.med.medicines;
    savedList = state.med.medicines;
    saved = true;
    state.med.exists = true;
    state.med.dirty = false;
    medMarked.set(dir, new Set(medImageNames(state.med.medicines.filter(m => !isBlankMed(m)))));
    if (res.medicines) ensureJsonNodeInTree(dir, state.med.jsonName);
    refreshTreeBadges(dir);
    scheduleUnmarkedFilter();
    ensureGroupStatus([dir], true);
    refreshStats();
    updateMedBadge();
    const ml = $('#medList');
    if (ml) renderMedListOnly();
    const s2 = $('#medState');
    if (s2) {
      const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      s2.textContent = '已保存 ' + t;
      s2.className = 'ann-state saved';
    }
    // 服务端按药名合并/丢图后条数变了 → 重新渲染一次，别让界面跟 json 对不上
    if (before !== state.med.medicines.length && state.ann.dir === dir && state.tab === 'med') renderMedPane();
    if (res.dropped) setStatus('已保存，并移除 ' + res.dropped + ' 个指向已删除图片的引用', 'ok');
  } catch (e) {
    state.med.dirty = true;
    const s2 = $('#medState');
    if (s2) { s2.textContent = '保存失败：' + e.message; s2.className = 'ann-state dirty'; }
  } finally {
    state.med.saving = false;
  }
  // 存好了 → 按药名把这张图改名（药名1+药名2.jpg），真改磁盘上的文件
  if (saved && wantRename && fileAtSave) {
    await renameMedImage(dir, fileAtSave, savedList);
  }
  if (state.med.pending) {
    const pr = !!state.med.pendingRename;
    state.med.pending = false;
    state.med.pendingRename = false;
    setTimeout(() => saveMed({ rename: pr }), 0);
  }
}

function addMedCard() {
  if (state.ann.mode !== 'file' || !state.ann.key) { setStatus('先在中间选一张图片，再新增药品', 'err'); return; }
  const cur = state.ann.key;
  // 手上已经有一张空卡（那张占位卡）→ 先把它填上，不然再加一张看起来“没反应”
  const blank = state.med.medicines.find(m => medNamesOf(m).includes(cur) && isBlankMed(m));
  if (blank) {
    const i = state.med.medicines.indexOf(blank);
    const inp = document.querySelector('#medCards .medcard[data-mi="' + i + '"] [data-mfield="药名"]');
    if (inp) { inp.focus(); setStatus('上面那张卡还没填，先把「药名」写上；填完再点「＋ 新增药品」加下一种', 'ok'); }
    return;
  }
  state.med.medicines.push(Object.assign({ '文件名称': [cur] }, emptyMed()));
  markMedDirty();
  renderMedPane();
  const cards = document.querySelectorAll('#medCards .medcard');
  const last = cards[cards.length - 1];
  const inp = last && last.querySelector('[data-mfield="药名"]');
  if (inp) inp.focus();
}

function delMed(i) {
  const m = state.med.medicines[i];
  if (!m) return;
  // 一个字没填的空卡直接撤掉，不用确认（它本来就没存过）
  if (isBlankMed(m)) {
    state.med.medicines.splice(i, 1);
    renderMedPane();
    return;
  }
  const names = medNamesOf(m);
  if (!window.confirm('删掉「' + medTitle(m) + '」？\n\n这种药在 ' + names.length + ' 张图上的标注会一起没了（图片本身不动）。')) return;
  state.med.medicines.splice(i, 1);
  markMedDirty();
  renderMedPane();
  saveMed();
}

/* 把一张图从某种药里摘掉（解除关联）：
 *   - 只是不要让这种药再算上这张图 —— 图片本身不删
 *   - 本图最早给的字段跟着作废（附图的补充信息不再给主图用）
 *   - 不是本图给的字段（主图/别的图的）一个字都不动
 * 返回被清掉的字段数；不是这条药里的图 → 返回 -1 */
function unlinkMedImage(m, img) {
  if (!m || !img) return -1;
  const names = medNamesOf(m);
  if (!names.includes(img)) return -1;
  if (names.length <= 1) return -1;            // 唯一一张图不能“摘”（那等于删药）
  m['文件名称'] = names.filter(n => n !== img);
  let cleared = 0;
  MED_FIELDS.forEach(k => {
    if (k === '药名') return;                  // 药名属于主图，绝不能因为摘一张附图就被清掉
    if (medSourceOf(m, k) !== img) return;      // 不是本图给的 → 不动
    if (String(m[k] == null ? '' : m[k]).trim()) { m[k] = ''; cleared++; }
    dropMedSource(m, k);
  });
  return cleared;
}

/* 把当前图从一条多图的药里「脱出来」：本图留一条自己的药（9 个字段全照抄），
 * 老那条只把本图摘掉、字段一个字不动 —— 脱开以后两边的标注都不丢。
 * 照抄的这条把每个有值的字段来源都记成本图 → 本图就是它的主图，8 个字段都能接着改。 */
function splitMedAt(i) {
  const m = state.med.medicines[i];
  const here = medCurrentImg();
  const names = medNamesOf(m);
  if (!m || !here || !names.includes(here)) return null;
  const copy = { '文件名称': [here] };
  MED_FIELDS.forEach(k => { copy[k] = m[k] == null ? '' : m[k]; });
  MED_FIELDS.forEach(k => { if (String(copy[k] == null ? '' : copy[k]).trim()) setMedSource(copy, k, here); });
  // 老那条：只摘本图；来源指向本图的就地作废（图都不在里面了），**值留着**
  m['文件名称'] = names.filter(n => n !== here);
  MED_FIELDS.forEach(k => { if (medSourceOf(m, k) === here) dropMedSource(m, k); });
  state.med.medicines.push(copy);
  return copy;
}

/* 药卡右上角的 ✕（只在「这条药还挂着别的图」时给这个按钮）：
 *   只取消本图关联 —— 本图留一条一模一样的药（信息都在，可以接着改），别的主图的标注一个字不动，图片也不删。
 *   一张别的图都没有时走 delMed，那才是真删这种药。 */
function unlinkMed(i) {
  const m = state.med.medicines[i];
  if (!m) return;
  const here = medCurrentImg();
  const names = medNamesOf(m);
  const others = here ? names.filter(n => n !== here) : [];
  if (!here || !names.includes(here) || !others.length) { delMed(i); return; }   // 本图是唯一的图 → 还是删药
  const master = others[0];
  const msg = '把「' + here + '」从「' + medTitle(m) + '」里脱离出来？\n\n' +
    '· 只取消这张图和「' + master + '」' + (others.length > 1 ? ' 等 ' + (others.length + 1) + ' 张图' : '') +
    '的关联，图片本身不删\n' +
    '· 这张图上会留一条同样的药 —— 9 个字段全都在这里面，你可以直接改\n' +
    '· 「' + master + '」那边的标注一个字都不动';
  if (!window.confirm(msg)) return;
  const copy = splitMedAt(i);
  markMedDirty();
  renderMedPane();
  saveMed();
  setStatus(copy
    ? '「' + here + '」已经和别的图脱开了 —— 这条药留在本图，字段都在、随时能改'
    : '取消关联没成功（这条药里本来就没有这张图）', copy ? 'ok' : 'err');
}

/* 模型识别结果并进本组：
 * · 新药 → 直接加一条，主图就是当前图
 * · 这种药已经挂在当前图上 → 只补空字段（来源记当前图）
 * · 药名重了但这张图还没挂上去 → 绝不自动挂：记一条「待确认」，面板上出现「可关联 ›」，
 *   你点开弹窗看到打钩了、点「确定」才真正挂上去（这一步在 saveMedLink 里做） */
function mergeModelMedicines(list, imgName) {
  let added = 0, filled = 0;
  const byKey = {};   // 药名key → { src: 早就标过它的那张图, fields: 识别到的字段 }
  (Array.isArray(list) ? list : []).forEach(raw => {
    if (!raw || typeof raw !== 'object') return;
    const fields = {};
    let any = false;
    MED_FIELDS.forEach(k => {
      const v = raw[k] == null ? '' : String(raw[k]).trim();
      fields[k] = v;
      if (v) any = true;
    });
    if (!any) return;
    const key = medNameKey(fields['药名']);
    let target = null;
    if (key) target = state.med.medicines.find(m => medNameKey(m['药名']) === key) || null;
    if (!target) {
      if (!imgName) return;
      const m = Object.assign({ '文件名称': [imgName] }, fields);
      // 这一整条药就是这张图标出来的 → 每个有值的字段都算它给的
      MED_FIELDS.forEach(k => { if (String(fields[k]).trim()) setMedSource(m, k, imgName); });
      state.med.medicines.push(m);
      added++;
      return;
    }
    const names = Array.isArray(target['文件名称']) ? target['文件名称'] : (target['文件名称'] = []);
    if (!imgName || !names.includes(imgName)) {
      // 药名撞上了，但这张图还没挂在这条药上 → 不挂也不动字段，只记一条可关联线索
      const src = (names[0] && names[0] !== imgName) ? names[0] : (names.find(n => n && n !== imgName) || '');
      if (key && src) byKey[key] = { src: src, fields: fields };
      return;
    }
    MED_FIELDS.forEach(k => {
      // 只补空字段（已有的以先填的为准），补上的字段来源记成当前这张图
      if (!String(target[k] == null ? '' : target[k]).trim() && fields[k]) {
        target[k] = fields[k];
        filled++;
        if (imgName) setMedSource(target, k, imgName);
      }
    });
  });
  state.med.recog = { img: imgName || '', byKey: byKey };
  markMedDirty();
  return { added: added, filled: filled, pending: Object.keys(byKey).length };
}

async function prelabelMed() {
  if (!state.current || state.current.type !== 'file' || !state.ann.dir) {
    setStatus('先在中间选一张药盒图片，再点模型预标', 'err');
    return;
  }
  const btn = document.getElementById('btnMedPrelabel');
  if (btn) { btn.disabled = true; btn.textContent = '识别中…'; }
  state.med.recog = { img: '', byKey: {} };   // 新一轮预标前清掉上一次的「可关联」
  setStatus('正在调用模型识别药盒…');
  try {
    const cfg = await getJSON('/api/modelconfig');
    if (!cfg.configured) throw new Error('还没配置模型，请打开工具目录下的 model-config.json 填写 baseUrl 和 apiKey');
    if (state.current.kind !== 'image') throw new Error('药盒预标只支持图片（药盒是拍照/扫描图）');
    const parts = [{ type: 'image', dataUrl: await imageToDataUrl(state.current.path) }];
    const r = await postJSON('/api/prelabel', {
      mode: 'med', dir: state.ann.dir, name: state.ann.key, hint: state.current.name, parts,
    });
    if (!r.ok) throw new Error(r.error || '模型预标失败');
    const list = Array.isArray(r.medicines) ? r.medicines : [];
    const st = mergeModelMedicines(list, state.ann.key);
    renderMedPane();
    autoSaveMedSoon();
    setStatus('模型预标完成：识别到 ' + list.length + ' 种药（新增 ' + st.added + ' 种 · 补空字段 ' + st.filled + ' 个）' +
      (st.pending ? '。其中 ' + st.pending + ' 种在别的图上标过 → 上面有「可关联 ›」，点开打钩点确定才会挂上去（不点就不挂）' : '') +
      '，请审核后保存', 'ok');
  } catch (e) {
    setStatus('药盒预标失败：' + e.message, 'err');
  } finally {
    const b2 = document.getElementById('btnMedPrelabel');
    if (b2) { b2.disabled = false; b2.textContent = '✨ 模型预标'; }
  }
}

/* ---------- 单味药「重新预标」：上传一张新的药盒图，只重标这一种药 ----------
 * 药卡右上角的 ⟳ 打开：选图（或直接 Ctrl+V 粘贴）→ 点「开始预标」→ 弹窗立刻关掉
 * → 模型只看这张图 → 认出来的值直接覆盖这条药（药名也一起重读）。
 * 不像别的弹窗那样先勾再确定：这里点下去就盖，认不出来的字段保留原值、不清空。
 * 图片列表不动：上传的图只是给模型看的证据，不进相册。 */
function openMedReflow(i) {
  const m = state.med.medicines[i];
  if (!m || m.__ph) { setStatus('这条药还没填内容，先填一点再来重新预标', 'err'); return; }
  // 一次只跑一条：别的药还在转的时候别开第二个弹窗（开了点了也没用）
  if (medReflow.busy) { setStatus('「' + (medReflow.name || '上一条药') + '」还在预标，等卡上的 ⟳ 转完再开', 'err'); return; }
  medReflow.i = i;
  medReflow.name = medTitle(m);
  medReflow.file = '';
  medReflow.dataUrl = '';
  const mask = $('#rpMask');
  if (mask) mask.classList.remove('hidden');
  const f = $('#rpFile');
  if (f) { try { f.value = ''; } catch (e) {} }
  renderMedReflow();
}

function closeMedReflow() {
  const mask = $('#rpMask');
  if (mask) mask.classList.add('hidden');
  medReflow.i = -1;
  medReflow.dataUrl = '';
}

/* 模型这次读到的东西，直接盖到这条药上：
 * · 模型认出来的字段才盖（认不出来的保留原值，不清空）
 * · 药名也一起盖 —— 这次连药名一起重读
 * · 「谁给的」记当前这张图（组模式没当前图 → 不记来源，免得主图把它当别人的值藏起来） */
function medReflowOverwrite(m, hit, here) {
  const out = { n: 0, renamed: '', fields: {} };
  if (!m || !hit) return out;
  MED_FIELDS.forEach(k => {
    const v = String(hit[k] == null ? '' : hit[k]).trim();
    if (!v) return;
    out.fields[k] = v;
    if (String(m[k] == null ? '' : m[k]).trim() === v) return;
    m[k] = v;
    out.n++;
    if (k === '药名') out.renamed = v;
    if (here) setMedSource(m, k, here); else dropMedSource(m, k);
  });
  return out;
}

/* 重新预标可能把药名改成另一个已经存在的名字 → 别留两条同名的药，直接并成一条：
 * 图片合过去（去重）、空字段用这条药的值补上，然后删掉被重标的这条记录 */
function medReflowMerge(m, i) {
  const key = medNameKey(m && m['药名']);
  if (!key) return '';
  let j = -1;
  state.med.medicines.forEach((x, idx) => {
    if (j >= 0 || idx === i || !x || x.__ph) return;
    if (medNameKey(x['药名']) === key) j = idx;
  });
  if (j < 0) return '';
  const target = state.med.medicines[j];
  const names = Array.isArray(target['文件名称']) ? target['文件名称'] : (target['文件名称'] = []);
  medNamesOf(m).forEach(n => { if (n && !names.includes(n)) names.push(n); });
  MED_FIELDS.forEach(k => {
    if (String(target[k] == null ? '' : target[k]).trim()) return;
    if (!String(m[k] == null ? '' : m[k]).trim()) return;
    target[k] = m[k];
    const src = medSourceOf(m, k);
    if (src) setMedSource(target, k, src);
  });
  state.med.medicines.splice(i, 1);
  return target;
}

/* 上传的图先压到 1600px 再发给模型（和相册里的图一个规矩） */
function shrinkDataUrl(raw) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const MAX = 1600;
        const w = img.naturalWidth || 1, h = img.naturalHeight || 1;
        const s = Math.min(1, MAX / Math.max(w, h));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(w * s));
        c.height = Math.max(1, Math.round(h * s));
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.9));
      } catch (e) { resolve(raw); }
    };
    img.onerror = () => resolve(raw);          // 压不了就用原图，别卡在这儿
    img.src = raw;
  });
}

/* opts.from === 'paste' → 这张图是 Ctrl+V 粘进来的，名字按「粘贴的图片」记 */
function reflowPickFile(file, from) {
  if (!file) return false;
  const type = String(file.type || '');
  if (type && !/^image\//.test(type)) { setStatus('这里只能传图片（jpg / png / webp …）', 'err'); return false; }
  const nm = String(file.name || '').trim();
  medReflow.file = from === 'paste' ? ('粘贴的图片' + (nm ? '（' + nm + '）' : '')) : (nm || '上传的图片');
  medReflow.dataUrl = '';
  renderMedReflow();
  try {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      shrinkDataUrl(raw).then(d => {
        medReflow.dataUrl = d || raw;
        renderMedReflow();
      });
    };
    reader.onerror = () => setStatus('这张图读不出来，换一张试试', 'err');
    reader.readAsDataURL(file);
    return true;
  } catch (e) {
    setStatus('这张图读不出来，换一张试试', 'err');
    return false;
  }
}

/* 剪贴板里那张图：先看 items（截图/复制的图都在这），老浏览器再看 files */
function reflowClipImage(dt) {
  if (!dt) return null;
  const items = dt.items || [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it || it.kind !== 'file' || !/^image\//.test(String(it.type || ''))) continue;
    const f = it.getAsFile ? it.getAsFile() : null;
    if (f) return f;
  }
  const fl = dt.files || [];
  for (let j = 0; j < fl.length; j++) {
    if (fl[j] && /^image\//.test(String(fl[j].type || ''))) return fl[j];
  }
  return null;
}

/* 直接把剪贴板里的图粘进来（截图、从微信/QQ/浏览器复制过来的图都算）
 * · 只在弹窗开着的时候吃 paste —— 别把别处正常的粘贴抢走
 * · 粘的是文字就算了，交还给页面（返回 false 表示没管） */
function reflowPasteFrom(ev) {
  const mask = $('#rpMask');
  if (!mask || mask.classList.contains('hidden')) return false;
  const f = reflowClipImage(ev && (ev.clipboardData || ev.dataTransfer || ev.data));
  if (!f) return false;
  if (ev.preventDefault) ev.preventDefault();
  if (reflowPickFile(f, 'paste')) setStatus('已粘贴图片：点「开始预标」让模型按这张图重认', 'ok');
  return true;
}

async function runMedReflow() {
  if (medReflow.busy) return;
  const dataUrl = String(medReflow.dataUrl || '');
  if (!dataUrl) { setStatus('先在弹窗里选一张图（或者直接 Ctrl+V 粘贴）', 'err'); return; }
  const i = medReflow.i;
  const m = state.med.medicines[i];
  if (!m || m.__ph) { closeMedReflow(); return; }
  const was = medTitle(m);
  const file = medReflow.file || '上传的图片';
  const here = medCurrentImg();
  const dir = state.ann.dir;
  medReflow.busy = true;
  medReflow.done = '';
  medReflow.doneKey = '';
  medReflow.target = m;
  medReflow.busyKey = medNameKey(m['药名']);
  closeMedReflow();                    // 点下去就把弹窗关掉 —— 结果出来直接盖到这条药上
  renderMedPane();                     // 卡上的 ⟳ 立刻转起来（弹窗关了，进度靠它看）
  setStatus('正在按「' + file + '」重新预标「' + was + '」…（卡上的 ⟳ 转完就是好了）', '');
  try {
    const cfg = await getJSON('/api/modelconfig');
    if (!cfg.configured) throw new Error('还没配置模型，请打开工具目录下的 model-config.json 填写 baseUrl 和 apiKey');
    const r = await postJSON('/api/prelabel', {
      mode: 'med', dir: dir, hint: file,
      parts: [{ type: 'image', dataUrl: dataUrl }],
    });
    if (!r.ok) throw new Error(r.error || '模型预标失败');
    const list = Array.isArray(r.medicines) ? r.medicines : [];
    if (!list.length) throw new Error('模型在这张图里没看到药');
    const key = medNameKey(m['药名']);
    // 模型一张图可能认出好几种药：优先找同名的，找不着就用第一条
    const hit = list.find(x => x && medNameKey(x['药名']) === key) || list[0];
    const done = medReflowOverwrite(m, hit, here);
    let msg = '「' + was + '」按这张图重标了 ' + done.n + ' 个字段';
    if (done.renamed) msg += '，药名 → ' + done.renamed;
    else if (!String(hit['药名'] == null ? '' : hit['药名']).trim()) msg += '（模型没认出药名，原名保留）';
    const merged = medReflowMerge(m, i);
    if (merged) msg += '；新药名本来就有，「' + medTitle(merged) + '」并成一条了';
    // 标完了：卡上那颗 ⟳ 变绿（改过名 / 并过条也认得出来 —— 按现在的药名记）
    medReflow.busy = false;
    medReflow.busyKey = '';
    medReflow.target = merged || m;
    medReflow.doneKey = medNameKey((merged || m)['药名']);
    medReflow.done = 'ok';
    markMedDirty();
    renderMedPane();
    setStatus(msg + '，已直接覆盖', 'ok');
    await saveMed();
  } catch (e) {
    // 失败了：卡上那颗 ⟳ 变红，点一下就能重试
    medReflow.busy = false;
    medReflow.busyKey = '';
    medReflow.target = m;
    medReflow.doneKey = medNameKey(m['药名']);
    medReflow.done = 'err';
    renderMedPane();
    setStatus('重新预标失败：' + e.message + '（这条药一个字没动）', 'err');
  } finally {
    medReflow.busy = false;
  }
}

function medReflowNoteHTML() {
  return '给 <b>' + esc(medReflow.name) + '</b> 传一张这张药的照片，模型<b>只看这一张图</b>，把<b>9 个字段（含药名）</b>重读一遍。' +
    '<br>· 点「开始预标」后<b>弹窗立刻关掉</b>，认出来的值<b>直接覆盖</b>这条药（药名也一起换）' +
    '<br>· 弹窗关了也能看进度：卡上那颗 <b>⟳ 会转</b>，转完<b>变绿</b>就是好了（失败变红，点一下重试）' +
    '<br>· 模型没认出来的字段<b>保留原值</b>，不会清空；图片列表也不动（上传的图不进相册）' +
    '<br>· 不想找文件？<b>直接 Ctrl+V 把图粘进来</b>（截图、微信/QQ 里复制来的都行）';
}

function medReflowPrevHTML() {
  if (medReflow.dataUrl) return '<img class="rpimg" src="' + esc(medReflow.dataUrl) + '" alt="上传的图片">';
  return '<div class="rpempty">还没有选图 —— 点上面「选择文件」，或者<b>直接按 Ctrl+V 粘贴</b>一张图（截图也行）</div>';
}

/* 弹窗只剩：说明 + 选图/粘贴 + 预览 + 两个按钮（不再有勾选那一屏） */
function renderMedReflow() {
  const title = $('#rpTitle');
  if (title) title.textContent = '重新预标 · ' + (medReflow.name || '');
  const note = $('#rpNote');
  if (note) note.innerHTML = medReflowNoteHTML();
  const fname = $('#rpFileName');
  if (fname) fname.textContent = medReflow.file || '';
  const prev = $('#rpPrev');
  if (prev) prev.innerHTML = medReflowPrevHTML();
  const foot = $('#rpFoot');
  if (foot) foot.textContent = medReflow.dataUrl ? '点「开始预标」→ 关掉弹窗、结果直接覆盖这条药' : '先选一张图（或者 Ctrl+V 粘贴）';
  const run = $('#rpRun');
  if (run) { run.disabled = !!medReflow.busy || !medReflow.dataUrl; run.textContent = medReflow.busy ? '识别中…' : '开始预标'; }
}

function toggleMedJson() {
  const body = $('#annBody');
  let pre = body.querySelector('#annJsonView');
  if (pre) { pre.remove(); return; }
  pre = document.createElement('pre');
  pre.id = 'annJsonView';
  pre.style.cssText = 'background:#1f2329;color:#d7dbe2;font-size:11px;line-height:1.5;border-radius:8px;padding:10px;overflow:auto;max-height:260px;margin:10px 0 0;white-space:pre-wrap;word-break:break-all';
  pre.textContent = JSON.stringify({ folder: basename(state.ann.dir || ''), medicines: collectMedicines() }, null, 2);
  body.appendChild(pre);
}

/* ---- 关联药品（图片粒度）：站在 B 图上，挑一张 A 图，勾 A 里的药 ----
 * 勾上 = 把 B 图也挂到那种药上（那种药的图片里会多出 B）。
 * B 自己的标注照旧 —— 所以 B 可以同时是药品1/2 的附图、又是药品3 的主图。
 */
const MEDLINK_NONE = '<div class="empty" style="padding:16px 0;font-size:12px">这个文件夹里只有这一张图，没有别的图可以挑药品</div>';

/* opts.src：一进来就把源图停在这张图上（药名旁「可关联」点进来的情况）
 * opts.md ：进来就把这种药打上钩（= 自动关联这种药） */
async function openMedLink(opts) {
  opts = opts || {};
  const dir = state.ann.dir;
  const here = (state.ann.mode === 'file' && state.ann.key) || '';
  if (!dir || !here) { setStatus('先在中间选一张图片，再点「关联药品」', 'err'); return; }
  const files = await folderFileList(dir);
  const imgs = files.filter(f => IMG_EXT.includes(extOf(f.name || f.path))).map(f => f.name || basename(f.path));
  medLink.dir = dir;
  medLink.here = here;
  // 从哪条「可关联 ›」点进来的（弹窗里的「放弃关联」就只放掉这一条）
  medLink.recogKey = String((opts && opts.key) || '');
  medLink.srcs = imgs.filter(n => n !== here);
  // 默认挑哪张：B 前面那张（一般是同一盒药的另一面）→ 否则第一张
  const bi = imgs.indexOf(here);
  medLink.src = medLink.srcs.length
    ? (bi > 0 ? (imgs.slice(0, bi).reverse()[0] || medLink.srcs[0]) : medLink.srcs[0])
    : '';
  // 「可关联」点进来：直接停在早就标过这种药的那张图
  if (opts.src && medLink.srcs.includes(opts.src)) medLink.src = opts.src;
  // B 现在挂在哪些药上（这就是"默认勾选"的来源；新图一棵都没有 → 全都不打钩）
  medLink.links = new Set();
  state.med.medicines.forEach((m, i) => {
    if (!m || m.__ph) return;
    if (medNamesOf(m).includes(here)) medLink.links.add(i);
  });
  // 「可关联」点进来：这种药自动打钩（就算还没挂上也勾上）
  if (Number.isInteger(opts.md) && state.med.medicines[opts.md] && !state.med.medicines[opts.md].__ph) medLink.links.add(opts.md);
  medLink.orig = new Set(medLink.links);
  const mask = $('#medMask');
  if (mask) mask.classList.remove('hidden');
  renderMedLink();
}

/* 这张图里有哪几种药（真填了的，占位卡不算） */
function medLinkMedsIn(img) {
  const out = [];
  if (!img) return out;
  state.med.medicines.forEach((m, i) => { if (m && !m.__ph && medNamesOf(m).includes(img)) out.push(i); });
  return out;
}

/* 弹窗列表：《A 图里的药》∪《已经挂在 B 上的药》
 * 后面这部分一定要在，否则想把 B 从某种药上摘下来时，在 A 图里找不到那条药就没法取消了 */
function medLinkList() {
  const inSrc = new Set(medLinkMedsIn(medLink.src));
  const out = [];
  state.med.medicines.forEach((m, i) => {
    if (!m || m.__ph) return;
    if (inSrc.has(i) || medLink.links.has(i)) out.push(i);
  });
  return out;
}

/* 勾选后这种药一共几张图 */
function medLinkCountAfter(i) {
  const m = state.med.medicines[i];
  if (!m) return 0;
  const own = medNamesOf(m);
  const has = own.includes(medLink.here);
  const want = medLink.links.has(i);
  return own.length + (want && !has ? 1 : (!want && has ? -1 : 0));
}

function medLinkWhoText(i) {
  const m = state.med.medicines[i];
  if (!m) return '';
  const own = medNamesOf(m);
  if (own[0] === medLink.here) return '这张图就是它的主图';
  const after = medLinkCountAfter(i);
  return '共 ' + own.length + ' → ' + after + ' 张图';
}

function renderMedLink() {
  const mask = $('#medMask');
  if (!mask) return;
  $('#mdTitle').textContent = '关联药品';
  syncMedLinkAbandon();      // 有「可关联」提示待确认才亮出「放弃关联」
  const bar = $('#mdImgBar');
  const list = $('#mdList');
  const note = $('#mdNote');
  if (!medLink.srcs.length) {
    if (bar) bar.innerHTML = '';
    if (note) note.innerHTML = '这个文件夹里只有 <b>' + esc(medLink.here) + '</b> 这一张图，没有别的图可以挑药品。';
    if (list) list.innerHTML = MEDLINK_NONE;
    renderMedLinkFoot();
    return;
  }
  if (bar) {
    bar.innerHTML = medLink.srcs.map(n =>
      '<button type="button" class="imgchip' + (n === medLink.src ? ' on' : '') + '" data-mdimg="' + esc(n) + '" title="' + esc(n) + '">' +
      '<b>' + medLinkMedsIn(n).length + '</b>' + esc(n) + '</button>').join('');
    bar.querySelectorAll('[data-mdimg]').forEach(b => {
      b.onclick = () => { medLink.src = b.dataset.mdimg; renderMedLink(); };
    });
  }
  if (note) {
    note.innerHTML = '要把 <b>' + esc(medLink.here) + '</b> 挂到哪种药上？先选一张图（图下面那个数字是它标了几种药），再勾药品。' +
      '<br>勾上 = 那种药的图片里会多出 <b>' + esc(medLink.here) + '</b>；这张图自己的标注不受影响。';
  }
  if (list) {
    list.innerHTML = '';
    const idxs = medLinkList();
    idxs.forEach(i => {
      const m = state.med.medicines[i];
      const own = medNamesOf(m);
      const on = medLink.links.has(i);
      const locked = own[0] === medLink.here;   // 这张图就是它的主图 → 不能摘
      const el = document.createElement('label');
      el.className = 'lkitem' + (locked ? ' dis' : '');
      el.innerHTML = '<input type="checkbox" data-mdmi="' + i + '"' + (on ? ' checked' : '') + (locked ? ' disabled' : '') + '>' +
        '<span class="nm">' + esc(medTitle(m)) + '</span>' +
        '<span class="who' + (locked ? ' pin' : '') + '">' + medLinkWhoText(i) + '</span>';
      list.appendChild(el);
      const cb = el.querySelector('input');
      if (cb && !locked) {
        cb.addEventListener('change', () => {
          if (cb.checked) medLink.links.add(i); else medLink.links.delete(i);
          const who = el.querySelector('.who');
          if (who) who.textContent = medLinkWhoText(i);
          renderMedLinkFoot();
        });
      }
    });
    if (!idxs.length) {
      list.innerHTML = '<div class="empty" style="padding:16px 0;font-size:12px">「' + esc(medLink.src) +
        '」这张图还没标过药；先在图片上把它的药标好，再回来关联</div>';
    }
  }
  renderMedLinkFoot();
}

function renderMedLinkFoot() {
  const foot = $('#mdFoot');
  if (!foot) return;
  if (!medLink.srcs.length) { foot.textContent = ''; return; }
  const inSrc = medLinkMedsIn(medLink.src).length;
  const picked = medLink.links.size;
  foot.textContent = '「' + medLink.src + '」里有 ' + inSrc + ' 种药 · 勾了 ' + picked +
    ' 种 → 保存后「' + medLink.here + '」会挂到这 ' + picked + ' 种药上';
}

function closeMedLink() {
  const m = $('#medMask');
  if (m) m.classList.add('hidden');
  medLink.recogKey = '';
}

/* 保存：勾上的药 → 把 B 加进它的图片列表；取消的 → 把 B 摘掉 */
function saveMedLink() {
  const dir = medLink.dir || state.ann.dir;
  const here = medLink.here;
  if (!dir || !here) { closeMedLink(); return; }
  const meds = state.med.medicines;

  // 摘掉 B 之后一条图都不剩的药 → 拦下来，不能让标注悄悄消失
  const willEmpty = [];
  meds.forEach((m, i) => {
    if (!m || m.__ph) return;
    const own = medNamesOf(m);
    if (!own.includes(here) || medLink.links.has(i)) return;
    if (own.length <= 1) willEmpty.push(medTitle(m));
  });
  if (willEmpty.length) {
    setStatus('「' + willEmpty[0] + '」只有「' + here + '」这一张图，摘掉它这条药就空了。' +
      '真想删这种药，请点药卡右上角的 ✕。', 'err');
    return;
  }

  let added = 0, removed = 0;
  const addedKeys = [];
  meds.forEach((m, i) => {
    if (!m || m.__ph) return;
    const own = medNamesOf(m);
    const has = own.includes(here);
    const want = medLink.links.has(i);
    if (want && !has) { m['文件名称'] = own.concat([here]); addedKeys.push(medNameKey(m['药名'])); added++; }
    else if (!want && has) {
      // 取消勾选 = 解除关联：本图补的字段跟着作废，主图/别的图的字段不动（和 ✕ 一个规矩）
      if (unlinkMedImage(m, here) >= 0) removed++;
    }
  });
  // 预标识别到、等你确认的那些字段 → 挂上的这一刻才补进这条药的空字段（来源记这张图）
  const rec = state.med.recog;
  let fromPrelabel = 0;
  if (rec && rec.img === here) {
    addedKeys.forEach(key => {
      const it = rec.byKey && rec.byKey[key];
      if (!it) return;
      const m = meds.find(x => x && !x.__ph && medNameKey(x['药名']) === key && medNamesOf(x).includes(here));
      if (!m) return;
      MED_FIELDS.forEach(k => {
        if (String(m[k] == null ? '' : m[k]).trim()) return;
        const v = String(it.fields[k] == null ? '' : it.fields[k]).trim();
        if (!v) return;
        m[k] = v; fromPrelabel++;
        setMedSource(m, k, here);
      });
    });
  }
  closeMedLink();
  if (!added && !removed) { setStatus('跟现在一样，没有改动', 'ok'); return; }

  const bits = [];
  if (added) bits.push('挂到 ' + added + ' 种药上');
  if (removed) bits.push('从 ' + removed + ' 种药里摘掉');
  if (fromPrelabel) bits.push('并用识别到的 ' + fromPrelabel + ' 个字段补齐空项');
  markMedDirty();
  renderAnnPane();
  setStatus('已把「' + here + '」' + bits.join('、') + '，正在保存…', 'ok');
  (async () => { await saveMed(); })();
}

/* ---------- 按药名给图片改名（多个药名用「+」连接） ---------- */

/* 这张图里所有药名，按标注顺序去重 */
function medNamesForImage(list, imgName) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach(m => {
    if (!medNamesOf(m).includes(imgName)) return;
    const n = medNameOf(m);
    if (n && !out.includes(n)) out.push(n);
  });
  return out;
}

/* 改名成功后把本地状态跟着改过来：路径、左侧树、当前图片、两份标注的内存副本 */
function applyRenameState(dir, from, to) {
  const oldPath = joinPath(dir, from);
  const newPath = joinPath(dir, to);
  state.renameMap.set(oldPath, newPath);

  // 文件缓存（中间卡片和上一张/下一张都靠它）
  const files = state.folderFiles.get(dir);
  if (Array.isArray(files)) files.forEach(it => { if (it.path === oldPath) { it.path = newPath; it.name = to; } });

  // 左侧树：节点 key / 行上的路径 / 显示的名字
  const rec = state.nodeMap.get(oldPath);
  if (rec && rec.item && rec.item.type === 'file') {
    rec.item.path = newPath; rec.item.name = to;
    state.nodeMap.delete(oldPath);
    state.nodeMap.set(newPath, rec);
    if (rec.row) {
      rec.row.dataset.path = newPath;
      rec.row.title = newPath;
      const nm = rec.row.querySelector('.name');
      if (nm) nm.textContent = to;
    }
  }

  // 当前正在看的就是这张图 → 换个路径（放大/平移不动，不重画）
  if (state.current && state.current.type === 'file' && state.current.path === oldPath) {
    state.current.path = newPath;
    state.current.name = to;
    const t = $('#viewTitle');
    if (t) t.textContent = to;
  }

  if (state.ann.dir === dir) {
    if (state.ann.key === from) state.ann.key = to;
    const am = annMarked.get(dir);
    if (am && am.has(from)) { am.delete(from); am.add(to); }
    const mm = medMarked.get(dir);
    if (mm && mm.has(from)) { mm.delete(from); mm.add(to); }

    // 药盒的内存副本
    (state.med.medicines || []).forEach(m => {
      if (Array.isArray(m['文件名称'])) m['文件名称'] = m['文件名称'].map(n => (n === from ? to : n));
      const src = medSourceMap(m);
      if (src) Object.keys(src).forEach(k => { if (src[k] === from) src[k] = to; });
    });

    // 报告的内存副本：记录键 + 文件名称 + 包含图片
    const recs = state.ann.records || {};
    if (recs[from]) { recs[to] = recs[from]; delete recs[from]; }
    Object.keys(recs).forEach(k => {
      const r = recs[k];
      if (!r || typeof r !== 'object') return;
      ['文件名称', '包含图片'].forEach(f => {
        if (Array.isArray(r[f])) r[f] = r[f].map(n => (n === from ? to : n));
      });
    });
    // 多页报告的页序表：键 + 主图指到这张图的
    const pgs = state.ann.pages || {};
    if (pgs[from]) { pgs[to] = pgs[from]; delete pgs[from]; }
    Object.keys(pgs).forEach(k => { if (pgs[k] && pgs[k].anchor === from) pgs[k].anchor = to; });
  }

  // 上一张/下一张：改名只在原地换名字，不重排（不然按 ← → 会跳到别的地方去）
  if (Array.isArray(state.sib) && state.sib.length) {
    state.sib.forEach(x => { if (x.path === oldPath) { x.path = newPath; x.name = to; } });
    if (state.current) state.sibIdx = state.sib.findIndex(x => x.path === state.current.path);
  }
  // 左侧树的显示顺序也跟着原地换名字（下次展开/刷新还停在这一行）
  treeOrderRename(dir, 'files', from, to);
}

/* 真正去改磁盘上的文件名；只给图片改，药名一个都没有就不动 */
async function renameMedImage(dir, from, list) {
  if (!dir || !from) return null;
  if (!IMG_EXT.includes(extOf(from))) return null;
  const names = medNamesForImage(list, from);
  if (!names.length) return null;

  let res = null;
  try { res = await postJSON('/api/med/rename', { dir, from, names }); }
  catch (e) { setStatus('按药名改名失败：' + e.message, 'err'); return null; }

  if (!res || !res.ok || !res.changed) {
    if (res && res.error) setStatus('按药名改名失败：' + res.error, 'err');
    return res;
  }

  const to = res.to;
  const wasHere = state.ann.dir === dir && state.ann.key === from;
  applyRenameState(dir, from, to);
  refreshTreeBadges(dir);
  scheduleUnmarkedFilter();
  // 只有面板还停在这张图、而且没有正在输入的内容，才整体重画（免得打断别的输入）
  if (state.tab === 'med' && wasHere && !state.med.dirty) renderAnnPane();
  setStatus('已按药名把「' + from + '」改名为「' + to + '」', 'ok');
  return res;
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
    const ph = { '日期': '如：2026-08-31', '医院': '如：第一人民医院', '科室': '如：内科' }[k] || '';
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
  // 目录栏右边的缝：按住左右拖 = 调宽度，双击复位
  try { initTreeSplit(); } catch (e) { /* 没有分隔条（老布局）就算了 */ }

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

  // 药盒：这张图里有哪几种药
  $('#mdClose').onclick = closeMedLink;
  $('#medMask').addEventListener('click', (e) => { if (e.target.id === 'medMask') closeMedLink(); });
  $('#mdOk').onclick = saveMedLink;
  // 「放弃关联」：提示别再来了（药不动；想挂时还能手动点「🔗 关联药品」）
  const mdAb = $('#mdAbandon');
  if (mdAb) mdAb.onclick = () => abandonMedLink();

  // 药盒：单味药「重新预标」（上传一张图，只重标这一种药）
  $('#rpClose').onclick = closeMedReflow;
  $('#rpMask').addEventListener('click', (e) => { if (e.target.id === 'rpMask') closeMedReflow(); });
  $('#rpRun').onclick = () => { runMedReflow(); };
  $('#rpFile').addEventListener('change', (e) => {
    const f = e.target && e.target.files && e.target.files[0];
    reflowPickFile(f || null);
  });
  // 弹窗开着时，Ctrl+V 的图直接当作上传的图（截图最常用）
  document.addEventListener('paste', (e) => { reflowPasteFrom(e); });

  // 标注类型切换：报告 / 药盒
  document.querySelectorAll('#annTabs .ann-tab').forEach(b => {
    b.onclick = () => switchTab(b.dataset.tab);
  });
  applyTabUI();

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const m = $('#linkMask');
      if (m && !m.classList.contains('hidden')) { closeLinkModal(); e.stopPropagation(); return; }
      const mm = $('#medMask');
      if (mm && !mm.classList.contains('hidden')) { closeMedLink(); e.stopPropagation(); return; }
      const rm = $('#rpMask');
      if (rm && !rm.classList.contains('hidden')) { closeMedReflow(); e.stopPropagation(); }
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
    if (state.ann.mode === 'group' && state.ann.isLeaf) { if (!state.ann.dirty) renderAnnPane(); }
    else if (state.ann.mode === 'file' && state.ann.key && !state.ann.dirty) renderAnnPane();
  }).catch(() => {});
}

init();
