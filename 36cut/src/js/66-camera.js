
/* ================= 카메라 (임시 대역) =================
   !! STUB !! 화면 뼈대를 먼저 만들고 시험하려고 넣은 임시 구현이다. 카메라 작업에서 이 파일을 통째로 바꾼다.
   바꿀 때 지켜야 하는 것: cam 객체의 칸 이름(여기에 더한 aspectBy 포함)과 아래 함수 이름, 그리고 카메라 그림을 #camHost 안에 넣는 것.
   이 대역이 하는 일: 카메라를 실제로 열어 <video>를 그대로 보여 준다(필름 색은 입히지 않음). 줌과 노출 보정은 CSS로 흉내만 낸다.
   셔터는 셀프타이머, 번쩍임, 녹화 표시 같은 화면 표시만 돌려 보고 아무것도 저장하지 않는다 */
const cam = {
  on: false, starting: false, err: '',          // err: '', 'unsupported', 'denied', 'notfound', 'busy', 'failed'
  kind: 'photo',                                 // 'photo' | 'video'
  facing: 'environment',
  aspect: '3:4', res: 720, timer: 0,
  aspectBy: { photo: '3:4', video: '9:16' },     // 종류마다 따로 기억하는 화면 비율. aspect는 지금 종류의 값
  texture: true, grid: false, hq: true, recAudio: true, shutterSound: true, hwWb: false,
  zoom: 1, zoomMin: 1, zoomMax: 4, hwZoom: false,
  ev: 0, evMin: -2, evMax: 2, evStep: 0.1, hwEv: false,
  torch: false, canTorch: false, canFlip: false, canLock: false, locked: false, canFocus: false,
  dial: 'zoom',                                  // 'zoom' | 'ev'
  hold: false,
  recording: false, recMs: 0, busy: false, countdown: 0,
  lastShot: null,
  previewCap: 1280
};
let camStream = null, camVideo = null, camFrame = null, camThumbTimer = 0, camRecTimer = 0, camCountTimer = 0;
const camErrOf = e => ({ NotAllowedError: 'denied', SecurityError: 'denied', NotFoundError: 'notfound', OverconstrainedError: 'notfound', NotReadableError: 'busy', AbortError: 'busy' })[e && e.name] || 'failed';
function camIsLive() { return cam.on && !!camVideo && camVideo.readyState >= 2; }
function camStubLayout() {
  if (!camFrame || !camVideo) return;
  const land = camVideo.videoWidth >= camVideo.videoHeight, [a, b] = cam.aspect.split(':').map(Number);
  const ar = a === b ? 1 : land ? Math.max(a, b) / Math.min(a, b) : Math.min(a, b) / Math.max(a, b);
  camFrame.style.width = `min(100cqw, ${ar} * 100cqh)`; camFrame.style.height = `min(100cqh, 100cqw / ${ar})`;
  camVideo.style.transform = `scale(${cam.facing === 'user' ? -cam.zoom : cam.zoom}, ${cam.zoom})`;
  camVideo.style.filter = cam.ev ? `brightness(${Math.pow(2, cam.ev).toFixed(3)})` : '';
}
async function camStart() {
  if (cam.on || cam.starting) return;
  if (!CAN_CAM) { cam.err = 'unsupported'; camUiSync(); return; }
  cam.starting = true; cam.err = ''; camUiSync();
  try {
    const size = cam.kind === 'video' ? (cam.res === 1080 ? { width: { ideal: 1920 }, height: { ideal: 1080 } } : { width: { ideal: 1280 }, height: { ideal: 720 } })
      : { width: { ideal: 1920 }, height: { ideal: 1440 } };
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: cam.facing }, ...size, frameRate: { ideal: 30 } }, audio: false });
    if (state.mode !== 'camera') { stream.getTracks().forEach(t => t.stop()); cam.starting = false; camUiSync(); return; }   // 기다리는 사이 현상소로 넘어감
    camStream = stream;
    camFrame = document.createElement('div'); camFrame.dataset.camPic = ''; camFrame.style.cssText = 'position:relative;overflow:hidden;background:#000';
    camVideo = document.createElement('video'); camVideo.playsInline = true; camVideo.muted = true; camVideo.autoplay = true;
    camVideo.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover';
    camVideo.srcObject = stream; camFrame.appendChild(camVideo);
    $('#camHost').textContent = ''; $('#camHost').appendChild(camFrame);
    camVideo.addEventListener('loadeddata', () => { camStubLayout(); camUiSync(); camSnapshotThumb(); });
    camVideo.addEventListener('resize', () => { camStubLayout(); camUiSync(); });
    stream.getVideoTracks()[0].addEventListener('ended', () => { camStop(); cam.err = 'busy'; camUiSync(); });
    await camVideo.play().catch(() => {});
    cam.on = true; cam.zoom = 1; cam.ev = 0;
    setTimeout(camSnapshotThumb, 300);
    try { cam.canFlip = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput').length > 1; } catch { cam.canFlip = false; }
    clearInterval(camThumbTimer);
    camThumbTimer = setInterval(() => { if (camIsLive() && !cam.recording && !document.hidden) camSnapshotThumb(); }, 6000);
  } catch (e) { console.warn('camera', e && e.name); cam.err = camErrOf(e); }
  cam.starting = false; camStubLayout(); camUiSync();
}
function camStop() {
  clearInterval(camThumbTimer); clearInterval(camRecTimer); clearTimeout(camCountTimer);
  if (camStream) camStream.getTracks().forEach(t => t.stop());
  camStream = null; camVideo = null; camFrame = null; $('#camHost').textContent = '';
  cam.on = false; cam.starting = false; cam.recording = false; cam.busy = false; cam.countdown = 0; cam.torch = false; cam.locked = false;
  camUiCountdown(0); camUiRec(null); camUiSync();
}
async function camRestart() { camStop(); await camStart(); }
async function camSetKind(kind) {
  if (kind !== 'photo' && kind !== 'video' || kind === cam.kind || cam.recording || cam.busy) return;
  cam.kind = kind; cam.aspect = cam.aspectBy[kind] || (kind === 'video' ? '9:16' : '3:4');
  camUiSync();
  if (cam.on) await camRestart(); else camStubLayout();
}
async function camFlip() { if (cam.recording || cam.busy) return; cam.facing = cam.facing === 'user' ? 'environment' : 'user'; if (cam.on) await camRestart(); else camUiSync(); }
function camSetAspect(a) { if (cam.recording) return; cam.aspect = a; cam.aspectBy[cam.kind] = a; camStubLayout(); camUiSync(); }
function camSetRes(r) { if (cam.recording) return; cam.res = r === 1080 ? 1080 : 720; camUiSync(); if (cam.on && cam.kind === 'video') camRestart(); }
function camSetTimer(t) { cam.timer = t; camUiSync(); }
function camSetZoom(z) { cam.zoom = clamp(z, cam.zoomMin, cam.zoomMax); camStubLayout(); camUiSync(); }
function camSetEv(v) { cam.ev = clamp(v, cam.evMin, cam.evMax); camStubLayout(); camUiSync(); }
function camToggleTorch() { if (cam.canTorch) { cam.torch = !cam.torch; camUiSync(); } }
function camToggleLock() { if (cam.canLock) { cam.locked = !cam.locked; camUiSync(); } }
function camFocusAt(xNorm, yNorm) { if (camIsLive()) camUiFocus(); }   // 대역은 초점을 못 맞추니 누른 자리에 표시만 함
function camCancel() {
  if (!cam.countdown) return;
  clearTimeout(camCountTimer); cam.countdown = 0; cam.busy = false; camUiCountdown(0); camUiSync(); toast('셀프타이머를 취소했어요.');
}
async function camShutter() {
  if (!cam.on) return;
  if (cam.kind === 'video') {      // 녹화 표시만 켰다 끔
    if (cam.recording) { clearInterval(camRecTimer); cam.recording = false; camUiRec(null); camUiSync(); toast('카메라 엔진을 준비하는 중이에요. 동영상은 아직 저장되지 않아요.'); return; }
    cam.recording = true; cam.recMs = 0; const t0 = performance.now();
    camRecTimer = setInterval(() => { cam.recMs = performance.now() - t0; camUiRec(cam.recMs); }, 250);
    camUiRec(0); camUiSync(); return;
  }
  if (cam.countdown) { camCancel(); return; }
  if (cam.busy) return;
  const fire = () => { cam.countdown = 0; cam.busy = false; camUiCountdown(0); camUiFlash(); camUiSync(); toast('카메라 엔진을 준비하는 중이에요.'); };
  if (!cam.timer) { fire(); return; }
  cam.busy = true; cam.countdown = cam.timer; camUiCountdown(cam.countdown); camUiSync();
  const tick = () => { cam.countdown--; if (cam.countdown <= 0) fire(); else { camUiCountdown(cam.countdown); camCountTimer = setTimeout(tick, 1000); } };
  camCountTimer = setTimeout(tick, 1000);
}
// 지금 카메라 화면의 가운데를 3:2로 잘라 썸네일 바탕으로 올림
function camSnapshotThumb() {
  if (!camIsLive() || !gl || gl.isContextLost()) return;
  const t = document.createElement('canvas'); t.width = 192; t.height = 128;
  const vw = camVideo.videoWidth, vh = camVideo.videoHeight, r = Math.max(192 / vw, 128 / vh);
  t.getContext('2d').drawImage(camVideo, (192 - vw * r) / 2, (128 - vh * r) / 2, vw * r, vh * r);
  if (camThumbTex) gl.deleteTexture(camThumbTex);
  camThumbTex = uploadPhoto(t, false);
  markThumbsDirty();
}
let camResume = false;   // 화면이 가려져서 껐던 카메라를 돌아왔을 때 다시 켤지
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { camResume = cam.on; if (cam.on) camStop(); }
  else if (camResume && state.mode === 'camera' && !cam.on) { camResume = false; camStart(); }
});
