/* ================= 알림 ================= */
let toastTimer = 0;
function toast(msg) {
  const t = $('#toast'), sr = $('#sr');
  t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
  sr.textContent = ''; setTimeout(() => { sr.textContent = msg; }, 50);   // 늘 있는 알림 영역에 넣어야 화면 낭독기가 읽음
}

