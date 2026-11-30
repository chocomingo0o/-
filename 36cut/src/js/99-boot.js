/* ================= 시작 ================= */
function boot() {
  applyTheme(store.get('theme', 'paper'));
  fillIcons();
  camLoad();
  if (!looks.has(state.lookId)) state.lookId = 'kodak-portra-400-2';   // 저장해 둔 룩이 사라졌으면 기본 필름으로
  appEl.dataset.mode = state.mode;
  renderCats();
  bindUI();
  bindShell();
  bindCamUI();
  renderFilms();
  updateLookPanel();
  $('#lkName').value = `내 룩 ${[...looks.values()].filter(l => l.mine).length + 1}`;
  state.date = isoDate(new Date()); $('#dateValue').value = state.date;
  let ok = false;
  try { ok = initGL(); } catch (e) { console.error(e); ok = false; }
  if (!ok) { drawNoGL(); $('#btnSave').disabled = true; }
  const sample = makeSample();
  setImage(sample, sample.width, sample.height, true);
  drawChart();
  getDownloads();
  // LUT은 화면에 보이는 필름만 그때그때 준비함. 고른 필름과 즐겨찾기는 먼저
  if (ok) { const cur = looks.get(state.lookId); if (cur) ensureLook(cur); [...favLooks()].reverse().forEach(queueLook); }
  setMode(state.mode, { boot: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { requestRender(); drawChart(); });
}
boot();
})();
