/* ================= 상태 ================= */
const DEF = {
  adjust: { mix: 100, exposure: 0, temp: 0, tint: 0, fade: 0 },
  effects: { grain: 35, grainSize: 40, halation: 30, bloom: 10, vignette: 20, clarity: 0, leak: 0 },
  finish: { dateOn: false, dateColor: '#ff8a2a', frame: 'none', saveSize: 'full' }
};
const saved = store.get('settings', {});
const CAN_CAM = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);   // 카메라를 쓸 수 있는 환경인지
const state = {
  adjust: { ...DEF.adjust, ...(saved.adjust || {}) },
  effects: { ...DEF.effects, ...(saved.effects || {}) },
  finish: { ...DEF.finish, ...(saved.finish || {}) },
  lookId: saved.lookId || 'kodak-portra-400-2',
  cat: 'all',
  // 화면 모드: camera(찍기) 또는 photo(현상소). 카메라를 쓸 수 있으면 처음에는 찍기 화면으로 시작
  mode: CAN_CAM ? (saved.mode === 'photo' ? 'photo' : 'camera') : 'photo',
  seed: saved.seed || 20261015,
  frameNo: store.get('frameNo', 1),
  date: '',
  compare: false,
  split: false,
  splitX: 0.5,
  draft: null // 룩 만들기에서 고치는 중인 값
};
let saveTimer = 0;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => store.set('settings', { adjust: state.adjust, effects: state.effects, finish: state.finish, lookId: state.lookId, seed: state.seed, mode: state.mode }), 300);
}

