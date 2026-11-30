
/* ================= 카메라 화면 조작 ================= */
// 카메라 모듈(66-camera.js)의 cam 값을 화면에 비추고(camUiSync), 버튼과 다이얼은 카메라 함수를 부른다.
// 설정을 기기에 남기고 다시 읽는 일도 여기서 맡는다(store 'cam')
const CAM_ASPECTS = ['3:4', '9:16', '1:1', '16:9'], CAM_TIMERS = [0, 3, 10];
const CAM_FLAGS = ['texture', 'grid', 'hq', 'recAudio', 'shutterSound', 'hwWb'];
function camLoad() {
  const s = store.get('cam', {}) || {};
  if (s.kind === 'photo' || s.kind === 'video') cam.kind = s.kind;
  if (s.facing === 'user' || s.facing === 'environment') cam.facing = s.facing;
  if (s.res === 720 || s.res === 1080 || s.res === 'max') cam.res = s.res;
  if (CAM_TIMERS.includes(s.timer)) cam.timer = s.timer;
  for (const k of CAM_FLAGS) if (typeof s[k] === 'boolean') cam[k] = s[k];
  const by = { photo: '3:4', video: '9:16' };
  for (const k of ['photo', 'video']) if (s.aspectBy && CAM_ASPECTS.includes(s.aspectBy[k])) by[k] = s.aspectBy[k];
  cam.aspectBy = by; cam.aspect = by[cam.kind];
  // 예전 판(해상도 기본값이 720p이던 때)에 남긴 설정은 한 번만 가장 큰 크기로 올려 줌. 그 뒤에 고른 값은 그대로 둠
  if (s.kind && s.v !== 2) { cam.res = 'max'; cam.hq = true; }
}
function camSave() {
  const by = { photo: '3:4', video: '9:16', ...(cam.aspectBy || {}), [cam.kind]: cam.aspect };
  const o = { v: 2, kind: cam.kind, facing: cam.facing, res: cam.res, timer: cam.timer, aspectBy: by };
  for (const k of CAM_FLAGS) o[k] = !!cam[k];
  store.set('cam', o);
}
// 카메라 모듈이 설정 변화를 바로 알아야 하면 camSettingChanged(key)를 만들어 두면 됨(없어도 동작)
function camNotify(key) { camSave(); camUiSync(); try { if (typeof camSettingChanged === 'function') camSettingChanged(key); } catch (e) { console.error(e); } }

/* ---- 화면에 보이는 카메라 그림의 자리 ---- */
// #viewport 왼쪽 위를 원점으로 한 CSS 픽셀 사각형. #camHost 안의 캔버스나 비디오는 object-fit: contain으로 보이므로 실제 그림 크기에서 계산함
function camPicRect() {
  const host = $('#camHost'), marked = $('[data-cam-pic]', host), el = marked || $('canvas, video', host);
  if (!el) return null;
  const vb = viewport.getBoundingClientRect(), r = el.getBoundingClientRect();
  let x = r.left, y = r.top, w = r.width, h = r.height;
  if (!marked) {
    const iw = el.videoWidth || el.width, ih = el.videoHeight || el.height;
    if (iw && ih && w && h) { const s = Math.min(w / iw, h / ih); x += (w - iw * s) / 2; y += (h - ih * s) / 2; w = iw * s; h = ih * s; }
  }
  return w > 0 && h > 0 ? { x: x - vb.left, y: y - vb.top, w, h } : null;
}
function camLayoutGrid() {
  const g = $('#camGrid'); if (g.hidden) return;
  const r = camPicRect(); if (!r) return;
  g.style.left = r.x + 'px'; g.style.top = r.y + 'px'; g.style.width = r.w + 'px'; g.style.height = r.h + 'px';
}

/* ---- 다이얼: 줌 또는 노출 보정 ---- */
const DIAL_PX_ZOOM = 84, DIAL_PX_EV = 54;   // 줌은 2배마다, 노출은 1 EV마다 이만큼 움직임
const fmtEv = v => { const r = Math.round(v * 10) / 10; return (r > 0 ? '+' : r < 0 ? '-' : '') + Math.abs(r).toFixed(1) + ' EV'; };
function dialSpec() {
  if (cam.dial === 'ev') {
    const step = cam.evStep > 0 ? cam.evStep : 0.1;
    return { key: `ev|${cam.evMin}|${cam.evMax}`, min: cam.evMin, max: cam.evMax, v: cam.ev, label: '노출 보정',
      pos: v => v * DIAL_PX_EV, inv: p => p / DIAL_PX_EV, snap: v => Math.round(v / step) * step,
      text: fmtEv, said: fmtEv, set: v => camSetEv(v), near: (a, b) => Math.abs(a - b) < step / 2 };
  }
  return { key: `zoom|${cam.zoomMin}|${cam.zoomMax}`, min: cam.zoomMin, max: cam.zoomMax, v: cam.zoom, label: '줌',
    pos: v => Math.log2(v) * DIAL_PX_ZOOM, inv: p => Math.pow(2, p / DIAL_PX_ZOOM), snap: v => Math.round(v * 100) / 100,
    text: v => v.toFixed(1) + '×', said: v => v.toFixed(1) + '배', set: v => camSetZoom(v), near: (a, b) => Math.abs(a - b) < 0.005 };
}
let dialKey = '', dialMarks = [];   // dialMarks: 숫자가 붙은 눈금 값(눌러서 그 값으로 건너뜀)
function dialBuild(S) {
  const box = $('#camDialScale'); box.textContent = ''; dialMarks = [];
  const tick = (v, major, label) => {
    const i = document.createElement('i'); i.style.left = S.pos(v) + 'px'; if (major) i.className = 'major'; box.appendChild(i);
    if (label != null) { const b = document.createElement('b'); b.style.left = S.pos(v) + 'px'; b.textContent = label; box.appendChild(b); dialMarks.push(v); }
  };
  if (cam.dial === 'ev') {
    for (let n = Math.ceil(S.min * 3 - 1e-6); n <= Math.floor(S.max * 3 + 1e-6); n++) { const v = n / 3, major = n % 3 === 0; tick(v, major, major ? (v > 0 ? '+' + v : String(v)) : null); }
  } else {
    const num = v => (Math.round(v * 10) / 10) + '×';
    for (let n = Math.ceil(Math.log2(S.min) * 5 - 1e-6); n <= Math.floor(Math.log2(S.max) * 5 + 1e-6); n++) { const major = n % 5 === 0, v = Math.pow(2, n / 5); tick(v, major, major ? num(v) : null); }
    for (const v of [S.min, S.max]) if (!dialMarks.some(m => Math.abs(S.pos(m) - S.pos(v)) < 26)) tick(v, true, num(v));   // 범위 끝이 딱 떨어지지 않으면 끝에도 숫자를 붙임
  }
}
function dialSync() {
  const el = $('#camDial'), S = dialSpec();
  if (!(S.max > S.min)) { el.hidden = true; return; }
  el.hidden = false;
  if (S.key !== dialKey) { dialKey = S.key; dialBuild(S); }
  $('#camDialScale').style.transform = `translateX(${-S.pos(S.v)}px)`;
  $('#camDialVal').textContent = S.text(S.v);
  el.setAttribute('aria-label', S.label);
  el.setAttribute('aria-valuemin', S.min); el.setAttribute('aria-valuemax', S.max);
  el.setAttribute('aria-valuenow', Math.round(S.v * 100) / 100); el.setAttribute('aria-valuetext', S.said(S.v));
}
function dialSet(v) {
  const S = dialSpec(); v = clamp(S.snap(v), S.min, S.max);
  if (S.near(v, S.v)) return;
  S.set(v); dialSync(); camDotSync();
}
function camDotSync() { $('#camEvBtn').classList.toggle('changed', Math.abs(cam.ev) > 0.001); }

/* ---- cam 값을 화면에 비춤 ---- */
const CAM_MSG = {
  unsupported: '이 기기나 브라우저에서는 카메라를 쓸 수 없어요. 사진을 열어 필름을 입혀 보세요.',
  notfound: '쓸 수 있는 카메라를 찾지 못했어요. 사진을 열어 필름을 입혀 보세요.',
  busy: '카메라가 멈췄어요. 다른 앱이 카메라를 쓰고 있으면 닫고 다시 켜 주세요.',
  failed: '카메라를 켜지 못했어요. 다시 눌러 주세요.'
};
let camWasLive = null, camKeysOn = null;
function camUiSync() {
  const live = !!cam.on, rec = !!cam.recording, video = cam.kind === 'video', lock = rec || cam.busy;
  appEl.dataset.kind = cam.kind; appEl.dataset.rec = rec ? '1' : '0';
  // 독
  const left = updateRoll();
  $('#btnKindPhoto').setAttribute('aria-pressed', String(!video)); $('#btnKindVideo').setAttribute('aria-pressed', String(video));
  $('#btnKindPhoto').disabled = $('#btnKindVideo').disabled = lock;
  $('#btnShutter').setAttribute('aria-label', !live ? '카메라 켜기' : cam.countdown > 0 ? '셀프타이머 취소' : video ? (rec ? '녹화 멈추기' : '녹화 시작') : `셔터. 이 롤에 ${left}컷 남았어요`);
  $('#btnShutter').classList.toggle('busy', !!cam.busy && !cam.countdown);
  $('#btnAlbum').disabled = lock;
  const th = $('#albumThumb'), shot = cam.lastShot;
  if (shot && shot.width && shot !== th._from) {   // 마지막으로 찍은 사진을 가운데 정사각형으로 잘라 보여 줌
    const s = Math.min(shot.width, shot.height), x = th.getContext('2d');
    x.imageSmoothingQuality = 'high'; x.drawImage(shot, (shot.width - s) / 2, (shot.height - s) / 2, s, s, 0, 0, th.width, th.height); th._from = shot;
  }
  th.hidden = !shot; $('#albumIcon').hidden = !!shot;
  // 뷰파인더 위 버튼
  $('#vfCam').classList.toggle('off', !live);
  const tm = $('#camTimer');
  if (tm._t !== cam.timer) { tm._t = cam.timer; $('.vf-ic', tm).innerHTML = icon(cam.timer ? 'timerOn' : 'timer'); }
  $('#camTimerNum').textContent = cam.timer || ''; tm.classList.toggle('on', cam.timer > 0);
  tm.setAttribute('aria-label', cam.timer ? `셀프타이머 ${cam.timer}초` : '셀프타이머 끔'); tm.disabled = rec || video;
  const as = $('#camAspect'); as.textContent = cam.aspect; as.setAttribute('aria-label', `화면 비율 ${cam.aspect}`); as.disabled = lock;
  const q = $('#camQuality'); q.hidden = !video; q.textContent = cam.res === 'max' ? '최대' : cam.res + 'p'; q.setAttribute('aria-label', `동영상 해상도 ${cam.res === 'max' ? '최대' : cam.res + 'p'}`); q.disabled = lock;
  $('#camTexture').setAttribute('aria-pressed', String(!!cam.texture));
  const lk = $('#camLock'); lk.hidden = !cam.canLock;
  if (lk._on !== !!cam.locked) { lk._on = !!cam.locked; $('.vf-ic', lk).innerHTML = icon(cam.locked ? 'lock' : 'lockOpen'); }
  lk.setAttribute('aria-pressed', String(!!cam.locked));
  $('#camEvBtn').setAttribute('aria-pressed', String(cam.dial === 'ev')); camDotSync();
  const tc = $('#camTorch'); tc.hidden = !cam.canTorch; tc.setAttribute('aria-pressed', String(!!cam.torch));
  const fl = $('#camFlip'); fl.hidden = !cam.canFlip; fl.disabled = lock;
  dialSync();
  $('#camRec').hidden = !rec;
  $('#camGrid').hidden = !(cam.grid && live); camLayoutGrid();
  $('#camRawTag').hidden = !(cam.hold && live); $('#camHold').setAttribute('aria-pressed', String(!!cam.hold));
  // 켜기 카드와 오류 안내
  const msg = $('#camMsg'); msg.hidden = live;
  if (!live) {
    const inApp = !!window.Film36Android;
    $('#camMsgText').textContent = cam.starting ? '카메라를 켜는 중이에요.'
      : cam.err === 'denied' ? (inApp ? '카메라 권한이 꺼져 있어요. 휴대폰 설정의 앱 권한에서 카메라를 허용해 주세요.' : '카메라 권한이 꺼져 있어요. 브라우저의 사이트 설정에서 카메라를 허용한 뒤 다시 눌러 주세요.')
      : CAM_MSG[cam.err] || '카메라를 켜면 고른 필름을 입힌 화면을 보면서 사진과 동영상을 찍을 수 있어요.';
    $('#camStartBtn').hidden = cam.starting || cam.err === 'unsupported' || cam.err === 'notfound';
    $('#camStartBtn').textContent = cam.err ? '다시 켜기' : '카메라 켜기';
    $('#camOpenInstead').hidden = cam.starting;
  }
  // 설정 탭
  $$('input[name="camHq"]').forEach(r => { r.checked = (r.value === '1') === !!cam.hq; });
  $$('input[name="camRes"]').forEach(r => { r.checked = r.value === String(cam.res); r.disabled = rec; });
  $('#camShutterSound').checked = !!cam.shutterSound; $('#camRecAudio').checked = !!cam.recAudio; $('#camRecAudio').disabled = rec;
  $('#camGridOn').checked = !!cam.grid; $('#camTextureOn').checked = !!cam.texture; $('#camHwWb').checked = !!cam.hwWb;
  // 썸네일 바탕이 카메라 화면과 사진 사이에서 바뀌면 다시 그림
  const liveNow = state.mode === 'camera' && camIsLive();
  if (liveNow !== camWasLive) { camWasLive = liveNow; markThumbsDirty(); }
  // 볼륨 키를 셔터로 쓸지 앱에 알림
  const keys = state.mode === 'camera' && live;
  if (keys !== camKeysOn) { camKeysOn = keys; try { if (window.Film36Android && window.Film36Android.setShutterKeys) window.Film36Android.setShutterKeys(keys); } catch { /* 옛 앱에는 없는 기능 */ } }
}
function camUiCountdown(n) {
  const el = $('#camCountdown');
  if (!(n > 0)) { el.hidden = true; el.textContent = ''; return; }
  el.textContent = n; el.hidden = false;
  el.classList.remove('tick'); void el.offsetWidth; el.classList.add('tick');   // 숫자가 바뀔 때마다 움직임을 다시 시작
  const sr = $('#sr'); sr.textContent = String(n);
}
let camFlashTimer = 0, camFocusTimer = 0, camLastTap = null;
function camUiFlash() {
  const el = $('#camFlash'); el.hidden = true; void el.offsetWidth; el.hidden = false;
  clearTimeout(camFlashTimer); camFlashTimer = setTimeout(() => { el.hidden = true; }, 320);
}
function camUiRec(ms) {
  const el = $('#camRec');
  if (ms == null) { el.hidden = true; return; }
  const s = Math.floor(ms / 1000);
  $('#camRecTime').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  el.hidden = false;
}
// 초점 표시. x, y는 #viewport 왼쪽 위에서 잰 CSS 픽셀. 비워서 부르면 방금 누른 자리에 띄움
function camUiFocus(x, y) {
  if (x == null || y == null) { if (!camLastTap) return; x = camLastTap.x; y = camLastTap.y; }
  const el = $('#camFocus'); el.style.left = x + 'px'; el.style.top = y + 'px';
  el.hidden = true; void el.offsetWidth; el.hidden = false;
  clearTimeout(camFocusTimer); camFocusTimer = setTimeout(() => { el.hidden = true; }, 1100);
}

function bindCamUI() {
  const next = (list, v) => list[(list.indexOf(v) + 1) % list.length];
  // 독
  $('#btnShutter').addEventListener('click', () => { if (!cam.on) { if (!cam.starting) camStart(); } else camShutter(); });
  const kind = async k => { await camSetKind(k); camSave(); camUiSync(); };
  $('#btnKindPhoto').addEventListener('click', () => kind('photo'));
  $('#btnKindVideo').addEventListener('click', () => kind('video'));
  $('#camStartBtn').addEventListener('click', () => camStart());
  $('#camOpenInstead').addEventListener('click', () => { setMode('photo', { focus: false }); $('#fileInput').click(); $('#btnOpen').focus({ preventScroll: true }); });
  // 뷰파인더 위 버튼
  $('#camTimer').addEventListener('click', () => { camSetTimer(next(CAM_TIMERS, cam.timer)); camSave(); camUiSync(); });
  $('#camAspect').addEventListener('click', () => { camSetAspect(next(CAM_ASPECTS, cam.aspect)); camSave(); camUiSync(); });
  $('#camQuality').addEventListener('click', () => { camSetRes(cam.res === 'max' ? 1080 : cam.res === 1080 ? 720 : 'max'); camSave(); camUiSync(); });   // 최대 → 1080p → 720p → 최대
  $('#camTexture').addEventListener('click', () => { cam.texture = !cam.texture; camNotify('texture'); toast(cam.texture ? '필름 질감을 켰어요.' : '필름 질감을 껐어요. 색만 입혀요.'); });
  $('#camLock').addEventListener('click', () => { camToggleLock(); camUiSync(); });
  $('#camTorch').addEventListener('click', () => { camToggleTorch(); camUiSync(); });
  $('#camFlip').addEventListener('click', async () => { await camFlip(); camSave(); camUiSync(); });
  $('#camEvBtn').addEventListener('click', () => { cam.dial = cam.dial === 'ev' ? 'zoom' : 'ev'; camUiSync(); });
  // 원본 보기: 누르고 있는 동안만
  const hold = $('#camHold'), setHold = on => {
    if (on && cam.recording) { toast('녹화 중에는 원본 보기를 쓸 수 없어요. 녹화되는 화면까지 바뀌기 때문이에요.'); return; }
    if (cam.hold === on) return; cam.hold = on; camUiSync();
  };
  hold.addEventListener('pointerdown', e => { if (e.button) return; try { hold.setPointerCapture(e.pointerId); } catch { /* 잡지 못해도 동작 */ } setHold(true); });
  ['pointerup', 'pointercancel', 'lostpointercapture', 'blur'].forEach(n => hold.addEventListener(n, () => setHold(false)));
  hold.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { setHold(true); e.preventDefault(); } });
  hold.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') { setHold(false); e.preventDefault(); } });
  hold.addEventListener('contextmenu', e => e.preventDefault());

  // 다이얼: 옆으로 끌기, 숫자 눈금 누르기, 화살표 키
  const dial = $('#camDial'); let drag = null;
  dial.addEventListener('pointerdown', e => {
    if (e.button) return;
    const S = dialSpec(); drag = { id: e.pointerId, x: e.clientX, p0: S.pos(S.v), moved: false };
    try { dial.setPointerCapture(e.pointerId); } catch { /* 잡지 못해도 동작 */ }
  });
  dial.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x; if (Math.abs(dx) > 4) drag.moved = true;
    if (drag.moved) { const S = dialSpec(); dialSet(S.inv(drag.p0 - dx)); }   // 눈금을 왼쪽으로 끌면 값이 커짐
  });
  const dialEnd = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (d.moved || e.type !== 'pointerup') return;
    const S = dialSpec(), r = $('.dial-win', dial).getBoundingClientRect(), p = d.p0 + (e.clientX - (r.left + r.width / 2));
    let best = null, bd = 24;                                               // 누른 곳에서 24px 안의 숫자 눈금으로 건너뜀
    for (const m of dialMarks) { const dd = Math.abs(S.pos(m) - p); if (dd < bd) { bd = dd; best = m; } }
    if (best != null) dialSet(best);
  };
  dial.addEventListener('pointerup', dialEnd); dial.addEventListener('pointercancel', dialEnd);
  dial.addEventListener('keydown', e => {
    const S = dialSpec(), ev = cam.dial === 'ev', up = e.key === 'ArrowRight' || e.key === 'ArrowUp', down = e.key === 'ArrowLeft' || e.key === 'ArrowDown';
    let v = null;
    if (up || down) v = ev ? S.v + (up ? 1 : -1) * (cam.evStep > 0 ? cam.evStep : 0.1) : Math.round((S.v + (up ? 1 : -1) * (S.v < 2 || (S.v === 2 && down) ? 0.1 : 0.2)) * 10) / 10;
    else if (e.key === 'PageUp' || e.key === 'PageDown') v = ev ? S.v + (e.key === 'PageUp' ? 1 : -1) : S.v * (e.key === 'PageUp' ? 2 : 0.5);
    else if (e.key === 'Home') v = S.min;
    else if (e.key === 'End') v = S.max;
    if (v == null) return;
    e.preventDefault(); dialSet(v);
  });

  // 뷰파인더: 한 손가락으로 톡 누르면 초점, 두 손가락으로 벌리면 줌, 마우스 휠도 줌
  const touch = $('#camTouch'), pts = new Map(); let pinch = null, tap = null;
  const dist = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  touch.addEventListener('pointerdown', e => {
    if (e.button) return;
    try { touch.setPointerCapture(e.pointerId); } catch { /* 잡지 못해도 동작 */ }
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) tap = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
    else { tap = null; if (pts.size === 2) { if (cam.dial !== 'zoom') { cam.dial = 'zoom'; camUiSync(); } pinch = { d: Math.max(1, dist()), z: cam.zoom }; } }
  });
  touch.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pts.size === 2) dialSet(pinch.z * dist() / pinch.d);
    else if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 10) tap = null;
  });
  const up = e => {
    if (!pts.delete(e.pointerId)) return;
    if (pts.size < 2) pinch = null;
    const t = tap; if (!t || t.id !== e.pointerId) return;
    tap = null;
    if (e.type !== 'pointerup' || performance.now() - t.t > 450 || !cam.on) return;
    const r = camPicRect(), vb = viewport.getBoundingClientRect(); if (!r) return;
    const x = e.clientX - vb.left, y = e.clientY - vb.top, xn = (x - r.x) / r.w, yn = (y - r.y) / r.h;
    if (xn < 0 || xn > 1 || yn < 0 || yn > 1) return;      // 그림 밖(검은 여백)을 누름
    camLastTap = { x, y }; camFocusAt(xn, yn);
  };
  touch.addEventListener('pointerup', up); touch.addEventListener('pointercancel', up);
  touch.addEventListener('wheel', e => { if (!cam.on) return; e.preventDefault(); if (cam.dial !== 'zoom') { cam.dial = 'zoom'; camUiSync(); } dialSet(cam.zoom * Math.pow(2, -e.deltaY / 600)); }, { passive: false });
  new ResizeObserver(camLayoutGrid).observe(viewport);
  setInterval(() => { if (cam.grid && cam.on && !document.hidden) camLayoutGrid(); }, 700);   // 카메라 그림 크기가 바뀌어도 격자가 따라가게

  // 설정 탭: 카메라
  $$('input[name="camHq"]').forEach(r => r.addEventListener('change', () => { if (r.checked) { cam.hq = r.value === '1'; camNotify('hq'); } }));
  $$('input[name="camRes"]').forEach(r => r.addEventListener('change', () => { if (r.checked) { camSetRes(r.value === 'max' ? 'max' : +r.value); camSave(); camUiSync(); } }));
  for (const [id, key] of [['camShutterSound', 'shutterSound'], ['camRecAudio', 'recAudio'], ['camGridOn', 'grid'], ['camTextureOn', 'texture'], ['camHwWb', 'hwWb']])
    $('#' + id).addEventListener('change', e => { cam[key] = e.target.checked; camNotify(key); });
  $('#btnNewRoll').addEventListener('click', () => {
    state.seed = (Math.random() * 1e9) >>> 0;
    state.frameNo = Math.ceil((Math.max(1, state.frameNo) - 1) / 36) * 36 + 1;   // 쓰던 롤의 남은 컷은 버리고 다음 롤의 첫 컷으로
    store.set('frameNo', state.frameNo); persist(); requestRender(); updateEdge(); camUiSync();
    toast('새 롤을 넣었어요. 36컷을 찍을 수 있어요.');
  });
}
