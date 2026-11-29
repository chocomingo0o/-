/* ================= 필름 목록 UI ================= */
const filmsEl = $('#films');
function renderCats() {
  $('#cats').innerHTML = '';
  for (const [id, name] of CATS) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'cat'; b.textContent = name;
    b.setAttribute('aria-pressed', String(state.cat === id));
    b.addEventListener('click', () => { state.cat = id; renderCats(); renderFilms(); });
    $('#cats').appendChild(b);
  }
}
function renderFilms() {
  filmsEl.innerHTML = '';
  for (const l of looks.values()) {
    if (state.cat !== 'all' && l.cat !== state.cat) continue;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'film'; b.dataset.id = l.id;
    if (!l.canvas) { l.canvas = document.createElement('canvas'); l.canvas.width = 192; l.canvas.height = 128; l.thumbDirty = true; }
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = l.name;
    const sub = document.createElement('span'); sub.className = 'sub';
    b.append(l.canvas, nm, sub);
    b.addEventListener('click', () => selectLook(l.id));
    filmsEl.appendChild(b);
  }
  if (state.cat === 'all' || state.cat === 'import') {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'film add';
    b.innerHTML = '<span class="addbox" aria-hidden="true">+</span><span class="nm">LUT 가져오기</span><span class="sub">.cube 또는 Hald PNG</span>';
    b.addEventListener('click', () => $('#lutInput').click());
    filmsEl.appendChild(b);
  }
  updateFilmStates(); scheduleThumbs();
}
function updateFilmStates() {
  for (const b of $$('.film[data-id]', filmsEl)) {
    const l = looks.get(b.dataset.id); if (!l) continue;
    b.setAttribute('aria-pressed', String(l.id === state.lookId));
    const sub = b.querySelector('.sub');
    sub.textContent = l.status === 'error' ? '불러오기 실패' : l.status === 'loading' ? '불러오는 중' : l.kind === 'hald' ? l.maker : l.sub;
    b.title = l.sub || '';
  }
  const ready = [...looks.values()].filter(l => l.kind === 'hald' && l.status === 'ready').length;
  const failed = [...looks.values()].filter(x => x.kind === 'hald' && x.status === 'error').length;
  $('#loadState').textContent = failed ? `필름 ${failed}개를 불러오지 못했어요` : ready < HALD.length ? `필름 불러오는 중 ${ready}/${HALD.length}` : '';
  const l = looks.get(state.lookId), note = $('#filmNote');
  note.innerHTML = '';
  if (l) {
    const tag = document.createElement('span'); tag.className = 'nowtag'; tag.textContent = '지금 적용';
    const nm = document.createElement('span'); nm.className = 'nowname';
    nm.textContent = l.kind === 'hald' ? `${l.maker} ${l.name} 시뮬레이션` : l.name;
    const ds = document.createElement('span'); ds.className = 'nowdesc'; ds.textContent = l.sub || '';
    note.append(tag, nm, ds);
    // 적용 필름이 지금 분류에 안 보이면 눌러서 이동
    note.disabled = state.cat === 'all' || state.cat === l.cat;
  }
}
function selectLook(id) {
  const l = looks.get(id); if (!l) return;
  const prevLookId = state.lookId;
  state.lookId = id; persist();
  if (l.kind === 'param') {
    if (l.id === 'o-draft') { state.draft = { ...PARAM_DEFAULT, ...l.params }; state.draftBase = l.base || '무보정'; syncLookControls(); }
    else loadDraftFrom(l);
  } else { state.draft = { ...PARAM_DEFAULT }; state.draftBase = '무보정'; syncLookControls(); }
  if (l.recipe) loadRecipeFrom(l, prevLookId); else { rcUndo = null; rcShowUndo(); }   // 레시피가 아닌 룩으로 가면 레시피 되돌리기는 끝
  ensureLook(l); updateFilmStates(); updateLookPanel(); updateRecipePanel(); requestRender(); drawChart();
}

