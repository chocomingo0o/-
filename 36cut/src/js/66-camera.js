/* ================= 카메라 엔진 =================
   카메라 영상을 한 장면씩 텍스처로 올려 사진과 똑같은 필름 셰이더(renderGL)로 그린다. 그래서 뷰파인더에 보이는 색이 곧 저장되는 색이다.
   GL 캔버스(glCanvas)를 #camHost에 그대로 붙여 보여 주고, 동영상은 그 캔버스를 captureStream으로 받아 녹화한다.
   사진은 카메라가 준 정지 사진(또는 영상의 한 장면)을 뷰파인더와 같은 구도로 잘라 현상소의 저장 경로(exportPhoto)로 넘긴다.
   화면 표시는 88-ui-camera.js가 맡고(camUiSync 등), 설정을 기기에 남기는 일도 그쪽에서 한다 */
const cam = {
  on: false, starting: false, err: '',          // err: '', 'unsupported', 'denied', 'notfound', 'busy', 'failed'
  kind: 'photo',                                 // 'photo' | 'video'
  facing: 'environment',
  aspect: '3:4', res: 'max', timer: 0,          // res: 동영상 해상도. 'max'(카메라가 내주는 가장 큰 크기), 1080, 720
  aspectBy: { photo: '3:4', video: '9:16' },     // 종류마다 따로 기억하는 화면 비율. aspect는 지금 종류의 값
  texture: true, grid: false, hq: true, recAudio: true, shutterSound: true, hwWb: false,
  zoom: 1, zoomMin: 1, zoomMax: 4, hwZoom: false,
  ev: 0, evMin: -2, evMax: 2, evStep: 0.1, hwEv: false,
  torch: false, canTorch: false, canFlip: false, canLock: false, locked: false, canFocus: false,
  dial: 'zoom',                                  // 'zoom' | 'ev'
  hold: false,                                   // 누르고 있는 동안 필름을 입히지 않은 화면
  recording: false, recMs: 0, busy: false, countdown: 0,
  lastShot: null,                                // 마지막으로 찍은 사진을 작게 줄인 캔버스(현상소 버튼에 보여 줌)
  previewCap: 1280                               // 뷰파인더 그림의 긴 변 한도(px). 기기가 버거워하면 스스로 낮춤
};
const CAM_CAPS = [1280, 960, 720, 540];
const CAM_PHOTO_SIZE = { width: { ideal: 1920 }, height: { ideal: 1440 } };   // 사진을 찍을 때 뷰파인더로 받는 영상 크기. 저장하는 사진은 정지 사진을 따로 받아 더 큼
const CAM_MIMES = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];   // 맨 앞에는 camPickMime이 녹화 크기에 맞는 H.264 레벨을 적은 형식을 둠
// H.264 레벨마다 받을 수 있는 화면 크기(16×16 블록 수)와 1초에 처리하는 블록 수의 한도. [레벨 값, 화면 한도, 초당 한도]
const CAM_AVC_LEVELS = [[0x28, 8192, 245760], [0x2A, 8704, 522240], [0x32, 22080, 589824], [0x33, 36864, 983040], [0x34, 36864, 2073600]];
const CAM_REC_LIMIT = 10 * 60 * 1000;            // 녹화는 한 번에 10분까지
let camStream = null, camTrack = null, camVideo = null, camCaps = {}, camGen = 0;
let camTex = null, camFrames = 0, camFrameNo = 0, camPaused = 0, camDrawErr = false, camNeedThumb = false;
let camRvfc = 0, camRaf = 0, camUseRaf = false, camLastT = -1, camWatch = 0, camThumbTimer = 0;
let camOutW = 0, camOutH = 0, camMirror = false, camFrameMs = 1000 / 30, camZoomBase = 1, camZoomCap = null;
let camLockModes = [], camFocusBack = 0, camWake = null, camAudio = null, camThumbCv = null;
let camCountTimer = 0, camCountDone = null;
let camStillSlow = 0;                            // 정지 사진을 제때 못 받은 횟수(이 카메라를 켠 뒤로). 두 번 이어지면 그 뒤로는 청하지 않음
let camRec = null, camRecSize = null;            // 녹화 중인 것과 그 크기(녹화 중에는 캔버스 크기를 바꾸지 않음)
const camAd = { last: 0, sum: 0, n: 0, pf: 0, frames: 0, nf: 0, good: 0, failed: 0 };   // 뷰파인더 크기를 스스로 맞추는 데 쓰는 측정값
const camWb = { state: 'idle', forLut: null, K: 0, hwK: 0, lut: null, touched: false };   // 실험 기능: 카메라 화이트 밸런스 직접 맞추기

const camErrOf = e => ({ NotAllowedError: 'denied', SecurityError: 'denied', NotFoundError: 'notfound', OverconstrainedError: 'notfound', NotReadableError: 'busy', AbortError: 'busy' })[e && e.name] || 'failed';
const camCanRecord = () => typeof MediaRecorder === 'function' && typeof HTMLCanvasElement !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function';
const camHas = (key, v) => Array.isArray(camCaps[key]) && camCaps[key].includes(v);
const camEven = v => Math.max(2, Math.round(v / 2) * 2);
// 안드로이드 앱에 알림(화면 켜 두기, 방향 고정). 옛 앱이나 브라우저에는 없는 기능이라 있으면 부름
function camAndroid(name, arg) { try { const A = window.Film36Android; if (A && typeof A[name] === 'function') A[name](arg); } catch { /* 없는 기능이면 넘어감 */ } }
function camIsLive() { return cam.on && !!camVideo && camFrames > 0; }

/* ---- 구도: 영상에서 어느 부분을 얼마나 크게 그릴지 ---- */
// 비율 이름은 휴대폰을 세워 든 모양 기준이다. '3:4'는 세로 영상이면 3:4, 가로 영상이면 4:3으로 자르고,
// '16:9'는 그 반대로 세로 영상에서 가로로 긴 그림을 잘라 낸다. 휴대폰을 돌리면 자르는 틀도 같이 돈다
function camGeom(sw, sh) {
  let ar;
  if (camRecSize) ar = camRecSize.w / camRecSize.h;
  else { const [a, b] = cam.aspect.split(':').map(Number); ar = a > 0 && b > 0 ? (sw >= sh ? b / a : a / b) : sw / sh; }
  let cw = sw, ch = sh;
  if (sw / sh > ar) cw = sh * ar; else ch = sw / ar;
  const zd = cam.hwZoom ? 1 : clamp(cam.zoom || 1, 1, 4);   // 기기 줌이 없을 때만 화면을 잘라 확대
  let ow, oh;
  if (camRecSize) { ow = camRecSize.w; oh = camRecSize.h; }
  else { const k = Math.min(1, cam.previewCap / Math.max(cw, ch)); ow = camEven(cw * k); oh = camEven(ch * k); }
  const tw = cw / zd / sw, th = ch / zd / sh;
  return { cw, ch, zd, ow, oh, T: [(1 - tw) / 2, (1 - th) / 2, tw, th] };   // T: 셰이더의 u_srcT(가운데를 기준으로 자름)
}
// 녹화 크기: '최대'는 자른 그림 그대로, 아니면 짧은 변을 720이나 1080에 맞춤. 원본보다 키우지 않고 두 변 모두 짝수(영상 압축은 홀수 크기를 못 받음)
function camRecDims(sw, sh) {
  const g = camGeom(sw, sh), k = cam.res === 'max' ? 1 : Math.min(1, cam.res / Math.min(g.cw, g.ch));
  return { w: camEven(g.cw * k), h: camEven(g.ch * k) };
}

/* ---- 기기 조작: 줌, 손전등, 노출 보정, 고정, 초점 ---- */
// applyConstraints는 느려서 다이얼을 끄는 동안 값이 밀린다. 같은 항목은 아직 보내지 않은 값을 새 값으로 바꿔치기해 마지막 값만 보낸다
const camSetQ = [];
let camSetBusy = false;
function camApply(c) {
  if (!camTrack || typeof camTrack.applyConstraints !== 'function') return Promise.resolve(false);
  const key = Object.keys(c).sort().join(',');
  let it = camSetQ.find(q => q.key === key);
  if (!it) { it = { key, c, done: [] }; camSetQ.push(it); } else it.c = c;
  const p = new Promise(r => it.done.push(r));
  if (!camSetBusy) camApplyPump();
  return p;
}
async function camApplyPump() {
  camSetBusy = true;
  while (camSetQ.length) {
    const it = camSetQ.shift(), t = camTrack; let ok = false;
    if (t) { try { await t.applyConstraints({ advanced: [it.c] }); ok = true; } catch { /* 기기가 받아 주지 않는 값은 조용히 넘어감 */ } }
    it.done.forEach(r => r(ok));
  }
  camSetBusy = false;
}
function camReadCaps() {
  let caps = {}, st = {};
  try { caps = (camTrack.getCapabilities && camTrack.getCapabilities()) || {}; } catch { caps = {}; }
  try { st = (camTrack.getSettings && camTrack.getSettings()) || {}; } catch { st = {}; }
  camCaps = caps;
  camMirror = st.facingMode ? st.facingMode === 'user' : cam.facing === 'user';
  camFrameMs = 1000 / clamp(+st.frameRate || 30, 5, 60);
  const z = caps.zoom;
  if (z && z.max > z.min && z.min > 0) {
    // 보통은 배율 그대로(1이 기본 렌즈)지만, 단위가 다른 기기도 있어서 그때는 가장 작은 값을 1배로 봄
    cam.hwZoom = true; camZoomCap = z; camZoomBase = z.min <= 1 && z.max >= 1 ? 1 : z.min;
    cam.zoomMin = z.min / camZoomBase; cam.zoomMax = Math.min(8, z.max / camZoomBase);
    cam.zoom = clamp((+st.zoom || z.min) / camZoomBase, cam.zoomMin, cam.zoomMax);
  } else { cam.hwZoom = false; camZoomCap = null; camZoomBase = 1; cam.zoomMin = 1; cam.zoomMax = 4; cam.zoom = 1; }
  const ec = caps.exposureCompensation;
  if (ec && ec.max > ec.min) {
    cam.hwEv = true; cam.evMin = Math.max(ec.min, -4); cam.evMax = Math.min(ec.max, 4); cam.evStep = ec.step >= 0.05 ? ec.step : 0.1;
    cam.ev = clamp(+st.exposureCompensation || 0, cam.evMin, cam.evMax);
  } else { cam.hwEv = false; cam.evMin = -2; cam.evMax = 2; cam.evStep = 0.1; cam.ev = 0; }
  cam.canTorch = caps.torch === true || (Array.isArray(caps.torch) && caps.torch.includes(true));
  camLockModes = ['exposureMode', 'focusMode', 'whiteBalanceMode'].filter(k => camHas(k, 'manual'));
  cam.canLock = camLockModes.length > 0;
  cam.canFocus = !!caps.pointsOfInterest || camHas('focusMode', 'single-shot');
  cam.torch = false; cam.locked = false;
}
// 지금 줌 배율을 기기가 받는 값(단위와 눈금)으로 바꿈
function camHwZoomValue() {
  let hz = cam.zoom * camZoomBase; const s = camZoomCap.step;
  if (s > 0) hz = camZoomCap.min + Math.round((hz - camZoomCap.min) / s) * s;
  return clamp(hz, camZoomCap.min, camZoomCap.max);
}
function camSetZoom(z) {
  cam.zoom = clamp(+z || 1, cam.zoomMin, cam.zoomMax);
  if (cam.hwZoom && camZoomCap) camApply({ zoom: camHwZoomValue() });
  camUiSync();
}
// 영상 크기를 바꾸면 브라우저가 카메라를 껐다 켜서 줌, 노출 보정, 손전등, 맞춰 둔 화이트 밸런스가 처음 값으로 돌아감. 지금 값을 다시 보냄.
// 모두 받아들여졌으면 true. (노출과 초점 고정은 고정한 그 값을 되살릴 길이 없어서 여기서 다루지 않음)
function camReapply() {
  const jobs = [];
  if (cam.hwZoom && camZoomCap && Math.abs(cam.zoom - 1) > 0.005) jobs.push(camApply({ zoom: camHwZoomValue() }));   // 1배는 다시 켜진 카메라의 처음 값 그대로
  if (cam.hwEv && cam.ev) jobs.push(camApply({ exposureCompensation: cam.ev }));
  if (cam.torch) jobs.push(camApply({ torch: true }));
  if (camWb.state === 'on' && camWb.K > 0) jobs.push(camApply({ whiteBalanceMode: 'manual', colorTemperature: camWb.K }));
  return Promise.all(jobs).then(r => r.every(Boolean));
}
function camSetEv(v) {
  cam.ev = clamp(+v || 0, cam.evMin, cam.evMax);
  if (cam.hwEv) camApply({ exposureCompensation: cam.ev });
  else if (camOver) camOver.gain = Math.pow(2, cam.ev);   // 기기가 노출 보정을 못 하면 필름을 입히기 전의 밝기를 대신 바꿈
  camUiSync();
}
function camToggleTorch() {
  if (!cam.canTorch || !cam.on) return;
  const want = cam.torch = !cam.torch; camUiSync();
  camApply({ torch: want }).then(ok => { if (!ok && cam.on && cam.torch === want) { cam.torch = !want; camUiSync(); toast('손전등을 켜지 못했어요.'); } });
}
function camToggleLock() {
  if (!cam.canLock || !cam.on) return;
  cam.locked = !cam.locked; clearTimeout(camFocusBack);
  for (const k of camLockModes) {
    if (k === 'whiteBalanceMode' && camWb.state !== 'idle') continue;   // 화이트 밸런스를 레시피 값에 맞춰 둔 동안에는 그대로 둠
    camApply({ [k]: cam.locked ? 'manual' : 'continuous' });
  }
  const names = camLockModes.map(k => ({ exposureMode: '노출', focusMode: '초점', whiteBalanceMode: '화이트 밸런스' })[k]).join(', ');
  toast(cam.locked ? `${names} 고정을 켰어요. 지금 값으로 묶어 둬요.` : `${names} 고정을 풀었어요.`);
  camUiSync();
}
// 뷰파인더에서 누른 자리(보이는 그림 안의 0~1)를 카메라 영상의 자리로 바꿔 초점을 맞춰 달라고 함
function camFocusAt(xNorm, yNorm) {
  if (!camIsLive() || !cam.canFocus) return;   // 초점을 못 옮기는 카메라에서는 표시도 띄우지 않음
  const G = camGeom(camVideo.videoWidth, camVideo.videoHeight);
  const x = camMirror ? 1 - xNorm : xNorm;                               // 앞 카메라는 화면만 좌우로 뒤집어 보여 주므로 되돌림
  const pt = { x: clamp(G.T[0] + x * G.T[2], 0, 1), y: clamp(G.T[1] + yNorm * G.T[3], 0, 1) };   // 자르기와 디지털 줌을 되돌림
  const c = { pointsOfInterest: [pt] };
  if (camHas('focusMode', 'single-shot') || !camCaps.focusMode) c.focusMode = 'single-shot';
  camApply(c); camUiFocus();
  // 한 번 맞춘 초점은 그대로 멈춰 있으므로, 고정해 두지 않았으면 조금 뒤에 계속 맞추기로 돌려놓음
  clearTimeout(camFocusBack);
  if (c.focusMode && camHas('focusMode', 'continuous')) camFocusBack = setTimeout(() => { if (cam.on && !cam.locked) camApply({ focusMode: 'continuous' }); }, 4000);
}

/* ---- 실험 기능: 레시피의 화이트 밸런스를 카메라에 직접 맞추기 ----
   화이트 밸런스가 정해진 레시피를 고르면 카메라를 그 색온도에 고정하고, 카메라가 실제로 잡은 값(hwK)을 읽어
   남은 차이만 흉내 내는 LUT을 따로 만들어 쓴다. 안 되는 기기에서는 아무 일도 하지 않아 평소 계산이 그대로 쓰인다 */
function camWbDrop(deleteTex) {
  if (camWb.lut && camWb.lut.tex && deleteTex && gl && !gl.isContextLost()) gl.deleteTexture(camWb.lut.tex);
  camWb.lut = null; camWb.forLut = null; camWb.state = 'idle'; camWb.K = 0; camWb.hwK = 0;
  if (camOver) { camOver.lut = null; camOver.lutFor = null; }
}
function camWbUse(l, hwK) {
  const lut = buildParamLut(recipeToParams(l.recipe, { hwK }));
  lut.tex = uploadLut(lut);
  if (camWb.lut && camWb.lut.tex && gl && !gl.isContextLost()) gl.deleteTexture(camWb.lut.tex);
  camWb.lut = lut; camWb.forLut = l.lut; camWb.hwK = hwK; camWb.state = 'on';
  if (camOver) { camOver.lut = lut; camOver.lutFor = l.lut; }
}
function camWbPoll() {
  const l = looks.get(state.lookId), ct = camCaps.colorTemperature;
  const want = cam.on && cam.hwWb && !!l && !!l.recipe && rcWbFixed(l.recipe) && l.status === 'ready' && !!l.lut
    && camHas('whiteBalanceMode', 'manual') && !!ct && ct.max > ct.min && !!gl && !gl.isContextLost();
  if (!want) {
    if (camWb.state !== 'idle' || camWb.touched) {
      camWbDrop(true);
      if (camWb.touched && camTrack) camApply({ whiteBalanceMode: cam.locked && camHas('whiteBalanceMode', 'manual') ? 'manual' : 'continuous' });
      camWb.touched = false;
    }
    return;
  }
  if (camWb.forLut === l.lut && camWb.state !== 'idle') return;      // 이 룩은 이미 처리했음(맞췄거나, 맞추는 중이거나, 실패했거나)
  let K = clamp(rcWbSet(l.recipe).setK, ct.min, ct.max);
  if (ct.step > 0) K = clamp(ct.min + Math.round((K - ct.min) / ct.step) * ct.step, ct.min, ct.max);
  // 레시피의 다른 값만 바뀌었으면 카메라는 그대로 두고 LUT만 다시 만듦
  if (camWb.state === 'on' && camWb.K === K && camWb.hwK > 0) { try { camWbUse(l, camWb.hwK); } catch { camWb.forLut = l.lut; camWb.state = 'failed'; if (camOver) camOver.lut = null; } return; }
  const tag = l.lut, t = camTrack;
  camWb.forLut = tag; camWb.state = 'pending'; camWb.K = K; camWb.touched = true;
  camApply({ whiteBalanceMode: 'manual', colorTemperature: K }).then(ok => {
    if (camTrack !== t || camWb.forLut !== tag || camWb.state !== 'pending') return;   // 그 사이 룩이나 카메라가 바뀜
    let hwK = 0;
    try { if (ok) hwK = +t.getSettings().colorTemperature || 0; } catch { hwK = 0; }
    try { if (hwK > 0) { camWbUse(l, hwK); return; } } catch (e) { console.warn('hw-wb', e && e.message); }
    // 못 맞췄으면 카메라를 자동으로 되돌리고 평소처럼 계산으로 흉내 냄
    camWb.state = 'failed'; if (camOver) { camOver.lut = null; camOver.lutFor = null; }
    camApply({ whiteBalanceMode: 'continuous' });
  });
}
// 카메라 탭의 설정이 바뀌면 88-ui-camera.js가 알려 줌. 대부분은 다음 장면부터 저절로 반영되고, 화이트 밸런스만 바로 다시 맞춤
function camSettingChanged(key) { if (key === 'hwWb' && cam.on) camWbPoll(); }

/* ---- 켜기와 끄기 ---- */
async function camAwake(on) {
  camAndroid('keepAwake', on);
  try {
    if (!on) { const w = camWake; camWake = null; if (w) await w.release(); return; }
    if (camWake || document.hidden || !navigator.wakeLock || !navigator.wakeLock.request) return;
    const w = await navigator.wakeLock.request('screen');
    if (!cam.on || camWake) { w.release().catch(() => {}); return; }
    camWake = w; w.addEventListener('release', () => { if (camWake === w) camWake = null; });
  } catch { /* 배터리 절약 모드 등으로 거절되면 화면이 꺼질 수 있지만 카메라는 그대로 씀 */ }
}
// 지금 설정대로라면 카메라에 무엇을 청해야 하는지(앞뒤, 사진인지 동영상인지, 동영상 해상도). 켜는 도중에 이것이 바뀌면 다시 청함
const camWant = () => cam.facing + '|' + (cam.kind === 'video' ? 'v' + cam.res : 'photo');
async function camStart() {
  if (cam.on || cam.starting) return;
  if (!CAN_CAM) { cam.err = 'unsupported'; camUiSync(); return; }
  if (cam.kind === 'video' && !camCanRecord()) { cam.kind = 'photo'; cam.aspect = cam.aspectBy.photo || '3:4'; }
  const gen = ++camGen;
  cam.starting = true; cam.err = ''; camUiSync();
  let stream = null;
  try {
    // 동영상 '최대'는 4K(3840×2160)를 청함. 카메라는 낼 수 있는 것 가운데 가장 가까운 크기를 내주므로, 4K가 안 되는 기기는 제 최대 크기로 줌
    const asked = camWant(), video = cam.kind === 'video', short = cam.res === 'max' ? 2160 : cam.res;
    const size = video ? { width: { ideal: Math.round(short * 16 / 9) }, height: { ideal: short } } : CAM_PHOTO_SIZE;
    // 조건을 엄하게 청해 보고, 안 되면 하나씩 풀어 다시 청함. 권한을 거절당한 것만은 다시 청해도 소용없으므로 바로 그만둠
    //  - 앞뒤는 꼭 맞는 카메라로: '되도록'으로만 청하면, 4K를 못 내는 앞 카메라 대신 크기가 더 맞는 뒤 카메라를 골라 버릴 수 있음
    //  - 동영상은 1초에 20장면 이상 내는 크기로: 가장 큰 크기를 1초에 10~15장면으로만 내는 카메라에서 뚝뚝 끊기는 영상이 되지 않게
    const tries = [
      ...(video ? [{ facingMode: { exact: cam.facing }, ...size, frameRate: { ideal: 30, min: 20 } }] : []),
      { facingMode: { exact: cam.facing }, ...size, frameRate: { ideal: 30 } },
      { facingMode: { ideal: cam.facing }, ...size, frameRate: { ideal: 30 } }
    ];
    for (let i = 0; i < tries.length && !stream; i++) {
      try { stream = await navigator.mediaDevices.getUserMedia({ video: tries[i], audio: false }); }
      catch (e) { if (i === tries.length - 1 || gen !== camGen || camErrOf(e) === 'denied') throw e; }
    }
    const stale = () => gen !== camGen || state.mode !== 'camera' || document.hidden;   // 기다리는 사이 현상소로 갔거나 화면이 가려짐
    if (stale()) { stream.getTracks().forEach(t => t.stop()); if (gen === camGen) { cam.starting = false; camResume = document.hidden; camUiSync(); } return; }
    // 기다리는 사이 사진과 동영상, 해상도, 앞뒤를 바꿨으면 이 영상은 크기가 맞지 않으므로 놓고 새 설정으로 다시 켬
    if (asked !== camWant()) { stream.getTracks().forEach(t => t.stop()); cam.starting = false; return camStart(); }
    const v = document.createElement('video');
    v.playsInline = true; v.muted = true; v.autoplay = true; v.setAttribute('playsinline', ''); v.setAttribute('muted', ''); v.setAttribute('aria-hidden', 'true'); v.tabIndex = -1;
    // 영상은 텍스처로만 쓰므로 보이지 않게 둠. 문서에서 아예 떼어 놓으면 장면을 넘겨주지 않는 브라우저가 있어 1px로 붙여 둠
    v.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.appendChild(v);
    v.srcObject = stream;
    await v.play().catch(() => {});
    if (stale()) { stream.getTracks().forEach(t => t.stop()); v.srcObject = null; v.remove(); if (gen === camGen) { cam.starting = false; camResume = document.hidden; camUiSync(); } return; }
    if (asked !== camWant()) { stream.getTracks().forEach(t => t.stop()); v.srcObject = null; v.remove(); cam.starting = false; return camStart(); }
    camStream = stream; camVideo = v; camTrack = stream.getVideoTracks()[0] || null; camStillSlow = 0;
    camReadCaps();
    const track = camTrack;
    if (track) track.addEventListener('ended', () => {   // 다른 앱이 카메라를 가져갔거나 연결이 끊김
      if (camTrack !== track) return;
      if (camRec) camRecStop('ended');
      camStop(); cam.err = 'busy'; camUiSync();
    });
    if (state.compare) { const b = $('#btnCompare'); if (b) b.click(); }   // 현상소에서 켜 둔 원본 보기가 뷰파인더까지 따라오지 않게
    camOver = { gain: 1, lut: null, lutFor: null };
    camFrames = 0; camFrameNo = 0; camPaused = 0; camDrawErr = false; camUseRaf = false; camLastT = -1; camOutW = camOutH = 0;
    camAdaptReset(); camAd.good = 0;
    const host = $('#camHost'); host.textContent = ''; host.appendChild(glCanvas);
    glCanvas.style.transform = camMirror ? 'scaleX(-1)' : '';   // 앞 카메라는 거울처럼 보여 주기만 하고, 저장하는 사진과 동영상은 뒤집지 않음
    cam.on = true; cam.starting = false;
    camLoop();
    // 장면 알림(requestVideoFrameCallback)이 오지 않는 기기에서는 화면 갱신 주기에 맞춰 그림
    camWatch = setTimeout(() => { if (cam.on && camVideo === v && !camFrames && !camUseRaf) { camUseRaf = true; camLoop(); } }, 1500);
    clearInterval(camThumbTimer);
    camThumbTimer = setInterval(() => {   // 필름 썸네일을 지금 화면으로 가끔 새로 만듦
      if (!camIsLive() || cam.recording || cam.busy || camPaused || document.hidden || !thumbViews.size) return;
      if (appEl.dataset.sheet === 'panel' && !mqWide.matches) return;   // 조절 시트가 필름 띠를 덮고 있음
      camSnapshotThumb();
    }, 6000);
    camAwake(true);
    try { cam.canFlip = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput').length > 1; } catch { cam.canFlip = false; }
  } catch (e) {
    console.warn('camera', e && e.name);
    if (stream) stream.getTracks().forEach(t => t.stop());
    let err = camErrOf(e);
    // 권한이 막혀 있는데도 다른 이름의 오류를 내는 브라우저가 있어서, 까닭을 모르겠으면 권한 상태를 한 번 더 물어봄
    if (err === 'failed') { try { if ((await navigator.permissions.query({ name: 'camera' })).state === 'denied') err = 'denied'; } catch { /* 권한 상태를 알려 주지 않는 브라우저 */ } }
    if (gen === camGen) { cam.err = err; cam.starting = false; }
  }
  if (gen === camGen) camUiSync();
}
function camStop() {
  camGen++;
  clearTimeout(camCountTimer); clearTimeout(camWatch); clearTimeout(camFocusBack); clearInterval(camThumbTimer);
  { const d = camCountDone; camCountDone = null; if (d) d(false); }
  if (camRec) { camRecStop(camRec.why || 'stop'); camRec = null; }   // 파일 마무리는 뒤에서 이어서 함
  camRecSize = null;
  if (camVideo && camRvfc && camVideo.cancelVideoFrameCallback) { try { camVideo.cancelVideoFrameCallback(camRvfc); } catch { /* 이미 끝난 알림 */ } }
  if (camRaf) cancelAnimationFrame(camRaf);
  camRvfc = 0; camRaf = 0;
  camSetQ.splice(0).forEach(it => it.done.forEach(r => r(false)));
  if (camStream) camStream.getTracks().forEach(t => { try { t.stop(); } catch { /* 이미 멈춘 트랙 */ } });
  if (camVideo) { try { camVideo.pause(); camVideo.srcObject = null; } catch { /* 떼는 중의 오류는 무시 */ } camVideo.remove(); }
  camStream = null; camTrack = null; camVideo = null; camCaps = {}; camLockModes = [];
  if (glCanvas.parentNode) glCanvas.parentNode.removeChild(glCanvas);
  glCanvas.style.transform = '';
  camWbDrop(true); camWb.touched = false;
  if (gl && !gl.isContextLost()) { if (camTex) gl.deleteTexture(camTex); if (camThumbTex) gl.deleteTexture(camThumbTex); }
  camTex = null; camThumbTex = null; camOver = null; camFrames = 0; camPaused = 0;
  cam.on = false; cam.starting = false; cam.recording = false; cam.busy = false; cam.countdown = 0; cam.torch = false; cam.locked = false; cam.hold = false;
  camAwake(false);
  camUiCountdown(0); camUiRec(null); camUiSync();
}
async function camRestart() { camStop(); await camStart(); }
async function camSetKind(kind) {
  if (kind !== 'photo' && kind !== 'video' || kind === cam.kind || cam.recording || cam.busy) return;
  if (kind === 'video' && !camCanRecord()) { toast('이 기기에서는 동영상 녹화를 쓸 수 없어요.'); return; }
  cam.kind = kind; cam.aspect = cam.aspectBy[kind] || (kind === 'video' ? '9:16' : '3:4');
  camUiSync();
  if (cam.on) await camRestart();      // 사진과 동영상은 카메라에 청하는 크기가 달라서 다시 켬
}
async function camFlip() {
  if (cam.recording || cam.busy) return;
  cam.facing = cam.facing === 'user' ? 'environment' : 'user';
  if (cam.on) await camRestart(); else camUiSync();
}
function camSetAspect(a) { if (cam.recording || cam.busy) return; cam.aspect = a; cam.aspectBy[cam.kind] = a; camUiSync(); }
function camSetRes(r) { if (cam.recording) return; r = +r === 1080 ? 1080 : +r === 720 ? 720 : 'max'; if (r === cam.res) return; cam.res = r; camUiSync(); if (cam.on && cam.kind === 'video') camRestart(); }
function camSetTimer(t) { cam.timer = t === 3 || t === 10 ? t : 0; camUiSync(); }

/* ---- 실시간 그리기 ---- */
function camLoop() {
  if (!cam.on || !camVideo) return;
  if (!camUseRaf && camVideo.requestVideoFrameCallback) { if (!camRvfc) camRvfc = camVideo.requestVideoFrameCallback(camOnVideoFrame); }
  else if (!camRaf) camRaf = requestAnimationFrame(camOnRaf);
}
function camOnVideoFrame(now, meta) { camRvfc = 0; if (!cam.on || !camVideo) return; camLoop(); camDraw(now, meta); }
function camOnRaf(now) {
  camRaf = 0; if (!cam.on || !camVideo) return;
  camLoop();
  const t = camVideo.currentTime; if (t === camLastT) return;   // 새 장면이 없으면 건너뜀
  camLastT = t; camDraw(now);
}
function camDraw(now, meta) {
  if (camPaused || !gl || !P || gl.isContextLost() || !camVideo) return;
  const v = camVideo, sw = v.videoWidth, sh = v.videoHeight;      // 휴대폰을 돌리면 가로세로가 바뀌므로 매번 읽음
  if (!sw || !sh || v.readyState < 2) return;
  let G;
  try {
    gl.activeTexture(gl.TEXTURE0);
    if (!camTex) { camTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, camTex); texParams(gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR); }
    else gl.bindTexture(gl.TEXTURE_2D, camTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, v);   // 사진과 같은 약속: 읽을 때 선형값
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    G = camGeom(sw, sh);
    // 입자는 장면마다 새로 뿌려야 살아 보임. 빛샘 자리는 renderParams가 롤의 seed로만 정하므로 움직이지 않음
    const R = renderParams({ bypass: (cam.hold && !cam.recording) || state.compare, srcT: G.T, seed: (state.seed + camFrameNo * 7919) >>> 0 });
    if (!cam.texture) { R.grain = 0; R.hal = 0; R.bloom = 0; R.leak = 0; R.clar = 0; }   // 질감을 끄면 색과 비네팅만
    renderGL(camTex, G.ow, G.oh, R);
  } catch (e) {
    if (!camDrawErr) { camDrawErr = true; console.warn('camera-draw', e && e.message); }
    return;
  }
  camFrameNo++; camFrames++;
  if (camRec && !camRec.stopping) {   // 녹화하는 동안 캔버스에 그린 장면 수와, 그사이 카메라가 보낸 장면 수(알려 주는 브라우저에서만). 그린 뒤 인코더에서 놓친 장면은 알 길이 없음
    camRec.n++;
    const pf = meta && meta.presentedFrames > 0 ? meta.presentedFrames : 0;
    if (pf) { if (!camRec.pf0) camRec.pf0 = pf; camRec.pf1 = pf; }
  }
  if (G.ow !== camOutW || G.oh !== camOutH) { camOutW = G.ow; camOutH = G.oh; camUiSync(); }   // 그림 크기가 바뀌면 격자 자리도 다시 잡음
  else if (camFrames === 1) camUiSync();
  if (camFrames === 1 || camNeedThumb) { camNeedThumb = false; camSnapshotThumb(); }
  if (camFrames % 8 === 1) camWbPoll();
  camAdapt(now, meta);
}
// 그리는 간격이 카메라의 장면 간격보다 눈에 띄게 길면(기기가 버거움) 뷰파인더 그림을 한 단계 줄이고, 한동안 여유가 있으면 다시 키움.
// 카메라가 그사이 보낸 장면 수(presentedFrames)를 알려 주는 브라우저에서는 그 수로 센다. 어두운 곳에서는 카메라가 스스로 느려지는데,
// 시간만 재면 그것을 기기가 버거운 것으로 잘못 보기 때문이다. 알려 주지 않으면 카메라가 밝힌 초당 장면 수와 견줌
function camAdaptReset() { const A = camAd; A.last = 0; A.sum = 0; A.n = 0; A.pf = 0; A.frames = 0; A.nf = 0; }
function camAdapt(now, meta) {
  const A = camAd;
  if (cam.recording || camRecSize) { camAdaptReset(); A.good = 0; return; }   // 녹화 중에는 크기를 건드리지 않음
  const pf = meta && meta.presentedFrames > 0 ? meta.presentedFrames : 0;
  if (A.last) { A.sum += now - A.last; A.n++; if (pf && A.pf && pf >= A.pf) { A.frames += pf - A.pf; A.nf++; } }
  A.last = now; A.pf = pf;
  if (A.n < 45) return;
  const ratio = A.nf === A.n ? A.frames / A.n : A.sum / A.n / camFrameMs, i = CAM_CAPS.indexOf(cam.previewCap);
  A.sum = 0; A.n = 0; A.frames = 0; A.nf = 0;
  if (ratio > 1.45) { A.good = 0; if (i >= 0 && i < CAM_CAPS.length - 1) { A.failed = cam.previewCap; cam.previewCap = CAM_CAPS[i + 1]; } }
  else if (ratio < 1.15) {
    A.good += 45;
    const need = i > 0 && CAM_CAPS[i - 1] === A.failed ? 2400 : 240;   // 방금 버거웠던 크기로는 한참 뒤에나 다시 올려 봄(오르내림을 되풀이하지 않게)
    if (i > 0 && A.good >= need) { cam.previewCap = CAM_CAPS[i - 1]; A.good = 0; }
  } else A.good = 0;
}
function camPause() { camPaused++; }
function camResumeDraw() { camPaused = Math.max(0, camPaused - 1); camAdaptReset(); }

/* ---- 필름 썸네일 바탕(명세 6.7): 지금 화면의 가운데를 3:2로 잘라 192×128로 올림 ---- */
function camSnapshotThumb() {
  if (!camIsLive() || !gl || gl.isContextLost()) return;
  if (cam.recording && camThumbTex) return;   // 녹화 중에는 썸네일을 통째로 다시 그리지 않음(그리는 동안 녹화 장면이 끊길 수 있음). 앞서 만든 것을 그대로 씀
  const v = camVideo, sw = v.videoWidth, sh = v.videoHeight; if (!sw || !sh) return;
  const c = camThumbCv || (camThumbCv = document.createElement('canvas')); c.width = 192; c.height = 128;
  const x = c.getContext('2d'), r = Math.max(192 / sw, 128 / sh);
  x.save(); if (camMirror) { x.translate(192, 0); x.scale(-1, 1); }   // 뷰파인더와 같은 방향으로
  x.imageSmoothingQuality = 'high'; x.drawImage(v, (192 - sw * r) / 2, (128 - sh * r) / 2, sw * r, sh * r); x.restore();
  try { const old = camThumbTex; camThumbTex = uploadPhoto(c, false); if (old) gl.deleteTexture(old); }
  catch { camThumbTex = null; return; }
  markThumbsDirty();
}

/* ---- 사진 찍기 ---- */
function camCountdown(n) {
  return new Promise(res => {
    camCountDone = res; cam.countdown = n; camUiCountdown(n); camUiSync();
    const tick = () => {
      cam.countdown--;
      if (cam.countdown <= 0) { cam.countdown = 0; camCountDone = null; camUiCountdown(0); res(true); }
      else { camUiCountdown(cam.countdown); camCountTimer = setTimeout(tick, 1000); }
    };
    camCountTimer = setTimeout(tick, 1000);
  });
}
function camCancel() {
  if (!cam.countdown) return;
  clearTimeout(camCountTimer); cam.countdown = 0; cam.busy = false; camUiCountdown(0);
  const d = camCountDone; camCountDone = null; if (d) d(false);
  camUiSync(); toast('셀프타이머를 취소했어요.');
}
// 셔터 소리: 소리 파일 없이 아주 짧은 잡음 두 번(셔터막이 열리고 닫히는 소리를 흉내)
function camClick() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const ac = camAudio || (camAudio = new AC());
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    const len = Math.floor(ac.sampleRate * 0.028), buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    for (const [at, hz, vol] of [[0, 3200, 0.5], [0.065, 2300, 0.32]]) {
      const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
      s.buffer = buf; f.type = 'bandpass'; f.frequency.value = hz; f.Q.value = 0.9; g.gain.value = vol;
      s.connect(f); f.connect(g); g.connect(ac.destination); s.start(ac.currentTime + at);
    }
  } catch { /* 소리를 못 내도 사진은 찍음 */ }
}
// 회색 값 표본 두 장이 얼마나 닮았는지(-1~1). 밝기 차이는 빼고 무늬만 견줌
function camCorr(a, b) {
  let ma = 0, mb = 0; for (let i = 0; i < a.length; i++) { ma += a[i]; mb += b[i]; } ma /= a.length; mb /= b.length;
  let s = 0, sa = 0, sb = 0; for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; s += x * y; sa += x * x; sb += y * y; }
  return s / (Math.sqrt(sa * sb) || 1);
}
const camMean = g => { let m = 0; for (let i = 0; i < g.length; i++) m += g[i]; return m / g.length; };
// 그림 가운데를 정사각형으로 잘라 24×24 회색 값으로 줄임. rot: 시계 방향으로 90도씩 돌리는 횟수
function camTiny(src, sw, sh, rot) {
  const N = 24, c = document.createElement('canvas'); c.width = c.height = N;
  const x = c.getContext('2d', { willReadFrequently: true }), s = Math.min(sw, sh);
  x.translate(N / 2, N / 2); x.rotate(rot * Math.PI / 2);
  x.drawImage(src, (sw - s) / 2, (sh - s) / 2, s, s, -N / 2, -N / 2, N, N);
  const d = x.getImageData(0, 0, N, N).data, g = new Float32Array(N * N);
  for (let i = 0; i < g.length; i++) g[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
  c.width = c.height = 0;
  return g;
}
// 그림을 a(가로/세로) 비율로 가운데만 남긴 뒤, 그 가운데 f만큼(0~1)을 N×N 회색 값으로 줄임
function camGray(src, a, f, N) {
  const sw = src.width, sh = src.height, c = document.createElement('canvas'); c.width = c.height = N;
  const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high';
  const cw = Math.min(sw, sh * a) * f, ch = Math.min(sh, sw / a) * f;
  x.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, N, N);
  const d = x.getImageData(0, 0, N, N).data, g = new Float32Array(N * N);
  for (let i = 0; i < g.length; i++) g[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
  c.width = c.height = 0;
  return g;
}
// 잔무늬의 세기(이웃 칸과의 밝기 차이 평균). 초점이 안 맞으면 작아짐
function camDetail(g, N) {
  let s = 0;
  for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) { const i = y * N + x; s += Math.abs(4 * g[i] - g[i - 1] - g[i + 1] - g[i - N] - g[i + N]); }
  return s / ((N - 2) * (N - 2));
}
// 정지 사진이 영상과 달리 눕거나 선 채로 오는 기기가 있음. 버리지 않고, 셔터를 누른 순간의 장면과 견줘 더 닮은 쪽으로 90도 돌려 씀.
// 어느 쪽인지 가릴 수 없으면(밋밋한 장면이거나, 그사이 휴대폰을 돌려서 사진이 이미 바로 서 있거나) 거꾸로 저장할 위험이 있으므로 쓰지 않고 null
function camTurn(bmp, grab) {
  const ref = camTiny(grab, grab.width, grab.height, 0);
  const c1 = camCorr(camTiny(bmp, bmp.width, bmp.height, 1), ref), c3 = camCorr(camTiny(bmp, bmp.width, bmp.height, 3), ref);
  if (Math.max(c1, c3) < 0.5 || Math.abs(c1 - c3) < 0.15) return null;
  const rot = c1 >= c3 ? 1 : 3;
  const c = document.createElement('canvas'); c.width = bmp.height; c.height = bmp.width;
  const x = c.getContext('2d'); x.translate(c.width / 2, c.height / 2); x.rotate(rot * Math.PI / 2); x.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
  return c;
}
// w×h 그림을 vw:vh 비율로 가운데만 남겼을 때의 화소 수
const camFitArea = (w, h, vw, vh) => { const a = vw / vh; return Math.min(w, h * a) * Math.min(h, w / a); };
// 크게 잡은 장면(big)을 셔터를 누른 순간의 장면(grab) 대신 써도 되는지 봄. 영상 크기를 바꾸면 카메라가 다시 켜지므로
//  - 노출이 아직 자리를 못 잡았거나 바뀌는 도중의 검은 장면일 수 있고(밝기가 크게 다름)
//  - 줌이 풀렸거나 화각이 다른 센서 모드로 바뀌었거나 그사이 장면이 달라졌을 수 있고(같은 구도로 견줬을 때 덜 닮음)
//  - 초점이 아직 안 맞았을 수 있음(가운데의 잔무늬가 눈에 띄게 약함)
// 하나라도 걸리면 크기만 크고 다른 사진이 되므로 쓰지 않음
function camSameView(big, grab) {
  const a = grab.width / grab.height, N = 48;
  const A = camGray(grab, a, 1, N), B = camGray(big, a, 1, N), mA = camMean(A), mB = camMean(B);
  if (mA >= 12 && (mB < mA * 0.55 || mB > mA * 1.8 + 6)) return false;
  const same = camCorr(A, B);
  const tighter = camCorr(camGray(grab, a, 0.75, N), B);   // 큰 장면이 더 좁게 찍혔으면 이쪽이 더 닮음
  const wider = camCorr(A, camGray(big, a, 0.75, N));      // 큰 장면이 더 넓게 찍혔으면 이쪽이 더 닮음
  if (!(same >= 0.6 && same >= Math.max(tighter, wider) - 0.05)) return false;
  const dA = camDetail(camGray(grab, a, 0.25, 128), 128), dB = camDetail(camGray(big, a, 0.25, 128), 128);
  if (dA > 1.5 && dB < dA * 0.6) return false;
  return true;
}
// 정지 사진을 못 받았거나 정지 사진이 영상의 한 장면만큼밖에 안 될 때: 영상을 잠깐 카메라가 내주는 가장 큰 크기로 바꿔 한 장면을 잡고 되돌림.
// have: 이미 손에 쥔 사진의 화소 수. 그보다 눈에 띄게 커질 여지가 있을 때만 하고(2~4초 걸림), 여지가 없거나 실패하거나 잡은 장면이 셔터 순간과 다르면 null.
// 그동안 뷰파인더는 멈춰 둠: 아주 큰 장면을 매번 그리면 느려지고, 그 때문에 뷰파인더 크기를 스스로 줄이는 일이 생김
async function camGrabBig(vw, vh, grab, have) {
  const t = camTrack, v = camVideo, W = camCaps.width, H = camCaps.height;
  if (!t || !v || typeof t.applyConstraints !== 'function' || !W || !H || !(W.max > 0 && H.max > 0)) return null;
  if (cam.locked) return null;   // 노출과 초점을 고정해 둔 값은 카메라가 다시 켜지면 되살릴 수 없으므로 건드리지 않음
  // 카메라가 밝힌 크기는 가로로 긴 쪽이 width. 지금 영상과 같은 비율로, 긴 변 4608px까지
  const L = Math.max(vw, vh), S = Math.min(vw, vh), long = Math.min(Math.max(W.max, H.max), 4608), short = Math.round(long * S / L);
  if (!(camFitArea(long, Math.min(W.max, H.max), L, S) > have * 1.3)) return null;
  const bigger = () => camFitArea(v.videoWidth, v.videoHeight, vw, vh) > have * 1.15;
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const within = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);   // 카메라가 답하지 않아도 셔터가 묶이지 않게
  let big = null;
  camPause();
  try {
    await within(t.applyConstraints({ width: { ideal: long }, height: { ideal: short } }), 4000);
    const kept = await camReapply();   // 다시 켜진 카메라에 줌과 노출 보정 등을 되살림. 못 되살리면 구도나 밝기가 달라지므로 쓰지 않음
    const t0 = performance.now();
    while (kept && performance.now() - t0 < 2500 && !bigger()) await wait(60);
    if (kept && bigger() && camVideo === v && camTrack === t) {
      await wait(700);   // 노출과 초점이 자리를 잡을 시간
      for (let k = 0; k < 2 && !big && camVideo === v; k++) {
        const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        if (camSameView(c, grab)) big = c;
        else { c.width = c.height = 0; if (k === 0) await wait(600); }   // 한 번은 조금 더 기다렸다가 다시 봄
      }
    }
  } catch { if (big) big.width = big.height = 0; big = null; }
  try {
    if (camTrack === t) { await within(t.applyConstraints(CAM_PHOTO_SIZE), 4000); await camReapply(); }
  } catch { /* 되돌리지 못해도 다음에 카메라를 켤 때 제 크기로 돌아감 */ }
  camResumeDraw();
  if (camTrack === t) camUiSync();
  return big;
}
// 카메라에 정지 사진을 따로 찍어 달라고 함(영상의 한 장면보다 클 수 있음). 6초 안에 못 받으면 null.
// 두 번 잇달아 6초를 넘긴 카메라에는 그 뒤로 청하지 않음(camTakePhoto가 건너뜀): 찍을 때마다 6초씩 기다리게 하지 않으려는 것
async function camStill(vw, vh, grab) {
  try {
    const ic = new window.ImageCapture(camTrack);
    let dead = false;   // 기다리다 포기한 요청은 뒤늦게 실패해도 다시 찍지 않음
    const work = (async () => {
      let opt;
      try {
        const pc = await ic.getPhotoCapabilities(), W = pc && pc.imageWidth, H = pc && pc.imageHeight;
        if (W && H && W.max > 0 && H.max > 0) {
          // 낼 수 있는 가장 큰 사진을 청하되 긴 변 4608px까지만. 그보다 크면 사진을 푸는 동안 메모리가 모자랄 수 있음
          const long = Math.min(Math.max(W.max, H.max), 4608), short = long * Math.min(vw, vh) / Math.max(vw, vh), land = W.max >= H.max;
          opt = { imageWidth: clamp(Math.round(land ? long : short), W.min || 1, W.max), imageHeight: clamp(Math.round(land ? short : long), H.min || 1, H.max) };
        }
      } catch { opt = undefined; }
      let blob;
      try { blob = await ic.takePhoto(opt); } catch (e) { if (!opt || dead) throw e; blob = await ic.takePhoto(); }
      return createImageBitmap(blob, { imageOrientation: 'from-image' });
    })();
    work.catch(() => {});
    const bmp = await Promise.race([work, new Promise(r => setTimeout(() => r(null), 6000))]);
    if (!bmp) { dead = true; camStillSlow++; work.then(b => { if (b && b.close) b.close(); }, () => {}); return null; }
    camStillSlow = 0;
    if ((bmp.width >= bmp.height) !== (vw >= vh)) { const turned = camTurn(bmp, grab); if (bmp.close) bmp.close(); return turned; }   // 돌아간 채 온 사진은 장면에 맞춰 돌려 씀
    return bmp;
  } catch { return null; }
}
// 정지 사진을 뷰파인더와 같은 구도로 자름(좌우는 뒤집지 않음)
function camCrop(src, sw, sh, vw, vh) {
  // 센서 사진이 영상보다 위아래나 좌우로 더 넓게 찍히는 기기가 있어서 먼저 영상과 같은 비율의 가운데만 남김
  let fw = sw, fh = sh; const va = vw / vh;
  if (sw / sh > va * 1.005) fw = sh * va; else if (sw / sh < va / 1.005) fh = sw / va;
  const G = camGeom(fw, fh);
  const w = Math.max(1, Math.round(G.cw / G.zd)), h = Math.max(1, Math.round(G.ch / G.zd));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
  x.drawImage(src, (sw - w) / 2, (sh - h) / 2, w, h, 0, 0, w, h);
  return c;
}
// 방금 현상한 사진을 작게 그려 현상소 버튼에 보여 줌. 화면에 보이는 캔버스를 건드리지 않게 따로 그림
function camMakeLastShot() {
  try {
    if (!gl || !P || gl.isContextLost() || !img.previewTex || img.isSample) return;
    const k = 256 / Math.max(img.w, img.h), w = Math.max(2, Math.round(img.w * k)), h = Math.max(2, Math.round(img.h * k));
    const rt = makeRT(w, h, true), buf = new Uint8Array(w * h * 4), id = new ImageData(w, h);
    renderGL(img.previewTex, w, h, renderParams({ bypass: false }), rt);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); freeRT(rt);
    for (let y = 0; y < h; y++) id.data.set(buf.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').putImageData(id, 0, 0);
    cam.lastShot = c;
  } catch (e) { console.warn('last-shot', e && e.message); }
}
async function camTakePhoto() {
  const gen = camGen;
  cam.busy = true; camUiSync();
  let paused = false;
  try {
    if (cam.timer > 0 && !(await camCountdown(cam.timer))) return;       // 셀프타이머를 취소함
    if (gen !== camGen || !cam.on || !camVideo) return;
    const v = camVideo, vw = v.videoWidth, vh = v.videoHeight;
    if (!vw || !vh) { toast('카메라 화면이 아직 준비되지 않았어요. 잠시 뒤 다시 눌러 주세요.'); return; }
    camUiFlash(); if (cam.shutterSound) camClick();
    // 셔터를 누른 순간의 장면을 먼저 잡아 둠. 정지 사진을 못 받으면 이것을 씀('빠르게 찍기'는 늘 이것)
    const grab = document.createElement('canvas'); grab.width = vw; grab.height = vh;
    grab.getContext('2d').drawImage(v, 0, 0, vw, vh);
    let bmp = null;
    const drop = b => { if (!b) return; if (b.close) b.close(); else b.width = b.height = 0; };   // 비트맵이든 캔버스든 메모리를 바로 돌려줌
    const fit = b => (b ? camFitArea(b.width, b.height, vw, vh) : 0);
    if (cam.hq && typeof window.ImageCapture === 'function' && camTrack && camStillSlow < 2) bmp = await camStill(vw, vh, grab);
    if (cam.hq && gen === camGen && cam.on && state.mode === 'camera') {
      // 늘 가장 큰 사진을 남김: 정지 사진을 못 받았거나 영상의 한 장면만큼밖에 안 되는 기기에서는 영상을 잠깐 가장 크게 바꿔 잡은 장면과 견줘 큰 쪽을 씀
      const big = await camGrabBig(vw, vh, grab, Math.max(vw * vh, fit(bmp)));
      if (big) { drop(bmp); bmp = big; }
    }
    if (bmp && fit(bmp) < vw * vh * 0.9) { drop(bmp); bmp = null; }   // 정지 사진이 영상의 한 장면보다 작게 오는 기기: 셔터를 누른 순간의 장면을 씀
    if (gen !== camGen || state.mode !== 'camera') { drop(bmp); return; }
    const shot = bmp ? camCrop(bmp, bmp.width, bmp.height, vw, vh) : camCrop(grab, vw, vh, vw, vh);
    drop(bmp);
    grab.width = grab.height = 0;
    // 현상소와 같은 길로 현상하고 저장. 그동안은 GL 캔버스를 저장 쪽이 쓰므로 실시간 그리기를 쉼
    camPause(); paused = true;
    state.date = isoDate(new Date()); $('#dateValue').value = state.date;
    setImage(shot, shot.width, shot.height, false);
    shot.width = shot.height = 0;
    const ok = await exportPhoto({ auto: true });
    camMakeLastShot();
    if (ok && (state.frameNo - 1) % 36 === 0) {      // 36컷을 다 썼으면 새 롤: 입자 무늬와 빛샘 자리를 새로 정함
      state.seed = (Math.random() * 1e9) >>> 0; persist();
      toast('36컷을 다 찍었어요. 새 롤을 넣었어요.');
    }
  } catch (e) {
    console.warn('capture', e && e.message); toast('사진을 찍지 못했어요. 다시 눌러 주세요.');
  } finally {
    if (paused) camResumeDraw();
    if (gen === camGen) { cam.busy = false; cam.countdown = 0; camUiSync(); }
  }
}

/* ---- 동영상 녹화 ---- */
// 녹화 크기를 담을 수 있는 가장 낮은 H.264 레벨(4.0은 1080p까지, 4K는 5.1). 레벨을 화면보다 낮게 적으면 인코더가 거절하는 기기가 있음. 맞는 레벨이 없으면 0
function camAvcLevel(w, h) {
  const mbs = Math.ceil(w / 16) * Math.ceil(h / 16), hit = CAM_AVC_LEVELS.find(([, fs, rate]) => mbs <= fs && mbs * 30 <= rate);
  return hit ? hit[0] : 0;
}
function camPickMime(w = 1280, h = 720) {
  const lv = camAvcLevel(w, h), list = lv ? [`video/mp4;codecs="avc1.6400${lv.toString(16).toUpperCase()},mp4a.40.2"`, ...CAM_MIMES] : CAM_MIMES;   // 레벨을 못 정하면 적지 않고 브라우저에 맡김
  try { return list.find(m => MediaRecorder.isTypeSupported(m)) || ''; } catch { return ''; }
}
async function camRecStart() {
  if (!camCanRecord() || !camPickMime()) { toast('이 기기에서는 동영상 녹화를 쓸 수 없어요.'); return; }
  const gen = camGen;
  cam.busy = true; camUiSync();
  let mic = null, sink = null, cs = null, started = false;
  try {
    if (cam.recAudio) {   // 마이크는 녹화할 때만 빌리고 끝나면 바로 돌려줌. 소리를 손대지 않고 그대로 받음
      try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false }); }
      catch { toast('마이크를 쓸 수 없어서 소리 없이 녹화해요.'); }
    }
    if (gen !== camGen || !cam.on || !camVideo) return;
    const sw = camVideo.videoWidth, sh = camVideo.videoHeight;
    if (!sw || !sh || !gl || gl.isContextLost()) throw new Error('not-ready');
    const dims = camRecDims(sw, sh), mime = camPickMime(dims.w, dims.h);
    if (!mime) throw new Error('no-mime');
    const d = new Date(), p2 = n => String(n).padStart(2, '0'), base = mime.split(';')[0];
    const name = `36cut_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}.${base === 'video/mp4' ? 'mp4' : 'webm'}`;
    // 앱 안에서는 1초마다 나오는 조각을 바로 파일에 적어 메모리가 늘지 않게 함. 브라우저에서는 모아 두었다가 한 번에 저장
    if (window.Film36Sink && typeof window.Film36Sink.open === 'function') sink = await window.Film36Sink.open(name, base);
    if (gen !== camGen || !cam.on || !camVideo) return;
    camRecSize = dims;
    camDraw(performance.now());                       // 캔버스를 녹화 크기로 바꾸고 첫 장면을 그려 둠
    // 마침 그릴 장면이 없었더라도 녹화 도중에 캔버스 크기가 바뀌는 일은 없게 미리 맞춰 둠
    if (glCanvas.width !== camRecSize.w || glCanvas.height !== camRecSize.h) { glCanvas.width = camRecSize.w; glCanvas.height = camRecSize.h; }
    cs = glCanvas.captureStream(30);
    const stream = new MediaStream([...cs.getVideoTracks(), ...(mic ? mic.getAudioTracks() : [])]);
    // MP4는 키 프레임에서만 조각을 끊어 내보내므로 1초마다 키 프레임을 넣게 함(휴대폰 카메라의 보통 값). 그래야 조각이 1초마다 나와 메모리에 쌓이지 않음.
    // 이 항목을 모르는 브라우저는 무시하고 제 간격대로 내보냄
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: Math.min(60e6, Math.round(camRecSize.w * camRecSize.h * 30 * 0.16)), audioBitsPerSecond: 128000, videoKeyFrameIntervalDuration: 1000 });
    const R = { rec, sink, mic, cs, name, base, w: camRecSize.w, h: camRecSize.h, chunks: [], t0: performance.now(), t1: 0, n: 0, pf0: 0, pf1: 0, timer: 0, fail: '', why: '', stopping: false, finished: false, finish: null, done: null };
    R.done = new Promise(res => { R.finish = res; });
    rec.ondataavailable = e => {
      if (!e.data || !e.data.size) return;
      if (R.sink) R.sink.write(e.data).catch(() => { if (!R.fail) { R.fail = 'sink'; camRecStop('sink'); } });
      else R.chunks.push(e.data);
    };
    rec.onerror = () => { R.fail = R.fail || 'rec'; camRecStop('error'); };
    rec.onstop = () => camRecFinish(R);
    rec.start(1000);
    camRec = R; started = true;
    cam.recording = true; cam.hold = false; cam.recMs = 0; camUiRec(0);
    R.timer = setInterval(() => {
      cam.recMs = performance.now() - R.t0; camUiRec(cam.recMs);
      if (cam.recMs >= CAM_REC_LIMIT) camRecStop('limit');
    }, 250);
    camAndroid('lockOrientation', true);
  } catch (e) {
    console.warn('record', e && e.message); toast('녹화를 시작하지 못했어요. 다시 눌러 주세요.');
  } finally {
    if (!started) {
      if (mic) mic.getTracks().forEach(t => t.stop());
      if (cs) cs.getTracks().forEach(t => t.stop());
      if (sink) sink.abort().catch(() => {});
      if (!camRec) camRecSize = null;
    }
    if (gen === camGen) { cam.busy = false; camUiSync(); }
  }
}
// 녹화를 멈춤. 파일 마무리(camRecFinish)까지 끝나면 풀리는 약속을 돌려줌
function camRecStop(why) {
  const R = camRec; if (!R) return Promise.resolve(false);
  if (!R.stopping) {
    R.stopping = true; R.t1 = performance.now(); R.why = why || ''; clearInterval(R.timer);
    try { if (R.rec.state !== 'inactive') R.rec.stop(); else camRecFinish(R); } catch { camRecFinish(R); }
  }
  return R.done;
}
async function camRecFinish(R) {
  if (R.finished) return; R.finished = true;
  clearInterval(R.timer);
  try { R.mic && R.mic.getTracks().forEach(t => t.stop()); R.cs && R.cs.getTracks().forEach(t => t.stop()); } catch { /* 이미 멈춘 트랙 */ }
  if (camRec === R) camRec = null;
  if (!camRec) { camRecSize = null; cam.recording = false; camUiRec(null); camAndroid('lockOrientation', false); camUiSync(); }
  const why = { limit: '10분이 되어 녹화를 마쳤어요. ', hidden: '화면이 가려져서 녹화를 마쳤어요. ', ended: '카메라가 멈춰서 녹화를 마쳤어요. ', gl: '그래픽 처리가 멈춰서 녹화를 마쳤어요. ' }[R.why] || '';
  // 3초 넘게 찍었는데 1초에 20장면도 못 그렸으면 알려 줌.
  //  - 카메라는 장면을 보냈는데 휴대폰이 다 그리지 못한 경우(dropped): 휴대폰이 버거운 것
  //  - 카메라가 보낸 장면부터 적은 경우: 1080p 이하에서는 어두워서 카메라가 스스로 느려진 것으로 보고 말하지 않음.
  //    그보다 큰 화면에서는 그 크기를 카메라나 브라우저가 빨리 내주지 못하는 것일 수 있으므로, 까닭을 단정하지 않고 알려 줌
  const dur = ((R.t1 || performance.now()) - R.t0) / 1000, fps = dur > 0 ? R.n / dur : 0, sent = R.pf1 > R.pf0 ? (R.pf1 - R.pf0) / dur : 0;
  const big = R.w * R.h > 1920 * 1088, dropped = !sent || sent > fps * 1.3, shown = Math.max(1, Math.round(fps));
  let slow = '';
  if (dur >= 3 && fps < 20 && dropped) {
    slow = ` 휴대폰이 버거워서 1초에 ${shown}장면만 담겼어요.`
      + (R.w * R.h > 1280 * 720 * 1.2 ? ' 설정에서 동영상 해상도를 낮추면 더 부드러워요.' : cam.texture ? ' 뷰파인더의 필름 질감을 끄면 더 부드러워요.' : '');
  } else if (dur >= 3 && fps < 20 && big) {
    slow = ` 1초에 ${shown}장면만 담겼어요. 어두운 곳이 아니었다면 설정에서 동영상 해상도를 낮춰 보세요.`;
  }
  const said = why + `동영상을 저장했어요. (${R.w}×${R.h})` + slow;
  // 큰 화면에서 녹화기가 멈췄으면 저장 공간보다 인코더가 그 크기를 못 받는 쪽일 가능성이 큼
  const sorry = R.fail === 'rec' && big ? '이 크기로는 녹화하지 못했어요. 설정에서 동영상 해상도를 1080p로 낮춰 다시 해 주세요.' : '동영상을 저장하지 못했어요. 저장 공간이 넉넉한지 확인한 뒤 다시 해 주세요.';
  let ok = false;
  try {
    if (R.sink) {
      if (R.fail) await R.sink.abort(); else ok = (await R.sink.close()) === 'saved';
      toast(ok ? said : sorry);
    } else if (R.fail || !R.chunks.length) toast(R.fail ? sorry : '녹화된 장면이 없어요. 조금 더 길게 찍어 주세요.');
    else {
      const blob = new Blob(R.chunks, { type: R.base }); R.chunks = [];
      ok = await offerFile(R.name, blob, () => toast('이 화면에서는 동영상을 바로 저장할 수 없어요.'), said);
    }
  } catch (e) { console.warn('record-save', e && e.message); ok = false; toast(sorry); }
  R.finish(ok);
}
async function camShutter() {
  if (!cam.on) return;
  if (cam.kind === 'video') {
    if (cam.recording) { camRecStop('user'); return; }
    if (!cam.busy) await camRecStart();
    return;
  }
  if (cam.countdown > 0) { camCancel(); return; }    // 셀프타이머가 도는 중에 다시 누르면 취소
  if (cam.busy || cam.recording) return;
  await camTakePhoto();
}

/* ---- 화면이 가려지거나 그래픽 처리가 끊겼을 때 ---- */
let camResume = false;   // 화면이 가려져서 껐던 카메라를 돌아왔을 때 다시 켤지
function camHide() {
  camResume = camResume || cam.on || cam.starting;
  if (camRec) camRecStop('hidden');            // 녹화하던 파일을 먼저 온전히 마무리
  if (cam.on || cam.starting) camStop();       // 카메라와 마이크를 놓아줌
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) camHide();
  else if (camResume && state.mode === 'camera' && !cam.on) { camResume = false; camStart(); }
  else camResume = false;
});
window.addEventListener('pagehide', camHide);
if (gl) {
  // 그래픽 처리가 끊기면 올려 둔 텍스처가 모두 사라짐. 그리기는 쉬고, 녹화 중이었으면 거기까지를 저장
  glCanvas.addEventListener('webglcontextlost', () => {
    camTex = null; camThumbTex = null; camWbDrop(false);
    if (camRec) camRecStop('gl');
  });
  // 90-events.js가 셰이더와 LUT을 다시 만든 다음 차례에, 실시간 텍스처와 썸네일 바탕을 새로 만들게 함
  glCanvas.addEventListener('webglcontextrestored', () => setTimeout(() => {
    camTex = null; camDrawErr = false; camAdaptReset();
    if (cam.on) { camNeedThumb = true; camLoop(); }
  }, 0));
}
