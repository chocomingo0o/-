/* ================= 이벤트 연결 ================= */
function bindUI() {
  buildControls('adjust', 'ctlAdjust', () => state.adjust, () => { persist(); requestRender(); drawChart(); });
  buildControls('effects', 'ctlEffects', () => state.effects, () => { persist(); requestRender(); });
  buildControls('look', 'ctlLook', () => state.draft, onDraftChange);
  syncControls('adjust', state.adjust); syncControls('effects', state.effects);
  const cur = looks.get(state.lookId);
  if (cur && cur.kind === 'param') loadDraftFrom(cur); else { state.draft = { ...PARAM_DEFAULT }; state.draftBase = '무보정'; syncLookControls(); }
  bindRecipeUI();
  $('#lkMono').addEventListener('change', e => { state.draft.mono = e.target.checked; onDraftChange(); });
  $$('input[name="lkFilter"]').forEach(r => r.addEventListener('change', () => { state.draft.filter = r.value; onDraftChange(); }));

  $$('[data-reset]').forEach(b => b.addEventListener('click', () => {
    const g = b.dataset.reset; state[g] = { ...DEF[g] }; syncControls(g, state[g]); persist(); requestRender(); drawChart();
    if (g === 'adjust') { rcEvApplied = 0; store.set('rcEvApplied', 0); }
  }));
  $('#btnReroll').addEventListener('click', () => { state.seed = (Math.random() * 1e9) >>> 0; persist(); requestRender(); toast('새 롤을 넣었어요.'); });
  $('#filmNote').addEventListener('click', () => {
    const l = looks.get(state.lookId); if (!l || state.cat === l.cat || state.cat === 'all') return;
    state.cat = l.cat; renderCats(); renderFilms();
    const el = $(`.film[data-id="${CSS.escape(l.id)}"]`, filmsEl); if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  // 마감
  $('#dateOn').checked = state.finish.dateOn;
  $('#dateOn').addEventListener('change', e => { state.finish.dateOn = e.target.checked; persist(); requestRender(); });
  $('#dateValue').addEventListener('change', e => { state.date = e.target.value; requestRender(); });
  for (const name of ['dateColor', 'frame', 'saveSize']) {
    $$(`input[name="${name}"]`).forEach(r => {
      if (r.value === state.finish[name]) r.checked = true;
      r.addEventListener('change', () => { state.finish[name] = r.value; persist(); requestRender(); });
    });
  }

  // 탭
  const tabs = $$('.tab');
  const pick = t => { tabs.forEach(x => { const on = x === t; x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1; $('#' + x.getAttribute('aria-controls')).hidden = !on; }); };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => pick(t));
    t.addEventListener('keydown', e => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (d) { const n = tabs[(i + d + tabs.length) % tabs.length]; pick(n); n.focus(); e.preventDefault(); }
    });
  });

  // 열기, 저장, 가져오기
  $('#btnOpen').addEventListener('click', () => $('#fileInput').click());
  $('#badgeClose').addEventListener('click', () => { badgeClosed = true; $('#sampleBadge').hidden = true; });
  $('#fileInput').addEventListener('change', e => { openPhoto(e.target.files[0]); e.target.value = ''; });
  $('#lutInput').addEventListener('change', e => { if (e.target.files[0]) importLut(e.target.files[0]); e.target.value = ''; });
  $('#btnSave').addEventListener('click', exportPhoto);
  $('#btnSaveLook').addEventListener('click', saveMyLook);
  $('#btnHald').addEventListener('click', exportHald);
  $('#btnCube').addEventListener('click', exportCube);
  $('#sheetClose').addEventListener('click', closeSheet);
  $('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });
  $('#sheetCopy').addEventListener('click', async () => {
    const ta = $('#sheetTextarea');
    try { await navigator.clipboard.writeText(ta.value); toast('복사했어요.'); }
    catch { ta.focus(); ta.select(); toast('내용을 선택했어요. 복사 단축키를 눌러 주세요.'); }
  });

  // 원본 비교: 누르고 있는 동안 또는 버튼으로
  const cmp = $('#btnCompare'), splitBtn = $('#btnSplit'), hintEl = $('#hint');
  const setCompare = on => { state.compare = on; cmp.setAttribute('aria-pressed', String(on)); cmp.textContent = on ? '필터 보기' : '원본 보기'; requestRender(); };
  const setSplit = on => {
    state.split = on; splitBtn.setAttribute('aria-pressed', String(on)); splitBtn.textContent = on ? '분할 끄기' : '나눠 보기';
    if (hintEl) hintEl.textContent = on ? '가운데 선을 끌어 왼쪽 원본과 오른쪽 필터를 비교해요' : '사진을 누르고 있으면 원본이 보여요';
    if (on) setCompare(false); else requestRender();
  };
  cmp.addEventListener('click', e => { e.stopPropagation(); if (state.split) setSplit(false); setCompare(!state.compare); });
  splitBtn.addEventListener('click', e => { e.stopPropagation(); setSplit(!state.split); });
  function splitFromEvent(e) {   // 포인터 위치를 분할 비율로
    const r = view.getBoundingClientRect(), lay = layoutFor(img.w, img.h, state.finish.frame);
    const sCss = r.width / lay.W, imgLeft = r.left + lay.x * sCss, imgW = Math.max(1, img.w * sCss);
    state.splitX = Math.min(1, Math.max(0, (e.clientX - imgLeft) / imgW)); requestRender();
  }
  let holding = false, holdTimer = 0, startY = 0, dragging = false;
  view.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    if (state.split) { dragging = true; try { view.setPointerCapture(e.pointerId); } catch {} splitFromEvent(e); return; }
    startY = e.clientY; clearTimeout(holdTimer);
    if (e.pointerType !== 'touch') { holding = true; setCompare(true); return; }
    holdTimer = setTimeout(() => { holding = true; setCompare(true); }, 180);   // 손가락은 잠깐 누르고 있어야 원본 보기
  });
  view.addEventListener('pointermove', e => {
    if (dragging) { splitFromEvent(e); return; }
    if (!holding && Math.abs(e.clientY - startY) > 8) clearTimeout(holdTimer);
  });
  const release = () => { clearTimeout(holdTimer); dragging = false; if (holding) { holding = false; setCompare(false); } };
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(n => view.addEventListener(n, release));
  view.addEventListener('contextmenu', e => e.preventDefault());

  // 끌어다 놓기, 붙여넣기
  ['dragenter', 'dragover'].forEach(n => window.addEventListener(n, e => { e.preventDefault(); viewport.classList.add('drop'); }));
  window.addEventListener('dragleave', e => { if (!e.relatedTarget) viewport.classList.remove('drop'); });
  window.addEventListener('drop', e => { e.preventDefault(); viewport.classList.remove('drop'); });
  window.addEventListener('drop', e => {
    const f = e.dataTransfer && e.dataTransfer.files[0]; if (!f) return;
    if (/\.cube$/i.test(f.name)) importLut(f); else openPhoto(f);
  });
  document.addEventListener('paste', e => { const f = [...(e.clipboardData ? e.clipboardData.files : [])].find(x => x.type.startsWith('image/')); if (f) openPhoto(f); });

  new ResizeObserver(requestRender).observe(viewport);
  if (gl) {
    glCanvas.addEventListener('webglcontextlost', e => { e.preventDefault(); const d = document.createElement('div'); d.className = 'notice'; d.id = 'glLost'; d.innerHTML = '<p>그래픽 처리가 멈췄어요. 보통 몇 초 안에 저절로 이어져요. 계속 이 화면이면 다시 불러와 주세요.</p><button class="btn small" type="button">다시 불러오기</button>'; d.querySelector('button').addEventListener('click', () => location.reload()); viewport.appendChild(d); });
    // 그래픽 처리가 돌아오면 프로그램, LUT, 사진 텍스처를 모두 다시 만들어 그 자리에서 이어감(다른 앱에 다녀오면 자주 일어남)
    glCanvas.addEventListener('webglcontextrestored', () => {
      try {
        P = null; vao = null; dummy3D = null; chain = null; thumbRT = null; floatRT = false;
        if (!initGL()) throw new Error('reinit');
        for (const l of looks.values()) if (l.lut) { l.lut.tex = uploadLut(l.lut); l.thumbDirty = true; }
        img.previewTex = null; img.thumbTex = null;
        if (img.full) setImage(img.full, img.w, img.h, img.isSample);
        const n = $('#glLost'); if (n) n.remove();
        requestRender(); drawChart(); toast('그래픽 처리를 다시 시작했어요.');
      } catch (e) { console.error(e); location.reload(); }
    });
  }
}
function saveMyLook() {
  const name = ($('#lkName').value || '').trim() || '내 룩';
  const cp = currentParams(); if (!cp) return;
  const params = { ...cp };
  const id = 'my-' + Date.now();
  addLook({ id, name, cat: 'orig', sub: '내가 만든 룩', kind: 'param', params, mine: true });
  const mine = [...looks.values()].filter(l => l.mine).map(l => ({ id: l.id, name: l.name, params: l.params }));
  store.set('myLooks', mine);
  const n = mine.length + 1; $('#lkName').value = `내 룩 ${n}`;
  state.cat = 'orig'; renderCats(); renderFilms(); selectLook(id);
  toast(`${josa(name, '을', '를')} 저장했어요. 이 기기에만 남아요.`);
}

