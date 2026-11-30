/* ================= 레시피 ================= */
let rc = { ...RECIPE_DEFAULT, ...(store.get('recipe', {})) };
if (!RC_BASES[rc.base]) rc.base = 'standard';
let rcTimer = 0, rcUndo = null;
let rcPrev = { ...rc };   // 마지막으로 확정된 레시피(칸을 바꾸기 직전 값). 되돌리기는 이 값을 남김
let rcEvApplied = +store.get('rcEvApplied', 0) || 0;   // 조절 탭 노출에 레시피 노출 보정이 더한 양(사용자가 직접 바꾼 몫은 남김)
function rcFmtA(v) { return v > 0 ? 'A' + v : v < 0 ? 'B' + (-v) : '0'; }
function rcFmtG(v) { return v > 0 ? 'G' + v : v < 0 ? 'M' + (-v) : '0'; }
const RC_FX_KO = { grain: '입자 양', grainSize: '입자 크기', vignette: '비네팅', clarity: '클래리티', halation: '할레이션', bloom: '확산', leak: '빛샘', exposure: '노출' };
// 여러 값을 한꺼번에 바꾸기 전에 지금 상태를 남겨 둠(레시피 탭의 되돌리기)
function rcSnapshot(label) {
  const d = looks.get('r-draft');
  rcUndo = { label, rc: { ...rcPrev }, effects: { ...state.effects }, adjust: { ...state.adjust }, lookId: state.lookId, evApplied: rcEvApplied,
    draft: d ? { params: d.params, recipe: d.recipe } : null };
}
function rcShowUndo(extra) {
  $('#rcUndoRow').hidden = !rcUndo;
  $('#rcUndoNote').textContent = rcUndo ? `${rcUndo.label}으로 돌려요.` + (extra ? ' ' + extra : '') : '';
}
function rcUndoNow() {
  const u = rcUndo; if (!u) return; rcUndo = null;
  rc = { ...u.rc }; store.set('recipe', rc);
  rcEvApplied = u.evApplied; store.set('rcEvApplied', rcEvApplied);
  Object.assign(state.effects, u.effects); Object.assign(state.adjust, u.adjust);
  syncControls('effects', state.effects); syncControls('adjust', state.adjust);
  const d = looks.get('r-draft');
  if (d && u.draft) { d.recipe = u.draft.recipe; d.params = recipeToParams(d.recipe); replaceLut(d, buildParamLut(d.params)); }   // 방향 설정이 바뀌었을 수 있어 다시 계산
  if (looks.has(u.lookId)) state.lookId = u.lookId;
  const l = looks.get(state.lookId);
  if (l && l.id === 'o-draft') { state.draft = { ...PARAM_DEFAULT, ...l.params }; state.draftBase = l.base || '무보정'; syncLookControls(); }
  else if (l && l.kind === 'param') loadDraftFrom(l); else { state.draft = { ...PARAM_DEFAULT }; state.draftBase = '무보정'; syncLookControls(); }
  if (l) ensureLook(l);
  persist(); syncRecipeControls(); updateFilmStates(); updateLookPanel(); scheduleThumbs(); requestRender(); drawChart(); rcShowUndo();
  toast('되돌렸어요.');
}
// 레시피 효과(셰이딩, 클래리티, 그레인, 노출)를 효과 탭과 조절 탭에 반영하고, 바뀐 칸 이름을 돌려줌
function applyRecipeFx(R, keys) {
  const all = keys === 'all', has = k => all || keys.includes(k), fx = recipeToFx(R);
  const before = { ...state.effects, exposure: state.adjust.exposure };
  if (has('grain') || has('base')) { state.effects.grain = fx.grain; state.effects.grainSize = fx.grainSize; }
  if (has('shading') || has('base')) state.effects.vignette = fx.vignette;
  if (has('clarity') || has('hdr') || has('base')) state.effects.clarity = fx.clarity;
  if (has('ev') || has('useEv')) {   // 레시피가 전에 더한 노출을 빼고 새 값을 더함. 끄면 레시피 몫만 뺌
    const add = R.useEv === false ? 0 : fx.exposure, own = state.adjust.exposure - rcEvApplied;
    state.adjust.exposure = clamp(Math.round((own + add) * 100) / 100, -2, 2);
    rcEvApplied = Math.round((state.adjust.exposure - own) * 100) / 100;   // ±2에 걸리면 실제로 더한 만큼만 기억
    store.set('rcEvApplied', rcEvApplied);
  }
  syncControls('effects', state.effects); syncControls('adjust', state.adjust); persist();
  const after = { ...state.effects, exposure: state.adjust.exposure };
  return Object.keys(RC_FX_KO).filter(k => Math.abs((before[k] || 0) - (after[k] || 0)) > 1e-9).map(k => RC_FX_KO[k]);
}
function rcFxToast(changed, lead) {
  rcShowUndo(changed.length ? `바꾼 값: ${changed.join(', ')}.` : '');
  if (!changed.length && !lead) return;
  const msg = (lead ? lead + ' ' : '') + (changed.length ? `레시피에 맞춰 ${changed.join(', ')} 값을 바꿨어요. 레시피 탭의 되돌리기로 돌릴 수 있어요.` : '');
  toast(msg.trim());
}
function syncRecipeControls() {
  rcPrev = { ...rc };
  $('#rcBase').value = rc.base;
  syncControls('recipe', rc); syncControls('recipeWb', rc); syncControls('recipeEv', rc);
  $('#rcFilter').value = rc.filter; $('#rcToneColor').value = rc.toneColor || '';
  for (const [name, v] of [['rcGrain', rc.grain], ['rcGrainSize', rc.grainSize], ['rcCross', rc.cross]]) { const e = $(`input[name="${name}"][value="${v}"]`); if (e) e.checked = true; }
  $('#rcWb').value = rc.wb; $('#rcKelvin').value = rc.kelvin; $('#rcUseEv').checked = rc.useEv !== false;
  $('#rcHlc').value = RC_HLC[rc.hlc] != null ? rc.hlc : 'off'; $('#rcShc').value = RC_SHC[rc.shc] != null ? rc.shc : 'off';
  updateRecipePanel();
}
function updateRecipePanel() {
  const B = RC_BASES[rc.base] || RC_BASES.standard;
  const mono = !!(B.p && B.p.mono) || (rc.toneColor === 'bw' && !!B.tone);
  $('#rcBaseNote').textContent = B.desc;
  $('#rcCrossBox').hidden = rc.base !== 'cross';
  $('#rcFilterBox').hidden = $('#rcFilterNote').hidden = !(B.p && B.p.mono);
  $('#rcToneColorBox').hidden = B.tone !== 'mono';
  $('#rcToneBw').hidden = $('#rcToneBw').disabled = rc.base !== 'hdr';
  $('#rcGrainSizeBox').hidden = !rc.grain;
  $('#rcKelvinBox').hidden = rc.wb !== 'kelvin';
  // 기본 이미지에 없는 칸은 숨김(흑백에서는 채도와 색상을 쓰지 않음)
  const show = (k, on) => { const e = ctlEls[`c-recipe-${k}`]; if (e) e.inp.closest('.ctl').hidden = !on; };
  show('sat', !mono); show('hue', !mono); show('hdr', rc.base === 'hdr'); show('toning', !!B.tone && rc.toneColor !== 'bw');
  $('#rcWbNote').textContent = RC_WB_NOTE[rc.wb] || '';
  const l = looks.get(state.lookId), hasDraft = looks.has('r-draft');
  updateRecipeSource(l);
  const keep = "남기려면 먼저 '레시피 편집 중' 룩을 골라 내 레시피로 저장하세요.";
  $('#rcStatus').textContent = l && l.id === 'r-draft' ? "바꾼 값은 '레시피 편집 중' 룩에 바로 반영돼요."
    : (l && l.recipe ? `${josa(l.name, '을', '를')} 불러왔어요. ` : '지금 고른 룩은 레시피가 아니에요. ')
      + (hasDraft ? `값을 바꾸거나 글을 읽어 오면 지금 있는 '레시피 편집 중' 룩을 덮어써요. ${keep}` : "값을 바꾸거나 글을 읽어 오면 '레시피 편집 중' 룩이 생겨요.");
}
// 출처가 있는 레시피를 골랐을 때: 누가 만든 레시피인지, 어느 페이지에 있는지, 원래 설정이 무엇이었는지 보여 줌.
// 앱은 인터넷에 나가지 않으므로 주소는 누르는 링크가 아니라 글로 적음
const RC_SRC_NOTE = {
  gr3: '설정 값은 글쓴이가 공개한 그대로예요. 색은 이 앱의 엔진으로 흉내 낸 근사라서 카메라로 찍은 사진과 똑같지 않아요. 노출 보정이 범위로 적힌 레시피는 가운데 값을 넣었고, 샤프니스와 노이즈 감소, ISO는 흉내 내지 않아요.',
  gr2: 'GR II의 1~9 눈금을 이 앱의 -4~+4 칸으로 옮긴 추정값이에요. 5를 처음 값으로 보고 채도는 한 단계를 한 칸으로, 대비는 한 단계를 반 칸으로 옮겼어요. 그래서 +2.5 같은 반 칸이 있고, 그 슬라이더를 움직이면 정수로 바뀌어요. 색은 이 앱의 근사라서 카메라와 똑같지 않고, 샤프니스는 흉내 내지 않아요.'
};
function updateRecipeSource(l) {
  const box = $('#rcSrcBox'), on = !!(l && l.recipe && l.src && l.src.name);
  box.hidden = !on; if (!on) return;
  $('#rcSrcName').textContent = `출처: ${l.src.name}`;
  $('#rcSrcUrl').textContent = l.src.url || '';
  $('#rcSrcNote').textContent = [RC_SRC_NOTE[l.cat] || '', l.note || ''].filter(Boolean).join(' ');
  const multi = /\n/.test(l.orig || ''), line = $('#rcSrcOrigLine'), more = $('#rcSrcOrigBox');
  line.hidden = !l.orig || multi; more.hidden = !l.orig || !multi;
  line.textContent = l.orig && !multi ? `출처에 적힌 원래 설정: ${l.orig}` : '';
  $('#rcSrcOrig').textContent = multi ? l.orig : '';
}
// 레시피 값이 바뀌면 '레시피 편집 중' 룩을 만들거나 고침. opt.fx가 false면 효과 탭은 건드리지 않음
function onRecipeChange(key, opt = {}) {
  if (key === 'shading' || key === 'base') delete rc.shadeAbs;   // 셰이딩을 직접 고치면 GR II에서 옮긴 값이 아니므로 방향 설정을 다시 따름
  store.set('recipe', rc);
  const first = state.lookId !== 'r-draft';
  if (first && !opt.noSnapshot) rcSnapshot('레시피 편집을 시작하기 전');
  let d = looks.get('r-draft');
  const params = recipeToParams(rc);
  if (!d) {
    addLook({ id: 'r-draft', name: '레시피 편집 중', cat: 'recipe', sub: '레시피 탭에서 고치는 중', kind: 'param', params, recipe: { ...rc } });
    d = looks.get('r-draft');
    const m = new Map([['r-draft', d], ...[...looks].filter(([k]) => k !== 'r-draft')]); looks.clear(); m.forEach((v, k) => looks.set(k, v));
    renderFilms();
  }
  d.params = params; d.recipe = { ...rc };
  state.lookId = 'r-draft'; persist();
  state.draft = { ...PARAM_DEFAULT, ...params }; state.draftBase = '레시피 편집 중'; syncLookControls();
  let changed = [];
  if (opt.fx !== false) changed = applyRecipeFx(rc, first ? 'all' : [key]);
  if (first && !opt.quiet) rcFxToast(changed);
  updateRecipePanel();
  clearTimeout(rcTimer);
  rcTimer = setTimeout(() => { replaceLut(d, buildParamLut(d.params)); updateFilmStates(); updateLookPanel(); updateRecipePanel(); scheduleThumbs(); requestRender(); drawChart(); }, 16);
  rcPrev = { ...rc };
  return changed;
}
// 레시피 룩을 고르면 그 레시피를 레시피 탭에 불러오고 효과도 맞춤
function loadRecipeFrom(l, prevLookId) {
  rcSnapshot(`${l.name} 고르기 전`);
  if (prevLookId && looks.has(prevLookId)) rcUndo.lookId = prevLookId;
  rc = { ...RECIPE_DEFAULT, ...l.recipe, useEv: rc.useEv }; store.set('recipe', rc);
  syncRecipeControls();
  rcFxToast(applyRecipeFx(rc, 'all'));
}
function parseRecipeText() {
  const txt = $('#rcText').value;
  if (!txt.trim()) { $('#rcReport').textContent = '붙여 넣은 글이 없어요.'; return; }
  const { recipe, found, skipped, unread } = parseRecipe(txt, rcDefaults);
  if (!found.length) { $('#rcReport').textContent = '알아볼 수 있는 레시피 항목을 찾지 못했어요. "채도: +2"처럼 항목 이름과 값을 함께 적어 주세요.'; return; }
  rcSnapshot('글을 읽어 오기 전');
  rc = { ...recipe, useEv: rc.useEv };
  syncRecipeControls();
  onRecipeChange('base', { fx: false, noSnapshot: true });
  rcFxToast(applyRecipeFx(rc, 'all'));
  const names = found.map(k => RC_LABEL_KO[k] || k);
  const parts = [`${names.length}개 항목을 읽었어요: ${names.join(', ')}.`];
  if (!found.includes('base')) parts.push('기본 이미지를 알아보지 못해 표준으로 두었어요.');
  if (unread.length) parts.push(`읽지 못한 부분: ${unread.slice(0, 5).map(s => `'${s.replace(/[.,;:\s]+$/, '')}'`).join(', ')}${unread.length > 5 ? ' 외 ' + (unread.length - 5) + '개' : ''}.`);
  if (skipped.length) parts.push(`흉내 내지 않는 항목(${skipped.join(', ')})은 넘어갔어요.`);
  parts.push('적히지 않은 항목은 그 기본 이미지의 처음 값으로 두었어요.');
  $('#rcReport').textContent = parts.join(' ');
}
function saveMyRecipe() {
  const name = ($('#rcName').value || '').trim() || '내 레시피';
  const id = 'myr-' + Date.now(), recipe = { ...rc };
  addLook({ id, name, cat: 'recipe', sub: '내가 만든 레시피', kind: 'param', params: recipeToParams(recipe), recipe, mineRecipe: true });
  const mine = [...looks.values()].filter(l => l.mineRecipe).map(l => ({ id: l.id, name: l.name, recipe: l.recipe }));
  store.set('myRecipes', mine);
  $('#rcName').value = `내 레시피 ${mine.length + 1}`;
  // 레시피를 보고 있었으면 효과는 그대로 두고 룩만 바꿈. 다른 필름을 보고 있었으면 레시피 효과도 맞춤
  const prev = looks.get(state.lookId), fromRecipe = !!(prev && prev.recipe);
  if (!fromRecipe) rcSnapshot('내 레시피로 저장하기 전');
  state.cat = 'recipe'; state.lookId = id; persist(); renderCats(); renderFilms();
  if (!fromRecipe) rcFxToast(applyRecipeFx(rc, 'all'));
  const l = looks.get(id); loadDraftFrom(l); ensureLook(l);
  updateFilmStates(); updateLookPanel(); updateRecipePanel(); requestRender(); drawChart();
  toast(`${josa(name, '을', '를')} 저장했어요. 이 기기에만 남아요.`);
}
async function copyRecipeText() {
  const text = recipeToText(rc);
  try { await navigator.clipboard.writeText(text); toast('레시피 글을 복사했어요.'); }
  catch { showSheet('레시피 글', '바로 복사하지 못했어요. 아래 글을 선택해 복사하거나 내용 복사를 눌러 주세요.', { text }); }
}
// 방향 설정을 바꾸면 레시피 룩을 모두 다시 계산함
function rebuildRecipeLooks(key) {
  for (const l of looks.values()) if (l.recipe) { l.params = recipeToParams(l.recipe); if (l.status === 'ready') replaceLut(l, buildParamLut(l.params)); }
  const cur = looks.get(state.lookId);
  if (cur && cur.recipe) { state.draft = { ...PARAM_DEFAULT, ...cur.params }; syncLookControls(); if (key === 'shadingFlip') applyRecipeFx(rc, ['shading']); }
  updateFilmStates(); scheduleThumbs(); requestRender(); drawChart();
}
function bindRecipeUI() {
  const bs = $('#rcBase');
  for (const [id, B] of Object.entries(RC_BASES)) { const o = document.createElement('option'); o.value = id; o.textContent = B.name; bs.appendChild(o); }
  buildControls('recipe', 'ctlRecipe', () => rc, onRecipeChange);
  buildControls('recipeWb', 'ctlRecipeWb', () => rc, onRecipeChange);
  buildControls('recipeEv', 'ctlRecipeEv', () => rc, onRecipeChange);
  // 카메라처럼 기본 이미지를 바꾸면 그 이미지의 처음 값으로 돌아감. 화이트 밸런스와 노출 보정은 그대로 둠
  bs.addEventListener('change', () => {
    const was = RC_BASES[rc.base] ? RC_BASES[rc.base].name : '';
    rcSnapshot(`${was}에서 바꾸기 전`);
    rc = { ...rc, ...rcDefaults(bs.value), base: bs.value };
    syncRecipeControls();
    const changed = onRecipeChange('base', { noSnapshot: true, quiet: true });
    const first = (RC_BASES[bs.value].p || {}).mono ? '하이/로우 키' : '채도';
    rcFxToast(changed, `기본 이미지를 바꿔서 ${first}부터 그레인 효과까지 그 이미지의 처음 값으로 돌렸어요.`);
  });
  $('#rcFilter').addEventListener('change', e => { rc.filter = e.target.value; onRecipeChange('filter'); });
  $('#rcToneColor').addEventListener('change', e => {
    rc.toneColor = e.target.value;
    if (rc.toneColor === 'bw') rc.toning = 0;   // 흑백은 물들이지 않음
    else if (rc.toneColor && !rc.toning) rc.toning = 3;
    syncControls('recipe', rc); onRecipeChange('toning');
  });
  $$('input[name="rcGrain"]').forEach(r => r.addEventListener('change', () => { rc.grain = +r.value; onRecipeChange('grain'); }));
  $$('input[name="rcGrainSize"]').forEach(r => r.addEventListener('change', () => { rc.grainSize = +r.value; onRecipeChange('grain'); }));
  $$('input[name="rcCross"]').forEach(r => r.addEventListener('change', () => { rc.cross = +r.value; onRecipeChange('cross'); }));
  $('#rcWb').addEventListener('change', e => { rc.wb = e.target.value; onRecipeChange('wb'); });
  $('#rcKelvin').addEventListener('change', e => { const v = Math.round(clamp(+e.target.value || 5200, 2500, 10000) / 100) * 100; rc.kelvin = v; e.target.value = v; onRecipeChange('wb'); });
  $('#rcUseEv').addEventListener('change', e => { rc.useEv = e.target.checked; onRecipeChange('useEv'); });
  $('#rcHlc').addEventListener('change', e => { rc.hlc = e.target.value; onRecipeChange('hlc'); });
  $('#rcShc').addEventListener('change', e => { rc.shc = e.target.value; onRecipeChange('shc'); });
  for (const [id, key] of [['#rcShadingFlip', 'shadingFlip'], ['#rcShadowFlip', 'shadowFlip']]) {
    $(id).checked = !!RC_OPT[key];
    $(id).addEventListener('change', e => { RC_OPT[key] = e.target.checked; store.set('rcOpt', { shadingFlip: RC_OPT.shadingFlip, shadowFlip: RC_OPT.shadowFlip }); rebuildRecipeLooks(key); });
  }
  // 휴대폰에서 글을 넣는 동안 위쪽 사진을 줄임. 포커스가 빠진 뒤 조금 기다렸다 되돌려서, 버튼을 누르는 순간 화면이 밀려 누른 자리가 바뀌지 않게 함
  let typingTimer = 0;
  $('#rcText').addEventListener('focus', () => { clearTimeout(typingTimer); document.body.classList.add('typing'); });
  $('#rcText').addEventListener('blur', () => { clearTimeout(typingTimer); typingTimer = setTimeout(() => document.body.classList.remove('typing'), 400); });
  $('#btnRcParse').addEventListener('click', parseRecipeText);
  $('#btnRcClear').addEventListener('click', () => { $('#rcText').value = ''; $('#rcReport').textContent = ''; $('#rcText').focus(); });
  $('#btnRcSave').addEventListener('click', saveMyRecipe);
  $('#btnRcCopy').addEventListener('click', copyRecipeText);
  $('#btnRcUndo').addEventListener('click', rcUndoNow);
  $('#btnRcReset').addEventListener('click', () => {
    rcSnapshot('처음 값으로 돌리기 전');
    rc = { ...RECIPE_DEFAULT, ...rcDefaults(rc.base), base: rc.base, useEv: rc.useEv };
    syncRecipeControls();
    rcFxToast(onRecipeChange('base', { noSnapshot: true, quiet: true }), '기본 이미지는 두고 나머지를 처음 값으로 돌렸어요.');
  });
  $('#rcName').value = `내 레시피 ${[...looks.values()].filter(l => l.mineRecipe).length + 1}`;
  syncRecipeControls();
}

