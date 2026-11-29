/* ================= 썸네일 ================= */
let thumbBusy = false;
function scheduleThumbs() { if (!thumbBusy) { thumbBusy = true; setTimeout(runThumbs, 30); } }
function runThumbs() {
  thumbBusy = false;
  if (!gl || !img.thumbTex || gl.isContextLost()) return;
  if (!thumbRT) thumbRT = makeRT(192, 128, true);
  const buf = new Uint8Array(192 * 128 * 4), id = new ImageData(192, 128);
  let n = 0;
  for (const l of looks.values()) {
    if (!l.thumbDirty || l.status !== 'ready' || !l.canvas) continue;
    renderGL(img.thumbTex, 192, 128, { bypass: false, lut: l.lut, lutMix: 1, expo: 1, wb: [1, 1, 1], fade: 0, hal: 0, bloom: 0, vig: 0, leak: 0, grain: 0, cells: 1000, leakPos: [0, 0], leakRad: 1, leakCol: [0, 0, 0], white: 1, mono: false }, thumbRT);
    gl.readPixels(0, 0, 192, 128, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    for (let y = 0; y < 128; y++) id.data.set(buf.subarray((127 - y) * 768, (128 - y) * 768), y * 768);
    l.canvas.getContext('2d').putImageData(id, 0, 0);
    l.thumbDirty = false;
    if (++n >= 4) { scheduleThumbs(); break; }
  }
}

