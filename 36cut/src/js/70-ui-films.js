
/* ================= 필름 목록 UI ================= */
// 필름 띠(#strip, 늘 보임)와 필름 전체(#films, 시트를 열었을 때만 채움)가 같은 조각(filmItem)을 쓴다
const filmsEl = $('#films'), stripEl = $('#strip');
let gridLive = false;              // 필름 전체 시트가 열려 있어 격자를 채워 둔 상태인지

/* ---- 즐겨찾기 ---- */
let favs = (() => { const f = store.get('favs', []); return Array.isArray(f) ? f.filter(x => typeof x === 'string' && !x.startsWith('imp-')) : []; })();
const isFav = id => favs.includes(id);
const canFav = l => l.cat !== 'import' && l.id !== 'o-draft' && l.id !== 'r-draft';   // 창을 닫으면 사라지거나 계속 바뀌는 룩은 즐겨찾기에 넣지 않음
function toggleFav(id) {
  const l = looks.get(id); if (!l) return false;
  const on = !isFav(id);
  favs = on ? [...favs, id] : favs.filter(x => x !== id);
  store.set('favs', favs);
  const act = document.activeElement, box = act && act.closest('#strip, #films');
  const keepScroll = stripEl.scrollLeft;
  renderStrip(); stripEl.scrollLeft = keepScroll;
  if (gridLive) { if (state.cat === 'fav') renderGrid(); else updateFilmStates(); }
  if (box) { const b = $(`.film[data-id="${CSS.escape(id)}"] .film-fav`, box) || $('.film-fav, .film-pick', box); if (b) b.focus({ preventScroll: true }); }
  if (on) queueLook(l);
  toast(on ? '즐겨찾기에 넣었어요. 필름 띠 맨 앞에 모아 둬요.' : '즐겨찾기에서 뺐어요.');
  return on;
}
const favLooks = () => favs.map(id => looks.get(id)).filter(Boolean);
// 필름 띠 순서: 즐겨찾기(별을 누른 순서) 다음에 나머지 룩을 목록 순서대로
function stripOrder() { const f = favLooks(), s = new Set(f); return [...f, ...[...looks.values()].filter(l => !s.has(l))]; }

/* ---- 조각 만들기와 보이는 것만 준비하기 ---- */
function filmItem(l, withSub) {
  const el = document.createElement('div'); el.className = 'film'; el.dataset.id = l.id;
  const pick = document.createElement('button'); pick.type = 'button'; pick.className = 'film-pick';
  const cv = document.createElement('canvas'); cv.width = 192; cv.height = 128;
  const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = withSub && state.cat === 'dew' && l.dew ? l.dew.name : l.name;   // 이슬필름 대응에서는 그 앱의 필름 이름으로 보여 줌
  pick.append(cv, nm);
  if (withSub) { const sub = document.createElement('span'); sub.className = 'sub'; pick.appendChild(sub); }
  el.appendChild(pick);
  if (canFav(l)) {
    const fav = document.createElement('button'); fav.type = 'button'; fav.className = 'film-fav';
    fav.innerHTML = `<span>${icon('star')}</span>`;
    el.appendChild(fav);
  }
  el._cv = cv; el._v = -1;        // _v: 이 캔버스에 그려진 그림 번호(62-thumbs.js)
  return el;
}
function onFilmSeen(entries) {
  for (const e of entries) {
    if (e.isIntersecting) { thumbViews.add(e.target); queueLook(looks.get(e.target.dataset.id)); }
    else thumbViews.delete(e.target);
  }
  scheduleThumbs();
}
const hasIO = 'IntersectionObserver' in window;
const stripIO = hasIO ? new IntersectionObserver(onFilmSeen, { root: stripEl, rootMargin: '0px 160px' }) : null;
const gridIO = hasIO ? new IntersectionObserver(onFilmSeen, { root: $('#filmsBody'), rootMargin: '240px 0px' }) : null;
function watchFilms(box, io) {
  const els = $$('.film[data-id]', box);
  if (io) els.forEach(el => io.observe(el));
  else onFilmSeen(els.map(target => ({ target, isIntersecting: true })));   // 아주 오래된 브라우저: 모두 보이는 것으로 침
}
function unwatchFilms(box, io) {
  if (io) io.disconnect();
  for (const el of thumbViews) if (box.contains(el)) thumbViews.delete(el);
}
function fillFilms(box, list, withSub) {
  const frag = document.createDocumentFragment();
  for (const l of list) frag.appendChild(filmItem(l, withSub));
  box.textContent = ''; box.appendChild(frag);
}

/* ---- 그리기 ---- */
function renderCats() {
  const box = $('#cats'); box.textContent = '';
  const count = {}; for (const l of looks.values()) { count[l.cat] = (count[l.cat] || 0) + 1; if (l.dew && l.cat !== 'dew') count.dew = (count.dew || 0) + 1; }
  const known = new Set(CATS.map(c => c[0]));
  const list = [...CATS, ...Object.keys(count).filter(c => !known.has(c)).map(c => [c, c])];   // 목록에 없는 분류가 와도 칩을 만들어 줌
  for (const [id, name] of list) {
    if (id !== 'fav' && id !== 'all' && !count[id]) { if (state.cat === id) state.cat = 'all'; continue; }
    const b = document.createElement('button'); b.type = 'button'; b.className = 'cat'; b.textContent = name; b.dataset.cat = id;
    b.setAttribute('aria-pressed', String(state.cat === id));
    box.appendChild(b);
  }
  const on = $('.cat[aria-pressed="true"]', box);
  if (on) box.scrollLeft = Math.max(0, on.offsetLeft - box.offsetLeft - (box.clientWidth - on.offsetWidth) / 2);
}
function renderStrip() {
  unwatchFilms(stripEl, stripIO);
  fillFilms(stripEl, stripOrder(), false);
  watchFilms(stripEl, stripIO);
  updateFilmStates();
}
function gridLooks() {
  if (state.cat === 'fav') return favLooks();
  if (state.cat === 'dew') return DEW.map(d => looks.get(d[0])).filter(Boolean);   // 이슬필름 대응표 순서대로
  return [...looks.values()].filter(l => state.cat === 'all' || l.cat === state.cat);
}
function renderGrid() {
  unwatchFilms(filmsEl, gridIO);
  const list = gridLooks();
  fillFilms(filmsEl, list, true);
  if (state.cat === 'all' || state.cat === 'import') {
    const d = document.createElement('div'); d.className = 'film add';
    d.innerHTML = `<button type="button" class="film-pick" data-add><span class="addbox" aria-hidden="true">${icon('plus')}</span><span class="nm">LUT 가져오기</span><span class="sub">.cube 또는 Hald PNG</span></button>`;
    filmsEl.appendChild(d);
  }
  const empty = $('#filmsEmpty');
  empty.hidden = !!list.length || state.cat !== 'fav';
  if (!empty.hidden) empty.textContent = '아직 즐겨찾기한 필름이 없어요. 필름 그림 오른쪽 위의 별을 누르면 여기와 필름 띠 맨 앞에 모여요.';
  filmsEl.hidden = !list.length && state.cat === 'fav';
  watchFilms(filmsEl, gridIO);
  updateFilmStates();
}
// 다른 모듈(룩 만들기, 레시피, LUT 가져오기)은 룩 목록이 바뀌면 예전처럼 renderFilms()를 부른다
function renderFilms() { renderStrip(); if (gridLive) renderGrid(); scheduleThumbs(); }
function clearGrid() { unwatchFilms(filmsEl, gridIO); filmsEl.textContent = ''; }

/* ---- 상태 표시 ---- */
function updateFilmItem(el, l) {
  const pick = el.firstChild, on = l.id === state.lookId;
  pick.setAttribute('aria-pressed', String(on));
  el.classList.toggle('err', l.status === 'error');
  const sub = pick.querySelector('.sub');
  if (sub) sub.textContent = l.status === 'error' ? '불러오기 실패' : l.status === 'loading' ? '불러오는 중' : state.cat === 'dew' && l.dew && filmsEl.contains(el) ? (l.dew.rel === 'style' ? DEW_REL.style : `${l.name}, ${DEW_REL[l.dew.rel]}`) : l.kind === 'hald' ? l.maker : l.sub;
  pick.title = l.status === 'error' ? '불러오지 못했어요. 누르면 다시 불러와요.' : (l.sub || '');
  const fav = el.querySelector('.film-fav');
  if (fav) { const f = isFav(l.id); fav.setAttribute('aria-pressed', String(f)); fav.setAttribute('aria-label', `${l.name} ${f ? '즐겨찾기에서 빼기' : '즐겨찾기에 추가'}`); }
}
function updateFilmItems(l) {
  for (const box of [stripEl, filmsEl]) { const el = $(`.film[data-id="${CSS.escape(l.id)}"]`, box); if (el) updateFilmItem(el, l); }
  if (l.id === state.lookId) updateFilmNow();
}
function lookTitle(l) { return l.kind === 'hald' ? `${l.maker} ${l.name}` : l.name; }
function lookSrcName(l) {   // 레시피의 출처 이름. src가 { name, url }이든 LIB_SRC의 키든 받아 줌
  if (!l.src) return '';
  if (typeof l.src === 'string') { try { return (LIB_SRC[l.src] && LIB_SRC[l.src].name) || l.src; } catch { return l.src; } }
  return l.src.name || '';
}
function updateFilmNow() {
  const l = looks.get(state.lookId), note = $('#filmNote');
  $('#filmNowName').textContent = l ? lookTitle(l) : '필름 없음';
  $('#filmNowDesc').textContent = l ? (l.status === 'error' ? '불러오지 못했어요. 필름을 다시 눌러 주세요.' : l.sub || '') : '';
  note.textContent = '';
  if (!l) { note.disabled = true; return; }
  const add = (cls, text) => { const s = document.createElement('span'); s.className = cls; s.textContent = text; note.appendChild(s); };
  add('nowtag', '지금 적용');
  add('nowname', l.kind === 'hald' ? `${l.maker} ${l.name} 시뮬레이션` : l.name);
  if (l.sub) add('nowdesc', l.sub);
  const src = lookSrcName(l); if (src) add('nowsrc', `출처: ${src}`);
  if (l.dew) add('nowsrc', `이슬필름 대응: ${l.dew.name} (${DEW_REL[l.dew.rel]})`);
  if (l.tip) add('nowsrc', `함께 쓰면 좋아요: ${l.tip}`);
  note.disabled = false;   // 누르면 그 필름이 있는 분류로 가서 그 자리까지 내려가 줌
}
function updateLoadState() {   // 불러오지 못한 필름이 있을 때만 알림
  let failed = 0; for (const l of looks.values()) if (l.status === 'error') failed++;
  $('#loadState').textContent = failed ? `필름 ${failed}개를 불러오지 못했어요. 그 필름을 누르면 다시 불러와요.` : '';
}
function updateFilmStates() {
  for (const el of $$('.film[data-id]', stripEl)) { const l = looks.get(el.dataset.id); if (l) updateFilmItem(el, l); }
  if (gridLive) for (const el of $$('.film[data-id]', filmsEl)) { const l = looks.get(el.dataset.id); if (l) updateFilmItem(el, l); }
  updateFilmNow(); updateLoadState();
}
// 고른 필름이 띠 안에서 보이도록 옆으로 밀어 줌(페이지 전체가 따라 움직이지 않게 scrollIntoView는 쓰지 않음)
function revealInStrip(id, instant) {
  const el = $(`.film[data-id="${CSS.escape(id)}"]`, stripEl); if (!el) return;
  const a = el.offsetLeft - stripEl.offsetLeft, b = a + el.offsetWidth, x = stripEl.scrollLeft, w = stripEl.clientWidth;
  if (a >= x + 8 && b <= x + w - 8) return;
  const left = Math.max(0, a - (w - el.offsetWidth) / 2);
  const calm = instant || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  stripEl.scrollTo({ left, behavior: calm ? 'auto' : 'smooth' });
}
function revealInGrid(id) {
  const el = $(`.film[data-id="${CSS.escape(id)}"]`, filmsEl), body = $('#filmsBody'); if (!el) return;
  const er = el.getBoundingClientRect(), br = body.getBoundingClientRect();
  if (er.top < br.top || er.bottom > br.bottom) body.scrollTop += er.top - br.top - (br.height - er.height) / 2;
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
  ensureLook(l); updateFilmStates(); updateLookPanel(); updateRecipePanel(); requestRender(); drawChart(); updateEdge();
  revealInStrip(id);
}
// 필름 띠와 필름 전체의 누르기를 한곳에서 받음(조각이 많아서 조각마다 듣지 않음)
function bindFilmUI() {
  const onClick = e => {
    const el = e.target.closest('.film'); if (!el) return;
    if (e.target.closest('[data-add]')) { $('#lutInput').click(); return; }
    if (e.target.closest('.film-fav')) { toggleFav(el.dataset.id); return; }
    if (e.target.closest('.film-pick')) selectLook(el.dataset.id);
  };
  stripEl.addEventListener('click', onClick);
  filmsEl.addEventListener('click', onClick);
  $('#cats').addEventListener('click', e => {
    const b = e.target.closest('.cat'); if (!b) return;
    state.cat = b.dataset.cat; renderCats(); renderGrid(); $('#filmsBody').scrollTop = 0;
    const again = $(`.cat[data-cat="${CSS.escape(state.cat)}"]`); if (again) again.focus({ preventScroll: true });
  });
  $('#filmNote').addEventListener('click', () => {
    const l = looks.get(state.lookId); if (!l) return;
    if (state.cat !== l.cat && state.cat !== 'all' && !(state.cat === 'fav' && isFav(l.id)) && !(state.cat === 'dew' && l.dew)) { state.cat = l.cat; renderCats(); renderGrid(); }
    revealInGrid(l.id);
  });
  $('#btnLutImport').addEventListener('click', () => $('#lutInput').click());
  // 마우스 휠을 위아래로 굴려도 필름 띠가 옆으로 움직이게
  stripEl.addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { stripEl.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
}
