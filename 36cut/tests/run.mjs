#!/usr/bin/env node
// 36컷 현상소 화면 시험. 시험 틀 없이 Node와 Playwright만 쓴다.
//   node tests/run.mjs                 모든 시험을 돌리고 PASS/FAIL을 찍는다. 하나라도 실패하면 종료 코드 1
//                                      맨 처음에 색 엔진 시험(tests/engine.test.mjs, 브라우저 없이 Node만)을 함께 돌려 그 결과도 센다
//   FILM36_ONLY='engine|library' node tests/run.mjs   이름이 맞는 묶음만 돌린다
//   FILM36_SHOTS=폴더 node tests/run.mjs   화면 사진을 그 폴더에 남긴다(기본값은 작업용 임시 폴더의 ui/shots)
// 헤드리스 크로미움에 가짜 카메라와 SwiftShader WebGL2를 붙여 www/index.html을 연다.
// 앱 안의 함수는 밖에서 부를 수 없으므로 화면(DOM)과 가짜 안드로이드 브리지로만 확인한다.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
function loadPlaywright() {
  try { return require('playwright'); } catch { /* 전역 설치본을 찾아봄 */ }
  const root = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
  return require(path.join(root, 'playwright'));
}
const { chromium } = loadPlaywright();
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WWW = path.join(ROOT, 'www');
const SHOTS = process.env.FILM36_SHOTS || '/tmp/claude-0/-home-user--/36b12890-5944-53f9-927e-1879bc113a09/scratchpad/ui/shots';
const WORK = process.env.FILM36_WORK || path.join(path.dirname(SHOTS), 'work');   // 가짜 카메라 장면과 녹화한 파일을 두는 곳(저장소 밖)
const ONLY = process.env.FILM36_ONLY ? new RegExp(process.env.FILM36_ONLY) : null;   // 일부 묶음만 돌릴 때: FILM36_ONLY='video|photo'
const want = tag => !ONLY || ONLY.test(tag);
fs.mkdirSync(SHOTS, { recursive: true }); fs.mkdirSync(WORK, { recursive: true });

/* ---------- 가짜 카메라에 보여 줄 장면 ---------- */
// 크로미움의 기본 가짜 카메라는 초록 한 가지 색이라 필름 색이 입혀졌는지 가릴 수 없다.
// ffmpeg로 하늘, 풀밭, 색 조각이 있는 1280×960 장면을 만들어 카메라 영상으로 넣는다(--use-file-for-fake-video-capture).
// 맨 아래의 빨간 조각만 옆으로 움직이고 나머지는 멈춰 있어서, 자리마다 정해진 색으로 구도와 필름 색을 확인할 수 있다
const SCENE = path.join(WORK, 'scene.mjpeg');
const SCENE_W = 1280, SCENE_H = 960;
const PATCH = { house: [260, 660], skin: [580, 620], black: [745, 620], white: [915, 655], grey: [1065, 655], sun: [1005, 195], grass: [1180, 800], sky: [400, 150] };   // 조각 가운데(px)
function makeScene() {
  if (fs.existsSync(SCENE) && fs.statSync(SCENE).size > 100000) return;
  const box = (x, y, w, h, c) => `drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=0x${c}:t=fill`;
  const bg = ['[0:v]' + box(0, 640, 1280, 320, '3d6b35'), box(120, 420, 260, 360, 'b5523a'), box(160, 470, 70, 90, 'f3ead2'), box(520, 560, 120, 120, 'e8b796'),
    box(700, 520, 90, 200, '1c1c1e'), box(860, 600, 110, 110, 'f5f5f0'), box(1010, 600, 110, 110, '808080'), box(930, 120, 150, 150, 'fff2b0')].join(',') + '[bg]';
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `gradients=s=${SCENE_W}x${SCENE_H}:c0=0x27508f:c1=0xf2c98a:x0=0:y0=0:x1=0:y1=${SCENE_H}:d=3:speed=0.00001:r=20`,
    '-f', 'lavfi', '-i', 'color=c=0xd03030:s=60x40:r=20',
    '-filter_complex', `${bg};[bg][1:v]overlay=x='40+mod(n*12\\,1100)':y=880:shortest=1`,
    '-t', '3', '-c:v', 'mjpeg', '-q:v', '3', '-pix_fmt', 'yuvj420p', SCENE]);
}
makeScene();
// 같은 장면을 두 배(2560×1920)로 키운 것. 이 장면으로 띄운 가짜 카메라는 뷰파인더(1920×1440)보다 큰 영상을 낼 수 있어서,
// 영상을 잠깐 가장 크게 바꿔 잡는 길(camGrabBig)을 멈춰 있는 장면으로 시험할 수 있다
const SCENE2X = path.join(WORK, 'scene2x.mjpeg');
function makeScene2x() {
  if (fs.existsSync(SCENE2X) && fs.statSync(SCENE2X).size > 100000) return;
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', SCENE, '-vf', `scale=${SCENE_W * 2}:${SCENE_H * 2}:flags=lanczos`, '-c:v', 'mjpeg', '-q:v', '3', '-pix_fmt', 'yuvj420p', SCENE2X]);
}

/* ---------- 작은 정적 서버 ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8', '.js': 'text/javascript' };
// v1.1 빌드(견줄 기준). 작업 폴더에 풀어 둔 APK의 것을 쓰고, 없으면 저장소 기록에서 꺼낸다(v1.1을 그대로 들여온 커밋)
const V11_HTML = (() => {
  try { return fs.readFileSync(process.env.FILM36_V11 || '/tmp/claude-0/-home-user--/36b12890-5944-53f9-927e-1879bc113a09/scratchpad/apk/assets/www/index.html'); } catch { /* 다음 방법으로 */ }
  try { return execFileSync('git', ['-C', ROOT, 'show', '5fb7a14:36cut/www/index.html'], { maxBuffer: 64 * 1024 * 1024 }); } catch { return null; }
})();
const server = http.createServer((q, r) => {
  let rel = decodeURIComponent(q.url.split('?')[0]);
  if (rel === '/favicon.ico') { r.writeHead(204); r.end(); return; }
  if (rel === '/v11/index.html') { if (V11_HTML) { r.writeHead(200, { 'content-type': TYPES['.html'] }); r.end(V11_HTML); } else { r.writeHead(404); r.end(); } return; }
  if (rel.startsWith('/v11/')) rel = rel.slice(4);   // v1.1도 같은 LUT 파일을 씀
  const p = path.join(WWW, rel.endsWith('/') ? rel + 'index.html' : rel);
  if (!p.startsWith(WWW)) { r.writeHead(403); r.end(); return; }
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' }); r.end(d); } });
});
await new Promise(res => server.listen(0, '127.0.0.1', res));
const URL0 = `http://127.0.0.1:${server.address().port}/index.html`;

/* ---------- 결과 모으기 ---------- */
let failed = 0, passed = 0;
function report(name, ok, detail) {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
}
// 색 엔진 시험은 따로 도는 Node 스크립트: 그 PASS/FAIL 줄을 그대로 옮겨 찍고 개수에 더한다
if (want('engine')) {
  let out = '';
  try { out = execFileSync(process.execPath, [path.join(ROOT, 'tests', 'engine.test.mjs')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }); }
  catch (e) { out = String(e.stdout || ''); if (!/^(PASS|FAIL)  /m.test(out)) out += '\nFAIL  색 엔진 시험이 돌지 못했어요'; }
  for (const line of out.split('\n')) if (/^(PASS|FAIL)  /.test(line)) { if (line.startsWith('PASS')) passed++; else failed++; console.log(line); }
}
async function check(name, fn) {
  try { const d = await fn(); report(name, true, typeof d === 'string' ? d : ''); }
  catch (e) { report(name, false, String(e && e.message || e).split('\n')[0]); }
}
const must = (cond, msg) => { if (!cond) throw new Error(msg); };

/* ---------- 브라우저 ---------- */
const GL_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-video-capture=' + SCENE, ...GL_ARGS] });
// 가짜 안드로이드 브리지: 저장한 파일과 앱에 보낸 신호를 window.__saved, __bars, __keys, __calls 등에 적어 둔다.
// 장치 요청(getUserMedia), 녹화기가 내놓은 조각, 만들어진 Blob 주소도 적어 두어 카메라 엔진이 한 일을 밖에서 확인한다
function fakeBridge([mode, theme, bridge, extra]) {
  try {
    if (!localStorage.getItem('film36.settings')) localStorage.setItem('film36.settings', JSON.stringify({ mode, ...(extra && extra.settings || {}) }));
    if (theme && !localStorage.getItem('film36.theme')) localStorage.setItem('film36.theme', JSON.stringify(theme));
    for (const [k, v] of Object.entries(extra && extra.store || {})) if (!localStorage.getItem('film36.' + k)) localStorage.setItem('film36.' + k, JSON.stringify(v));
  } catch { /* 저장소를 못 쓰면 기본값으로 */ }
  window.__gum = []; window.__streams = []; window.__rec = []; window.__blobs = []; window.__rejections = [];
  window.addEventListener('unhandledrejection', e => window.__rejections.push(String(e.reason && e.reason.message || e.reason)));
  const md = navigator.mediaDevices;
  if (md && md.getUserMedia) {
    const gum = md.getUserMedia.bind(md);
    md.getUserMedia = async c => { window.__gum.push(JSON.parse(JSON.stringify(c))); const s = await gum(c); window.__streams.push(s); return s; };
  }
  if (window.MediaRecorder) {
    const MR = window.MediaRecorder;
    window.MediaRecorder = class extends MR {
      constructor(stream, opt) { super(stream, opt); const log = { opt, mime: this.mimeType, tracks: stream.getTracks().map(t => t.kind), chunks: [] }; window.__rec.push(log); this.addEventListener('dataavailable', e => { if (e.data && e.data.size) log.chunks.push(e.data); }); }
    };
    window.__types = [];
    window.MediaRecorder.isTypeSupported = t => { window.__types.push(t); return MR.isTypeSupported(t); };
  }
  window.__takePhoto = 0;
  if (window.ImageCapture) { const tp = ImageCapture.prototype.takePhoto; ImageCapture.prototype.takePhoto = function (...a) { window.__takePhoto++; return tp.apply(this, a); }; }
  const mk = URL.createObjectURL.bind(URL);
  URL.createObjectURL = o => { if (o instanceof Blob) window.__blobs.push({ type: o.type, size: o.size }); return mk(o); };
  if (!bridge) return;
  const files = {}; let seq = 0;
  window.__saved = []; window.__bars = []; window.__keys = []; window.__calls = []; window.__awake = []; window.__orient = []; window.__failWrite = false;
  window.Film36Android = {
    open(name, mime) { const id = 'f' + (++seq); files[id] = { id, name, mime, parts: [] }; window.__calls.push(['open', id]); return id; },
    write(id, b64) { window.__calls.push(['write', id, b64.length]); if (!files[id] || window.__failWrite) return false; files[id].parts.push(b64); return true; },
    close(id) { window.__calls.push(['close', id]); const f = files[id]; if (!f) return 'no-file'; delete files[id]; window.__saved.push(f); return 'saved'; },
    cancel(id) { window.__calls.push(['cancel', id]); delete files[id]; },
    setBars(color, light) { window.__bars.push([color, light]); },
    setShutterKeys(on) { window.__keys.push(on); },
    keepAwake(on) { window.__awake.push(on); }, lockOrientation(on) { window.__orient.push(on); }
  };
}
// extra: { settings, store }로 처음 저장값을 넣어 둘 수 있고, init으로 앱보다 먼저 돌 스크립트를 더할 수 있다
async function open({ width = 412, height = 915, mode = 'camera', theme = '', dsf = 1, bridge = true, extra = null, init = null, from = browser, permissions = ['camera', 'microphone'], url = URL0 } = {}) {
  const ctx = await from.newContext({ viewport: { width, height }, deviceScaleFactor: dsf, permissions, hasTouch: width < 900 });
  await ctx.addInitScript(fakeBridge, [mode, theme, bridge, extra]);
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  await page.goto(url);
  await page.waitForFunction(() => document.querySelector('.app').dataset.mode && document.querySelectorAll('#strip .film').length > 0);
  return { ctx, page, errors };
}
// 콘솔 오류, 잡지 못한 예외, 처리하지 않은 약속 거절이 하나도 없어야 함
async function clean(page, errors) {
  const rej = await page.evaluate(() => window.__rejections || []);
  must(!errors.length && !rej.length, [...errors, ...rej.map(r => '처리하지 않은 거절: ' + r)].join(' | '));
}

/* ---------- 카메라 화면을 읽는 도구 ---------- */
const camLive = (page, ms = 12000) => page.waitForFunction(() => { const c = document.querySelector('#camHost canvas'); return c && c.width > 2 && document.querySelector('#camMsg').hidden; }, null, { timeout: ms });
// 카메라 캔버스의 지금 그림(film)과 같은 순간의 카메라 영상을 같은 구도로 자른 것(raw)을 32칸 격자의 평균색으로 돌려준다.
// WebGL 캔버스는 화면에 내보낸 뒤에는 픽셀이 비므로, 앱이 장면을 그린 바로 뒤(같은 영상 장면 알림 안)에 읽는다. s는 칸마다 밝기의 표준편차(입자 세기)
const camGrab = (page, zoom = 1) => page.evaluate(zoom => new Promise((res, rej) => {
  const v = document.querySelector('body > video'), c = document.querySelector('#camHost canvas');
  if (!v || !c) { rej(new Error('카메라 그림이 없어요')); return; }
  const timer = setTimeout(() => rej(new Error('카메라 장면이 오지 않아요')), 6000);
  v.requestVideoFrameCallback(() => {
    clearTimeout(timer);
    const w = c.width, h = c.height, sw = v.videoWidth, sh = v.videoHeight, nx = 32, ny = Math.max(1, Math.round(32 * h / w));
    const A = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true }); A.drawImage(c, 0, 0);
    let cw = sw, ch = sh; if (sw / sh > w / h) cw = sh * w / h; else ch = sw * h / w;
    cw /= zoom; ch /= zoom;
    const B = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true }); B.imageSmoothingQuality = 'high';
    B.drawImage(v, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, w, h);
    const stat = ctx => {
      const d = ctx.getImageData(0, 0, w, h).data, m = [], s = [];
      for (let gy = 0; gy < ny; gy++) for (let gx = 0; gx < nx; gx++) {
        const x0 = Math.floor(gx * w / nx), x1 = Math.floor((gx + 1) * w / nx), y0 = Math.floor(gy * h / ny), y1 = Math.floor((gy + 1) * h / ny);
        let r = 0, g = 0, b = 0, l = 0, l2 = 0, n = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4, L = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; r += d[i]; g += d[i + 1]; b += d[i + 2]; l += L; l2 += L * L; n++; }
        m.push(r / n, g / n, b / n); s.push(Math.sqrt(Math.max(0, l2 / n - (l / n) * (l / n))));
      }
      return { m, s };
    };
    // 멈춰 있는 회색 하늘 한 자리의 픽셀 그대로(입자가 장면마다 바뀌는지 볼 때 씀)
    const px = Array.from(A.getImageData(Math.floor(w * 0.3), Math.floor(h * 0.12), 12, 12).data);
    res({ w, h, sw, sh, nx, ny, film: stat(A), raw: stat(B), px });
  });
}), zoom);
const gridDiff = (a, b) => { let d = 0; for (let i = 0; i < a.m.length; i++) d += Math.abs(a.m[i] - b.m[i]); return d / a.m.length; };
// 격자에서 그림 안의 자리(0~1)에 해당하는 칸의 평균색
const gridAt = (G, st, u, v) => { const i = (Math.min(G.ny - 1, Math.floor(v * G.ny)) * G.nx + Math.min(G.nx - 1, Math.floor(u * G.nx))) * 3; return [st.m[i], st.m[i + 1], st.m[i + 2]]; };
const median = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const grabUntil = async (page, ok, ms = 8000, zoom = 1) => { const t0 = Date.now(); let g; do { g = await camGrab(page, zoom); if (ok(g)) return g; await page.waitForTimeout(150); } while (Date.now() - t0 < ms); return g; };
const pickFilm = (page, id) => page.click(`#strip .film[data-id="${id}"] .film-pick`);
const toastText = page => page.evaluate(() => { const t = document.querySelector('#toast'); return t && !t.hidden ? t.textContent : ''; });
// 가짜 브리지가 받은 파일을 Node 쪽 Buffer로 가져옴
async function savedBuf(page, i = -1) {
  const s = await page.evaluate(i => { const f = window.__saved.at(i); return f ? { id: f.id, name: f.name, mime: f.mime, parts: f.parts } : null; }, i);
  return s && { id: s.id, name: s.name, mime: s.mime, partLens: s.parts.map(p => p.length), buf: Buffer.concat(s.parts.map(p => Buffer.from(p, 'base64'))) };
}
const waitSavedN = (page, n, ms = 25000) => page.waitForFunction(n => window.__saved.length >= n, n, { timeout: ms });
// JPEG 등 그림 파일을 브라우저에서 풀어 크기와 격자 평균색을 얻음
const imgStat = (page, buf, mime) => page.evaluate(async ([b64, mime]) => {
  const bmp = await createImageBitmap(await (await fetch(`data:${mime};base64,${b64}`)).blob()), w = bmp.width, h = bmp.height, nx = 32, ny = Math.max(1, Math.round(32 * h / w));
  const x = new OffscreenCanvas(w, h).getContext('2d'); x.drawImage(bmp, 0, 0);
  const d = x.getImageData(0, 0, w, h).data, m = [];
  for (let gy = 0; gy < ny; gy++) for (let gx = 0; gx < nx; gx++) {
    const x0 = Math.floor(gx * w / nx), x1 = Math.floor((gx + 1) * w / nx), y0 = Math.floor(gy * h / ny), y1 = Math.floor((gy + 1) * h / ny);
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = y0; y < y1; y += 2) for (let xx = x0; xx < x1; xx += 2) { const i = (y * w + xx) * 4; r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
    m.push(r / n, g / n, b / n);
  }
  return { w, h, nx, ny, m };
}, [buf.toString('base64'), mime]);
// 녹화한 파일을 ffprobe로 살핌. 길이는 조각 난 MP4에서도 나오도록 마지막 꾸러미의 시각으로 잼
function probe(file) {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-count_packets', '-of', 'json', file], { encoding: 'utf8' }));
  const v = j.streams.find(s => s.codec_type === 'video'), a = j.streams.find(s => s.codec_type === 'audio');
  const pts = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim().split(/\s+/).map(Number).filter(Number.isFinite);
  const dur = pts.length ? Math.max(...pts) - Math.min(...pts) : 0;
  return { format: j.format.format_name, v, a, dur, frames: pts.length };
}
// 동영상의 장면마다 빨간 집 자리의 (빨강 - 파랑) 값을 얻음. 색 필름이면 크고 흑백 필름이면 0에 가까움
function videoChroma(file, u, v) {
  const W = 64, H = 36, raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `scale=${W}:${H}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 256 * 1024 * 1024 });
  const out = [], n = Math.floor(raw.length / (W * H * 3)), x = Math.floor(u * W), y = Math.floor(v * H);
  for (let f = 0; f < n; f++) { const i = f * W * H * 3 + (y * W + x) * 3; out.push(raw[i] - raw[i + 2]); }
  return out;
}
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name) });
// 캔버스 픽셀을 성기게 훑어 만든 지문. 그림이 바뀌었는지 볼 때 쓴다
const viewHash = page => page.evaluate(() => {
  const c = document.querySelector('#view'); if (!c.width || !c.height) return 'empty';
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0;
  for (let i = 0; i < d.length; i += 52) h = (h * 31 + d[i]) >>> 0;
  return `${c.width}x${c.height}:${h}`;
});
const waitHashChange = async (page, before, ms = 10000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const h = await viewHash(page); if (h !== before && h !== 'empty') return h; await page.waitForTimeout(120); }
  throw new Error('미리보기 픽셀이 바뀌지 않았어요');
};
// 필름 조각의 썸네일이 그려졌는지(여러 색이 있는지)
const paintedThumbs = (page, box) => page.evaluate(sel => [...document.querySelectorAll(sel + ' .film[data-id] canvas')].filter(c => {
  const r = c.getBoundingClientRect(), p = c.closest(sel).getBoundingClientRect();
  if (r.right < p.left || r.left > p.right || r.bottom < p.top || r.top > p.bottom) return false;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; const seen = new Set();
  for (let i = 0; i < d.length; i += 404) seen.add(d[i] >> 3 << 10 | d[i + 1] >> 3 << 5 | d[i + 2] >> 3);
  return seen.size > 6 && d[3] === 255;
}).length, box);
// 옆으로 넘친 요소 찾기. 스스로 스크롤하거나 잘라 내는 상자 안의 것은 넘친 것으로 치지 않는다
const overflowing = page => page.evaluate(() => {
  const W = document.documentElement.clientWidth, bad = [];
  if (document.documentElement.scrollWidth > W + 1) bad.push(`문서 폭 ${document.documentElement.scrollWidth} > ${W}`);
  const clipped = el => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) { const r = p.getBoundingClientRect(); if (r.right <= W + 1 && r.left >= -1) return true; } } return false; };
  for (const el of document.querySelectorAll('.app *')) {
    const s = getComputedStyle(el); if (s.display === 'none' || s.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    if ((r.right > W + 1 || r.left < -1) && !clipped(el)) bad.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${String(el.className.baseVal ?? el.className).split(' ')[0]} ${Math.round(r.left)}~${Math.round(r.right)}`);
  }
  return bad.slice(0, 6);
});
const sheetOf = page => page.evaluate(() => document.querySelector('.app').dataset.sheet);
const settle = (page, ms = 450) => page.waitForTimeout(ms);
async function makeJpeg(page, w, h) {
  const b64 = await page.evaluate(([w, h]) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#2060c0'); g.addColorStop(0.5, '#e0b060'); g.addColorStop(1, '#30a050');
    x.fillStyle = g; x.fillRect(0, 0, w, h); x.fillStyle = '#fff'; x.beginPath(); x.arc(w * 0.3, h * 0.4, h * 0.2, 0, 7); x.fill();
    return c.toDataURL('image/jpeg', 0.9).split(',')[1];
  }, [w, h]);
  return Buffer.from(b64, 'base64');
}

/* ================= 시험 ================= */
if (want('build')) await check('빌드 결과가 src와 같음', async () => { execFileSync('node', [path.join(ROOT, 'tools', 'build.mjs'), '--check'], { encoding: 'utf8' }); });

/* ---- 찍기 화면 ---- */
if (want('shell-camera')) {
  const { ctx, page, errors } = await open({ mode: 'camera', dsf: 2 });
  await check('찍기 화면으로 시작하고 콘솔 오류가 없음', async () => {
    must(await page.evaluate(() => document.querySelector('.app').dataset.mode) === 'camera', '찍기 화면이 아니에요');
    await page.waitForFunction(() => { const v = document.querySelector('#camHost video, #camHost canvas'); return v && (v.videoWidth > 0 || v.width > 0); }, null, { timeout: 10000 });
    await settle(page, 800);
    must(!errors.length, errors.join(' | '));
  });
  await check('찍기 화면: 카메라 그림과 뷰파인더 조작이 보임', async () => {
    const vis = await page.evaluate(() => Object.fromEntries(['camTimer', 'camAspect', 'camQuality', 'camTexture', 'camHold', 'camEvBtn', 'camDial', 'camMsg', 'btnShutter', 'btnKindPhoto', 'btnKindVideo', 'btnAlbum', 'btnPanel', 'view', 'btnSave']
      .map(id => { const e = document.getElementById(id), r = e.getBoundingClientRect(); return [id, r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden']; })));
    for (const id of ['camTimer', 'camAspect', 'camTexture', 'camHold', 'camEvBtn', 'camDial', 'btnShutter', 'btnKindPhoto', 'btnKindVideo', 'btnAlbum', 'btnPanel']) must(vis[id], `${id}가 안 보여요`);
    for (const id of ['camQuality', 'camMsg', 'view', 'btnSave']) must(!vis[id], `${id}가 보이면 안 돼요`);
    must(await page.locator('#shutterCount').innerText() === '36', '남은 컷이 36이 아니에요');
    const small = await page.evaluate(() => [...document.querySelectorAll('#vfCam button, .dock button')].filter(b => b.offsetParent && (b.getBoundingClientRect().width < 44 || b.getBoundingClientRect().height < 44)).map(b => b.id));
    must(!small.length, '44px보다 작은 버튼: ' + small.join(','));
    must((await page.evaluate(() => window.__keys)).at(-1) === true, '볼륨 키 셔터 신호가 켜지지 않았어요');
  });
  await shot(page, 'phone-camera.png');
  await check('찍기 화면: 비율, 타이머, 종류, 다이얼이 동작함', async () => {
    await page.click('#camAspect'); must(await page.locator('#camAspect').innerText() === '9:16', '비율이 9:16으로 바뀌지 않았어요');
    await page.click('#camAspect'); await page.click('#camAspect'); await page.click('#camAspect');
    must(await page.locator('#camAspect').innerText() === '3:4', '비율이 한 바퀴 돌아 3:4로 오지 않았어요');
    await page.focus('#camDial'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
    must(+(await page.getAttribute('#camDial', 'aria-valuenow')) > 1.15, '화살표 키로 줌이 커지지 않았어요');
    must((await page.locator('#camDialVal').innerText()).includes('×'), '다이얼 값에 배율이 없어요');
    await page.keyboard.press('Home');
    const box = await page.locator('#camDial').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 40); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 - 84, box.y + 40, { steps: 6 }); await page.mouse.up();
    const z = +(await page.getAttribute('#camDial', 'aria-valuenow')); must(z > 1.8 && z < 2.2, `84px 끌어서 2배가 되어야 하는데 ${z}`);
    await page.keyboard.press('Home');
    await page.click('#camEvBtn');
    must(await page.getAttribute('#camDial', 'aria-label') === '노출 보정', '다이얼이 노출 보정으로 바뀌지 않았어요');
    await page.focus('#camDial'); await page.keyboard.press('ArrowRight');
    must((await page.locator('#camDialVal').innerText()).startsWith('+0.1'), '노출 보정 값이 +0.1이 아니에요');
    await page.keyboard.press('ArrowLeft'); await page.click('#camEvBtn');
    const vb = await page.locator('#viewport').boundingBox();
    await page.mouse.click(vb.x + vb.width / 2, vb.y + vb.height / 2); await settle(page, 300);
    must(await page.evaluate(() => document.querySelector('#camFocus').hidden), '초점을 옮길 수 없는 카메라인데 초점 표시가 떴어요');   // 초점을 옮기는 경우는 아래 기기 조작 시험에서 봄
    await page.click('#btnKindVideo');
    await page.waitForFunction(() => document.querySelector('.app').dataset.kind === 'video' && !document.querySelector('#camQuality').hidden);
    must(await page.locator('#camAspect').innerText() === '9:16', '동영상 기본 비율이 9:16이 아니에요');
    await page.waitForFunction(() => document.querySelector('#camMsg').hidden, null, { timeout: 8000 });
    await shot(page, 'phone-camera-video.png');
    await page.click('#btnKindPhoto');
    await page.waitForFunction(() => document.querySelector('.app').dataset.kind === 'photo' && document.querySelector('#camMsg').hidden, null, { timeout: 8000 });
    await page.click('#camTimer');
    must((await page.getAttribute('#camTimer', 'aria-label')).includes('3초'), '타이머가 3초가 아니에요');
    await page.click('#btnShutter');
    await page.waitForSelector('#camCountdown:not([hidden])', { timeout: 2000 });
    must(await page.evaluate(() => window.film36Back()) === true, '뒤로 가기가 셀프타이머를 취소하지 않았어요');
    must(await page.evaluate(() => document.querySelector('#camCountdown').hidden), '취소 뒤에도 숫자가 보여요');
    await page.click('#camTimer'); await page.click('#camTimer');
    must(await page.evaluate(() => window.film36Back()) === false, '닫을 것이 없는데 뒤로 가기가 true를 돌려줬어요');
    must(!errors.length, errors.join(' | '));
  });
  await check('찍기 화면: 필름 띠에 썸네일이 보임', async () => {
    await page.waitForFunction(() => document.querySelectorAll('#strip .film[data-id]').length >= 30);
    const t0 = Date.now(); let n = 0;
    while (Date.now() - t0 < 10000 && (n = await paintedThumbs(page, '#strip')) < 3) await page.waitForTimeout(200);
    must(n >= 3, `그려진 썸네일 ${n}개`);
    return `보이는 썸네일 ${n}개`;
  });
  await check('필름 전체 시트: 열기, 분류 고르기, 필름 고르기, 닫기', async () => {
    await page.click('#btnAllFilms'); must(await sheetOf(page) === 'films', '시트가 열리지 않았어요'); await settle(page);
    const chips = await page.locator('#cats .cat').allInnerTexts();
    must(chips[0] === '즐겨찾기' && chips[1] === '전체', '칩 순서가 달라요: ' + chips.join(','));
    must(!chips.includes('가져온 LUT'), '룩이 없는 분류 칩이 보여요');
    const t0 = Date.now(); let n = 0;
    while (Date.now() - t0 < 10000 && (n = await paintedThumbs(page, '#filmsBody')) < 6) await page.waitForTimeout(200);
    must(n >= 6, `격자 썸네일 ${n}개`);
    await shot(page, 'phone-films.png');
    await page.click('#cats .cat[data-cat="fav"]');
    must(await page.locator('#filmsEmpty').isVisible(), '즐겨찾기가 비었을 때 안내가 안 보여요');
    await page.click('#cats .cat[data-cat="bw"]');
    const ids = await page.evaluate(() => [...document.querySelectorAll('#films .film[data-id]')].map(e => e.dataset.id));
    must(ids.length >= 3 && ids.includes('ilford-hp5-plus-400'), '흑백 분류가 이상해요: ' + ids.join(','));
    await page.click('#films .film[data-id="ilford-hp5-plus-400"] .film-pick');
    must((await page.locator('#filmNowName').innerText()).includes('HP5'), '고른 필름 이름이 안 바뀌었어요');
    must(await page.getAttribute('#strip .film[data-id="ilford-hp5-plus-400"] .film-pick', 'aria-pressed') === 'true', '필름 띠의 선택 표시가 안 바뀌었어요');
    must((await page.locator('#edgeName').innerText()).toUpperCase().includes('HP5'), '필름 가장자리 글자가 안 바뀌었어요');
    must(await page.evaluate(() => window.film36Back()) === true && await sheetOf(page) === 'none', '뒤로 가기로 시트가 닫히지 않았어요');
    await settle(page);
    must(!errors.length, errors.join(' | '));
  });
  await check('조절과 설정 시트: 탭이 모두 있고 카메라 탭 설정이 뷰파인더에 반영됨', async () => {
    await page.click('#btnPanel'); must(await sheetOf(page) === 'panel', '시트가 열리지 않았어요'); await settle(page);
    const tabs = await page.locator('#tabs .tab').allInnerTexts();
    must(tabs.join('|') === '조절|효과|마감|카메라|룩 만들기|레시피|원리', '탭: ' + tabs.join('|'));
    await shot(page, 'phone-camera-panel-adjust.png');
    await page.click('#tab-camera'); await settle(page, 250);
    await shot(page, 'phone-panel-camera.png');
    await page.locator('#camGridOn').check();
    await page.keyboard.press('Escape'); must(await sheetOf(page) === 'none', 'Esc로 시트가 닫히지 않았어요'); await settle(page);
    must(await page.locator('#camGrid').isVisible(), '격자가 안 보여요');
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('film36.cam')));
    must(stored && stored.grid === true, '카메라 설정이 저장되지 않았어요');
    await shot(page, 'phone-camera-grid.png');
    must(!errors.length, errors.join(' | '));
  });
  await check('현상소 버튼: 예시 장면뿐이면 사진 고르기를 띄우고 현상소로 넘어감', async () => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 4000 }), page.click('#btnAlbum')]);
    must(await page.evaluate(() => document.querySelector('.app').dataset.mode) === 'photo', '현상소로 넘어가지 않았어요');
    await chooser.setFiles({ name: 'test.jpg', mimeType: 'image/jpeg', buffer: await makeJpeg(page, 480, 640) });
    await page.waitForFunction(() => document.querySelector('#sampleBadge').hidden);
    must(await page.evaluate(() => !document.querySelector('#camHost').firstChild), '현상소로 갔는데 카메라가 꺼지지 않았어요');
    await page.click('#btnToCamera');
    await page.waitForFunction(() => document.querySelector('.app').dataset.mode === 'camera' && document.querySelector('#camMsg').hidden, null, { timeout: 8000 });
    must(!errors.length, errors.join(' | '));
  });
  await ctx.close();
}

/* ---- 현상소 화면 ---- */
if (want('shell-photo')) {
  const { ctx, page, errors } = await open({ mode: 'photo', dsf: 2 });
  await check('현상소 화면으로 시작하고 콘솔 오류가 없음, 예시 장면이 보임', async () => {
    must(await page.evaluate(() => document.querySelector('.app').dataset.mode) === 'photo', '현상소 화면이 아니에요');
    await waitHashChange(page, 'empty');
    must(await page.locator('#sampleBadge').isVisible(), '예시 장면 안내가 안 보여요');
    must(await page.locator('#btnOpen').isVisible() && await page.locator('#btnSave').isVisible() && !(await page.locator('#btnShutter').isVisible()), '독이 현상소 모양이 아니에요');
    await settle(page, 800);
    must(!errors.length, errors.join(' | '));
  });
  await check('현상소 화면: 필름 띠에 썸네일이 보임', async () => {
    const t0 = Date.now(); let n = 0;
    while (Date.now() - t0 < 10000 && (n = await paintedThumbs(page, '#strip')) < 3) await page.waitForTimeout(200);
    must(n >= 3, `그려진 썸네일 ${n}개`);
  });
  await shot(page, 'phone-photo.png');
  await check('필름을 고르면 미리보기 픽셀이 바뀜', async () => {
    await page.waitForFunction(() => document.querySelector('#chartLook').textContent === 'Portra 400', null, { timeout: 10000 });
    await settle(page, 300);
    const before = await viewHash(page);
    await page.click('#strip .film[data-id="kodak-ektar-100"] .film-pick');
    await waitHashChange(page, before);
    must(await page.getAttribute('#strip .film[data-id="kodak-ektar-100"] .film-pick', 'aria-pressed') === 'true', '선택 표시가 없어요');
    must((await page.locator('#filmNowName').innerText()) === 'Kodak Ektar 100', '필름 이름 줄이 달라요');
  });
  await check('별을 누르면 맨 앞으로 오고 새로 고쳐도 남음', async () => {
    const id = 'fuji-superia-400-2';
    await page.locator(`#strip .film[data-id="${id}"] .film-fav`).click();
    const first = () => page.evaluate(() => document.querySelector('#strip .film').dataset.id);
    must(await first() === id, '맨 앞으로 오지 않았어요: ' + await first());
    must(await page.getAttribute(`#strip .film[data-id="${id}"] .film-fav`, 'aria-pressed') === 'true', '별이 켜지지 않았어요');
    must((await page.getAttribute(`#strip .film[data-id="${id}"] .film-fav`, 'aria-label')).includes('즐겨찾기에서 빼기'), '별 버튼 이름이 안 바뀌었어요');
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('#strip .film').length > 0);
    must(await first() === id, '새로 고친 뒤 맨 앞이 아니에요: ' + await first());
    must(JSON.stringify(await page.evaluate(() => JSON.parse(localStorage.getItem('film36.favs')))) === JSON.stringify([id]), 'favs 저장 값이 달라요');
    await page.click('#btnAllFilms'); await page.click('#cats .cat[data-cat="fav"]');
    must(JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('#films .film[data-id]')].map(e => e.dataset.id))) === JSON.stringify([id]), '즐겨찾기 분류에 그 필름만 있어야 해요');
    await page.click('#btnFilmsClose'); await settle(page);
    must(!errors.length, errors.join(' | '));
  });
  await check('조절 시트에서 슬라이더를 움직이면 미리보기가 바뀜', async () => {
    await waitHashChange(page, 'empty'); await settle(page, 500);
    await page.click('#btnPanel'); await settle(page, 600);
    const before = await viewHash(page);
    await page.focus('#c-adjust-exposure');
    for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowRight');
    await waitHashChange(page, before);
    must((await page.locator('output[for="c-adjust-exposure"]').innerText()).startsWith('+0.60'), '노출 값 표시가 달라요');
    await shot(page, 'phone-panel-adjust.png');
    for (const [tab, file] of [['effects', 'phone-panel-effects.png'], ['finish', 'phone-panel-finish.png'], ['look', 'phone-panel-look.png'], ['recipe', 'phone-panel-recipe.png'], ['learn', 'phone-panel-learn.png']]) {
      await page.click('#tab-' + tab); await settle(page, 250);
      must(await page.locator('#pane-' + tab).isVisible(), tab + ' 탭 내용이 안 보여요');
      await shot(page, file);
    }
    await page.click('#tab-adjust'); await page.click('[data-reset="adjust"]');
    await page.click('#btnPanelClose'); must(await sheetOf(page) === 'none', '닫기 버튼으로 닫히지 않았어요'); await settle(page);
    must(!errors.length, errors.join(' | '));
  });
  await check('사진을 열고 저장하면 가짜 브리지가 올바른 JPEG를 받음', async () => {
    await page.setInputFiles('#fileInput', { name: 'test.jpg', mimeType: 'image/jpeg', buffer: await makeJpeg(page, 640, 480) });
    await page.waitForFunction(() => document.querySelector('#sampleBadge').hidden);
    await settle(page, 600);
    await shot(page, 'phone-photo-opened.png');
    await page.click('#btnSave');
    await page.waitForFunction(() => window.__saved.length > 0, null, { timeout: 20000 });
    const f = await page.evaluate(async () => {
      const s = window.__saved[0], bytes = [];
      for (const part of s.parts) { const bin = atob(part); for (let i = 0; i < bin.length; i++) bytes.push(bin.charCodeAt(i)); }
      const u8 = new Uint8Array(bytes), bmp = await createImageBitmap(new Blob([u8], { type: 'image/jpeg' }));
      return { name: s.name, mime: s.mime, size: u8.length, head: [...u8.slice(0, 3)], tail: [...u8.slice(-2)], w: bmp.width, h: bmp.height };
    });
    must(/^36cut_\d{8}_\d{2}\.jpg$/.test(f.name), '파일 이름: ' + f.name);
    must(f.mime === 'image/jpeg', 'MIME: ' + f.mime);
    must(f.head.join() === '255,216,255' && f.tail.join() === '255,217', 'JPEG 머리와 꼬리가 달라요');
    must(f.w === 640 && f.h === 480, `크기 ${f.w}x${f.h}`);
    await page.waitForFunction(() => !document.querySelector('#btnSave').disabled);
    must(await page.evaluate(() => JSON.parse(localStorage.getItem('film36.frameNo'))) === 2, '컷 번호가 올라가지 않았어요');
    must(!errors.length, errors.join(' | '));
    return `${f.name}, ${f.w}x${f.h}, ${f.size}바이트`;
  });
  await check('테마를 바꾸면 색이 바뀌고 앱에 알리며 새로 고쳐도 남음', async () => {
    const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const paper = await bg();
    await page.click('#btnPanel'); await page.click('#tab-camera'); await settle(page, 300);
    await page.locator('input[name="theme"][value="darkroom"]').check({ force: true });
    must(await page.evaluate(() => document.documentElement.dataset.theme) === 'darkroom', 'data-theme이 안 바뀌었어요');
    must(await bg() !== paper, '배경색이 그대로예요');
    const bars = (await page.evaluate(() => window.__bars)).at(-1);
    must(bars && bars[0] === '#141413' && bars[1] === false, 'setBars 값: ' + JSON.stringify(bars));
    await page.reload(); await page.waitForFunction(() => document.querySelectorAll('#strip .film').length > 0);
    must(await page.evaluate(() => document.documentElement.dataset.theme) === 'darkroom', '새로 고친 뒤 테마가 돌아갔어요');
    const first = (await page.evaluate(() => window.__bars))[0];
    must(first && first[0] === '#141413' && first[1] === false, '시작할 때 setBars 값: ' + JSON.stringify(first));
    await waitHashChange(page, 'empty'); await settle(page, 900);
    await shot(page, 'phone-darkroom-photo.png');
    await page.click('#btnPanel'); await settle(page);
    await shot(page, 'phone-darkroom-panel-adjust.png');
    await page.click('#tab-recipe'); await settle(page, 250); await shot(page, 'phone-darkroom-panel-recipe.png');
    await page.click('#tab-camera'); await settle(page, 250);
    await page.locator('input[name="theme"][value="paper"]').check({ force: true });
    const bars2 = (await page.evaluate(() => window.__bars)).at(-1);
    must(bars2[0] === '#f3f0e7' && bars2[1] === true, '종이 테마 setBars 값: ' + JSON.stringify(bars2));
    must(!errors.length, errors.join(' | '));
  });
  await ctx.close();
}

/* ---- v1.1부터 있던 기능이 새 뼈대에서도 그대로 도는지(넓은 화면: 조절 패널이 늘 보임) ---- */
if (want('shell-wide')) {
  const lutReqs = [];
  const { ctx, page, errors } = await open({ width: 1280, height: 800, mode: 'photo' });
  page.on('request', q => { if (q.url().includes('/luts/')) lutReqs.push(q.url()); });
  const savedFile = (page, i) => page.evaluate(async i => {
    const s = window.__saved.at(i); if (!s) return null; const bytes = [];
    for (const part of s.parts) { const bin = atob(part); for (let k = 0; k < bin.length; k++) bytes.push(bin.charCodeAt(k)); }
    const u8 = new Uint8Array(bytes); let w = 0, h = 0;
    if (s.mime.startsWith('image/')) { const bmp = await createImageBitmap(new Blob([u8], { type: s.mime })); w = bmp.width; h = bmp.height; }
    return { name: s.name, mime: s.mime, size: u8.length, head: [...u8.slice(0, 4)], w, h };
  }, i);
  const waitSaved = (page, n) => page.waitForFunction(n => window.__saved.length >= n, n, { timeout: 20000 });
  await check('LUT은 보이는 필름만 받아 옴(시작할 때 모두 받지 않음)', async () => {
    await waitHashChange(page, 'empty'); await settle(page, 1500);
    const total = await page.evaluate(() => document.querySelectorAll('#strip .film[data-id]').length);
    const got = await page.evaluate(() => performance.getEntriesByType('resource').filter(e => e.name.includes('/luts/')).length);
    must(got > 0 && got <= 16 && got < total, `필름 ${total}개 가운데 LUT ${got}개를 받았어요`);
    must(await page.locator('#loadState').innerText() === '', '실패가 없는데 불러오기 알림이 있어요');
    return `필름 ${total}개 가운데 ${got}개만 받음`;
  });
  await check('나눠 보기와 원본 보기가 미리보기를 바꿈', async () => {
    const a = await viewHash(page);
    await page.click('#btnSplit'); const b = await waitHashChange(page, a);
    must(await page.getAttribute('#btnSplit', 'aria-pressed') === 'true', '나눠 보기 표시가 없어요');
    await page.click('#btnCompare'); const c = await waitHashChange(page, b);
    must(await page.getAttribute('#btnCompare', 'aria-pressed') === 'true' && await page.getAttribute('#btnSplit', 'aria-pressed') === 'false', '원본 보기로 넘어가지 않았어요');
    await page.click('#btnCompare'); await waitHashChange(page, c);
    must(await viewHash(page) === a, '비교를 끄면 처음 그림으로 돌아와야 해요');
  });
  await check('사진을 끌어다 놓거나 붙여 넣으면 열림', async () => {
    const give = (kind, w, h) => page.evaluate(async ([kind, w, h]) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = '#8a6'; x.fillRect(0, 0, w, h); x.fillStyle = '#259'; x.fillRect(0, 0, w / 2, h / 2);
      const blob = await new Promise(r => c.toBlob(r, 'image/png')), dt = new DataTransfer(); dt.items.add(new File([blob], 'p.png', { type: 'image/png' }));
      if (kind === 'drop') window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      else document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
    }, [kind, w, h]);
    let before = await viewHash(page);
    await give('drop', 300, 200); before = await waitHashChange(page, before);
    must(await page.evaluate(() => document.querySelector('#sampleBadge').hidden), '끌어다 놓은 뒤에도 예시 장면 안내가 보여요');
    await give('paste', 200, 300); await waitHashChange(page, before);
  });
  await check('날짜 각인과 테두리가 저장한 사진에 들어감', async () => {
    await page.setInputFiles('#fileInput', { name: 'test.jpg', mimeType: 'image/jpeg', buffer: await makeJpeg(page, 600, 400) });
    await settle(page, 600);
    await page.click('#tab-finish');
    let before = await viewHash(page);
    await page.locator('#dateOn').check(); before = await waitHashChange(page, before);
    await page.locator('input[name="frame"][value="instant"]').check({ force: true }); await waitHashChange(page, before);
    await page.click('#btnSave'); await waitSaved(page, 1);
    const f = await savedFile(page, -1);
    must(f.mime === 'image/jpeg' && f.w > 600 && f.h > 400, `테두리를 넣었는데 크기가 ${f.w}x${f.h}`);
    await page.waitForFunction(() => !document.querySelector('#btnSave').disabled);
    await page.locator('input[name="frame"][value="none"]').check({ force: true }); await page.locator('#dateOn').uncheck();
    return `${f.w}x${f.h}`;
  });
  await check('새 롤 넣기: 남은 컷이 36으로 돌아감', async () => {
    await page.click('#tab-camera');
    must(await page.locator('#rollLeft').innerText() === '35', '한 장 저장한 뒤 남은 컷이 35가 아니에요: ' + await page.locator('#rollLeft').innerText());
    await page.click('#btnNewRoll');
    must(await page.locator('#rollLeft').innerText() === '36', '새 롤을 넣었는데 36이 아니에요');
    must(await page.evaluate(() => JSON.parse(localStorage.getItem('film36.frameNo'))) === 37, '컷 번호가 다음 롤의 첫 컷이 아니에요');
    must((await page.locator('#edgeFrame').innerText()).includes('37A'), '필름 가장자리 번호가 안 바뀌었어요');
  });
  await check('룩 만들기: 내 룩 저장, Hald PNG와 .cube 내보내기', async () => {
    await page.click('#tab-look');
    must(await page.locator('#btnSaveLook').isDisabled(), '필름 시뮬레이션을 고른 채로는 저장 버튼이 꺼져 있어야 해요');
    const before = await viewHash(page);
    await page.locator('#lkMono').check(); await waitHashChange(page, before);   // 값을 바꾸면 편집 중 룩이 생김
    must((await page.locator('#filmNowName').innerText()) === '편집 중', '편집 중 룩이 골라지지 않았어요');
    await page.fill('#lkName', '시험 룩'); await page.click('#btnSaveLook');
    const mine = await page.evaluate(() => JSON.parse(localStorage.getItem('film36.myLooks')));
    must(mine && mine.length === 1 && mine[0].name === '시험 룩', '내 룩이 저장되지 않았어요');
    must(await page.locator(`#strip .film[data-id="${mine[0].id}"] .film-pick`).getAttribute('aria-pressed') === 'true', '저장한 룩이 필름 띠에서 골라지지 않았어요');
    let n = await page.evaluate(() => window.__saved.length);
    await page.click('#btnHald'); await waitSaved(page, n + 1);
    let f = await savedFile(page, -1); must(f.mime === 'image/png' && f.w === 512 && f.h === 512, `Hald: ${f.mime} ${f.w}x${f.h}`);
    await page.click('#btnCube'); await waitSaved(page, n + 2);
    f = await savedFile(page, -1); must(/_cube\.zip$/.test(f.name) && f.head.join() === '80,75,3,4', '.cube zip: ' + f.name + ' ' + f.head.join());
    must(!errors.length, errors.join(' | '));
  });
  await check('레시피: 글 붙여 읽기와 내 레시피 저장', async () => {
    await page.click('#tab-recipe');
    await page.fill('#rcText', 'Positive Film\nSaturation: +2\nContrast: +1\nSharpness: -1');
    const before = await viewHash(page);
    await page.click('#btnRcParse');
    must((await page.locator('#rcReport').innerText()).includes('읽었어요'), '읽은 결과: ' + await page.locator('#rcReport').innerText());
    await waitHashChange(page, before);
    await page.fill('#rcName', '시험 레시피'); await page.click('#btnRcSave');
    const mine = await page.evaluate(() => JSON.parse(localStorage.getItem('film36.myRecipes')));
    must(mine && mine.length === 1 && mine[0].name === '시험 레시피', '내 레시피가 저장되지 않았어요');
    must((await page.locator('#filmNowName').innerText()) === '시험 레시피', '필름 이름 줄: ' + await page.locator('#filmNowName').innerText());
    must(!errors.length, errors.join(' | '));
  });
  await check('LUT 가져오기(.cube): 가져온 LUT 분류가 생기고 골라짐', async () => {
    const lines = ['TITLE "뒤집기"', 'LUT_3D_SIZE 2'];
    for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) lines.push(`${1 - r} ${1 - g} ${1 - b}`);
    const before = await viewHash(page);
    await page.setInputFiles('#lutInput', { name: 'invert.cube', mimeType: 'application/octet-stream', buffer: Buffer.from(lines.join('\n') + '\n') });
    await waitHashChange(page, before);
    must((await page.locator('#filmNowName').innerText()) === '뒤집기', '필름 이름 줄: ' + await page.locator('#filmNowName').innerText());
    await page.click('#btnAllFilms'); await settle(page, 400);
    must(await page.getAttribute('#cats .cat[data-cat="import"]', 'aria-pressed') === 'true', '가져온 LUT 분류가 골라지지 않았어요');
    must(await page.locator('#films .film[data-id^="imp-"] .film-fav').count() === 0, '가져온 LUT에는 별이 없어야 해요');
    await page.keyboard.press('Escape'); must(await sheetOf(page) === 'none', 'Esc로 필름 전체가 닫히지 않았어요');
    must(!errors.length, errors.join(' | '));
  });
  await check('볼륨 키 창구: 현상소에서는 받지 않고, 찍기 화면에서는 셔터로 받음. 뒤로 가기는 녹화를 멈춤', async () => {
    must(await page.evaluate(() => window.film36Key('shutter')) === false, '현상소에서 셔터 키를 받았어요');
    await page.click('#btnToCamera');
    await page.waitForFunction(() => document.querySelector('.app').dataset.mode === 'camera' && document.querySelector('#camMsg').hidden, null, { timeout: 8000 });
    must(await page.evaluate(() => window.film36Key('shutter')) === true, '찍기 화면에서 셔터 키를 받지 않았어요');
    must(await page.evaluate(() => window.film36Key('other')) === false, '모르는 키를 받았어요');
    await page.waitForFunction(() => !document.querySelector('#btnKindVideo').disabled, null, { timeout: 15000 });
    await page.click('#btnKindVideo');
    await page.waitForFunction(() => document.querySelector('.app').dataset.kind === 'video' && document.querySelector('#camMsg').hidden && !document.querySelector('#btnKindVideo').disabled, null, { timeout: 8000 });
    await page.click('#btnShutter');
    await page.waitForFunction(() => document.querySelector('.app').dataset.rec === '1' && !document.querySelector('#camRec').hidden, null, { timeout: 5000 });
    must(await page.evaluate(() => document.querySelector('#camAspect').disabled && document.querySelector('#btnAlbum').disabled), '녹화 중인데 비율과 현상소 버튼이 잠기지 않았어요');
    must(await page.evaluate(() => window.film36Back()) === true, '뒤로 가기가 녹화를 멈추지 않았어요');
    await page.waitForFunction(() => document.querySelector('.app').dataset.rec === '0', null, { timeout: 15000 });
    must(!errors.length, errors.join(' | '));
  });
  await ctx.close();
}

/* ================= 카메라 엔진(명세 6장) ================= */
const luma = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const lumaAt = (g, st, u, v) => luma(gridAt(g, st, u, v));
const chromaAt = (g, st, u, v) => { const c = gridAt(g, st, u, v); return c[0] - c[2]; };   // 빨강 - 파랑. 빨간 집 자리에서 색 필름이면 크고 흑백이면 0 근처
const UV = (name, x0 = 0, y0 = 0, cw = SCENE_W, ch = SCENE_H) => [(PATCH[name][0] - x0) / cw, (PATCH[name][1] - y0) / ch];   // 잘라 낸 틀 안에서의 자리(0~1)
const cropOf = ar => { const cw = Math.min(SCENE_W, SCENE_H * ar), ch = Math.min(SCENE_H, SCENE_W / ar); return [(SCENE_W - cw) / 2, (SCENE_H - ch) / 2, cw, ch]; };
// 풀밭의 멈춰 있는 줄(색 조각과 움직이는 조각을 피한 자리)에서 잰 입자 세기
const grassNoise = g => { const s = []; for (let gy = 0; gy < g.ny; gy++) { const v = (gy + 0.5) / g.ny; if (v > 0.84 && v < 0.905) for (let gx = 0; gx < g.nx; gx++) s.push(g.film.s[gy * g.nx + gx]); } return median(s); };
const pxDiff = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]); return d / a.length; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const recState = page => page.evaluate(() => document.querySelector('.app').dataset.rec);
const waitRec = (page, v, ms = 15000) => page.waitForFunction(v => document.querySelector('.app').dataset.rec === v, v, { timeout: ms });
const waitToast = (page, re, ms = 8000) => page.waitForFunction(src => { const t = document.querySelector('#toast'); return t && !t.hidden && new RegExp(src).test(t.textContent); }, re.source, { timeout: ms });
const tracksEnded = page => page.evaluate(() => window.__streams.every(s => s.getTracks().every(t => t.readyState === 'ended')));
const idle = page => page.waitForFunction(() => !document.querySelector('#btnShutter').classList.contains('busy') && !document.querySelector('#camAspect').disabled, null, { timeout: 20000 });
const fileExt = f => (f.mime === 'video/mp4' ? '.mp4' : '.webm');
// 녹화기에 물은 형식 가운데 마지막으로 물은 H.264 레벨(16진수 두 자리). 앱은 녹화 크기를 알고 난 뒤에 그 크기에 맞는 레벨을 물음
const lastLevel = types => { const t = types.filter(t => /avc1\.6400[0-9A-F]{2}/.test(t)).at(-1); return t ? t.match(/avc1\.6400([0-9A-F]{2})/)[1] : ''; };

/* ---- 실시간 화면 ---- */
if (want('live')) {
  const { ctx, page, errors } = await open({ mode: 'camera' });
  await check('실시간 화면: 필름마다 픽셀이 다르고 카메라 영상 그대로도 아님', async () => {
    await camLive(page);
    const a = await grabUntil(page, g => gridDiff(g.film, g.raw) > 4);
    must(a.sw === SCENE_W && a.sh === SCENE_H, `카메라 영상 크기 ${a.sw}x${a.sh}`);
    must(gridDiff(a.film, a.raw) > 4, '필름을 입힌 화면이 카메라 영상과 같아요');
    must(chromaAt(a, a.raw, ...UV('house')) > 60, '시험 장면의 빨간 집이 제자리에 없어요');
    await pickFilm(page, 'ilford-hp5-plus-400');
    const b = await grabUntil(page, g => Math.abs(chromaAt(g, g.film, ...UV('house'))) < 14);
    must(Math.abs(chromaAt(b, b.film, ...UV('house'))) < 14, '흑백 필름인데 빨간 집에 색이 남았어요');
    must(gridDiff(a.film, b.film) > 6, '필름을 바꿨는데 화면이 그대로예요');
    await pickFilm(page, 'kodak-ektar-100');
    const c = await grabUntil(page, g => chromaAt(g, g.film, ...UV('house')) > 40);
    must(chromaAt(c, c.film, ...UV('house')) > 40 && gridDiff(c.film, a.film) > 1.2, '엑타와 포트라의 화면이 같아요');
    must(lumaAt(c, c.film, ...UV('white')) > 170 && lumaAt(c, c.film, ...UV('black')) < 70, '흰 조각과 검은 조각의 밝기가 이상해요');
    await clean(page, errors);
    return `${a.w}x${a.h}, 포트라와 흑백의 차이 ${gridDiff(a.film, b.film).toFixed(1)}`;
  });
  await check('원본 보기를 누르고 있는 동안은 필름을 입히지 않은 카메라 영상이 보임', async () => {
    const hb = await page.locator('#camHold').boundingBox();
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await page.mouse.down();
    await page.waitForSelector('#camRawTag:not([hidden])', { timeout: 2000 });
    const g = await grabUntil(page, g => gridDiff(g.film, g.raw) < 2, 4000);
    await page.mouse.up();
    must(gridDiff(g.film, g.raw) < 2, `누르고 있는데 카메라 영상과 ${gridDiff(g.film, g.raw).toFixed(2)}만큼 달라요`);
    await page.waitForFunction(() => document.querySelector('#camRawTag').hidden);
    const h = await grabUntil(page, g => gridDiff(g.film, g.raw) > 4, 4000);
    must(gridDiff(h.film, h.raw) > 4, '손을 뗐는데 필름이 다시 입혀지지 않았어요');
    return `누르는 동안 차이 ${gridDiff(g.film, g.raw).toFixed(2)}, 뗀 뒤 ${gridDiff(h.film, h.raw).toFixed(1)}`;
  });
  await check('필름 질감 버튼: 끄면 입자가 사라지고, 켜면 입자가 장면마다 달라짐', async () => {
    const on1 = await camGrab(page), on2 = await camGrab(page);
    await page.click('#camTexture');
    must(await page.getAttribute('#camTexture', 'aria-pressed') === 'false', '질감 버튼이 꺼진 표시가 아니에요');
    const off1 = await grabUntil(page, g => grassNoise(g) < grassNoise(on1) * 0.5, 4000), off2 = await camGrab(page);
    must(grassNoise(on1) > 1 && grassNoise(off1) < grassNoise(on1) * 0.5, `입자 세기: 켬 ${grassNoise(on1).toFixed(2)}, 끔 ${grassNoise(off1).toFixed(2)}`);
    must(pxDiff(on1.px, on2.px) > 1.2, '질감을 켰는데 입자가 장면마다 바뀌지 않아요');
    must(pxDiff(off1.px, off2.px) < 1.2, '질감을 껐는데 멈춘 장면의 픽셀이 흔들려요');
    must(gridDiff(off1.film, off1.raw) > 4, '질감을 끄면 색까지 사라져요');
    must((await page.evaluate(() => JSON.parse(localStorage.getItem('film36.cam')))).texture === false, '질감 설정이 저장되지 않았어요');
    await page.click('#camTexture');
    const on3 = await grabUntil(page, g => grassNoise(g) > grassNoise(off1) * 1.8, 4000);
    must(grassNoise(on3) > grassNoise(off1) * 1.8, '질감을 다시 켰는데 입자가 돌아오지 않았어요');
    return `입자 세기: 켬 ${grassNoise(on1).toFixed(2)}, 끔 ${grassNoise(off1).toFixed(2)}`;
  });
  await check('화면 비율: 3:4, 9:16, 1:1, 16:9가 그림 비율과 구도에 그대로 반영됨', async () => {
    const AR = { '3:4': 4 / 3, '9:16': 16 / 9, '1:1': 1, '16:9': 9 / 16 };   // 가짜 카메라 영상이 가로로 긴 1280×960이라 틀도 가로로 돈다
    const seen = [];
    for (let i = 0; i < 4; i++) {
      const label = await page.locator('#camAspect').innerText(), ar = AR[label];
      must(ar, '모르는 비율 이름: ' + label);
      const g = await grabUntil(page, g => Math.abs(g.w / g.h - ar) < 0.01, 4000);
      must(Math.abs(g.w / g.h - ar) < 0.01, `${label}: 캔버스가 ${g.w}x${g.h}`);
      must(Math.max(g.w, g.h) <= 1280 && g.w % 2 === 0 && g.h % 2 === 0, `${label}: 뷰파인더 그림 크기가 한도를 넘거나 홀수예요(${g.w}x${g.h})`);
      const C = cropOf(ar);
      const dark = lumaAt(g, g.film, ...UV('black', ...C)), grass = lumaAt(g, g.film, (PATCH.black[0] - C[0]) / C[2], (800 - C[1]) / C[3]);   // 검은 조각과 그 바로 아래 풀밭
      must(dark < 70 && grass > dark + 20, `${label}: 가운데를 기준으로 자르지 않았어요(검은 조각 ${dark.toFixed(0)}, 풀밭 ${grass.toFixed(0)})`);
      const shown = await page.evaluate(() => { const c = document.querySelector('#camHost canvas'), r = c.getBoundingClientRect(), s = Math.min(r.width / c.width, r.height / c.height); return [c.width * s, c.height * s, r.width, r.height]; });
      must(shown[0] <= shown[2] + 0.5 && shown[1] <= shown[3] + 0.5, `${label}: 그림이 뷰파인더를 넘쳐요`);
      seen.push(`${label}=${g.w}x${g.h}`);
      await page.click('#camAspect');
    }
    must(await page.locator('#camAspect').innerText() === '3:4', '한 바퀴 돌아 3:4로 오지 않았어요');
    await clean(page, errors);
    return seen.join(', ');
  });
  await check('디지털 줌: 2배로 올리면 가운데가 두 배로 커지고, 휠로도 커짐', async () => {
    await page.focus('#camDial'); await page.keyboard.press('PageUp');
    must(+(await page.getAttribute('#camDial', 'aria-valuenow')) === 2, '줌이 2배가 아니에요');
    // 2배에서는 가운데 640×480만 보인다. 검은 조각(745, 620)은 그 안에서 (0.664, 0.792) 자리로 온다. 1배에서 그 자리는 풀밭
    const u = (PATCH.black[0] - 320) / 640, v = (PATCH.black[1] - 240) / 480;
    const z = await grabUntil(page, g => lumaAt(g, g.film, u, v) < 70, 4000, 2);
    must(lumaAt(z, z.film, u, v) < 70 && lumaAt(z, z.raw, u, v) < 70, '2배 줌인데 검은 조각이 제자리에 없어요');
    must(Math.abs(z.w / z.h - 4 / 3) < 0.01, '줌을 했더니 그림 비율이 바뀌었어요');
    await page.keyboard.press('Home');
    const back = g => lumaAt(g, g.film, ...UV('black')) < 70 && lumaAt(g, g.film, u, v) > lumaAt(g, g.film, ...UV('black')) + 20;
    const o = await grabUntil(page, back, 4000);
    must(back(o), '1배로 돌아오지 않았어요');
    const vb = await page.locator('#viewport').boundingBox();
    await page.mouse.move(vb.x + vb.width / 2, vb.y + vb.height / 2); await page.mouse.wheel(0, -300);
    must(+(await page.getAttribute('#camDial', 'aria-valuenow')) > 1.2, '휠로 줌이 커지지 않았어요');
    await page.focus('#camDial'); await page.keyboard.press('Home');
  });
  await check('노출 보정: 기기가 못 하면 카메라 화면에만 밝기를 더하고 조절 탭의 노출은 그대로 둠', async () => {
    const a = await camGrab(page), g0 = lumaAt(a, a.film, ...UV('grey'));
    await page.click('#camEvBtn'); await page.focus('#camDial'); await page.keyboard.press('PageUp');
    must((await page.locator('#camDialVal').innerText()).startsWith('+1.0'), '노출 보정이 +1.0이 아니에요: ' + await page.locator('#camDialVal').innerText());
    const b = await grabUntil(page, g => lumaAt(g, g.film, ...UV('grey')) > g0 + 20, 4000), g1 = lumaAt(b, b.film, ...UV('grey'));
    must(g1 > g0 + 20, `+1 EV인데 회색 조각 밝기가 ${g0.toFixed(0)}에서 ${g1.toFixed(0)}`);
    await settle(page, 400);
    const st = await page.evaluate(() => JSON.parse(localStorage.getItem('film36.settings')));
    must(!st.adjust || !st.adjust.exposure, '조절 탭의 노출 값이 바뀌었어요');
    await page.keyboard.press('PageDown'); await page.click('#camEvBtn');
    const c = await grabUntil(page, g => Math.abs(lumaAt(g, g.film, ...UV('grey')) - g0) < 6, 4000);
    must(Math.abs(lumaAt(c, c.film, ...UV('grey')) - g0) < 6, '0으로 돌렸는데 밝기가 돌아오지 않았어요');
    return `회색 조각 밝기 ${g0.toFixed(0)} → ${g1.toFixed(0)}`;
  });
  await check('필름 띠 썸네일이 지금 카메라 화면으로 그려짐', async () => {
    const t0 = Date.now(); let n = 0;
    while (Date.now() - t0 < 10000 && (n = await paintedThumbs(page, '#strip')) < 3) await page.waitForTimeout(200);
    must(n >= 3, `그려진 썸네일 ${n}개`);
    // 예시 장면이 아니라 카메라 장면이어야 함: 썸네일 아래쪽이 풀밭의 초록
    const green = await page.evaluate(() => { const c = document.querySelector('#strip .film[data-id="kodak-ektar-100"] canvas'), d = c.getContext('2d').getImageData(170, 110, 8, 8).data; let r = 0, g = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; } return g > r * 1.15 && g > b * 1.15; });
    must(green, '썸네일이 카메라 화면으로 만들어지지 않았어요');
  });
  await check('그래픽 처리가 끊겼다 돌아오면 카메라 화면과 썸네일이 이어짐', async () => {
    await page.evaluate(() => { const c = document.querySelector('#camHost canvas'); window.__lose = c.getContext('webgl2').getExtension('WEBGL_lose_context'); window.__lose.loseContext(); });
    await page.waitForSelector('#glLost', { state: 'attached', timeout: 4000 });
    await page.waitForTimeout(500);
    await page.evaluate(() => window.__lose.restoreContext());
    await page.waitForFunction(() => !document.querySelector('#glLost'), null, { timeout: 8000 });
    const ok = g => gridDiff(g.film, g.raw) > 4 && lumaAt(g, g.film, ...UV('white')) > 170 && chromaAt(g, g.film, ...UV('house')) > 40;
    const g = await grabUntil(page, ok, 10000);
    must(ok(g), '돌아온 뒤 카메라 화면이 그려지지 않아요');
    const t0 = Date.now(); let n = 0;
    while (Date.now() - t0 < 10000 && (n = await paintedThumbs(page, '#strip')) < 3) await page.waitForTimeout(200);
    must(n >= 3, `돌아온 뒤 그려진 썸네일 ${n}개`);
    await clean(page, errors.filter(e => !/CONTEXT_LOST|context lost/i.test(e)));
  });
  await ctx.close();
}

/* ---- 사진 찍기 ---- */
if (want('photo')) {
  const { ctx, page, errors } = await open({ mode: 'camera', dsf: 2, extra: { settings: { lookId: 'o-plain' } } });
  const count = () => page.locator('#shutterCount').innerText();
  const shoot = async (toastRe = /찍었어요\. 사진첩에 저장했어요\./) => {
    const n = await page.evaluate(() => window.__saved.length);
    await page.click('#btnShutter'); await waitSavedN(page, n + 1);
    if (toastRe) await waitToast(page, toastRe);
    await idle(page);
    const f = await savedBuf(page); return { ...f, st: await imgStat(page, f.buf, f.mime) };
  };
  await check('사진 찍기: 필름을 입힌 JPEG를 사진첩에 저장하고 컷 수가 줄어듦', async () => {
    await camLive(page); await grabUntil(page, g => lumaAt(g, g.film, ...UV('white')) > 150);
    must(await count() === '36' && await page.evaluate(() => document.querySelector('#albumThumb').hidden), '처음 상태가 36컷, 빈 현상소 버튼이 아니에요');
    const plain = await shoot();
    must(/^36cut_\d{8}_01\.jpg$/.test(plain.name) && plain.mime === 'image/jpeg', `파일 ${plain.name} ${plain.mime}`);
    must(plain.buf[0] === 0xFF && plain.buf[1] === 0xD8 && plain.buf.at(-2) === 0xFF && plain.buf.at(-1) === 0xD9, 'JPEG 머리와 꼬리가 달라요');
    must(plain.st.w === 1280 && plain.st.h === 960, `3:4인데 사진이 ${plain.st.w}x${plain.st.h}`);
    must(await page.evaluate(() => window.__takePhoto) === 1, '센서 원본으로 찍기인데 takePhoto를 쓰지 않았어요');
    must(await count() === '35' && await page.evaluate(() => JSON.parse(localStorage.getItem('film36.frameNo'))) === 2, '컷 수가 줄지 않았어요');
    must(await page.locator('#albumThumb').isVisible(), '현상소 버튼에 방금 찍은 사진이 안 보여요');
    must(chromaAt(plain.st, plain.st, ...UV('house')) > 50 && lumaAt(plain.st, plain.st, ...UV('white')) > 180 && lumaAt(plain.st, plain.st, ...UV('black')) < 60, '무보정으로 찍은 사진의 색이 장면과 달라요');
    await pickFilm(page, 'ilford-hp5-plus-400');
    await grabUntil(page, g => Math.abs(chromaAt(g, g.film, ...UV('house'))) < 14);
    const bw = await shoot();
    must(Math.abs(chromaAt(bw.st, bw.st, ...UV('house'))) < 14, `흑백 필름으로 찍었는데 빨간 집에 색이 있어요(${chromaAt(bw.st, bw.st, ...UV('house')).toFixed(0)})`);
    must(gridDiff(plain.st, bw.st) > 8, '무보정 사진과 흑백 필름 사진이 같아요');
    must(await count() === '34' && /_02\.jpg$/.test(bw.name), '두 번째 컷 번호가 달라요: ' + bw.name);
    const calls = await page.evaluate(() => window.__calls.map(c => c[0] + ':' + c[1]));
    must(calls[0] === 'open:f1' && calls.at(-1) === 'close:f2' && calls.indexOf('close:f1') < calls.indexOf('open:f2'), '저장 순서가 이상해요: ' + calls.join(' '));
    await pickFilm(page, 'kodak-ektar-100'); await grabUntil(page, g => chromaAt(g, g.film, ...UV('house')) > 40); await settle(page, 3400);
    await shot(page, 'cam-photo.png');
    await clean(page, errors);
    return `${plain.name} ${plain.st.w}x${plain.st.h} ${plain.buf.length}바이트, 빨간 집의 빨강-파랑: 무보정 ${chromaAt(plain.st, plain.st, ...UV('house')).toFixed(0)}, 흑백 ${chromaAt(bw.st, bw.st, ...UV('house')).toFixed(0)}`;
  });
  await check('사진 찍기: 비율과 디지털 줌이 저장한 사진의 구도에 그대로 반영됨', async () => {
    await page.click('#camAspect'); await page.click('#camAspect');
    must(await page.locator('#camAspect').innerText() === '1:1', '1:1로 바뀌지 않았어요');
    await grabUntil(page, g => g.w === g.h, 4000);
    const sq = await shoot();
    must(sq.st.w === 960 && sq.st.h === 960, `1:1인데 사진이 ${sq.st.w}x${sq.st.h}`);
    must(lumaAt(sq.st, sq.st, ...UV('black', ...cropOf(1))) < 60 && chromaAt(sq.st, sq.st, ...UV('house', ...cropOf(1))) > 40, '1:1 사진의 구도가 가운데 기준이 아니에요');
    await page.focus('#camDial'); await page.keyboard.press('PageUp');
    await grabUntil(page, g => lumaAt(g, g.film, (PATCH.black[0] - 400) / 480, (PATCH.black[1] - 240) / 480) < 70, 4000, 2);
    const zm = await shoot();
    must(zm.st.w === 480 && zm.st.h === 480, `1:1에 2배 줌인데 사진이 ${zm.st.w}x${zm.st.h}`);
    must(lumaAt(zm.st, zm.st, (PATCH.black[0] - 400) / 480, (PATCH.black[1] - 240) / 480) < 60, '줌 한 사진의 구도가 뷰파인더와 달라요');
    await page.focus('#camDial'); await page.keyboard.press('Home');
    await page.click('#camAspect'); await page.click('#camAspect');
    must(await page.locator('#camAspect').innerText() === '3:4', '3:4로 돌아오지 않았어요');
    return `1:1 ${sq.st.w}x${sq.st.h}, 2배 줌 ${zm.st.w}x${zm.st.h}`;
  });
  await check('사진 찍기: 빠르게 찍기는 영상의 한 장면을 쓰고, 날짜 각인과 테두리도 들어감', async () => {
    await page.click('#btnPanel'); await settle(page);
    await page.click('#tab-camera'); await page.locator('input[name="camHq"][value="0"]').check({ force: true });
    await page.click('#tab-finish'); await page.locator('#dateOn').check(); await page.locator('input[name="frame"][value="instant"]').check({ force: true });
    await page.keyboard.press('Escape'); await settle(page);
    const before = await page.evaluate(() => window.__takePhoto);
    const f = await shoot();
    must(await page.evaluate(() => window.__takePhoto) === before, '빠르게 찍기인데 takePhoto를 불렀어요');
    must(f.st.w > 1280 && f.st.h > 960 && f.st.h > f.st.w * 0.8, `테두리를 넣었는데 사진이 ${f.st.w}x${f.st.h}`);
    must(lumaAt(f.st, f.st, 0.5, 0.97) > 200, '즉석 사진 테두리의 아래 여백이 밝지 않아요');
    await page.click('#btnPanel'); await settle(page);
    await page.locator('input[name="frame"][value="none"]').check({ force: true }); await page.locator('#dateOn').uncheck();
    await page.click('#tab-camera'); await page.locator('input[name="camHq"][value="1"]').check({ force: true });
    await page.keyboard.press('Escape'); await settle(page);
    await clean(page, errors);
    return `${f.st.w}x${f.st.h}`;
  });
  await check('셀프타이머: 3초 뒤에 찍히고, 셔터를 다시 누르면 취소됨', async () => {
    await page.click('#camTimer');
    must((await page.getAttribute('#camTimer', 'aria-label')).includes('3초'), '타이머가 3초가 아니에요');
    const n = await page.evaluate(() => window.__saved.length), t0 = Date.now();
    await page.click('#btnShutter');
    await page.waitForFunction(() => { const c = document.querySelector('#camCountdown'); return !c.hidden && c.textContent === '3'; }, null, { timeout: 2000 });
    must((await page.getAttribute('#btnShutter', 'aria-label')).includes('취소'), '세는 동안 셔터 이름이 취소가 아니에요');
    await shot(page, 'cam-countdown.png');
    await page.waitForTimeout(1600);
    must(await page.evaluate(() => window.__saved.length) === n, '3초가 되기 전에 찍혔어요');
    await waitSavedN(page, n + 1);
    const took = Date.now() - t0;
    must(took >= 2800, `타이머가 3초인데 ${took}ms 만에 찍혔어요`);
    await idle(page);
    await page.click('#btnShutter');
    await page.waitForSelector('#camCountdown:not([hidden])', { timeout: 2000 });
    await page.waitForTimeout(700);
    await page.click('#btnShutter');
    must(await page.evaluate(() => document.querySelector('#camCountdown').hidden), '취소했는데 숫자가 보여요');
    must((await toastText(page)).includes('셀프타이머를 취소했어요'), '취소 알림이 없어요');
    await page.waitForTimeout(3600);
    must(await page.evaluate(() => window.__saved.length) === n + 1, '취소했는데 찍혔어요');
    must((await page.getAttribute('#btnShutter', 'aria-label')).startsWith('셔터'), '취소 뒤 셔터가 돌아오지 않았어요');
    await page.click('#camTimer'); await page.click('#camTimer');
    must((await page.getAttribute('#camTimer', 'aria-label')).includes('끔'), '타이머가 꺼지지 않았어요');
    await clean(page, errors);
    return `누른 뒤 ${took}ms에 저장`;
  });
  await check('현상소 버튼: 방금 찍은 사진이 현상소에 열리고 카메라를 놓아줌', async () => {
    const painted = await page.evaluate(() => { const c = document.querySelector('#albumThumb'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, seen = new Set(); for (let i = 0; i < d.length; i += 16) seen.add(d[i] >> 4 << 8 | d[i + 1] >> 4 << 4 | d[i + 2] >> 4); return seen.size; });
    must(painted > 4, '현상소 버튼의 사진이 비어 있어요');
    await page.click('#btnAlbum');
    must(await page.evaluate(() => document.querySelector('.app').dataset.mode) === 'photo', '현상소로 넘어가지 않았어요');
    must(await page.evaluate(() => document.querySelector('#sampleBadge').hidden), '찍은 사진이 아니라 예시 장면이 열렸어요');
    await waitHashChange(page, 'empty');
    must(await tracksEnded(page) && await page.evaluate(() => !document.querySelector('body > video') && !document.querySelector('#camHost').firstChild), '현상소로 갔는데 카메라를 놓지 않았어요');
    must((await page.evaluate(() => window.__awake)).at(-1) === false && (await page.evaluate(() => window.__keys)).at(-1) === false, '화면 켜 두기와 볼륨 키 셔터를 끄지 않았어요');
    await page.click('#btnToCamera'); await camLive(page);
    await clean(page, errors);
  });
  await check('36번째 컷을 찍으면 새 롤을 넣음', async () => {
    await page.evaluate(() => localStorage.setItem('film36.frameNo', '36'));
    await page.reload(); await page.waitForFunction(() => document.querySelectorAll('#strip .film').length > 0);
    await camLive(page); await grabUntil(page, g => lumaAt(g, g.film, ...UV('white')) > 150);
    must(await count() === '1', '남은 컷이 1이 아니에요: ' + await count());
    const seed0 = (await page.evaluate(() => JSON.parse(localStorage.getItem('film36.settings')))).seed;
    const f = await shoot(/36컷을 다 찍었어요\. 새 롤을 넣었어요\./);
    must(/_36\.jpg$/.test(f.name), '파일 이름의 컷 번호: ' + f.name);
    must(await count() === '36' && await page.evaluate(() => JSON.parse(localStorage.getItem('film36.frameNo'))) === 37, '새 롤의 첫 컷으로 넘어가지 않았어요');
    await settle(page, 500);
    const seed1 = (await page.evaluate(() => JSON.parse(localStorage.getItem('film36.settings')))).seed;
    must(typeof seed1 === 'number' && seed1 !== seed0, '새 롤인데 입자와 빛샘의 씨앗 값이 그대로예요');
    await clean(page, errors);
  });
  await ctx.close();
}

/* ---- 동영상 녹화 ---- */
if (want('video')) {
  const { ctx, page, errors } = await open({ mode: 'camera', dsf: 2, extra: { store: { cam: { kind: 'video', res: 720, v: 2 } } } });
  const HOUSE = [PATCH.house[0] / 1280, (PATCH.house[1] - 120) / 720];   // 16:9로 잘린 영상(위아래 120px씩 빠짐)에서 빨간 집의 자리
  const record = async (ms, during) => {
    const n = await page.evaluate(() => { window.__types = []; return window.__saved.length; });
    await page.click('#btnShutter'); await waitRec(page, '1');
    const t0 = Date.now();
    if (during) await during();
    await page.waitForTimeout(Math.max(0, ms - (Date.now() - t0)));
    await page.click('#btnShutter'); await waitRec(page, '0'); await waitSavedN(page, n + 1);
    const f = await savedBuf(page), file = path.join(WORK, f.name.replace(/\.\w+$/, '') + '-' + (n + 1) + fileExt(f));
    fs.writeFileSync(file, f.buf);
    return { ...f, file, info: probe(file) };
  };
  let firstFile = '';
  await check('동영상: 720p로 3초 녹화하면 브리지가 조각을 차례로 받아 올바른 파일이 되고, 녹화 중에 필름을 바꿀 수 있음', async () => {
    await camLive(page); await grabUntil(page, g => chromaAt(g, g.film, ...HOUSE) > 30);
    must(await page.evaluate(() => document.querySelector('.app').dataset.kind) === 'video' && await page.locator('#camAspect').innerText() === '9:16' && await page.locator('#camQuality').innerText() === '720p', '동영상, 9:16, 720p로 시작하지 않았어요');
    const gum0 = await page.evaluate(() => window.__gum);
    must(gum0.length >= 1 && gum0.every(c => !c.audio) && gum0.at(-1).video.width.ideal === 1280 && gum0.at(-1).video.height.ideal === 720, '카메라를 켤 때의 요청이 달라요: ' + JSON.stringify(gum0));
    must((await page.evaluate(() => window.__awake)).at(-1) === true, '화면 켜 두기를 청하지 않았어요');
    await settle(page, 600); await shot(page, 'cam-video.png');
    let size = null, locked = null, holdOff = null;
    const f = await record(3300, async () => {
      size = await camGrab(page);
      locked = await page.evaluate(() => ['camAspect', 'camQuality', 'btnKindPhoto', 'btnAlbum'].every(id => document.getElementById(id).disabled) && !document.querySelector('#camTexture').disabled && !document.querySelector('#camRec').hidden);
      await page.waitForTimeout(900);
      await pickFilm(page, 'ilford-hp5-plus-400');
      await page.waitForTimeout(500);
      must(await recState(page) === '1', '필름을 바꿨더니 녹화가 멈췄어요');
      await shot(page, 'cam-recording.png');
      // 녹화 중에 원본 보기를 누르면 녹화되는 화면까지 바뀌므로 받지 않고 까닭을 알려 줌
      const hb = await page.locator('#camHold').boundingBox();
      await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await page.mouse.down();
      await waitToast(page, /녹화 중에는 원본 보기를 쓸 수 없어요/);
      holdOff = await page.evaluate(() => document.querySelector('#camRawTag').hidden);
      await page.mouse.up();
    });
    firstFile = f.file;
    must(size.w === 1280 && size.h === 720, `녹화 중 캔버스가 ${size.w}x${size.h}`);
    must(locked, '녹화 중인데 비율, 해상도, 종류, 현상소 버튼이 잠기지 않았거나 녹화 표시가 없어요');
    must(holdOff, '녹화 중인데 원본 보기가 켜졌어요');
    await waitToast(page, /동영상을 저장했어요\./);
    must(/^36cut_\d{8}_\d{6}\.(mp4|webm)$/.test(f.name) && /^video\/(mp4|webm)$/.test(f.mime) && f.name.endsWith(fileExt(f)), `파일 ${f.name} ${f.mime}`);
    // 조각을 차례로 받았는지: 녹화기가 내놓은 조각을 그대로 이은 것과 브리지가 받은 것이 한 바이트도 다르지 않아야 함
    const rec = await page.evaluate(async () => { const r = window.__rec.at(-1), u8 = new Uint8Array(await new Blob(r.chunks).arrayBuffer()), h = new Uint8Array(await crypto.subtle.digest('SHA-256', u8)); return { n: r.chunks.length, size: u8.length, sha: [...h].map(b => b.toString(16).padStart(2, '0')).join(''), opt: r.opt, tracks: r.tracks, sizes: r.chunks.map(c => c.size) }; });
    const sha = (await import('node:crypto')).createHash('sha256').update(f.buf).digest('hex');
    must(rec.n >= 3 && rec.size === f.buf.length && rec.sha === sha, `녹화기 조각 ${rec.n}개 ${rec.size}바이트와 브리지가 받은 ${f.buf.length}바이트가 달라요`);
    must(f.partLens.every(l => l <= 524288) && f.partLens.length >= rec.n, `브리지에 한 번에 보낸 크기(base64): ${f.partLens.join(',')}`);
    const calls = await page.evaluate(id => window.__calls.filter(c => c[1] === id).map(c => c[0]), f.id);
    must(calls[0] === 'open' && calls.at(-1) === 'close' && calls.slice(1, -1).every(c => c === 'write'), '브리지를 부른 순서: ' + calls.join(' '));
    must(rec.opt.videoBitsPerSecond === Math.round(1280 * 720 * 30 * 0.16) && rec.opt.audioBitsPerSecond === 128000, '녹화 설정: ' + JSON.stringify(rec.opt));
    // 녹화마다 물은 형식을 새로 적음(record가 비움). 크기를 알고 나서 마지막으로 물은 레벨이 그 크기에 맞아야 함
    must(lastLevel(await page.evaluate(() => window.__types)) === '28', '720p인데 마지막으로 물은 H.264 레벨: ' + lastLevel(await page.evaluate(() => window.__types)));
    must([...rec.tracks].sort().join() === 'audio,video', '녹화한 트랙: ' + rec.tracks.join());
    const gum1 = (await page.evaluate(() => window.__gum)).filter(c => c.audio);
    must(gum1.length === 1 && !gum1[0].video && gum1[0].audio.echoCancellation === false && gum1[0].audio.noiseSuppression === false && gum1[0].audio.autoGainControl === false, '마이크 요청이 달라요: ' + JSON.stringify(gum1));
    const I = f.info;
    must(I.v && I.v.width === 1280 && I.v.height === 720, `영상 크기 ${I.v && I.v.width}x${I.v && I.v.height}`);
    must(I.dur >= 2, `길이 ${I.dur.toFixed(2)}초`);
    must(I.a, '소리 녹음을 켰는데 소리 줄기가 없어요');
    const ch = videoChroma(f.file, ...HOUSE);
    must(ch.length >= 20 && ch[2] > 30 && Math.abs(ch.at(-2)) < 14, `녹화 중에 바꾼 필름이 영상에 반영되지 않았어요(처음 ${ch[2]}, 끝 ${ch.at(-2)})`);
    must(await page.evaluate(() => window.__streams.filter(s => s.getAudioTracks().length).every(s => s.getTracks().every(t => t.readyState === 'ended'))), '녹화가 끝났는데 마이크를 놓지 않았어요');
    const or = await page.evaluate(() => window.__orient);
    must(or.join() === 'true,false', '화면 방향 고정 신호: ' + or.join());
    const after = await grabUntil(page, g => Math.abs(g.w / g.h - 16 / 9) < 0.01, 4000);
    must(Math.abs(chromaAt(after, after.film, ...HOUSE)) < 14, '녹화 뒤 뷰파인더가 이어지지 않아요');
    await clean(page, errors);
    return `${f.name} ${I.format.split(',')[0]} ${I.v.codec_name} ${I.v.width}x${I.v.height} ${I.dur.toFixed(2)}초 ${I.frames}장, 소리 ${I.a.codec_name}, 조각 ${rec.n}개, ${f.buf.length}바이트`;
  });
  await check('동영상: 소리 녹음을 끄면 마이크를 청하지 않고 소리 없는 파일이 됨', async () => {
    await page.click('#btnPanel'); await settle(page); await page.click('#tab-camera'); await page.locator('#camRecAudio').uncheck();
    await page.keyboard.press('Escape'); await settle(page);
    const mics = await page.evaluate(() => window.__gum.filter(c => c.audio).length);
    const f = await record(2300);
    must(await page.evaluate(() => window.__gum.filter(c => c.audio).length) === mics, '소리 녹음을 껐는데 마이크를 청했어요');
    must(f.info.v && !f.info.a, '소리 녹음을 껐는데 소리 줄기가 있어요');
    must(f.info.dur >= 1.4 && f.info.v.width === 1280 && f.info.v.height === 720, `길이 ${f.info.dur.toFixed(2)}초, ${f.info.v.width}x${f.info.v.height}`);
    await page.click('#btnPanel'); await settle(page); await page.locator('#camRecAudio').check(); await page.keyboard.press('Escape'); await settle(page);
    await clean(page, errors);
    return `${f.info.v.codec_name} ${f.info.dur.toFixed(2)}초, 소리 없음`;
  });
  await check('동영상: 1:1로 바꾸면 짧은 변 720의 짝수 크기로 녹화됨', async () => {
    await page.click('#camAspect');
    must(await page.locator('#camAspect').innerText() === '1:1', '1:1로 바뀌지 않았어요');
    await grabUntil(page, g => g.w === g.h, 4000);
    const f = await record(1800);
    must(f.info.v.width === 720 && f.info.v.height === 720, `1:1인데 ${f.info.v.width}x${f.info.v.height}`);
    await page.click('#camAspect'); await page.click('#camAspect'); await page.click('#camAspect');
    must(await page.locator('#camAspect').innerText() === '9:16', '9:16으로 돌아오지 않았어요');
    return `${f.info.v.width}x${f.info.v.height}`;
  });
  await check('동영상: 해상도 최대는 4K를 청하고, 자른 그림 그대로(이 카메라는 1280×960) 녹화하며 크기에 맞는 H.264 레벨을 물음', async () => {
    const gumN = () => page.evaluate(() => window.__gum.length);
    const setQ = async label => { const n = await gumN(); await page.click('#camQuality'); must(await page.locator('#camQuality').innerText() === label, `해상도 버튼이 ${label}로 바뀌지 않았어요`); await page.waitForFunction(n => window.__gum.length > n, n, { timeout: 8000 }); await camLive(page); return (await page.evaluate(() => window.__gum)).at(-1).video; };
    const gMax = await setQ('최대');   // 720p 다음은 최대
    must(gMax.width.ideal === 3840 && gMax.height.ideal === 2160, '최대인데 카메라에 청한 크기: ' + JSON.stringify(gMax));
    for (let i = 0; i < 3; i++) await page.click('#camAspect');   // 9:16 → 1:1 → 16:9 → 3:4
    must(await page.locator('#camAspect').innerText() === '3:4', '3:4로 바뀌지 않았어요');
    await grabUntil(page, g => Math.abs(g.w / g.h - 4 / 3) < 0.01, 4000);
    const f = await record(1800);
    must(f.info.v.width === 1280 && f.info.v.height === 960, `최대인데 ${f.info.v.width}x${f.info.v.height}로 녹화했어요`);
    await waitToast(page, /동영상을 저장했어요\. \(1280×960\)/);
    const rec = await page.evaluate(() => ({ opt: window.__rec.at(-1).opt, types: window.__types }));
    must(rec.opt.videoBitsPerSecond === Math.round(1280 * 960 * 30 * 0.16), '녹화 설정: ' + JSON.stringify(rec.opt));
    // 1280×960은 16×16 블록 4800개라 레벨 4.0(8192개까지)에 들어감. 더 높은 레벨을 괜히 청하지 않아야 함
    must(lastLevel(rec.types) === '28' && !rec.types.some(t => /avc1\.6400(2A|3\d)/.test(t)), '1280×960인데 H.264 레벨 4.0이 아닌 형식을 물었어요: ' + [...new Set(rec.types)].join(' | '));
    await page.click('#camAspect');
    must(await page.locator('#camAspect').innerText() === '9:16', '9:16으로 돌아오지 않았어요');
    const g1080 = await setQ('1080p'), g720 = await setQ('720p');
    must(g1080.width.ideal === 1920 && g1080.height.ideal === 1080 && g720.width.ideal === 1280 && g720.height.ideal === 720, '1080p와 720p에서 청한 크기: ' + JSON.stringify([g1080, g720]));
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('film36.cam')));
    must(stored.res === 720 && stored.v === 2, '해상도 설정이 저장되지 않았어요: ' + JSON.stringify(stored));
    await clean(page, errors);
    return `${f.info.v.width}x${f.info.v.height}, ${(rec.opt.videoBitsPerSecond / 1e6).toFixed(1)}Mbps`;
  });
  await check('동영상: 화면이 가려지면 녹화를 마무리해 저장하고 카메라를 놓았다가, 돌아오면 다시 켬', async () => {
    const n = await page.evaluate(() => window.__saved.length);
    await page.click('#btnShutter'); await waitRec(page, '1'); await page.waitForTimeout(1800);
    const hide = on => page.evaluate(on => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => on }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (on ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }, on);
    await hide(true);
    await waitRec(page, '0'); await waitSavedN(page, n + 1);
    const f = await savedBuf(page), file = path.join(WORK, 'hidden' + fileExt(f)); fs.writeFileSync(file, f.buf);
    const I = probe(file);
    must(I.v && I.dur >= 0.8 && I.a, `가려질 때 마무리한 파일: 길이 ${I.dur.toFixed(2)}초`);
    must((await toastText(page)).includes('화면이 가려져서 녹화를 마쳤어요'), '알림: ' + await toastText(page));
    must(await tracksEnded(page) && await page.evaluate(() => !document.querySelector('body > video') && !document.querySelector('#camHost').firstChild), '화면이 가려졌는데 카메라와 마이크를 놓지 않았어요');
    must((await page.evaluate(() => window.__awake)).at(-1) === false, '화면 켜 두기를 풀지 않았어요');
    await hide(false);
    await camLive(page); await grabUntil(page, g => lumaAt(g, g.film, 0.5, 0.2) > 40, 6000);
    must((await page.evaluate(() => window.__awake)).at(-1) === true, '돌아왔는데 화면 켜 두기를 다시 청하지 않았어요');
    await clean(page, errors);
    return `${I.dur.toFixed(2)}초까지 저장`;
  });
  await check('동영상: 저장이 실패하면 녹화를 멈추고 쓰다 만 파일을 버림', async () => {
    const n = await page.evaluate(() => window.__saved.length);
    await page.evaluate(() => { window.__failWrite = true; });
    await page.click('#btnShutter'); await waitRec(page, '1');
    await waitRec(page, '0', 8000);
    await waitToast(page, /동영상을 저장하지 못했어요/);
    await page.evaluate(() => { window.__failWrite = false; });
    const calls = await page.evaluate(() => { const id = window.__calls.filter(c => c[0] === 'open').at(-1)[1]; return window.__calls.filter(c => c[1] === id).map(c => c[0]); });
    must(calls.at(-1) === 'cancel' && !calls.includes('close'), '실패한 파일을 버리지 않았어요: ' + calls.join(' '));
    must(await page.evaluate(() => window.__saved.length) === n, '실패했는데 저장된 것으로 남았어요');
    await idle(page);
    must(await page.evaluate(() => window.__streams.filter(s => s.getAudioTracks().length).every(s => s.getTracks().every(t => t.readyState === 'ended'))), '실패 뒤 마이크를 놓지 않았어요');
    const f = await record(1500);
    must(f.info.v && f.info.dur > 0.5, '실패한 다음 녹화가 되지 않아요');
    await clean(page, errors);
  });
  await ctx.close();
  if (firstFile) console.log('      ffprobe: ' + execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=format_name,size:stream=index,codec_type,codec_name,profile,width,height,pix_fmt,r_frame_rate,sample_rate,channels', '-of', 'compact', firstFile], { encoding: 'utf8' }).trim().split('\n').join('\n               '));
}

/* ---- 최대 해상도: 설정 옮기기, 돌아간 정지 사진, 정지 사진이 작을 때 큰 장면으로 대신하기, 4K 녹화 ---- */
if (want('maxres')) {
  // 영상 크기를 바꾸는 요청(줌 같은 기기 조작은 빼고)을 적어 두고, 정지 사진을 실패시키거나 돌려서 내줄 수 있게 함
  const spy = () => {
    window.__apply = []; window.__rot = 0; window.__stillFail = false; window.__stillSmall = false; window.__gumDelay = 0;
    // 카메라를 켜는 데 시간이 걸리는 기기: 영상 요청의 답을 __gumDelay(ms)만큼 늦춤
    const md = navigator.mediaDevices, gum1 = md.getUserMedia.bind(md);
    md.getUserMedia = async c => { const s = await gum1(c); if (c && c.video && window.__gumDelay) await new Promise(r => setTimeout(r, window.__gumDelay)); return s; };
    const P = MediaStreamTrack.prototype, app0 = P.applyConstraints;
    P.applyConstraints = function (c) { if (this.kind === 'video' && c && !c.advanced) window.__apply.push(JSON.parse(JSON.stringify(c))); return app0.call(this, c); };
    // 큰 영상을 청하면 화각이 더 좁은 센서 모드로 바뀌는(또는 줌이 걸린 채 오는) 기기: __tight가 켜져 있으면 큰 영상에서는 가운데 75%만 보이게 함
    const C2 = CanvasRenderingContext2D.prototype, draw0 = C2.drawImage;
    C2.drawImage = function (src, ...a) {
      if (window.__tight && src instanceof HTMLVideoElement && src.videoWidth > 1920 && a.length === 4) { const w = src.videoWidth, h = src.videoHeight; return draw0.call(this, src, w * 0.125, h * 0.125, w * 0.75, h * 0.75, a[0], a[1], a[2], a[3]); }
      return draw0.call(this, src, ...a);
    };
    window.__tight = false;
    if (!window.ImageCapture) return;
    const tp = ImageCapture.prototype.takePhoto;
    ImageCapture.prototype.takePhoto = async function (...a) {
      if (window.__stillFail) throw new DOMException('no still', 'NotSupportedError');
      const blob = await tp.apply(this, a), rot = window.__rot;
      if (window.__stillSmall) {   // 정지 사진을 영상의 한 장면만 한 크기로만 주는 기기
        const st = this.track.getSettings(), bm = await createImageBitmap(blob), c = document.createElement('canvas'); c.width = st.width; c.height = st.height;
        c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height);
        return new Promise(r => c.toBlob(r, 'image/jpeg', 0.95));
      }
      if (!rot) return blob;
      // 영상보다 두 배 큰 사진이 90도 돌아간 채 오는 기기(rot 1: 시계 방향, 3: 반시계 방향)
      const bm = await createImageBitmap(blob), c = document.createElement('canvas'); c.width = bm.height * 2; c.height = bm.width * 2;
      const x = c.getContext('2d'); x.translate(c.width / 2, c.height / 2); x.rotate(rot * Math.PI / 2); x.scale(2, 2); x.drawImage(bm, -bm.width / 2, -bm.height / 2);
      return new Promise(r => c.toBlob(r, 'image/jpeg', 0.95));
    };
  };
  const snap = async (page, ms = 25000) => {
    const n = await page.evaluate(() => window.__saved.length);
    await page.click('#btnShutter'); await waitSavedN(page, n + 1, ms);
    const toast = await toastText(page);
    await idle(page);
    const f = await savedBuf(page); return { ...f, toast, st: await imgStat(page, f.buf, f.mime) };
  };
  {
    // v1.2 첫 판이 저장한 설정(판 번호가 없음): 720p, 빠르게 찍기
    const { ctx, page, errors } = await open({ mode: 'camera', extra: { store: { cam: { kind: 'video', res: 720, hq: false } } } });
    await check('최대 해상도(설정): 예전 설정은 한 번만 최대와 센서 원본으로 옮기고, 그 뒤에 고른 값은 다시 열어도 그대로임', async () => {
      await camLive(page);
      must(await page.locator('#camQuality').innerText() === '최대', '예전 설정인데 해상도가 ' + await page.locator('#camQuality').innerText());
      const g0 = (await page.evaluate(() => window.__gum)).at(-1).video;
      must(g0.width.ideal === 3840 && g0.height.ideal === 2160, '카메라에 청한 크기: ' + JSON.stringify(g0));
      // 처음에는 앞뒤가 꼭 맞는 카메라를, 1초에 20장면 이상 내는 크기로 청함. 그런 카메라가 없다고 하면 조건을 풀어 다시 청함
      const first = (await page.evaluate(() => window.__gum)).find(c => c.video).video;
      must(first.facingMode.exact === 'environment' && first.frameRate.min === 20 && first.width.ideal === 3840, '처음 청한 조건: ' + JSON.stringify(first));
      await page.click('#btnPanel'); await settle(page); await page.click('#tab-camera');
      const radios = () => page.evaluate(() => [document.querySelector('input[name="camRes"]:checked').value, document.querySelector('input[name="camHq"]:checked').value]);
      must((await radios()).join() === 'max,1', '설정 탭의 해상도와 사진 화질: ' + await radios());
      const n = await page.evaluate(() => window.__gum.length);
      await page.locator('input[name="camRes"][value="1080"]').check({ force: true });
      await page.waitForFunction(n => window.__gum.length > n, n, { timeout: 8000 });
      await page.keyboard.press('Escape'); await settle(page); await camLive(page);
      must(await page.locator('#camQuality').innerText() === '1080p', '설정 탭에서 1080p를 골랐는데 버튼이 ' + await page.locator('#camQuality').innerText());
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('film36.cam')));
      must(stored.res === 1080 && stored.v === 2 && stored.hq === true, '저장한 설정: ' + JSON.stringify(stored));
      await page.reload();
      await page.waitForFunction(() => document.querySelector('.app').dataset.mode && document.querySelectorAll('#strip .film').length > 0);
      await camLive(page);
      must(await page.locator('#camQuality').innerText() === '1080p', '다시 열었더니 해상도가 ' + await page.locator('#camQuality').innerText());
      const g1 = (await page.evaluate(() => window.__gum)).at(-1).video;
      must(g1.width.ideal === 1920 && g1.height.ideal === 1080, '다시 연 뒤 청한 크기: ' + JSON.stringify(g1));
      await clean(page, errors);
    });
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await open({ mode: 'camera', init: spy, extra: { settings: { lookId: 'o-plain' } } });
    await check('최대 해상도(사진): 정지 사진이 돌아간 채 와도 버리지 않고 장면에 맞게 바로 세워 큰 사진으로 저장함', async () => {
      await camLive(page); await grabUntil(page, g => lumaAt(g, g.film, ...UV('white')) > 150);
      const plain = await snap(page);
      must(plain.st.w === 1280 && plain.st.h === 960 && /\(1280×960\)/.test(plain.toast), `그대로 온 정지 사진: ${plain.st.w}x${plain.st.h}, 알림 "${plain.toast}"`);
      const out = [];
      for (const rot of [1, 3]) {
        await page.evaluate(r => { window.__rot = r; }, rot);
        const f = await snap(page);
        must(f.st.w === 2560 && f.st.h === 1920, `돌아간 사진(${rot})을 ${f.st.w}x${f.st.h}로 저장했어요`);
        must(/찍었어요\. 사진첩에 저장했어요\. \(2560×1920\)/.test(f.toast), '알림에 저장한 크기가 없어요: ' + f.toast);
        must(chromaAt(f.st, f.st, ...UV('house')) > 50 && lumaAt(f.st, f.st, ...UV('white')) > 180 && lumaAt(f.st, f.st, ...UV('black')) < 60, `돌아간 사진(${rot})을 바로 세우지 못했어요`);
        must(gridDiff(plain.st, f.st) < 6, `바로 세운 사진(${rot})이 그대로 찍은 사진과 달라요(${gridDiff(plain.st, f.st).toFixed(1)})`);
        out.push(`${rot === 1 ? '시계' : '반시계'} 방향 ${f.st.w}x${f.st.h}`);
      }
      // 이 카메라는 1280×960보다 큰 영상을 못 내므로 영상 크기를 바꿔 보지 않아야 함(괜히 기다리게 하지 않음)
      must((await page.evaluate(() => window.__apply)).length === 0, '더 커질 여지가 없는데 영상 크기를 바꿨어요: ' + JSON.stringify(await page.evaluate(() => window.__apply)));
      await clean(page, errors);
      return out.join(', ');
    });
    await ctx.close();
  }
  // 두 배 장면(2560×1920)을 내주는 가짜 카메라: 뷰파인더는 1920×1440으로 줄여 받고, 영상을 가장 크게 청하면 2560×1920이 옴
  makeScene2x();
  const b4 = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-video-capture=' + SCENE2X, ...GL_ARGS] });
  {
    const { ctx, page, errors } = await open({ from: b4, mode: 'camera', init: spy, extra: { settings: { lookId: 'o-plain' } } });
    const size = () => page.evaluate(() => { const s = window.__streams.at(-1).getVideoTracks()[0].getSettings(); return [s.width, s.height]; });
    const backTo = ([w, h]) => page.waitForFunction(([w, h]) => { const s = window.__streams.at(-1).getVideoTracks()[0].getSettings(); return s.width === w && s.height === h; }, [w, h], { timeout: 8000 });
    const looksRight = st => chromaAt(st, st, ...UV('house')) > 50 && lumaAt(st, st, ...UV('white')) > 180 && lumaAt(st, st, ...UV('black')) < 60;
    let view = null;
    await check('최대 해상도(사진): 정지 사진이 영상만 하거나 실패하면 영상을 잠깐 가장 크게 바꿔 잡은 큰 장면을 저장하고 되돌리며, 정지 사진이 크면 영상을 건드리지 않음', async () => {
      await camLive(page); await grabUntil(page, g => lumaAt(g, g.film, ...UV('white')) > 150);
      view = await size();
      must(view.join('x') === '1920x1440', `뷰파인더 영상이 ${view.join('x')}`);
      const out = [], names = { big: '큰 정지 사진', small: '영상만 한 정지 사진', fail: '정지 사진 실패' };
      for (const mode of ['big', 'small', 'fail']) {
        await page.evaluate(m => { window.__stillSmall = m === 'small'; window.__stillFail = m === 'fail'; window.__apply = []; }, mode);
        const f = await snap(page, 90000);
        must(f.st.w === 2560 && f.st.h === 1920, `${names[mode]}: 영상 ${view.join('x')}, 카메라의 가장 큰 크기 2560x1920인데 사진이 ${f.st.w}x${f.st.h}`);
        must(f.toast.includes('(2560×1920)'), '알림에 저장한 크기가 없어요: ' + f.toast);
        must(looksRight(f.st), `${names[mode]}: 저장한 사진의 구도나 색이 장면과 달라요`);
        const ap = await page.evaluate(() => window.__apply);
        // 정지 사진이 이미 충분히 크면 영상 크기를 건드리지 않고, 작거나 없으면 가장 큰 크기를 청했다가 뷰파인더 크기로 되돌림
        const swapped = ap.length === 2 && ap[0].width.ideal === 2560 && ap[0].height.ideal === 1920 && ap[1].width.ideal === 1920 && ap[1].height.ideal === 1440;
        must(mode === 'big' ? ap.length === 0 : swapped, `${names[mode]}: 영상 크기를 바꾼 요청 ${JSON.stringify(ap)}`);
        await backTo(view);
        out.push(`${names[mode]} → ${f.st.w}x${f.st.h}${ap.length ? '(영상을 키워 잡음)' : ''}`);
      }
      await camLive(page);
      const g = await grabUntil(page, g => lumaAt(g, g.film, ...UV('white')) > 150, 6000);   // 큰 장면을 잡는 동안 멈춰 둔 뷰파인더가 다시 그려지는지
      must(lumaAt(g, g.film, ...UV('white')) > 150, '큰 장면을 잡은 뒤 뷰파인더가 이어지지 않아요');
      await clean(page, errors);
      return `뷰파인더 영상 ${view.join('x')}, ` + out.join(', ');
    });
    await check('최대 해상도(사진): 크게 잡은 장면의 구도가 셔터를 누른 순간과 다르면(화각이 좁아짐) 쓰지 않고 셔터 순간의 사진을 저장함', async () => {
      await page.evaluate(() => { window.__stillSmall = false; window.__stillFail = true; window.__tight = true; window.__apply = []; });
      const f = await snap(page, 90000);
      const ap = await page.evaluate(() => window.__apply);
      must(ap.length === 2 && ap[0].width.ideal === 2560 && ap[1].width.ideal === 1920, '큰 장면을 잡아 보지 않았거나 되돌리지 않았어요: ' + JSON.stringify(ap));
      must(f.st.w === 1920 && f.st.h === 1440, `구도가 다른 큰 장면을 걸러 내지 못했어요: ${f.st.w}x${f.st.h}`);
      must(looksRight(f.st), '저장한 사진의 구도가 셔터를 누른 순간과 달라요');
      await page.evaluate(() => { window.__tight = false; window.__stillFail = false; });
      await backTo(view); await camLive(page);
      await clean(page, errors);
      return `${f.st.w}x${f.st.h}로 저장`;
    });
    await ctx.close();
  }
  await b4.close();
  // 크로미움의 기본 가짜 카메라: 영상을 3840×2160까지 내줌(장면은 움직이는 그림 한 가지)
  const b3 = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', ...GL_ARGS] });
  {
    // 카메라가 늦게 켜지는 기기에서 켜지는 도중에 사진과 동영상을 바꿈
    const { ctx, page, errors } = await open({ from: b3, mode: 'camera', init: spy });
    await check('최대 해상도(켜는 도중 바꾸기): 카메라를 켜는 도중에 사진과 동영상을 바꿔도 마지막에 고른 쪽의 크기로 켜짐', async () => {
      await camLive(page);
      const last = async () => { const s = await page.evaluate(() => { const t = window.__streams.at(-1).getVideoTracks()[0], s = t.getSettings(); return { w: s.width, h: s.height, live: t.readyState === 'live' }; }); return s; };
      const kind = () => page.evaluate(() => document.querySelector('.app').dataset.kind);
      await page.evaluate(() => { window.__gumDelay = 700; });
      // 사진 → 동영상을 누르고, 동영상용 영상이 오기 전에 다시 사진을 누름
      await page.click('#btnKindVideo'); await page.waitForTimeout(120); await page.click('#btnKindPhoto');
      must(await kind() === 'photo', '사진으로 돌아오지 않았어요');
      await camLive(page, 20000); await settle(page, 1200); await camLive(page, 20000);
      const p1 = await last(), g1 = (await page.evaluate(() => window.__gum)).at(-1).video;
      must(g1.width.ideal === 1920 && g1.height.ideal === 1440 && p1.live && p1.w * p1.h <= 1920 * 1440, `사진인데 마지막으로 청한 크기 ${JSON.stringify([g1.width, g1.height])}, 영상 ${p1.w}x${p1.h}`);
      // 사진 → 동영상 → 사진 → 동영상을 잇달아 누름: 마지막은 동영상
      await page.click('#btnKindVideo'); await page.waitForTimeout(120); await page.click('#btnKindPhoto'); await page.waitForTimeout(60); await page.click('#btnKindVideo');
      must(await kind() === 'video', '동영상으로 바뀌지 않았어요');
      await page.waitForFunction(() => { const s = window.__streams.at(-1); if (!s) return false; const t = s.getVideoTracks()[0], st = t.getSettings(); return t.readyState === 'live' && st.width === 3840 && st.height === 2160 && document.querySelector('#camMsg').hidden; }, null, { timeout: 25000 });
      const g2 = (await page.evaluate(() => window.__gum)).at(-1).video;
      must(g2.width.ideal === 3840 && g2.height.ideal === 2160, '동영상인데 마지막으로 청한 크기: ' + JSON.stringify([g2.width, g2.height]));
      // 놓아 버린 영상이 켜진 채 남아 있으면 안 됨
      const liveN = await page.evaluate(() => window.__streams.filter(s => s.getVideoTracks().some(t => t.readyState === 'live')).length);
      must(liveN === 1, `켜진 카메라 영상이 ${liveN}개예요`);
      await page.evaluate(() => { window.__gumDelay = 0; });
      await clean(page, errors);
      return `사진 ${p1.w}x${p1.h}, 동영상 3840x2160`;
    });
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await open({ from: b3, mode: 'camera', init: spy });
    await check('최대 해상도(동영상): 처음 쓰는 기기는 최대로 시작해 4K로 녹화하고, 장면을 놓치면 알림으로 알려 줌', async () => {
      await page.click('#btnKindVideo');
      await page.waitForFunction(() => document.querySelector('.app').dataset.kind === 'video' && !document.querySelector('#camQuality').hidden);
      await camLive(page, 30000);
      must(await page.locator('#camQuality').innerText() === '최대', '처음 쓰는데 해상도가 ' + await page.locator('#camQuality').innerText());
      const g = (await page.evaluate(() => window.__gum)).at(-1).video;
      must(g.width.ideal === 3840 && g.height.ideal === 2160, '카메라에 청한 크기: ' + JSON.stringify(g));
      const src = await page.evaluate(() => { const s = window.__streams.at(-1).getVideoTracks()[0].getSettings(); return [s.width, s.height]; });
      must(src.join('x') === '3840x2160', '카메라가 내준 영상: ' + src.join('x'));
      const n = await page.evaluate(() => window.__saved.length);
      await page.click('#btnShutter'); await waitRec(page, '1', 60000);
      await page.waitForTimeout(4500);
      await page.click('#btnShutter'); await waitRec(page, '0', 60000); await waitSavedN(page, n + 1, 90000);
      const toast = await toastText(page);
      const f = await savedBuf(page), file = path.join(WORK, 'max-4k' + fileExt(f)); fs.writeFileSync(file, f.buf);
      const I = probe(file), rec = await page.evaluate(() => ({ opt: window.__rec.at(-1).opt, types: window.__types }));
      must(I.v && I.v.width === 3840 && I.v.height === 2160, `녹화한 크기 ${I.v && I.v.width}x${I.v && I.v.height}`);
      must(/동영상을 저장했어요\. \(3840×2160\)/.test(toast), '알림에 녹화한 크기가 없어요: ' + toast);
      must(lastLevel(rec.types) === '33', '4K인데 마지막으로 물은 H.264 레벨이 5.1이 아니에요: ' + [...new Set(rec.types)].join(' | '));
      must(rec.opt.videoBitsPerSecond === Math.round(3840 * 2160 * 30 * 0.16), '녹화 설정: ' + JSON.stringify(rec.opt));
      // 소프트웨어로 그리는 시험 환경은 4K를 1초에 20장면씩 그리지 못하므로, 장면을 놓쳤다는 안내가 함께 나와야 함
      must(I.frames / Math.max(I.dur, 0.1) >= 20 || /1초에 \d+장면만 담겼어요\. (설정에서 동영상 해상도를 낮추면 더 부드러워요|어두운 곳이 아니었다면 설정에서 동영상 해상도를 낮춰 보세요)\./.test(toast), `장면을 놓쳤는데(${I.frames}장, ${I.dur.toFixed(2)}초) 알려 주지 않았어요: ${toast}`);
      await clean(page, errors);
      return `${I.v.codec_name} ${I.v.width}x${I.v.height} ${I.dur.toFixed(2)}초 ${I.frames}장, ${f.buf.length}바이트, 알림 "${toast}"`;
    });
    await ctx.close();
  }
  await b3.close();
}

/* ---- 안드로이드 저장 창구(src/bridge.js의 Film36Sink)를 직접 불러 봄 ---- */
if (want('sink')) {
  const { ctx, page, errors } = await open({ mode: 'photo' });
  await check('Film36Sink: 쓰기를 부른 차례대로 393216바이트 이하로 잘라 보내고 사이사이 쉬며, 닫으면 saved', async () => {
    const r = await page.evaluate(async () => {
      const rnd = n => { const u = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(u.subarray(i, Math.min(n, i + 65536))); return u; };
      const parts = [rnd(1000000), rnd(10), rnd(393216), rnd(393217), rnd(0), rnd(70000)];
      // 쓰기 사이에 다른 일이 끼어들 틈을 주는지: 따로 도는 박자를 세어 브리지에 쓸 때마다 적어 둠
      let tick = 0, on = true; const ch = new MessageChannel(); ch.port1.onmessage = () => { tick++; if (on) ch.port2.postMessage(0); }; ch.port2.postMessage(0);
      const A = window.Film36Android, write0 = A.write, ticks = []; A.write = (id, b) => { ticks.push(tick); return write0(id, b); };
      const sink = await window.Film36Sink.open('t.bin', 'application/octet-stream');
      const done = [], ps = parts.map((p, i) => sink.write(new Blob([p])).then(() => done.push(i)));   // 기다리지 않고 한꺼번에 부름
      const closed = await sink.close(); await Promise.all(ps); on = false; A.write = write0;
      const f = window.__saved.at(-1), total = parts.reduce((n, p) => n + p.length, 0), want = new Uint8Array(total); let o = 0; for (const p of parts) { want.set(p, o); o += p.length; }
      const got = new Uint8Array(total + 8); o = 0; for (const b of f.parts) { const bin = atob(b); for (let i = 0; i < bin.length; i++) got[o++] = bin.charCodeAt(i); }
      let same = o === total; for (let i = 0; same && i < total; i++) if (got[i] !== want[i]) same = false;
      const late = [await sink.write(new Blob(['x'])).then(() => 'ok', () => 'rejected'), await sink.close().then(() => 'ok', () => 'rejected')];
      return { closed, same, done, raw: f.parts.map(b => atob(b).length), calls: window.__calls.filter(c => c[1] === f.id).map(c => c[0]).join(' '), name: f.name, mime: f.mime, ticks, late };
    });
    must(r.closed === 'saved' && r.name === 't.bin' && r.mime === 'application/octet-stream', `닫은 결과 ${r.closed}, ${r.name}, ${r.mime}`);
    must(r.same, '받은 바이트가 쓴 차례와 달라요');
    must(r.done.join() === '0,1,2,3,4,5', '쓰기가 끝난 차례: ' + r.done.join());
    must(r.raw.join() === '393216,393216,213568,10,393216,393216,1,70000', '잘라 보낸 크기: ' + r.raw.join());
    must(/^open( write){8} close$/.test(r.calls), '브리지를 부른 차례: ' + r.calls);
    must(r.ticks.every((t, i) => i === 0 || t > r.ticks[i - 1]), '조각 사이에 쉬지 않았어요: ' + r.ticks.join());
    must(r.late.join() === 'rejected,rejected', '닫은 뒤의 쓰기와 닫기를 거절하지 않았어요');
    await clean(page, errors);
    return `조각 ${r.raw.length}개`;
  });
  await check('Film36Sink: 쓰기가 실패하면 닫기가 거절되고 파일을 버림, 그만두기는 cancel을 쓰고 없으면 닫기만 함', async () => {
    const r = await page.evaluate(async () => {
      const A = window.Film36Android, S = window.Film36Sink, callsOf = id => window.__calls.filter(c => c[1] === id).map(c => c[0]).join(' '), lastId = () => window.__calls.filter(c => c[0] === 'open').at(-1)[1];
      const n = window.__saved.length, out = {};
      window.__failWrite = true;
      let s = await S.open('a.mp4', 'video/mp4'); const id1 = lastId();
      out.w1 = await s.write(new Blob([new Uint8Array(10)])).then(() => 'ok', () => 'rejected');
      out.w2 = await s.write(new Blob([new Uint8Array(10)])).then(() => 'ok', () => 'rejected');
      out.c1 = await s.close().then(v => v, () => 'rejected');
      window.__failWrite = false; await new Promise(r => setTimeout(r, 20)); out.calls1 = callsOf(id1);
      s = await S.open('b.mp4', 'video/mp4'); const id2 = lastId();
      const big = s.write(new Blob([new Uint8Array(900000)])).then(() => 'ok', () => 'rejected'), ab = s.abort();
      out.w3 = await big; await ab; out.calls2 = callsOf(id2);
      out.w4 = await s.write(new Blob(['x'])).then(() => 'ok', () => 'rejected');
      const cancel = A.cancel; A.cancel = undefined;   // 지우는 기능이 없는 옛 앱
      s = await S.open('c.mp4', 'video/mp4'); const id3 = lastId(); await s.write(new Blob(['abc'])); await s.abort(); out.calls3 = callsOf(id3);
      A.cancel = cancel;
      const open0 = A.open; A.open = () => ''; out.open = await S.open('d.mp4', 'video/mp4').then(() => 'ok', () => 'rejected'); A.open = open0;
      out.saved = window.__saved.slice(n).map(f => f.name).join();
      return out;
    });
    must(r.w1 === 'rejected' && r.w2 === 'rejected' && r.c1 === 'rejected', `실패한 쓰기와 닫기: ${r.w1}, ${r.w2}, ${r.c1}`);
    must(r.calls1 === 'open write cancel', '실패한 파일을 부른 차례: ' + r.calls1);
    must(r.w3 === 'rejected' && /^open( write)* cancel$/.test(r.calls2) && r.w4 === 'rejected', `그만둔 파일: ${r.w3}, ${r.calls2}, ${r.w4}`);
    must(r.calls3 === 'open write close' && r.saved === 'c.mp4', `cancel이 없는 앱: ${r.calls3}, 저장된 파일 ${r.saved}`);
    must(r.open === 'rejected', '파일을 열지 못했는데 거절하지 않았어요');
    await clean(page, errors);
  });
  await ctx.close();
}

/* ---- 브리지가 없는 브라우저: 모아 두었다가 한 번에 저장 ---- */
if (want('nobridge')) {
  const { ctx, page, errors } = await open({ mode: 'camera', bridge: false, extra: { store: { cam: { kind: 'video' } } } });
  await check('브리지가 없으면 녹화한 조각을 모아 Blob 하나로 내려받음', async () => {
    await camLive(page); await grabUntil(page, g => lumaAt(g, g.film, 0.5, 0.2) > 40);
    must(await page.evaluate(() => !window.Film36Android && !window.Film36Sink), '브리지가 없어야 하는 시험이에요');
    await page.click('#btnShutter'); await waitRec(page, '1'); await page.waitForTimeout(2600);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('#btnShutter')]);
    must(/^36cut_\d{8}_\d{6}\.(mp4|webm)$/.test(dl.suggestedFilename()), '내려받는 이름: ' + dl.suggestedFilename());
    const file = path.join(WORK, 'download' + path.extname(dl.suggestedFilename())); await dl.saveAs(file);
    const I = probe(file), size = fs.statSync(file).size;
    const blobs = await page.evaluate(() => window.__blobs.filter(b => b.type.startsWith('video/'))), chunks = await page.evaluate(() => window.__rec.at(-1).chunks.length);
    must(blobs.length === 1 && blobs[0].size === size, `동영상 Blob ${blobs.length}개, ${blobs[0] && blobs[0].size}바이트(파일 ${size}바이트)`);
    must(chunks >= 2, `조각이 ${chunks}개뿐이에요`);
    must(I.v && I.v.width === 1280 && I.v.height === 720 && I.dur >= 1.5 && I.a, `파일: ${I.v && I.v.width}x${I.v && I.v.height}, ${I.dur.toFixed(2)}초`);
    await waitToast(page, /동영상을 저장했어요\./);
    await clean(page, errors);
    return `조각 ${chunks}개를 Blob 하나(${size}바이트)로, ${I.dur.toFixed(2)}초`;
  });
  await check('브리지가 없어도 사진을 찍으면 JPEG를 내려받음', async () => {
    await idle(page);
    await page.click('#btnKindPhoto');
    await page.waitForFunction(() => document.querySelector('.app').dataset.kind === 'photo');
    await camLive(page); await grabUntil(page, g => g.w / g.h < 1.4 && lumaAt(g, g.film, 0.5, 0.2) > 40);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('#btnShutter')]);
    must(/^36cut_\d{8}_01\.jpg$/.test(dl.suggestedFilename()), '내려받는 이름: ' + dl.suggestedFilename());
    const file = path.join(WORK, 'download.jpg'); await dl.saveAs(file);
    const b = fs.readFileSync(file), st = await imgStat(page, b, 'image/jpeg');
    must(st.w === 1280 && st.h === 960, `사진이 ${st.w}x${st.h}`);
    await clean(page, errors);
  });
  await ctx.close();
}

/* ---- 없는 기능이 있어도 멈추지 않는지 ---- */
if (want('robust')) {
  {
    const { ctx, page, errors } = await open({ mode: 'camera', init: () => { delete window.MediaRecorder; delete window.ImageCapture; delete HTMLCanvasElement.prototype.captureStream; try { Object.defineProperty(Navigator.prototype, 'wakeLock', { configurable: true, get: () => undefined }); } catch { /* 못 지우면 그대로 */ } window.Film36Android.keepAwake = undefined; window.Film36Android.lockOrientation = undefined; window.Film36Android.setShutterKeys = undefined; } });
    await check('녹화기, ImageCapture, captureStream, 화면 켜 두기가 없어도 사진은 찍히고 동영상은 못 쓴다고 알려 줌', async () => {
      await camLive(page); await grabUntil(page, g => lumaAt(g, g.film, 0.5, 0.2) > 40);
      await page.click('#btnKindVideo');
      await waitToast(page, /이 기기에서는 동영상 녹화를 쓸 수 없어요\./);
      must(await page.evaluate(() => document.querySelector('.app').dataset.kind) === 'photo', '녹화를 못 하는데 동영상으로 넘어갔어요');
      const n = await page.evaluate(() => window.__saved.length);
      await page.click('#btnShutter'); await waitSavedN(page, n + 1);
      const f = await savedBuf(page), st = await imgStat(page, f.buf, f.mime);
      must(st.w === 1280 && st.h === 960, `사진이 ${st.w}x${st.h}`);
      await clean(page, errors);
    });
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await open({ mode: 'camera', bridge: false, init: () => { try { Object.defineProperty(Navigator.prototype, 'mediaDevices', { configurable: true, get: () => undefined }); } catch { /* 못 지우면 그대로 */ } } });
    await check('카메라 기능이 아예 없는 브라우저: 현상소로 시작하고, 찍기 화면은 쓸 수 없다고 알려 줌', async () => {
      must(await page.evaluate(() => document.querySelector('.app').dataset.mode) === 'photo', '카메라가 없는데 현상소로 시작하지 않았어요');
      await waitHashChange(page, 'empty');
      await page.click('#btnToCamera'); await settle(page, 500);
      must((await page.locator('#camMsgText').innerText()).includes('카메라를 쓸 수 없어요'), '안내: ' + await page.locator('#camMsgText').innerText());
      must(!(await page.locator('#camStartBtn').isVisible()) && await page.locator('#camOpenInstead').isVisible(), '켤 수 없는데 켜기 버튼이 보이거나 사진 열기가 없어요');
      await clean(page, errors);
    });
    await ctx.close();
  }
}

/* ---- 카메라 권한을 거절한 경우(권한을 자동으로 허락하지 않는 브라우저) ---- */
if (want('denied')) {
  // 권한을 실제로 따지는 새 헤드리스 모드(크로미움 본체)로 띄움. 옛 헤드리스 셸은 권한 창이 없어 다른 오류(NotSupportedError)를 내는데,
  // 그때도 앱은 권한 상태를 물어 같은 안내를 보여 주므로 본체가 없는 기기에서는 셸로 같은 시험을 함
  const b2 = await chromium.launch({ channel: 'chromium', args: ['--use-fake-device-for-media-stream', ...GL_ARGS] }).catch(() => chromium.launch({ args: ['--use-fake-device-for-media-stream', ...GL_ARGS] }));
  {
    const { ctx, page, errors } = await open({ from: b2, permissions: [], bridge: false, dsf: 2 });
    await check('카메라 권한을 거절하면 까닭과 할 일을 알려 주고, 앱은 그대로 쓸 수 있음', async () => {
      await settle(page, 500);
      must(await page.locator('#camStartBtn').isVisible(), '켜기 카드가 안 보여요');
      await page.click('#camStartBtn');
      await page.waitForFunction(() => document.querySelector('#camMsgText').textContent.includes('카메라 권한이 꺼져 있어요'), null, { timeout: 10000 });
      const text = await page.locator('#camMsgText').innerText();
      must(text.includes('브라우저의 사이트 설정에서 카메라를 허용'), '안내: ' + text);
      must(await page.locator('#camStartBtn').innerText() === '다시 켜기' && await page.locator('#camOpenInstead').isVisible(), '다시 켜기와 사진 열기 버튼이 없어요');
      await shot(page, 'cam-denied.png');
      await pickFilm(page, 'kodak-ektar-100');
      must((await page.locator('#filmNowName').innerText()) === 'Kodak Ektar 100', '필름을 고를 수 없어요');
      const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 4000 }), page.click('#camOpenInstead')]);
      await chooser.setFiles({ name: 'test.jpg', mimeType: 'image/jpeg', buffer: await makeJpeg(page, 640, 480) });
      await page.waitForFunction(() => document.querySelector('#sampleBadge').hidden && document.querySelector('.app').dataset.mode === 'photo');
      await waitHashChange(page, 'empty');
      await page.click('#btnToCamera');
      await page.waitForFunction(() => document.querySelector('#camMsgText').textContent.includes('카메라 권한이 꺼져 있어요'), null, { timeout: 10000 });
      await clean(page, errors);
    });
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await open({ from: b2, permissions: [], bridge: true });
    await check('앱 안에서 카메라 권한이 꺼져 있으면 휴대폰 설정에서 켜라고 알려 줌', async () => {
      await page.waitForFunction(() => document.querySelector('#camMsgText').textContent.includes('카메라 권한이 꺼져 있어요'), null, { timeout: 10000 });
      must((await page.locator('#camMsgText').innerText()).includes('휴대폰 설정의 앱 권한에서 카메라를 허용해 주세요.'), '안내: ' + await page.locator('#camMsgText').innerText());
      must((await page.evaluate(() => window.__keys)).every(k => k === false), '카메라가 꺼져 있는데 볼륨 키 셔터를 켰어요');
      await clean(page, errors);
    });
    await ctx.close();
  }
  await b2.close();
}

/* ---- 기기 조작: 헤드리스의 가짜 카메라에는 줌, 손전등 같은 능력이 없어서 능력과 설정 창구만 흉내 낸다 ---- */
function fakeCaps() {
  const P = MediaStreamTrack.prototype, caps0 = P.getCapabilities, set0 = P.getSettings, app0 = P.applyConstraints;
  const st = { zoom: 1, torch: false, exposureCompensation: 0, exposureMode: 'continuous', focusMode: 'continuous', whiteBalanceMode: 'continuous', colorTemperature: 5000 };
  window.__hw = { calls: [], st };
  P.getCapabilities = function () { const c = caps0.call(this); return this.kind !== 'video' ? c : { ...c, zoom: { min: 1, max: 10, step: 0.1 }, torch: true, exposureCompensation: { min: -3, max: 3, step: 0.5 }, exposureMode: ['continuous', 'manual'], focusMode: ['continuous', 'manual', 'single-shot'], whiteBalanceMode: ['continuous', 'manual'], colorTemperature: { min: 2800, max: 7500, step: 100 } }; };
  P.getSettings = function () { const s = set0.call(this); return this.kind !== 'video' ? s : { ...s, ...st }; };
  P.applyConstraints = function (c) {
    if (this.kind !== 'video' || !c || !c.advanced) return app0.call(this, c);
    return new Promise(r => setTimeout(() => { for (const a of c.advanced) { window.__hw.calls.push(a); Object.assign(st, a); } r(); }, 70));   // 진짜 기기처럼 조금 걸리게
  };
}
if (want('hw')) {
  const { ctx, page, errors } = await open({ mode: 'camera', init: fakeCaps });
  const calls = () => page.evaluate(() => window.__hw.calls);
  const waitCall = (fn, ms = 4000) => page.waitForFunction(src => window.__hw.calls.some(new Function('c', 'return ' + src)), fn, { timeout: ms });
  await check('기기 조작(능력을 흉내 낸 카메라): 기기 줌, 손전등, 노출 보정, 고정, 눌러서 초점', async () => {
    await camLive(page); await grabUntil(page, g => lumaAt(g, g.film, ...UV('white')) > 150);
    must(await page.locator('#camTorch').isVisible() && await page.locator('#camLock').isVisible(), '손전등과 고정 버튼이 안 보여요');
    must(+(await page.getAttribute('#camDial', 'aria-valuemax')) === 8, '기기 줌 범위를 8배로 묶지 않았어요');
    const box = await page.locator('#camDial').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 40); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 - 84, box.y + 40, { steps: 16 }); await page.mouse.up();
    const z = +(await page.getAttribute('#camDial', 'aria-valuenow'));
    must(z > 1.8 && z < 2.2, `84px 끌어서 2배가 되어야 하는데 ${z}`);
    await page.waitForFunction(z => { const c = window.__hw.calls.filter(c => 'zoom' in c); return c.length && Math.abs(c.at(-1).zoom - z) < 0.06; }, z, { timeout: 4000 });
    // 값이 한꺼번에 몰려오면(다이얼을 빨리 돌림) 기기에는 처음 값과 마지막 값만 보내야 함
    await page.focus('#camDial'); await page.keyboard.press('Home');
    await page.waitForFunction(() => { const c = window.__hw.calls.filter(c => 'zoom' in c); return c.length && c.at(-1).zoom === 1; }, null, { timeout: 4000 });
    const z0 = (await calls()).filter(c => 'zoom' in c).length;
    await page.evaluate(() => { const d = document.querySelector('#camDial'); for (let i = 0; i < 10; i++) d.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    must(+(await page.getAttribute('#camDial', 'aria-valuenow')) === 2, '화살표 열 번에 2배가 되지 않았어요');
    await page.waitForFunction(() => window.__hw.calls.filter(c => 'zoom' in c).at(-1).zoom === 2, null, { timeout: 4000 });
    await page.waitForTimeout(300);
    const zc = (await calls()).filter(c => 'zoom' in c).slice(z0);
    must(zc.length <= 2 && zc.at(-1).zoom === 2, `줌 값 열 개 가운데 ${zc.length}개를 보냈어요(마지막 값만 보내야 함): ${zc.map(c => c.zoom).join()}`);
    const g = await camGrab(page);
    must(lumaAt(g, g.film, ...UV('black')) < 70, '기기 줌이 있는데 화면까지 잘라 확대했어요');
    await page.click('#camTorch'); await waitCall('c.torch === true');
    must(await page.getAttribute('#camTorch', 'aria-pressed') === 'true', '손전등 버튼이 켜진 표시가 아니에요');
    await page.click('#camTorch'); await waitCall('c.torch === false');
    await page.click('#camEvBtn'); await page.focus('#camDial'); await page.keyboard.press('ArrowRight');
    must((await page.locator('#camDialVal').innerText()).startsWith('+0.5'), '기기의 노출 보정 간격(0.5)을 따르지 않았어요: ' + await page.locator('#camDialVal').innerText());
    await waitCall('c.exposureCompensation === 0.5');
    await page.keyboard.press('ArrowLeft'); await waitCall('c.exposureCompensation === 0'); await page.click('#camEvBtn');
    await page.click('#camLock');
    await waitCall("c.exposureMode === 'manual'"); await waitCall("c.focusMode === 'manual'"); await waitCall("c.whiteBalanceMode === 'manual'");
    must(await page.getAttribute('#camLock', 'aria-pressed') === 'true' && (await toastText(page)).includes('고정을 켰어요'), '고정 표시나 알림이 없어요');
    const n0 = (await calls()).length;
    await page.click('#camLock');
    await page.waitForFunction(n => ['exposureMode', 'focusMode', 'whiteBalanceMode'].every(k => window.__hw.calls.slice(n).some(c => c[k] === 'continuous')), n0, { timeout: 4000 });
    const r = await page.evaluate(() => { const c = document.querySelector('#camHost canvas'), b = c.getBoundingClientRect(), s = Math.min(b.width / c.width, b.height / c.height), w = c.width * s, h = c.height * s; return { x: b.left + (b.width - w) / 2, y: b.top + (b.height - h) / 2, w, h }; });
    await page.mouse.click(r.x + r.w * 0.25, r.y + r.h * 0.3);
    await page.waitForSelector('#camFocus:not([hidden])', { timeout: 2000 });
    await waitCall('!!c.pointsOfInterest');
    const poi = (await calls()).filter(c => c.pointsOfInterest).at(-1);
    must(Math.abs(poi.pointsOfInterest[0].x - 0.25) < 0.03 && Math.abs(poi.pointsOfInterest[0].y - 0.3) < 0.03 && poi.focusMode === 'single-shot', '초점 자리: ' + JSON.stringify(poi));
    await clean(page, errors);
    return `줌 값은 ${zc.length}번 보냄`;
  });
  await check('실험 기능(능력을 흉내 낸 카메라): 레시피 화이트 밸런스를 카메라에 맞추고 남은 차이만 계산함, 다른 필름으로 가면 자동으로 돌려놓음', async () => {
    await page.click('#btnPanel'); await settle(page); await page.click('#tab-recipe');
    await page.fill('#rcText', 'Standard\nWhite Balance: Tungsten'); await page.click('#btnRcParse');
    await page.fill('#rcName', '텅스텐 시험'); await page.click('#btnRcSave');
    await page.keyboard.press('Escape'); await settle(page);
    // 끈 상태: 주광에서 찍은 것으로 보고 텅스텐 화이트 밸런스를 계산해 입히므로 회색이 푸르게 됨
    const off = await grabUntil(page, g => chromaAt(g, g.film, ...UV('grey')) < -25, 6000);
    must(chromaAt(off, off.film, ...UV('grey')) < -25, `텅스텐 레시피인데 회색 조각이 푸르지 않아요(${chromaAt(off, off.film, ...UV('grey')).toFixed(0)})`);
    must(!(await calls()).some(c => 'colorTemperature' in c), '실험 기능을 켜지 않았는데 카메라 화이트 밸런스를 건드렸어요');
    await page.click('#btnPanel'); await settle(page); await page.click('#tab-camera'); await page.locator('#camHwWb').check();
    await page.keyboard.press('Escape'); await settle(page);
    await waitCall("c.whiteBalanceMode === 'manual' && c.colorTemperature === 2900");   // 2850K를 기기의 100K 간격에 맞춘 값
    // 켠 상태: 카메라가 2900K로 맞췄다고 알려 왔으므로 레시피의 2850K와의 차이만 입힘. 흉내 낸 카메라의 영상은 그대로라 회색이 거의 그대로 남음
    const on = await grabUntil(page, g => Math.abs(chromaAt(g, g.film, ...UV('grey'))) < 12, 6000);
    must(Math.abs(chromaAt(on, on.film, ...UV('grey'))) < 12, `카메라에 맞춘 뒤에도 화이트 밸런스를 통째로 입혔어요(${chromaAt(on, on.film, ...UV('grey')).toFixed(0)})`);
    const n0 = (await calls()).length;
    await pickFilm(page, 'kodak-ektar-100');
    await page.waitForFunction(n => window.__hw.calls.slice(n).some(c => c.whiteBalanceMode === 'continuous'), n0, { timeout: 5000 });
    await clean(page, errors);
    return `회색 조각의 빨강-파랑: 끔 ${chromaAt(off, off.film, ...UV('grey')).toFixed(0)}, 켬 ${chromaAt(on, on.film, ...UV('grey')).toFixed(0)}`;
  });
  await ctx.close();
}

/* ---- 필름 라이브러리: 새 분류, 출처가 있는 레시피, 레시피 탭의 새 칸 ---- */
if (want('library')) {
  const { ctx, page, errors } = await open({ mode: 'photo', dsf: 2 });
  const openFilms = async () => { if (await sheetOf(page) !== 'films') { if (await sheetOf(page) === 'panel') await page.click('#btnPanelClose'); await page.click('#btnAllFilms'); await settle(page, 500); } };
  const openRecipeTab = async () => { if (await sheetOf(page) === 'films') await page.click('#btnFilmsClose'); if (await sheetOf(page) !== 'panel') await page.click('#btnPanel'); await page.click('#tab-recipe'); await settle(page, 350); };
  const pickInGrid = async (cat, id) => {   // 필름 전체에서 분류를 누르고 그 필름을 고름
    await openFilms(); await page.click(`#cats .cat[data-cat="${cat}"]`); await settle(page, 250);
    const el = page.locator(`#films .film[data-id="${id}"] .film-pick`); await el.scrollIntoViewIfNeeded(); await el.click();
    await page.waitForFunction(i => { const e = document.querySelector(`#films .film[data-id="${i}"]`); return e && e.querySelector('.film-pick').getAttribute('aria-pressed') === 'true' && !e.classList.contains('err') && !/불러오는 중/.test(e.textContent); }, id, { timeout: 15000 });
  };
  const outOf = id => page.evaluate(i => document.getElementById(i).closest('.ctl').querySelector('output').textContent, id);   // 슬라이더 옆에 적힌 값
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('film36.recipe')));
  // 시트 안에서만 굴림(scrollIntoView는 화면 전체를 밀어 버려서 쓰지 않음)
  const scrollPanelTo = sel => page.evaluate(q => { const el = document.querySelector(q); let p = el.parentElement; while (p && !/(auto|scroll)/.test(getComputedStyle(p).overflowY)) p = p.parentElement; if (p) p.scrollTop += el.getBoundingClientRect().top - p.getBoundingClientRect().top - 10; }, sel);
  await check('필름 전체: 색 보정풍, GR III 레시피, GR II 레시피 분류가 생기고 개수가 맞음, 새 필름이 불러와져 그려짐', async () => {
    await openFilms();
    const count = async cat => { await page.click(`#cats .cat[data-cat="${cat}"]`); await settle(page, 200); return page.locator('#films .film[data-id]').count(); };
    const n = {}; for (const c of ['dew', 'lutlib', 'gr3', 'gr2', 'orig', 'cinema', 'neg', 'bw', 'slide']) n[c] = await count(c);
    must(n.lutlib === 27 && n.gr3 === 22 && n.gr2 === 20 && n.orig === 13 && n.cinema === 13 && n.neg === 16 && n.bw === 4 && n.dew === 31 && n.slide === 5, JSON.stringify(n));
    const order = await page.evaluate(() => [...document.querySelectorAll('#cats .cat')].map(b => b.dataset.cat).join(' '));
    must(/cinema compact lutlib gr3 gr2 orig recipe/.test(order), '분류 순서: ' + order);
    for (const c of ['lutlib', 'gr3', 'gr2']) {
      await page.click(`#cats .cat[data-cat="${c}"]`);
      await page.waitForFunction(() => { const cs = [...document.querySelectorAll('#films .film[data-id] canvas')].slice(0, 6); return cs.length && cs.every(k => { const d = k.getContext('2d').getImageData(96, 64, 1, 1).data; return d[3] === 255; }); }, null, { timeout: 20000 });
      await settle(page, 500); must(await paintedThumbs(page, '#films') >= 4, c + ': 썸네일이 그려지지 않았어요');
      await shot(page, `lib-films-${c}.png`);
    }
    const before = await viewHash(page);
    await pickInGrid('neg', 'extra/ultramax-400'); await waitHashChange(page, before);
    must((await page.locator('#filmNote').innerText()).includes('Ultramax 400'), '지금 적용 카드: ' + await page.locator('#filmNote').innerText());
    const h2 = await viewHash(page);
    await pickInGrid('cinema', 'extra/eastman-5247'); await waitHashChange(page, h2);
    const h3 = await viewHash(page);
    await pickInGrid('lutlib', 'll-teal-orange'); await waitHashChange(page, h3);
    const h4 = await viewHash(page);
    await pickInGrid('orig', 'o-mood-jeju-walk'); await waitHashChange(page, h4);
    must((await page.locator('#filmNowName').innerText()) === '가벼운 산책', '필름 이름 줄');
    must(!(await page.locator('#filmNote').innerText()).includes('출처'), '출처가 없는 룩에 출처가 보여요');
    await clean(page, errors);
    return `색 보정풍 ${n.lutlib}, GR III ${n.gr3}, GR II ${n.gr2}, 오리지널 ${n.orig}, 시네마 ${n.cinema}, 컬러 네거티브 ${n.neg}, 흑백 ${n.bw}`;
  });
  await check('GR III 레시피: 지금 적용 카드와 레시피 탭에 출처와 주소, 원래 설정이 보이고 하이라이트 보정과 섀도 보정 칸이 채워짐', async () => {
    const before = await viewHash(page);
    await pickInGrid('gr3', 'gr3-cotton-color-400'); await waitHashChange(page, before);
    must((await page.locator('#filmNote').innerText()).includes('출처: Luke Taylor'), '지금 적용 카드: ' + await page.locator('#filmNote').innerText());
    await shot(page, 'lib-films-now-gr3.png');
    await openRecipeTab();
    must(await page.locator('#rcSrcBox').isVisible(), '출처 상자가 안 보여요');
    must(await page.locator('#rcSrcName').innerText() === '출처: Luke Taylor', await page.locator('#rcSrcName').innerText());
    must(await page.locator('#rcSrcUrl').innerText() === 'https://www.lukeptaylor.com/blog/cotton-color-400-ricoh-gr-iii-film-recipe', '주소: ' + await page.locator('#rcSrcUrl').innerText());
    must(await page.locator('#rcSrcBox a').count() === 0, '주소가 링크로 들어갔어요');
    must(await page.inputValue('#rcHlc') === 'on' && await page.inputValue('#rcShc') === 'medium' && await page.inputValue('#rcBase') === 'posi', `칸: ${await page.inputValue('#rcHlc')} ${await page.inputValue('#rcShc')}`);
    must(await outOf('c-recipe-conS') === '-4' && await outOf('c-recipe-key') === '+2' && await outOf('c-recipeWb-wbA') === 'B2' && await outOf('c-recipeWb-wbG') === 'G3', '레시피 칸 값이 달라요');
    await scrollPanelTo('#rcStatus');
    await page.click('#rcSrcOrigBox summary'); await settle(page, 200);
    const orig = await page.locator('#rcSrcOrig').innerText();
    must(orig.includes('HIGHLIGHT CORRECTION: On') && orig.includes('CONTRAST (SHADOW): -4') && orig.split('\n').length === 20, '원래 설정: ' + orig.slice(0, 80));
    await shot(page, 'lib-recipe-gr3.png');
    await page.click('#rcSrcOrigBox summary');
    await scrollPanelTo('#rcUseEv'); await settle(page, 200); await shot(page, 'lib-recipe-gr3-correction.png');
    // 크로스 프로세스 레시피는 컬러 톤 자홍으로 들어옴
    const h = await viewHash(page);
    await pickInGrid('gr3', 'gr3-blueberry-film-400'); await waitHashChange(page, h); await openRecipeTab();
    must(await page.inputValue('#rcBase') === 'cross' && await page.isChecked('input[name="rcCross"][value="2"]'), '블루베리 필름의 컬러 톤이 자홍이 아니에요');
    await clean(page, errors);
  });
  await check('GR II 레시피: 출처와 원래 설정 글이 보이고, 반 칸 값이 그대로 보이며 다른 칸을 고쳐도 바뀌지 않음', async () => {
    const before = await viewHash(page);
    await pickInGrid('gr2', 'gr2-ricoh-blue-dark'); await waitHashChange(page, before);
    must((await page.locator('#filmNote').innerText()).includes('출처: Camset'), '지금 적용 카드: ' + await page.locator('#filmNote').innerText());
    await openRecipeTab();
    must(await page.locator('#rcSrcName').innerText() === '출처: Camset', await page.locator('#rcSrcName').innerText());
    must((await page.locator('#rcSrcUrl').innerText()) === 'https://camset-app.com/ricoh-film-recipes-GR2/posts/ricoh_blue(dark)', '주소: ' + await page.locator('#rcSrcUrl').innerText());
    const line = await page.locator('#rcSrcOrigLine').innerText();
    must(line.includes('Effect: Positive Film, Saturation 3, Contrast 4, Sharpness 5, Vignetting Off, WB CT 4600K, A/B B:8, G/M M:2'), '원래 설정: ' + line);
    must((await page.locator('#rcSrcNote').innerText()).includes('추정'), '추정이라는 말이 없어요');
    must(await outOf('c-recipe-con') === '+2.5' && await outOf('c-recipe-sat') === '-2' && await page.inputValue('#rcKelvin') === '4600' && await outOf('c-recipeWb-wbA') === 'B8', `칸: 대비 ${await outOf('c-recipe-con')}, 채도 ${await outOf('c-recipe-sat')}`);
    await scrollPanelTo('#rcStatus'); await settle(page, 200);
    await shot(page, 'lib-recipe-gr2.png');
    await scrollPanelTo('#c-recipe-sat'); await settle(page, 200); await shot(page, 'lib-recipe-gr2-sliders.png');
    // 채도 칸을 움직임: '레시피 편집 중'이 생기고, 손대지 않은 대비 +2.5는 그대로 남음
    const h = await viewHash(page);
    await page.evaluate(() => { const e = document.querySelector('#c-recipe-sat'); e.value = '0'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await waitHashChange(page, h);
    const r = await stored(); must(r.con === 2.5 && r.sat === 0 && r.kelvin === 4600 && r.wbA === -8, '저장된 레시피: ' + JSON.stringify(r));
    must(await outOf('c-recipe-con') === '+2.5', '대비 표시가 바뀌었어요: ' + await outOf('c-recipe-con'));
    must((await page.locator('#filmNowName').innerText()) === '레시피 편집 중', '필름 이름 줄');
    must(await page.locator('#rcSrcBox').isHidden(), '고친 레시피에 출처 상자가 남아 있어요');
    // 추정으로 채운 칸이 있는 레시피는 그 사실을 적어 둠
    const h2 = await viewHash(page);
    await pickInGrid('gr2', 'gr2-golden-age'); await waitHashChange(page, h2); await openRecipeTab();
    must(/컬러 톤을 노랑으로 둔 것은 추정/.test(await page.locator('#rcSrcNote').innerText()) && await page.isChecked('input[name="rcCross"][value="3"]'), 'Golden Age의 추정 설명');
    await clean(page, errors);
  });
  await check('레시피 탭: 하이라이트 보정과 섀도 보정을 바꾸면 그림이 바뀌고, 레시피 글에서도 읽어 옴', async () => {
    const h = await viewHash(page);
    await pickInGrid('gr3', 'gr3-ricoh-superia-summer'); await waitHashChange(page, h); await openRecipeTab();
    must(await page.inputValue('#rcHlc') === 'auto' && await page.inputValue('#rcShc') === 'off', '불러온 값');
    const h1 = await viewHash(page);
    await page.selectOption('#rcShc', 'high'); await waitHashChange(page, h1);
    must((await stored()).shc === 'high', '섀도 보정이 저장되지 않았어요');
    const h2 = await viewHash(page);
    await page.selectOption('#rcHlc', 'off'); await waitHashChange(page, h2);
    await page.fill('#rcText', 'EFFECT: Negative Film\nHIGHLIGHT CORRECTION: On\nSHADOW CORRECTION: Low\nSATURATION: +2');
    await page.click('#btnRcParse'); await settle(page, 300);
    const rep = await page.locator('#rcReport').innerText();
    must(rep.includes('하이라이트 보정') && rep.includes('섀도 보정') && !rep.includes('흉내 내지 않는'), '읽은 결과: ' + rep);
    must(await page.inputValue('#rcHlc') === 'on' && await page.inputValue('#rcShc') === 'low' && await page.inputValue('#rcBase') === 'nega', '읽은 값이 칸에 없어요');
    await clean(page, errors);
  });
  await ctx.close();
}

/* ---- v1.1과 픽셀이 같은지 ---- */
if (want('v11')) {
  await check('현상소 그림이 v1.1 빌드와 픽셀 하나까지 같음(예시 장면, 같은 필름, 같은 크기)', async () => {
    must(V11_HTML, 'v1.1 빌드를 찾지 못했어요. FILM36_V11에 v1.1의 index.html 경로를 주세요');
    // 레시피 엔진도 그대로인지 보려고 화이트 밸런스와 보정이 들어간 내 레시피 하나를 두 빌드에 똑같이 넣어 둠
    const RECIPE = { id: 'mr-v11', name: '시험 레시피', recipe: { base: 'posi', sat: 2, con: 1, wb: 'tungsten', wbA: 2, wbG: -1 } };
    const render = async (url, lookId, save) => {
      const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 }, deviceScaleFactor: 1 });
      await ctx.addInitScript(fakeBridge, ['photo', '', true, { settings: { lookId }, store: { myRecipes: [RECIPE] } }]);
      const page = await ctx.newPage(); const errors = [];
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); page.on('pageerror', e => errors.push('pageerror: ' + e.message));
      await page.goto(url);
      await page.addStyleTag({ content: '#viewport{width:624px!important;height:424px!important;min-width:0!important;min-height:0!important;max-width:none!important;max-height:none!important;flex:none!important}' });
      await page.waitForFunction(() => { const v = document.querySelector('#viewport').getBoundingClientRect(), c = document.querySelector('#view'); return Math.round(v.width) === 624 && Math.round(v.height) === 424 && c.width === 600 && c.height === 400; }, null, { timeout: 15000 });
      let last = '', same = 0, t0 = Date.now();
      while (same < 6 && Date.now() - t0 < 20000) { const h = await viewHash(page); same = h === last && h !== 'empty' ? same + 1 : 0; last = h; await page.waitForTimeout(250); }   // 필름 색을 다 불러와 그림이 멈출 때까지
      must(same >= 6, '미리보기가 멈추지 않아요: ' + url);
      const px = Buffer.from(await page.evaluate(() => { const c = document.querySelector('#view'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = ''; for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode.apply(null, d.subarray(i, i + 0x8000)); return btoa(s); }), 'base64');
      let jpg = null;
      if (save) { await page.click('#btnSave'); await waitSavedN(page, 1); jpg = (await savedBuf(page)).buf; }
      must(!errors.length, errors.join(' | '));
      await ctx.close();
      return { px, jpg };
    };
    const base = URL0.replace('/index.html', ''), out = [];
    let plain = null;
    for (const [lookId, save] of [['o-plain', false], ['kodak-ektar-100', true], ['o-cinema', false], ['ilford-hp5-plus-400', false], ['mr-v11', false]]) {
      const a = await render(base + '/v11/index.html', lookId, save), b = await render(URL0, lookId, save);
      must(a.px.length === 600 * 400 * 4 && b.px.length === a.px.length, '미리보기 크기가 달라요');
      let bad = 0; for (let i = 0; i < a.px.length; i += 4) if (a.px[i] !== b.px[i] || a.px[i + 1] !== b.px[i + 1] || a.px[i + 2] !== b.px[i + 2] || a.px[i + 3] !== b.px[i + 3]) bad++;
      must(bad === 0, `${lookId}: 미리보기 픽셀 ${bad}개가 v1.1과 달라요`);
      if (save) must(a.jpg.equals(b.jpg), `${lookId}: 저장한 JPEG가 v1.1과 달라요(${a.jpg.length}바이트와 ${b.jpg.length}바이트)`);
      if (lookId === 'o-plain') plain = a.px; else must(!plain.equals(a.px), `${lookId}: 필름이 입혀지지 않은 그림을 견줬어요`);
      out.push(lookId + (save ? '(저장한 JPEG 포함)' : ''));
    }
    return '같은 필름 ' + out.join(', ');
  });
}

/* ---- 카메라를 쓸 수 없는 환경: 권한을 묻기 전에는 켜기 카드만 ---- */
if (want('shell-nocam')) {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage(); const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  await check('브리지와 권한이 없으면 켜기 카드가 보이고, 사진 열기로 현상소에 갈 수 있음', async () => {
    await page.goto(URL0); await page.waitForFunction(() => document.querySelectorAll('#strip .film').length > 0); await settle(page, 700);
    must(await page.locator('#camMsg').isVisible() && await page.locator('#camStartBtn').isVisible(), '켜기 카드가 안 보여요');
    must(!(await page.locator('#camDial').isVisible()), '카메라가 꺼졌는데 다이얼이 보여요');
    await shot(page, 'phone-camera-start-card.png');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 4000 }), page.click('#camOpenInstead')]);
    must(chooser && await page.evaluate(() => document.querySelector('.app').dataset.mode) === 'photo', '현상소로 넘어가지 않았어요');
    must(!errors.length, errors.join(' | '));
  });
  await ctx.close();
}

/* ---- 화면 폭마다 옆으로 넘치는 것이 없는지, 화면 사진 ---- */
if (want('shell-sizes')) for (const [width, height, label] of [[360, 740, '360'], [412, 915, '412'], [1280, 800, '1280']]) {
  for (const mode of ['camera', 'photo']) {
    const { ctx, page, errors } = await open({ width, height, mode, dsf: width < 900 ? 2 : 1 });
    await check(`${label}px ${mode === 'camera' ? '찍기' : '현상소'} 화면: 옆으로 넘치지 않음`, async () => {
      if (mode === 'camera') await page.waitForFunction(() => document.querySelector('#camMsg').hidden, null, { timeout: 10000 }); else await waitHashChange(page, 'empty');
      await settle(page, 900);
      let bad = await overflowing(page); must(!bad.length, '기본 화면: ' + bad.join('; '));
      if (label === '360') await shot(page, `phone-360-${mode}.png`);
      if (label === '1280') await shot(page, `desktop-${mode}.png`);
      await page.click('#btnAllFilms'); await settle(page, 700);
      bad = await overflowing(page); must(!bad.length, '필름 전체: ' + bad.join('; '));
      if (label === '360') await shot(page, `phone-360-${mode}-films.png`);
      if (label === '1280') await shot(page, `desktop-${mode}-films.png`);
      await page.click('#btnFilmsClose'); await settle(page, 500);
      if (width < 900) { await page.click('#btnPanel'); await settle(page, 600); }
      for (const tab of ['adjust', 'effects', 'finish', 'camera', 'look', 'recipe', 'learn']) {
        await page.click('#tab-' + tab); await settle(page, 120);
        bad = await overflowing(page); must(!bad.length, `${tab} 탭: ` + bad.join('; '));
      }
      if (label === '360') await shot(page, `phone-360-${mode}-panel.png`);
      must(!errors.length, errors.join(' | '));
    });
    await ctx.close();
  }
}

/* ---- 암실 테마와 가로 휴대폰 화면 사진 ---- */
if (want('shell-theme')) {
  const { ctx, page, errors } = await open({ mode: 'camera', theme: 'darkroom', dsf: 2 });
  await check('암실 테마 찍기 화면', async () => {
    await page.waitForFunction(() => document.querySelector('#camMsg').hidden, null, { timeout: 10000 }); await settle(page, 1200);
    must(await page.evaluate(() => document.documentElement.dataset.theme) === 'darkroom', '암실 테마가 아니에요');
    await shot(page, 'phone-darkroom-camera.png');
    await page.click('#btnAllFilms'); await settle(page, 900); await shot(page, 'phone-darkroom-films.png');
    await page.click('#btnFilmsClose'); await settle(page);
    await page.click('#btnPanel'); await page.click('#tab-camera'); await settle(page); await shot(page, 'phone-darkroom-panel-camera.png');
    must(!errors.length, errors.join(' | '));
  });
  await ctx.close();
}
if (want('shell-theme')) {
  const { ctx, page, errors } = await open({ width: 800, height: 380, mode: 'camera', dsf: 2 });
  await check('가로 휴대폰(800×380): 넘치지 않고 시트가 오른쪽에서 열림', async () => {
    await page.waitForFunction(() => document.querySelector('#camMsg').hidden, null, { timeout: 10000 }); await settle(page, 900);
    let bad = await overflowing(page); must(!bad.length, bad.join('; '));
    await shot(page, 'landscape-camera.png');
    await page.click('#btnPanel'); await settle(page, 600);
    bad = await overflowing(page); must(!bad.length, '시트: ' + bad.join('; '));
    const r = await page.evaluate(() => { const p = document.querySelector('#panel').getBoundingClientRect(), s = document.querySelector('.stage').getBoundingClientRect(); return p.left >= s.right - 1; });
    must(r, '시트가 뷰파인더 오른쪽에 있지 않아요');
    await shot(page, 'landscape-panel.png');
    must(!errors.length, errors.join(' | '));
  });
  await ctx.close();
}

await browser.close(); server.close();
console.log(`\n${passed}개 통과, ${failed}개 실패. 화면 사진: ${SHOTS}`);
process.exit(failed ? 1 : 0);
