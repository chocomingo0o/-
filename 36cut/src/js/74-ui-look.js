/* ================= 룩 만들기 ================= */
let draftTimer = 0;
function loadDraftFrom(l) { state.draft = { ...PARAM_DEFAULT, ...l.params }; state.draftBase = l.name; syncLookControls(); }
function syncLookControls() {
  if (!state.draft) state.draft = { ...PARAM_DEFAULT };
  syncControls('look', state.draft);
  $('#lkMono').checked = !!state.draft.mono;
  const f = $(`input[name="lkFilter"][value="${state.draft.filter}"]`); if (f) f.checked = true;
}
function updateLookPanel() {
  const l = looks.get(state.lookId);
  const editable = l && l.kind === 'param';
  const hasDraft = looks.has('o-draft');
  $('#lookBase').textContent = editable
    ? (l.id === 'o-draft' ? `편집 중인 룩이에요. ${state.draftBase || '무보정'}에서 시작했어요. 마음에 들면 내 룩으로 저장하세요.`
      : `${josa(l.name, '을', '를')} 바탕으로 고쳐요. ` + (hasDraft ? '값을 바꾸면 지금 있는 편집 중 룩을 덮어써요. 전에 고치던 값을 남기려면 먼저 내 룩으로 저장하세요.' : '값을 바꾸면 편집 중 룩이 새로 생겨요.'))
    : '필름 시뮬레이션과 가져온 LUT은 고칠 수 없어요. 아래 값을 바꾸면 무보정에서 시작하는 새 룩이 만들어지고, 그 룩을 저장하거나 내보낼 수 있어요.';
  $('#lookBase').classList.toggle('warn', !editable);
  const draftOk = editable;
  $('#btnHald').disabled = !draftOk; $('#btnCube').disabled = !draftOk; $('#btnSaveLook').disabled = !draftOk;
}
function onDraftChange() {
  let d = looks.get('o-draft');
  const cur = looks.get(state.lookId);
  if (state.lookId !== 'o-draft') {
    if (!cur || cur.kind !== 'param') { const keep = { ...state.draft }; state.draft = { ...PARAM_DEFAULT, ...keep }; state.draftBase = '무보정'; }
    else state.draftBase = cur.name;
  }
  if (!d) {
    addLook({ id: 'o-draft', name: '편집 중', cat: 'orig', sub: '룩 만들기에서 고치는 중', kind: 'param', params: { ...state.draft } });
    d = looks.get('o-draft');
    const m = new Map([['o-draft', d], ...[...looks].filter(([k]) => k !== 'o-draft')]); looks.clear(); m.forEach((v, k) => looks.set(k, v));
    renderFilms();
  }
  d.params = { ...state.draft }; d.base = state.draftBase;
  state.lookId = 'o-draft'; persist();
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => { replaceLut(d, buildParamLut(d.params)); updateFilmStates(); updateLookPanel(); scheduleThumbs(); requestRender(); drawChart(); }, 16);
}

