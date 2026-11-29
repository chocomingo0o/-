/* ================= 시작 ================= */
function boot() {
  renderCats();
  bindUI();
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
  if (ok) preloadAll();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { requestRender(); drawChart(); });
}
boot();
})();
