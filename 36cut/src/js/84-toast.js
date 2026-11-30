/* ================= 알림 ================= */
let toastTimer = 0;
function toast(msg) {
  const t = $('#toast'), sr = $('#sr');
  // 뷰파인더 카드 아래쪽에 겹쳐 띄워 셔터와 필름 띠, 열린 시트를 가리지 않게 함
  const r = viewport.getBoundingClientRect();
  if (r.width > 0) { t.style.left = r.left + r.width / 2 + 'px'; t.style.top = Math.max(60, r.bottom - 14) + 'px'; t.style.maxWidth = Math.max(200, r.width - 28) + 'px'; }
  t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
  sr.textContent = ''; setTimeout(() => { sr.textContent = msg; }, 50);   // 늘 있는 알림 영역에 넣어야 화면 낭독기가 읽음
}

