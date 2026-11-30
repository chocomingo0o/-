/* ================= 룩 목록 ================= */
const looks = new Map();
function addLook(l) { looks.set(l.id, { status: 'idle', lut: null, thumbDirty: true, ...l }); }
// 목록 순서가 필름 띠와 '전체'의 순서가 된다: 필름, 색 보정풍, GR III 레시피, GR II 레시피, 오리지널, 내 룩.
// 레시피는 레시피 엔진의 표(RC_BASES 등)가 준비된 뒤에야 계산할 수 있어서, 30-recipe-engine.js 끝에서 이 함수를 부른다
function registerLooks() {
  HALD.forEach(([id, name, maker, cat, sub]) => addLook({ id, name, maker, cat, sub, kind: 'hald', file: 'luts/' + id + '.png' }));
  const lib = l => addLook({ id: l.id, name: l.name, cat: l.cat, sub: l.sub, kind: 'param', params: { ...PARAM_DEFAULT, ...l.p }, tip: l.tip || '' });
  LIB_LOOKS.filter(l => l.cat !== 'orig').forEach(lib);
  for (const cat of ['gr3', 'gr2']) LIB_RECIPES.filter(e => e.cat === cat).forEach(e => {
    const recipe = rcFull(e.r), s = LIB_SRC[e.src];
    addLook({ id: e.id, name: e.name, cat: e.cat, sub: e.sub, kind: 'param', params: recipeToParams(recipe), recipe,
      src: { name: s ? s.name : e.src, url: e.url || (s && s.url) || '' }, orig: e.orig || '', note: e.note || '' });
  });
  ORIGINALS.forEach(o => addLook({ id: o.id, name: o.name, cat: 'orig', sub: o.sub, kind: 'param', params: { ...PARAM_DEFAULT, ...o.p } }));
  LIB_LOOKS.filter(l => l.cat === 'orig').forEach(lib);
  store.get('myLooks', []).forEach(m => { if (m && m.id && m.params) addLook({ id: m.id, name: m.name, cat: 'orig', sub: '내가 만든 룩', kind: 'param', params: { ...PARAM_DEFAULT, ...m.params }, mine: true }); });
  for (const [id, name, rel] of DEW) { const l = looks.get(id); if (l) l.dew = { name, rel }; }   // 이슬필름 대응 표시
}

