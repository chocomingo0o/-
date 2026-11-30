
/* ================= 썸네일 ================= */
// 룩이 100개를 넘으므로 화면에 보이는 썸네일만 그린다. 같은 룩이 필름 띠와 필름 전체에 따로 보일 수 있어서 캔버스는 조각(.film)마다 있고,
// 룩에는 몇 번째 그림인지(thumbV)를 적어 두어 조각이 낡았는지 가린다. 다른 모듈은 예전처럼 l.thumbDirty = true로 다시 그리기를 청한다
let thumbBusy = false, thumbSeq = 0;
let camThumbTex = null;            // 카메라 화면을 192×128로 줄여 올린 텍스처(카메라 모듈이 채움)
const thumbViews = new Set();      // 지금 보이는 필름 조각. 70-ui-films.js의 IntersectionObserver가 넣고 뺌
// 썸네일 바탕 그림: 현상소에서는 지금 사진, 찍기 화면에서는 카메라 화면을 잠깐 찍어 둔 것
function thumbSource() { return state.mode === 'camera' && camThumbTex && camIsLive() ? camThumbTex : img.thumbTex; }
function markThumbsDirty() { looks.forEach(l => { l.thumbDirty = true; }); scheduleThumbs(); }
function scheduleThumbs() { if (!thumbBusy) { thumbBusy = true; setTimeout(runThumbs, 30); } }
function runThumbs() {
  thumbBusy = false;
  if (!gl || gl.isContextLost()) return;
  const src = thumbSource(); if (!src) return;
  const todo = new Map();          // 룩 → 그 룩을 보여 주는 조각들
  for (const el of thumbViews) {
    if (!el.isConnected) { thumbViews.delete(el); continue; }
    const l = looks.get(el.dataset.id);
    if (!l || l.status !== 'ready' || !(l.thumbDirty || el._v !== l.thumbV)) continue;
    if (!todo.has(l)) todo.set(l, []);
    todo.get(l).push(el);
  }
  if (!todo.size) return;
  if (!thumbRT) thumbRT = makeRT(192, 128, true);
  const buf = new Uint8Array(192 * 128 * 4), id = new ImageData(192, 128);
  let n = 0;
  for (const [l, els] of todo) {
    if (n++ >= (cam.recording ? 2 : 6)) { scheduleThumbs(); break; }   // 한 번에 조금씩 그려 화면이 멈칫하지 않게. 녹화 중에는 더 조금씩
    renderGL(src, 192, 128, { bypass: false, lut: l.lut, lutMix: 1, expo: 1, wb: [1, 1, 1], fade: 0, hal: 0, bloom: 0, vig: 0, leak: 0, grain: 0, cells: 1000, leakPos: [0, 0], leakRad: 1, leakCol: [0, 0, 0], white: 1, mono: false }, thumbRT);
    gl.readPixels(0, 0, 192, 128, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    for (let y = 0; y < 128; y++) id.data.set(buf.subarray((127 - y) * 768, (128 - y) * 768), y * 768);
    if (l.thumbDirty || l.thumbV == null) { l.thumbV = ++thumbSeq; l.thumbDirty = false; }
    for (const el of els) { el._cv.getContext('2d').putImageData(id, 0, 0); el._v = l.thumbV; }
  }
}
