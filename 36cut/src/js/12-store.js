/* ================= 저장소(이 기기에만) ================= */
const store = {
  get(k, d) { try { const v = localStorage.getItem('film36.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('film36.' + k, JSON.stringify(v)); } catch { /* 저장 못 해도 앱은 동작 */ } }
};

