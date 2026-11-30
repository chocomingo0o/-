
/* ================= LUT 준비 ================= */
async function ensureLook(l) {
  if (l.status === 'ready' || l.status === 'loading') return;   // 실패했으면 다시 누를 때 다시 시도
  l.status = 'loading';
  if (l.kind === 'hald') updateFilmItems(l);                    // 계산으로 만드는 룩은 바로 끝나서 '불러오는 중'을 띄우지 않음
  try {
    if (l.kind === 'param') l.lut = buildParamLut(l.params);
    else if (l.kind === 'hald') {
      // 단독 실행본은 LUT을 파일 안(window.LUT_EMBED)에 담아 두고, 링크로 연 페이지는 luts 폴더에서 받아 옴
      const res = await fetch((window.LUT_EMBED && window.LUT_EMBED[l.id]) || l.file);
      if (!res.ok) throw new Error('http ' + res.status);
      l.lut = await decodeHald(await res.blob());
    }
    if (gl && !gl.isContextLost()) l.lut.tex = uploadLut(l.lut);
    l.status = 'ready'; l.thumbDirty = true;
  } catch (e) {
    console.error(e); l.status = 'error';
    if (l.id === state.lookId) toast(`${l.name} 필름을 불러오지 못했어요. 필름을 다시 누르면 다시 불러와요.`);
  }
  updateFilmItems(l); updateLoadState(); scheduleThumbs();
  if (l.id === state.lookId) { requestRender(); drawChart(); }
}
// 룩이 많아서 처음부터 모두 만들지 않는다. 화면에 보인 필름(필름 띠나 필름 전체), 고른 필름, 즐겨찾기만 차례로 준비한다.
// 나중에 보인 것부터 꺼내서 지금 화면에 있는 필름이 먼저 뜨고, 기다리는 사이 화면 밖으로 나간 필름은 건너뛴다
const lookQueue = [];
let lookWorkers = 0;
function lookWanted(l) {
  if (l.id === state.lookId || isFav(l.id)) return true;
  for (const el of thumbViews) if (el.dataset.id === l.id) return true;
  return false;
}
function queueLook(l) {
  if (!l || l.status !== 'idle' || lookQueue.includes(l)) return;
  lookQueue.push(l); pumpLooks();
}
async function pumpLooks() {
  if (lookWorkers >= 2) return;     // 받아 오기와 풀기를 두 개씩만 함께
  lookWorkers++;
  try {
    while (lookQueue.length) {
      const l = lookQueue.pop();
      if (l.status !== 'idle' || !lookWanted(l)) continue;
      await ensureLook(l);
      await new Promise(r => setTimeout(r, 0));   // 사이사이 화면이 그려질 틈을 줌
    }
  } finally { lookWorkers--; }
}
function replaceLut(l, lut) {
  if (l.lut && l.lut.tex && gl && !gl.isContextLost()) gl.deleteTexture(l.lut.tex);
  l.lut = lut; l.thumbDirty = true;
  try { if (gl) l.lut.tex = uploadLut(lut); l.status = 'ready'; }
  catch (e) { console.error(e); l.status = 'error'; toast('룩을 그래픽 처리 장치에 올리지 못했어요. 다시 시도해 주세요.'); }
}
