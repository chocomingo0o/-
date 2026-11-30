#!/usr/bin/env node
// 36컷 현상소 화면 시험. 시험 틀 없이 Node와 Playwright만 쓴다.
//   node tests/run.mjs                 모든 시험을 돌리고 PASS/FAIL을 찍는다. 하나라도 실패하면 종료 코드 1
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
fs.mkdirSync(SHOTS, { recursive: true });

/* ---------- 작은 정적 서버 ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8', '.js': 'text/javascript' };
const server = http.createServer((q, r) => {
  const rel = decodeURIComponent(q.url.split('?')[0]);
  if (rel === '/favicon.ico') { r.writeHead(204); r.end(); return; }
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
async function check(name, fn) {
  try { const d = await fn(); report(name, true, typeof d === 'string' ? d : ''); }
  catch (e) { report(name, false, String(e && e.message || e).split('\n')[0]); }
}
const must = (cond, msg) => { if (!cond) throw new Error(msg); };

/* ---------- 브라우저 ---------- */
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
// 가짜 안드로이드 브리지: 저장한 파일과 앱에 보낸 신호를 window.__saved, __bars, __keys에 적어 둔다
function fakeBridge([mode, theme]) {
  try {
    if (!localStorage.getItem('film36.settings')) localStorage.setItem('film36.settings', JSON.stringify({ mode }));
    if (theme && !localStorage.getItem('film36.theme')) localStorage.setItem('film36.theme', JSON.stringify(theme));
  } catch { /* 저장소를 못 쓰면 기본값으로 */ }
  const files = {}; let seq = 0;
  window.__saved = []; window.__bars = []; window.__keys = [];
  window.Film36Android = {
    open(name, mime) { const id = 'f' + (++seq); files[id] = { name, mime, parts: [] }; return id; },
    write(id, b64) { if (!files[id]) return false; files[id].parts.push(b64); return true; },
    close(id) { const f = files[id]; if (!f) return 'no-file'; window.__saved.push(f); return 'saved'; },
    setBars(color, light) { window.__bars.push([color, light]); },
    setShutterKeys(on) { window.__keys.push(on); },
    keepAwake() {}, lockOrientation() {}
  };
}
async function open({ width = 412, height = 915, mode = 'camera', theme = '', dsf = 1, bridge = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dsf, permissions: ['camera', 'microphone'], hasTouch: width < 900 });
  if (bridge) await ctx.addInitScript(fakeBridge, [mode, theme]);
  else await ctx.addInitScript(([mode, theme]) => { if (!localStorage.getItem('film36.settings')) localStorage.setItem('film36.settings', JSON.stringify({ mode })); if (theme) localStorage.setItem('film36.theme', JSON.stringify(theme)); }, [mode, theme]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  await page.goto(URL0);
  await page.waitForFunction(() => document.querySelector('.app').dataset.mode && document.querySelectorAll('#strip .film').length > 0);
  return { ctx, page, errors };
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
await check('빌드 결과가 src와 같음', async () => { execFileSync('node', [path.join(ROOT, 'tools', 'build.mjs'), '--check'], { encoding: 'utf8' }); });

/* ---- 찍기 화면 ---- */
{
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
  await check('찍기 화면: 비율, 타이머, 종류, 다이얼, 초점 표시가 동작함', async () => {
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
    await page.mouse.click(vb.x + vb.width / 2, vb.y + vb.height / 2);
    await page.waitForSelector('#camFocus:not([hidden])', { timeout: 2000 });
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
{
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
{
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

/* ---- 카메라를 쓸 수 없는 환경: 권한을 묻기 전에는 켜기 카드만 ---- */
{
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
for (const [width, height, label] of [[360, 740, '360'], [412, 915, '412'], [1280, 800, '1280']]) {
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
{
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
{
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
