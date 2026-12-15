'use strict';
/**
 * 生成 GitHub Pages 用的网页版（web/）
 * ------------------------------------------------------------------
 * 网页版 = 同一套前端 + 浏览器文件系统适配层（wk-fs.js / wk-boot.js）。
 * app.js 的业务逻辑一行不改，只做下面 10 处「文件地址 → blob URL / ArrayBuffer」
 * 的机械替换（网页拿不到真实文件路径，必须由适配层现读）。
 *
 * 用法：node tools/build-web.js
 * 每个替换都要求「恰好命中 1 次」，app.js 一旦改动导致对不上，脚本会直接报错，
 * 不会悄悄产出一个坏版本。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const OUT = path.join(ROOT, 'web');

const INFO_GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function read(p) { return fs.readFileSync(p, 'utf8'); }
function copy(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.writeFileSync(dst, fs.readFileSync(src));
}

/* ---------------- app.js 的机械替换表 ---------------- */
const PATCHES = [
  {
    name: '文件夹卡片缩略图',
    from: 'src="\' + fileUrl(f.path) + \'" alt="">',
    to: 'data-wkimg="\' + esc(f.path) + \'" src="' + INFO_GIF + '" alt="">',
  },
  {
    name: '大图查看',
    from: '\'<img id="imgEl" src="\' + fileUrl(meta.path) + \'" draggable="false" alt="\' + esc(meta.name) + \'">\'',
    to: '\'<img id="imgEl" data-wkimg="\' + esc(meta.path) + \'" src="' + INFO_GIF + '" draggable="false" alt="\' + esc(meta.name) + \'">\'',
  },
  {
    name: 'PDF 解析（pdf.js 的 worker 不会走页面 fetch，先取 ArrayBuffer）',
    from: 'pdfjsLib.getDocument({ url: fileUrl(meta.path) }).promise',
    to: 'fetch(fileUrl(meta.path)).then(function (r) { return r.arrayBuffer(); }).then(function (buf) { return pdfjsLib.getDocument({ data: buf }).promise; })',
  },
  {
    name: 'PDF 兜底 iframe',
    from: 'src="\' + fileUrl(meta.path) + \'#toolbar=0&page=1"></iframe>',
    to: 'data-wkfile="\' + esc(meta.path) + \'" src="about:blank"></iframe>',
  },
  {
    name: 'PDF 兜底：新窗口打开',
    from: '\'<a class="mini" href="\' + fileUrl(meta.path) + \'" target="_blank" style="text-decoration:none;line-height:22px;display:inline-block">新窗口打开</a>\'',
    to: '\'<a class="mini" data-wkfile="\' + esc(meta.path) + \'" href="#" target="_blank" style="text-decoration:none;line-height:22px;display:inline-block">新窗口打开</a>\'',
  },
  {
    name: 'PDF 解析失败提示里的链接',
    from: '\'<br><a href="\' + fileUrl(meta.path) + \'" target="_blank">用浏览器打开这个 PDF</a></div>\'',
    to: '\'<br><a data-wkfile="\' + esc(meta.path) + \'" href="#" target="_blank">用浏览器打开这个 PDF</a></div>\'',
  },
  {
    name: '文本：新窗口打开',
    from: '\'<span>\' + fmtSize(meta.size) + \'</span><a class="mini" href="\' + fileUrl(meta.path) + \'" target="_blank" style="text-decoration:none">新窗口打开</a>\'',
    to: '\'<span>\' + fmtSize(meta.size) + \'</span><a class="mini" data-wkfile="\' + esc(meta.path) + \'" href="#" target="_blank" style="text-decoration:none">新窗口打开</a>\'',
  },
  {
    name: '视频',
    from: '\'<video src="\' + src + \'" controls autoplay style="max-width:100%;max-height:100%"></video>\'',
    to: '\'<video data-wkfile="\' + esc(meta.path) + \'" controls autoplay style="max-width:100%;max-height:100%"></video>\'',
  },
  {
    name: '音频',
    from: '\'<audio src="\' + src + \'" controls autoplay style="width:60%"></audio>\'',
    to: '\'<audio data-wkfile="\' + esc(meta.path) + \'" controls autoplay style="width:60%"></audio>\'',
  },
  {
    name: '其他类型：下载 / 新窗口打开',
    from: '\'<a class="btn" style="display:inline-block;line-height:32px;text-decoration:none" href="\' + fileUrl(meta.path) + \'" target="_blank">下载 / 新窗口打开</a></div>\'',
    to: '\'<a class="btn" style="display:inline-block;line-height:32px;text-decoration:none" data-wkfile="\' + esc(meta.path) + \'" href="#" target="_blank">下载 / 新窗口打开</a></div>\'',
  },
];

function patchApp(js) {
  let out = js;
  const report = [];
  PATCHES.forEach(function (p) {
    const n = out.split(p.from).length - 1;
    if (n !== 1) throw new Error('app.js 替换失败：' + p.name + '（命中 ' + n + ' 次，预期 1 次）\n未找到：' + p.from.slice(0, 90) + '…');
    out = out.replace(p.from, p.to);
    report.push(p.name);
  });
  return { js: out, report: report };
}

function buildIndex(html) {
  function must(cond, msg) { if (!cond) throw new Error('index.html 注入失败：' + msg); }
  function count(s) { return out.split(s).length - 1; }
  let out = html;

  if (count('<link rel="stylesheet" href="style.css">') !== 1) throw new Error('找不到 style.css 引用');
  out = out.replace('<link rel="stylesheet" href="style.css">',
    '<link rel="stylesheet" href="style.css">\n<link rel="stylesheet" href="wk-web.css">');

  if (count('<title>本地目录标注工具</title>') !== 1) throw new Error('找不到 title');
  out = out.replace('<title>本地目录标注工具</title>', '<title>目录标注工具 · 网页版</title>');

  must(out.indexOf('<meta name="viewport"') > -1, '找不到 viewport');

  if (count('<script src="app.js"></script>') !== 1) throw new Error('找不到 app.js 引用');
  out = out.replace('<script src="app.js"></script>',
    '<!-- 网页版：浏览器文件系统适配 + 界面桥接（本地版没有这两个文件） -->\n' +
    '<script src="wk-fs.js"></script>\n' +
    '<script>\n' +
    '/* 网页版每次都要重新选文件夹（浏览器句柄不会跨刷新保留），清掉\'上次目录\'避免它自动去开一个打不开的路径 */\n' +
    'try{\n' +
    '  (function(){\n' +
    '    var _si = Storage.prototype.setItem;\n' +
    '    Storage.prototype.setItem = function(k, v){ if(k === \'lastDir\') return; return _si.call(this, k, v); };\n' +
    '    localStorage.removeItem(\'lastDir\');\n' +
    '  })();\n' +
    '}catch(e){}\n' +
    '</script>\n' +
    '<script src="app.js"></script>\n' +
    '<script src="wk-boot.js"></script>');
  return out;
}

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const app = patchApp(read(path.join(PUB, 'app.js')));
  fs.writeFileSync(path.join(OUT, 'app.js'), app.js);
  console.log('✔ web/app.js（' + app.report.length + ' 处替换）');
  app.report.forEach(function (n) { console.log('   · ' + n); });

  copy(path.join(PUB, 'style.css'), path.join(OUT, 'style.css'));
  ['pdf.min.js', 'pdf.worker.min.js'].forEach(function (f) {
    copy(path.join(PUB, 'vendor', f), path.join(OUT, 'vendor', f));
  });
  fs.writeFileSync(path.join(OUT, 'index.html'), buildIndex(read(path.join(PUB, 'index.html'))));
  fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
  ['wk-fs.js', 'wk-boot.js', 'wk-web.css'].forEach(function (f) {
    if (!fs.existsSync(path.join(OUT, f))) throw new Error('缺少网页版文件：web/' + f);
  });

  console.log('✔ web/index.html · web/style.css · web/vendor/*');
  console.log('  网页版目录：' + OUT);
}

main();
