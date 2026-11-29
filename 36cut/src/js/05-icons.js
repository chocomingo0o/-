
/* ================= 아이콘 ================= */
// 24×24 선 아이콘. 선 굵기와 끝 모양은 CSS(svg.i)에서 한 번에 정함
const ICON = {
  camera: '<path d="M4 8.6A1.6 1.6 0 0 1 5.6 7h1.9l1.3-2h6.4l1.3 2h1.9A1.6 1.6 0 0 1 20 8.6v8.8a1.6 1.6 0 0 1-1.6 1.6H5.6A1.6 1.6 0 0 1 4 17.4z"/><circle cx="12" cy="13" r="3.3"/>',
  video: '<rect x="3" y="6.5" width="12.5" height="11" rx="2.2"/><path d="m15.5 10.6 5.5-3.1v9l-5.5-3.1"/>',
  album: '<rect x="6" y="4" width="14" height="16" rx="2.2"/><path d="M3.5 7.5H6M3.5 12H6M3.5 16.5H6"/><circle cx="10.8" cy="9.4" r="1.3"/><path d="m8.6 16.4 3-3.3 2.1 2.1 1.5-1.5 2.2 2.7"/>',
  sliders: '<path d="M4 7h8.2M16.8 7H20M4 12h2.2M10.8 12H20M4 17h10.2M18.8 17H20"/><circle cx="14.5" cy="7" r="2.2"/><circle cx="8.5" cy="12" r="2.2"/><circle cx="16.5" cy="17" r="2.2"/>',
  star: '<path d="m12 3.8 2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z"/>',
  timer: '<circle cx="12" cy="13.5" r="7.3"/><path d="M12 6.2V3.8M9.6 3.3h4.8M12 13.5V9.6M18.2 7.3l1.3-1.3"/>',
  timerOn: '<circle cx="12" cy="13.5" r="8"/><path d="M12 5.5V3.6M9.6 3h4.8M18.6 7l1.2-1.2"/>',
  flip: '<path d="M4 8.6A1.6 1.6 0 0 1 5.6 7h1.9l1.3-2h6.4l1.3 2h1.9A1.6 1.6 0 0 1 20 8.6v8.8a1.6 1.6 0 0 1-1.6 1.6H5.6A1.6 1.6 0 0 1 4 17.4z"/><path d="M9 12.4a3.1 3.1 0 0 1 5.6-1.3M15 13.6a3.1 3.1 0 0 1-5.6 1.3"/><path d="M14.9 9.2v2.1h-2.1M9.1 16.8v-2.1h2.1"/>',
  torch: '<path d="M13.2 3 6.5 13.4h4.7L10.4 21l7.1-11.2h-4.9z"/>',
  lock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2.2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/><circle cx="12" cy="15.2" r="1.1" fill="currentColor" stroke="none"/>',
  lockOpen: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2.2"/><path d="M8.5 10.5V7.6a3.5 3.5 0 0 1 6.7-1.4"/><circle cx="12" cy="15.2" r="1.1" fill="currentColor" stroke="none"/>',
  sun: '<circle cx="12" cy="12" r="3.6"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M5.6 18.4l1.6-1.6M16.8 7.2l1.6-1.6"/>',
  grid: '<rect x="4" y="4" width="16" height="16" rx="2.2"/><path d="M9.3 4v16M14.7 4v16M4 9.3h16M4 14.7h16"/>',
  sparkles: '<path d="m10 4.5 1.6 4.4L16 10.5l-4.4 1.6L10 16.5l-1.6-4.4L4 10.5l4.4-1.6z"/><path d="m17.6 14.4.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8z"/>',
  eye: '<path d="M2.8 12S6.2 5.9 12 5.9 21.2 12 21.2 12 17.8 18.1 12 18.1 2.8 12 2.8 12z"/><circle cx="12" cy="12" r="2.8"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  chevron: '<path d="m9.5 6 6 6-6 6"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>'
};
function icon(name) { return `<svg class="i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICON[name] || ''}</svg>`; }
function fillIcons(root = document) { $$('[data-icon]', root).forEach(e => { e.innerHTML = icon(e.dataset.icon); }); }
