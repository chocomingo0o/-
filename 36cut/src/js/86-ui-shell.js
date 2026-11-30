
/* ================= 화면 뼈대: 모드, 시트, 테마, 독 ================= */
const appEl = $('.app');
const mqWide = window.matchMedia('(min-width:900px) and (min-height:500px)');   // CSS의 넓은 화면 조건과 같아야 함
let bsOpener = null, gridTimer = 0;

/* ---- 테마 ---- */
function applyTheme(name, save) {
  if (name !== 'paper' && name !== 'darkroom') name = 'paper';
  document.documentElement.dataset.theme = name;
  if (save) store.set('theme', name);
  const r = $(`input[name="theme"][value="${name}"]`); if (r) r.checked = true;
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#f3f0e7';
  // 안드로이드 앱에는 상태 표시줄과 내비게이션 바 색을 알려 줌. 종이 테마는 밝은 바에 어두운 아이콘
  try { if (window.Film36Android && window.Film36Android.setBars) window.Film36Android.setBars(bg, name === 'paper'); } catch { /* 옛 앱에는 없는 기능 */ }
  let m = $('meta[name="theme-color"]'); if (!m) { m = document.createElement('meta'); m.name = 'theme-color'; document.head.appendChild(m); }
  m.content = bg;
  drawChart();   // 그래프는 CSS 색 값을 읽어 그리므로 다시 그림
}

/* ---- 모드: 찍기(camera)와 현상소(photo) ---- */
async function camAutoStart() {
  // 앱 안이거나 이미 카메라 권한을 받았을 때만 바로 켬. 아니면 '카메라 켜기' 카드를 보여 주고 누르기를 기다림
  if (window.Film36Android) return camStart();
  try {
    const p = await navigator.permissions.query({ name: 'camera' });
    if (p.state === 'granted' && state.mode === 'camera') return camStart();
  } catch { /* 권한 상태를 알려 주지 않는 브라우저 */ }
  camUiSync();
}
function setMode(mode, opt = {}) {
  mode = mode === 'camera' ? 'camera' : 'photo';
  const changed = state.mode !== mode;
  state.mode = mode; appEl.dataset.mode = mode; persist();
  if (mode === 'camera') { if (opt.boot) camAutoStart(); else camStart(); }
  else { if (cam.on || cam.starting) camStop(); requestRender(); }
  markThumbsDirty(); camUiSync(); updateEdge();
  if (changed && !opt.boot) {
    const to = mode === 'camera' ? $('#btnAlbum') : $('#btnToCamera');
    if (opt.focus !== false && appEl.dataset.sheet === 'none') to.focus({ preventScroll: true });   // 누른 버튼이 사라지므로 같은 자리의 버튼으로 초점을 옮김
    const sr = $('#sr'); sr.textContent = ''; setTimeout(() => { sr.textContent = mode === 'camera' ? '찍기 화면이에요.' : '현상소 화면이에요.'; }, 50);
  }
}

/* ---- 아래에서 올라오는 시트 ---- */
const sheetEl = name => name === 'films' ? $('#filmSheet') : name === 'panel' ? $('#panel') : null;
// 휴대폰 배치에서는 시트가 필름 띠와 독을 덮는다. 덮인 동안에는 초점도 화면 낭독기도 그리로 가지 않게 묶어 둠.
// (숨기지는 않는다. 시트에서 필름을 고르면 그 뒤의 필름 이름과 띠도 바로 따라 바뀌어 있어야 하므로)
// 알림은 뷰파인더 아래 가장자리에 맞춰 띄우는데, 시트가 오르내리면 그 자리가 바뀌므로 떠 있던 알림은 거둠
function syncCovered() { $('.lower').inert = appEl.dataset.sheet !== 'none' && !mqWide.matches; $('#toast').hidden = true; }
function openSheet(name, opener) {
  if (name !== 'films' && name !== 'panel') return;
  if (name === 'panel' && mqWide.matches) return;            // 넓은 화면에서는 패널이 늘 보임
  if (appEl.dataset.sheet === name) return;
  if (appEl.dataset.sheet === 'none') bsOpener = opener || document.activeElement;
  appEl.dataset.sheet = name; syncCovered();
  $('#btnPanel').setAttribute('aria-expanded', String(name === 'panel'));
  $('#btnAllFilms').setAttribute('aria-expanded', String(name === 'films'));
  clearTimeout(gridTimer);
  if (name === 'films') {
    gridLive = true; renderCats(); renderGrid(); revealInGrid(state.lookId);
    if (camIsLive() && typeof camSnapshotThumb === 'function') camSnapshotThumb();   // 필름을 고르기 좋게 지금 화면으로 썸네일을 새로 만듦
  } else gridTimer = setTimeout(() => { gridLive = false; clearGrid(); }, 320);
  const first = $('.icon-btn', sheetEl(name)); if (first) first.focus({ preventScroll: true });
  camUiSync();
}
function closeSheet() {
  const was = appEl.dataset.sheet; if (was === 'none') return false;
  appEl.dataset.sheet = 'none'; syncCovered();
  $('#btnPanel').setAttribute('aria-expanded', 'false'); $('#btnAllFilms').setAttribute('aria-expanded', 'false');
  clearTimeout(gridTimer);
  if (was === 'films') gridTimer = setTimeout(() => { gridLive = false; clearGrid(); }, 320);   // 닫히는 움직임이 끝난 뒤 격자를 비워 메모리를 돌려줌
  const ok = el => el && document.contains(el) && !el.disabled && el.offsetParent !== null;
  const back = ok(bsOpener) ? bsOpener : was === 'films' ? $('#btnAllFilms') : $('#btnPanel');
  if (ok(back) && $('#sheet').hidden) back.focus({ preventScroll: true });
  bsOpener = null;
  if (document.activeElement && document.activeElement.blur && sheetEl(was).contains(document.activeElement)) document.activeElement.blur();
  camUiSync();
  return true;
}
// 뒤로 가기: 열린 것을 하나 닫고 true, 닫을 것이 없으면 false(그러면 안드로이드 앱이 종료를 처리)
function uiBack() {
  if (!$('#sheet').hidden) { closeFileSheet(); return true; }
  if (appEl.dataset.sheet === 'films' || (appEl.dataset.sheet === 'panel' && !mqWide.matches)) return closeSheet();
  if (cam.countdown > 0) { camCancel(); return true; }
  if (cam.recording) { camShutter(); return true; }
  return false;
}
function pickTab(t) {
  if (typeof t === 'string') t = $('#tab-' + t);
  if (!t) return;
  const bar = $('#tabs');
  for (const x of $$('.tab', bar)) { const on = x === t; x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1; $('#' + x.getAttribute('aria-controls')).hidden = !on; }
  bar.scrollLeft = Math.max(0, t.offsetLeft - bar.offsetLeft - (bar.clientWidth - t.offsetWidth) / 2);
  $('#panelBody').scrollTop = 0;
  if (t.id === 'tab-adjust') drawChart();
}
function updateRoll() {
  const left = 36 - ((Math.max(1, state.frameNo) - 1) % 36);   // 한 롤 36컷에서 남은 컷
  $('#shutterCount').textContent = left; $('#rollLeft').textContent = left;
  return left;
}

function bindShell() {
  bindFilmUI();
  // 독
  $('#btnAlbum').addEventListener('click', () => { setMode('photo'); if (img.isSample) $('#fileInput').click(); });   // 아직 예시 장면뿐이면 사진부터 고르게 함
  $('#btnToCamera').addEventListener('click', () => setMode('camera'));
  $('#btnPanel').addEventListener('click', e => { if (appEl.dataset.sheet === 'panel') closeSheet(); else openSheet('panel', e.currentTarget); });
  $('#btnAllFilms').addEventListener('click', e => { if (appEl.dataset.sheet === 'films') closeSheet(); else openSheet('films', e.currentTarget); });
  $('#btnPanelClose').addEventListener('click', closeSheet);
  $('#btnFilmsClose').addEventListener('click', closeSheet);
  // 뷰파인더 둘레의 빈 곳을 누르면 시트를 닫음. 사진을 누르고 있는 원본 보기는 그대로 두어야 해서 사진 자체는 빼 둠
  $('.stage').addEventListener('click', e => {
    if (appEl.dataset.sheet === 'none' || (appEl.dataset.sheet === 'panel' && mqWide.matches)) return;
    if (e.target.closest('button, input, a, #view, .badge, .cam-msg, .notice')) return;
    closeSheet();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && uiBack()) e.preventDefault(); });
  // 안드로이드 앱이 부르는 창구: 볼륨 키는 셔터, 뒤로 가기 키는 열린 것 닫기
  window.film36Key = k => { if (k === 'shutter' && state.mode === 'camera' && $('#sheet').hidden) { camShutter(); return true; } return false; };
  window.film36Back = () => uiBack();
  // 시트 머리를 아래로 끌어 닫기(세로 휴대폰 배치에서만)
  for (const head of $$('[data-sheet-drag]')) {
    const sheet = head.parentElement; let d = null;
    head.addEventListener('pointerdown', e => {
      if (e.button || e.target.closest('button') || getComputedStyle(sheet).position !== 'absolute') return;
      d = { id: e.pointerId, y: e.clientY, dy: 0 }; try { head.setPointerCapture(e.pointerId); } catch { /* 잡지 못해도 동작 */ }
    });
    head.addEventListener('pointermove', e => {
      if (!d || e.pointerId !== d.id) return;
      d.dy = Math.max(0, e.clientY - d.y);
      sheet.style.transition = 'none'; sheet.style.transform = `translateY(${d.dy}px)`;
    });
    const end = e => {
      if (!d || e.pointerId !== d.id) return;
      const far = d.dy > 90; d = null;
      sheet.style.transition = ''; sheet.style.transform = '';
      if (far) closeSheet();
    };
    head.addEventListener('pointerup', end); head.addEventListener('pointercancel', end);
  }
  // 넓은 화면으로 바뀌면 패널 시트 상태를 정리
  const onWide = () => { if (mqWide.matches && appEl.dataset.sheet === 'panel') closeSheet(); syncCovered(); requestRender(); camUiSync(); };
  if (mqWide.addEventListener) mqWide.addEventListener('change', onWide); else if (mqWide.addListener) mqWide.addListener(onWide);
  // 테마
  $$('input[name="theme"]').forEach(r => r.addEventListener('change', () => { if (r.checked) applyTheme(r.value, true); }));
}
