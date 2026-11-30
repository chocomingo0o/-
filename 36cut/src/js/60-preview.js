/* ================= 미리보기 렌더링 ================= */
const view = $('#view'), viewport = $('#viewport');
const splitCanvas = document.createElement('canvas');   // 분할 비교용 필터본 보관
let raf = 0;
function requestRender() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderPreview(); }); }
function drawNoGL() {
  if ($('#noGL')) return;
  const d = document.createElement('div'); d.className = 'notice'; d.id = 'noGL';
  d.innerHTML = '<p>이 기기에서는 WebGL2를 쓸 수 없어서 필터를 적용할 수 없어요. 최신 크롬, 사파리, 엣지에서 열어 주세요.</p>';
  viewport.appendChild(d);
}
function renderPreview() {
  if (state.mode === 'camera') { updateEdge(); return; }   // 찍기 화면에서는 카메라 쪽이 GL 캔버스를 직접 보여 주므로 사진 미리보기는 쉼
  if (!gl || !P || !img.previewTex || gl.isContextLost()) return;
  const box = viewport.getBoundingClientRect();
  const lay = layoutFor(img.w, img.h, state.finish.frame);
  const s = Math.min((box.width - 24) / lay.W, (box.height - 24) / lay.H);
  if (!(s > 0)) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let k = s * dpr;
  if (Math.max(lay.W, lay.H) * k > 2400) k = 2400 / Math.max(lay.W, lay.H);
  const iw = Math.max(1, Math.round(img.w * k)), ih = Math.max(1, Math.round(img.h * k));
  view.width = Math.max(1, Math.round(lay.W * k)); view.height = Math.max(1, Math.round(lay.H * k));
  view.style.width = lay.W * s + 'px'; view.style.height = lay.H * s + 'px';
  try {
    if (state.split && !state.compare) {
      renderGL(img.previewTex, iw, ih, renderParams({ bypass: false }));   // 필터본
      if (splitCanvas.width !== glCanvas.width || splitCanvas.height !== glCanvas.height) { splitCanvas.width = glCanvas.width; splitCanvas.height = glCanvas.height; }
      splitCanvas.getContext('2d').drawImage(glCanvas, 0, 0);
      renderGL(img.previewTex, iw, ih, renderParams({ bypass: true }));     // 원본
      drawCompositeSplit(view.getContext('2d'), lay, k, iw, ih, glCanvas, splitCanvas, state.splitX);
    } else {
      renderGL(img.previewTex, iw, ih, renderParams());
      drawComposite(view.getContext('2d'), lay, k, iw, ih, glCanvas, !state.compare);
    }
  } catch (e) { console.error(e); }
  updateEdge();
}
function updateEdge() {
  $('#edgeFrame').textContent = `▸ ${state.frameNo}A`;
  const l = looks.get(state.lookId);
  $('#edgeName').textContent = l ? (l.kind === 'hald' ? `${l.maker} ${l.name} sim` : l.name) : '';
  updateRoll();
}

