/* ================= LUT 준비 ================= */
async function ensureLook(l) {
  if (l.status === 'ready' || l.status === 'loading') return;   // 실패했으면 다시 누를 때 다시 시도
  l.status = 'loading'; updateFilmStates();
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
  updateFilmStates(); scheduleThumbs();
  if (l.id === state.lookId) { requestRender(); drawChart(); }
}
async function preloadAll() {
  const order = [...looks.values()].sort((a, b) => (a.id === state.lookId ? -1 : b.id === state.lookId ? 1 : 0));
  for (const l of order) await ensureLook(l);
}
function replaceLut(l, lut) {
  if (l.lut && l.lut.tex && gl && !gl.isContextLost()) gl.deleteTexture(l.lut.tex);
  l.lut = lut; l.thumbDirty = true;
  try { if (gl) l.lut.tex = uploadLut(lut); l.status = 'ready'; }
  catch (e) { console.error(e); l.status = 'error'; toast('룩을 그래픽 처리 장치에 올리지 못했어요. 다시 시도해 주세요.'); }
}

