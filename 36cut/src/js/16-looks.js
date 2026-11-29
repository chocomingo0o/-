/* ================= 룩 목록 ================= */
const looks = new Map();
function addLook(l) { looks.set(l.id, { status: 'idle', lut: null, thumbDirty: true, ...l }); }
HALD.forEach(([id, name, maker, cat, sub]) => addLook({ id, name, maker, cat, sub, kind: 'hald', file: 'luts/' + id + '.png' }));
ORIGINALS.forEach(o => addLook({ id: o.id, name: o.name, cat: 'orig', sub: o.sub, kind: 'param', params: { ...PARAM_DEFAULT, ...o.p } }));
store.get('myLooks', []).forEach(m => { if (m && m.id && m.params) addLook({ id: m.id, name: m.name, cat: 'orig', sub: '내가 만든 룩', kind: 'param', params: { ...PARAM_DEFAULT, ...m.params }, mine: true }); });

