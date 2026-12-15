'use strict';
/* =========================================================================
 * 网页版界面桥接层（在 app.js 之后加载）
 * -------------------------------------------------------------------------
 * 1) 把「选择目录…」换成浏览器的文件夹选择器（File System Access API）
 * 2) 把 <img>/<video>/<iframe>/<a> 里指向 /file?path= 的地址换成 blob URL
 *    —— 真实文件只在你自己机器上，网页拿不到服务器
 * 3) 顶部加一条说明条，讲清在线版的限制
 * ========================================================================= */
(function () {
  const WK = window.WK;
  if (!WK) return;

  const INFO_GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  function setStatus(msg, kind) {
    const el = document.getElementById('status');
    if (!el) return;
    el.textContent = msg;
    el.className = 'status' + (kind === 'err' ? ' err' : kind === 'ok' ? ' ok' : '');
  }

  /* ---------- 选目录 ---------- */
  let picking = false;
  async function pick() {
    if (picking) return;
    picking = true;
    try {
      setStatus('正在打开文件夹选择器…');
      const root = await WK.pickDirectory();
      const inp = document.getElementById('dirInput');
      if (inp) inp.value = root;
      setStatus('已选择文件夹：' + root + '（读取中…）');
      await window.openRoot(root);
    } catch (e) {
      if (e && (e.name === 'AbortError' || e.name === 'NotAllowedError' && /denied/i.test(e.message))) {
        setStatus('没有选择文件夹', 'err');
      } else {
        setStatus('选择目录失败：' + ((e && e.message) || e), 'err');
      }
    } finally {
      picking = false;
    }
  }

  /* ---------- <img> 等元素：/file?path= → blob URL ---------- */
  function fixOne(el) {
    if (!el || el.dataset.wkDone) return;
    el.dataset.wkDone = '1';
    const p = el.dataset.wkimg || el.dataset.wkfile;
    if (!p) return;
    WK.fileUrlFor(p).then(function (u) {
      const tag = el.tagName;
      if (tag === 'A') el.href = u;
      else el.src = u;
    }).catch(function () {
      const tag = el.tagName;
      if (tag === 'IMG') el.src = INFO_GIF;
      if (tag === 'A') el.removeAttribute('href');
      if (tag === 'IFRAME') el.removeAttribute('src');
    });
  }
  function hydrate(node) {
    const scope = node && node.querySelectorAll ? node : document;
    if (scope.matches && scope.matches('[data-wkimg],[data-wkfile]')) fixOne(scope);
    scope.querySelectorAll('[data-wkimg],[data-wkfile]').forEach(fixOne);
  }
  try {
    new MutationObserver(function (list) {
      list.forEach(function (m) {
        m.addedNodes.forEach(function (n) {
          if (n && n.nodeType === 1) hydrate(n);
        });
      });
    }).observe(document.documentElement, { childList: true, subtree: true });
    hydrate(document);
  } catch (e) { /* 老浏览器没有 MutationObserver 也不致命 */ }

  /* ---------- 顶部控件改造 ---------- */
  const inp = document.getElementById('dirInput');
  if (inp) {
    inp.readOnly = true;
    inp.placeholder = '点右边「选择目录…」挑一个本地文件夹';
    inp.title = '网页版用浏览器选择器选文件夹，不需要手输磁盘路径';
  }
  const btnOpen = document.getElementById('btnOpen');
  if (btnOpen) btnOpen.style.display = 'none';            // 手输路径在网页版没有意义
  const btnPick = document.getElementById('btnPick');
  if (btnPick) {
    btnPick.classList.add('primary');
    btnPick.textContent = '选择目录…';
  }

  /* ---------- 说明条 ---------- */
  const bar = document.createElement('div');
  bar.id = 'wkWebBar';
  bar.innerHTML =
    '<span class="wkb-tag">网页版</span>' +
    '<span class="wkb-txt">文件只在你自己的电脑里读写，不上传任何服务器；标注 json 直接写回所选文件夹。建议 Chrome / Edge 桌面版（首次要点「允许读写」）。</span>' +
    '<a class="wkb-link" href="https://github.com/Summer-nxl" target="_blank" rel="noopener">想要模型预标 / 老浏览器 → 用本地版（README 里 start.bat）</a>' +
    '<button type="button" class="wkb-x" title="收起这条说明">✕</button>';
  const topbar = document.getElementById('topbar');
  if (topbar && topbar.parentNode) topbar.parentNode.insertBefore(bar, topbar);
  bar.querySelector('.wkb-x').onclick = function () { bar.style.display = 'none'; };

  /* init() 已经跑过 restoreLastDir（localStorage 里那条被预先清掉了），这里兜个底 */
  setStatus('未打开目录 · 点「选择目录…」选一个本地文件夹');
})();
