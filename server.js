'use strict';
/**
 * 自动重启守护
 * - 双击 start.bat 启动本文件，它负责跑 server-core.js
 * - 等服务真正监听上端口之后再打开浏览器，避免先看到「连接不上」
 * - 只要 server-core.js（或本文件）被改动并保存，1 秒内自动重启服务
 * - 所以你以后改完后端，不用手动重启，页面刷新一下就生效
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');

const CORE = path.join(__dirname, 'server-core.js');
const SELF = __filename;
const PORT = Number(process.env.PORT || 7788);
const URL_APP = 'http://127.0.0.1:' + PORT + '/';

let child = null;
let startedAt = 0;
let restarting = false;
let timer = null;
let browserOpened = false;   // 一次启动只开一次浏览器
let probing = false;         // 正在探测端口，别重复开探测

/* ---- 端口通了再开浏览器：双击 start.bat 后直接是页面，不会再先闪一屏 ERR_CONNECTION_REFUSED ---- */
function openBrowser() {
  if (browserOpened) return;
  browserOpened = true;
  if (process.env.NO_OPEN_BROWSER === '1') {    // 自测用：只探测不开窗口
    console.log('  ✔ 服务已就绪（NO_OPEN_BROWSER=1，不打开浏览器）：' + URL_APP + '\n');
    return;
  }
  console.log('  ✔ 服务已就绪，正在打开浏览器：' + URL_APP + '\n');
  try {
    // 走 cmd 的 start，双击 bat 时浏览器会正常弹到前台
    const p = spawn('cmd', ['/c', 'start', '', URL_APP], { detached: true, stdio: 'ignore', windowsHide: true });
    p.on('error', () => {});
    p.unref();
  } catch (e) {
    console.log('  浏览器没起来，请手动访问：' + URL_APP);
  }
}

function probeOnce(done) {
  const req = http.get(URL_APP, { timeout: 1200, agent: false }, (res) => {
    res.resume();
    done(true);
  });
  req.on('error', () => done(false));
  req.on('timeout', () => { req.destroy(); done(false); });
}

function waitForServer(deadline) {
  if (probing || browserOpened) return;
  probing = true;
  const tick = () => {
    if (browserOpened) { probing = false; return; }
    if (Date.now() > deadline) {
      probing = false;
      console.log('  ⚠️  等不到服务就绪，请手动访问：' + URL_APP + '\n');
      return;
    }
    probeOnce((ok) => {
      if (ok) { probing = false; openBrowser(); return; }
      setTimeout(tick, 150);          // 每 150ms 试一次
    });
  };
  tick();
}


function start() {
  startedAt = Date.now();
  child = spawn(process.execPath, [CORE], { cwd: __dirname, stdio: 'inherit', env: process.env });
  waitForServer(Date.now() + 20000);          // 最多等 20 秒，通了就开浏览器
  child.on('exit', (code) => {
    if (restarting) return;
    const lived = Date.now() - startedAt;
    if (lived > 3000) {
      console.log('\n  ⚠️  服务意外退出（code=' + code + '），1 秒后自动重启…\n');
      setTimeout(() => { if (!restarting) start(); }, 1000);
    } else {
      console.log('\n  ⚠️  启动失败（code=' + code + '），改好文件保存后会自动重试；按 Ctrl+C 退出\n');
    }
  });
}

function restart(reason) {
  if (restarting) return;
  restarting = true;
  clearTimeout(timer);
  console.log('\n  ↻ 检测到' + reason + '，正在自动重启…');
  try { if (child && !child.killed) child.kill(); } catch (e) {}
  timer = setTimeout(() => {
    restarting = false;
    start();
    console.log('  ✔ 服务已重启，刷新页面即可看到最新效果\n');
  }, 800);
}

start();

// 监听后端文件，防抖 300ms，避免编辑器保存多份临时文件时重启多次
let lastFire = 0;
function watchFile(f, label) {
  try {
    fs.watch(f, () => {
      const now = Date.now();
      if (now - lastFire < 400) return;
      lastFire = now;
      restart(label);
    });
  } catch (e) {
    console.log('  监听 ' + f + ' 失败：' + e.message);
  }
}
watchFile(CORE, '后端代码改动');
watchFile(SELF, '守护脚本改动');

process.on('SIGINT', () => {
  console.log('\n  正在退出…');
  try { if (child && !child.killed) child.kill(); } catch (e) {}
  process.exit(0);
});
process.on('exit', () => { try { if (child && !child.killed) child.kill(); } catch (e) {} });
