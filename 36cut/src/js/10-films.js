/* ================= 필름 목록 ================= */
// fav(즐겨찾기)는 별을 누른 룩을 모아 보여 주는 가상 분류. 룩이 하나도 없는 분류의 칩은 화면에 내보내지 않음(즐겨찾기와 전체는 늘 보임)
const CATS = [
  ['fav', '즐겨찾기'], ['all', '전체'], ['dew', '이슬필름 대응'], ['neg', '컬러 네거티브'], ['slide', '슬라이드'], ['instant', '인스턴트'], ['bw', '흑백'],
  ['cross', '크로스 프로세스'], ['cinema', '시네마'], ['compact', '컴팩트'], ['lutlib', '색 보정풍'], ['gr3', 'GR III 레시피'], ['gr2', 'GR II 레시피'],
  ['orig', '오리지널'], ['recipe', '내 레시피'], ['import', '가져온 LUT']
];
// [파일 이름, 표시 이름, 제조사, 분류, 설명]
const HALD = [
  ['kodak-portra-400-2', 'Portra 400', 'Kodak', 'neg', '인물 사진용 네거티브. 피부색이 자연스럽고 대비가 낮은 편'],
  ['kodak-portra-160-nc-2', 'Portra 160 NC', 'Kodak', 'neg', 'Portra 160 중 채도와 대비를 낮춘 NC 버전'],
  ['kodak-portra-800-2', 'Portra 800', 'Kodak', 'neg', 'Portra의 ISO 800 고감도 버전'],
  ['kodak-ektar-100', 'Ektar 100', 'Kodak', 'neg', '채도가 높고 입자가 고운 ISO 100 네거티브'],
  ['fuji-400h-2', 'Pro 400H', 'Fuji', 'neg', '밝고 옅은 색감으로 알려진 ISO 400 네거티브'],
  ['fuji-superia-400-2', 'Superia 400', 'Fuji', 'neg', '일상용 ISO 400 네거티브'],
  ['agfa-vista-200', 'Vista 200', 'Agfa', 'neg', '일상용 ISO 200 네거티브'],
  ['fuji-velvia-50', 'Velvia 50', 'Fuji', 'slide', '채도와 대비가 매우 높은 풍경용 슬라이드 필름'],
  ['fuji-provia-100f', 'Provia 100F', 'Fuji', 'slide', '색을 비교적 중립으로 표현하는 슬라이드 필름'],
  ['fuji-astia-100f', 'Astia 100F', 'Fuji', 'slide', '대비를 낮춰 피부를 부드럽게 표현하는 슬라이드 필름'],
  ['kodak-kodachrome-64', 'Kodachrome 64', 'Kodak', 'slide', '발색제가 필름이 아니라 현상액에 들어 있어서 현상하면서 층마다 염료가 생기는 슬라이드 필름'],
  ['kodak-elite-chrome-200', 'Elite Chrome 200', 'Kodak', 'slide', '맑고 산뜻한 색의 소비자용 ISO 200 슬라이드 필름'],
  ['fuji-fp-100c-3', 'FP-100C', 'Fuji', 'instant', '현상이 끝나면 사진(양화)과 음화를 서로 떼어 내는 방식의 인스턴트 필름'],
  ['polaroid-690-3', 'Polaroid 690', 'Polaroid', 'instant', '폴라로이드 인스턴트 필름'],
  ['polaroid-time-zero-expired-4', 'Time Zero 만료', 'Polaroid', 'instant', '유효 기간이 지난 Time Zero 필름 느낌'],
  ['lomography-x-pro-slide-200', 'X-Pro Slide 200', 'Lomography', 'cross', '슬라이드 필름을 네거티브 약품(C-41)으로 현상한 느낌'],
  ['kodak-tri-x-400-2', 'Tri-X 400', 'Kodak', 'bw', '오래 쓰여 온 ISO 400 흑백 필름'],
  ['ilford-hp5-plus-400', 'HP5 Plus 400', 'Ilford', 'bw', 'ISO 400 흑백 필름'],
  ['fuji-neopan-acros-100', 'Neopan Acros 100', 'Fuji', 'bw', '입자가 고운 ISO 100 흑백 필름'],
  // 시네마: 분광 물리 시뮬레이션(spectral_film_lut, MIT). 네거티브 + 인화지 2단계를 거친 색을 흉내 냄
  ['cinema/vision3-250d', 'Vision3 250D', 'Kodak', 'cinema', '영화용 데이라이트 네거티브(5207)를 극장 인화지(2383)로 인화한 색. ISO 250, 2009년'],
  ['cinema/vision3-500t', 'Vision3 500T', 'Kodak', 'cinema', '영화용 텅스텐 고감도 네거티브(5219)의 야간 색감. 그림자가 청록으로 기울어요. ISO 500, 2007년'],
  ['cinema/eterna-500', 'Eterna 500', 'Fuji', 'cinema', '후지 영화용 네거티브를 후지 인화지(3513DI)로 인화한 색. 차분한 녹색감이 특징'],
  ['cinema/gold-200', 'Gold 200', 'Kodak', 'cinema', '따뜻한 일상용 네거티브(C-41)를 인화지(Supra Endura)로 인화한 색. ISO 200'],
  ['cinema/fuji-c200', 'C200', 'Fuji', 'cinema', '후지 일상용 네거티브를 후지 인화지로 인화한 색. 그림자가 서늘해요. ISO 200'],
  ['cinema/ektachrome-100d', 'Ektachrome 100D', 'Kodak', 'cinema', '현상한 그대로 보는 슬라이드(리버설) 필름. 맑고 서늘한 색. ISO 100'],
  ['cinema/doublex-5222', 'Double-X 5222', 'Kodak', 'cinema', '여러 영화에 쓰인 흑백 영화용 네거티브. 중간 대비의 고전적 질감. ISO 250'],
  ['cinema/vision3-50d', 'Vision3 50D', 'Kodak', 'cinema', '영화용 데이라이트 저감도 네거티브(5203)를 극장 인화 필름(2393)으로 인화한 색. ISO 50'],
  ['cinema/vision3-200t', 'Vision3 200T', 'Kodak', 'cinema', '영화용 텅스텐 네거티브(5213)를 극장 인화 필름(2383)으로 인화한 색. 500T처럼 장면 색온도를 낮게 잡아 서늘하게 기울어요. ISO 200'],
  ['cinema/exr-5248', 'EXR 100T', 'Kodak', 'cinema', 'Vision보다 앞선 EXR 계열의 텅스텐 영화 네거티브(5248)를 극장 인화 필름(2383)으로 인화한 색. 회색이 중립이 되게 주광 기준으로 계산했어요. ISO 100'],
  ['cinema/exr-5293', 'EXR 200T', 'Kodak', 'cinema', 'EXR 계열의 텅스텐 영화 네거티브(5293)를 극장 인화 필름(2383)으로 인화한 색. 회색이 중립이 되게 주광 기준으로 계산했어요. ISO 200'],
  ['cinema/fuji-eterna-500t', 'Eterna 500T', 'Fuji', 'cinema', '후지 영화용 텅스텐 네거티브 Eterna 500을 후지 인화 필름(3513DI)으로 인화한 색. 위의 Eterna 500은 같은 계열의 Vivid 필름이에요. ISO 500'],
  ['extra/eastman-5247', 'Eastman 5247', 'Kodak', 'cinema', '1970년대 영화용 네거티브(5247)를 같은 시대의 인화 필름(5383)으로 인화한 색. 채도가 낮고 그림자가 보랏빛으로 기울어요. ISO 100'],
  // 컴팩트: 똑딱이와 일회용, 인스턴트 카메라에 쓰는 소비자용 필름 (분광 물리 시뮬레이션, MIT)
  ['compact/instax', 'Instax', 'Fuji', 'compact', '즉석 카메라용 인스턴트 필름. 대비가 낮아 뽀얗고 부드러운 색. ISO 800'],
  ['compact/aerocolor', 'Aerocolor', 'Kodak', 'compact', '요즘 재포장 필름의 바탕이 되는 항공 측량용 네거티브. 맑고 서늘한 색. ISO 125'],
  ['compact/natura-1600', 'Natura 1600', 'Fuji', 'compact', '어두운 곳용 고감도 네거티브. 들뜬 그림자와 따뜻한 밤 색. ISO 1600'],
  // 추가 실제 필름 (분광 물리 시뮬레이션, MIT)
  ['extra/vericolor-iii', 'Vericolor III', 'Kodak', 'neg', '1980년대 인물용 네거티브. 따뜻하고 차분한 옛 포트레이트 색. ISO 160'],
  ['extra/pro-160s', 'Pro 160S', 'Fuji', 'neg', '후지 인물용 네거티브. 피부가 부드럽고 그림자가 서늘해요. ISO 160'],
  ['extra/ultramax-400', 'Ultramax 400', 'Kodak', 'neg', '일상용 ISO 400 네거티브를 후지 인화지(Crystal Archive DPII)로 인화한 색. 밝은 부분이 살짝 푸르러요'],
  ['extra/xtra-400', 'Superia X-TRA 400', 'Fuji', 'neg', '후지 일상용 ISO 400 네거티브를 코닥 인화지(Endura Premier)로 인화한 색. 채도와 대비가 높아요'],
  ['extra/reala-100', 'Reala 100', 'Fuji', 'neg', '후지 ISO 100 네거티브 Superia Reala를 후지 인화지(Crystal Archive Pro PDII)로 인화한 색'],
  // 이미 있는 필름을 네거티브와 인화지 2단계 계산으로 다시 만든 것. 위쪽의 같은 이름 LUT과는 만든 방법이 달라 색도 달라요
  ['extra/portra-400-print', 'Portra 400 인화본', 'Kodak', 'neg', 'Portra 400 네거티브를 코닥 인화지(Endura Premier)로 인화하는 과정을 계산한 색. 위의 Portra 400과는 만든 방법이 달라요'],
  ['extra/ektar-100-print', 'Ektar 100 인화본', 'Kodak', 'neg', 'Ektar 100 네거티브를 코닥 인화지(Endura Premier)로 인화하는 과정을 계산한 색. 위의 Ektar 100과는 만든 방법이 달라요'],
  ['extra/gold-200-premier', 'Gold 200 인화본', 'Kodak', 'neg', 'Gold 200 네거티브를 코닥 인화지(Endura Premier)로 인화하는 과정을 계산한 색. 시네마 분류의 Gold 200은 다른 인화지(Supra Endura)를 썼어요'],
  ['extra/pro-400h-print', 'Pro 400H 인화본', 'Fuji', 'neg', 'Pro 400H 네거티브를 후지 인화지(Crystal Archive Pro PDII)로 인화하는 과정을 계산한 색. 검정이 조금 들떠요'],
  ['extra/tri-x-400-print', 'Tri-X 400 인화본', 'Kodak', 'bw', 'Tri-X 400 네거티브를 흑백 인화지(Polymax Fine-Art)로 인화하는 과정을 계산한 흑백. 흑백 분류의 Tri-X 400보다 중간 톤이 어두워요'],
  ['extra/aerochrome', 'Aerochrome 적외선', 'Kodak', 'cross', '적외선 감광 필름. 색이 크게 뒤바뀌는 특수한 룩이에요. sRGB 사진에는 초현실적 청록 색으로 나타나요. ISO 40']
];
const PARAM_DEFAULT = { contrast: 0, fade: 0, sat: 0, warmth: 0, cross: 0, green: 0, shHue: 220, shAmt: 0, hiHue: 60, hiAmt: 0, mono: false, filter: 'none' };
const ORIGINALS = [
  { id: 'o-plain', name: '무보정', sub: '색은 그대로 두고 효과만 써요', p: {} },
  { id: 'o-summer', name: '늦여름 오후', sub: '따뜻한 밝은 부분과 옅은 페이드', p: { contrast: .15, fade: .35, sat: -.1, warmth: .5, hiHue: 65, hiAmt: .5, shHue: 220, shAmt: .25, cross: .2 } },
  { id: 'o-dawn', name: '푸른 새벽', sub: '차가운 그림자와 낮은 채도', p: { contrast: -.1, fade: .45, sat: -.3, warmth: -.45, shHue: 235, shAmt: .6, hiHue: 200, hiAmt: .15 } },
  { id: 'o-cinema', name: '극장 조명', sub: '청록 그림자와 주황 밝은 부분', p: { contrast: .3, sat: -.05, cross: .6, shHue: 205, shAmt: .55, hiHue: 55, hiAmt: .45, green: .5 } },
  { id: 'o-album', name: '바랜 앨범', sub: '붉게 바래고 들뜬 검정', p: { contrast: -.25, fade: .85, sat: -.35, warmth: .3, shHue: 340, shAmt: .45, hiHue: 70, hiAmt: .3 } },
  { id: 'o-redbw', name: '빨강 필터 흑백', sub: '파란 하늘이 어두워지는 흑백', p: { mono: true, filter: 'red', contrast: .45, fade: .1 } },
  { id: 'o-softbw', name: '부드러운 흑백', sub: '대비가 낮은 흑백', p: { mono: true, filter: 'none', contrast: -.15, fade: .35 } },
  { id: 'o-vivid', name: '선명한 포지티브', sub: '컴팩트 카메라의 쨍한 포지티브 느낌 근사', p: { contrast: .42, sat: .28, green: .12, shHue: 225, shAmt: .12 } },
  { id: 'o-chrome', name: '클래식 크롬풍', sub: '채도를 낮춘 다큐멘터리풍 디지털 색 느낌 근사', p: { sat: -.32, contrast: .12, warmth: -.06, shHue: 150, shAmt: .18, fade: .1 } },
  { id: 'o-classicneg', name: '클래식 네거풍', sub: '호박빛 밝은 부분과 청록 그림자의 디지털 색 느낌 근사', p: { cross: .3, warmth: .18, sat: -.05, contrast: .15, hiHue: 60, hiAmt: .22, shHue: 210, shAmt: .28 } }
];
// 이슬필름(DewFilm) 2.0.2의 필름과 이 앱 룩의 대응: [이 앱 룩 id, 이슬필름 이름, 관계]
//  same: 이슬필름이 스스로 밝힌 공개 원본(CC BY-SA 4.0 Hald 필름 모음)과 같은 색 자료. 원본에서 다시 만든 값이 이슬필름 목록의 해시와 일치함
//  stock: 같은 필름(과 비슷한 인화지)을 이 앱이 쓰는 공개 도구로 계산한 것. 이슬필름은 다른 도구와 자체 마감을 써서 색이 같지 않음
//  style: 이슬필름의 색 자료 없이 소개 글과 미리보기 사진의 분위기만 따라 새로 만든 근사(18-library.js의 dew- 룩)
const DEW = [
  ['fuji-astia-100f', 'Provence', 'same'], ['fuji-velvia-50', 'Faroe', 'same'], ['kodak-elite-chrome-200', 'Mykonos', 'same'],
  ['agfa-vista-200', 'Busan', 'same'], ['polaroid-690-3', 'Split', 'same'], ['ilford-hp5-plus-400', 'Prague', 'same'],
  ['extra/pro-160s', 'Jeju', 'stock'], ['cinema/vision3-250d', 'Venezia', 'stock'], ['cinema/vision3-50d', 'Venezia Shade', 'stock'],
  ['cinema/gold-200', 'Marrakech', 'stock'], ['extra/gold-200-premier', 'Marrakech Sun', 'stock'], ['extra/ektar-100-print', 'Burano', 'stock'],
  ['cinema/vision3-500t', 'Kowloon', 'stock'], ['kodak-portra-160-nc-2', 'Lisbon', 'stock'], ['kodak-portra-800-2', 'Lisbon Eve', 'stock'],
  ['cinema/fuji-eterna-500t', "Kamakura '89", 'stock'], ['cinema/exr-5248', 'Dubrov', 'stock'], ['cinema/fuji-c200', 'Okinawa', 'stock'],
  ['extra/xtra-400', 'Havana', 'stock'], ['extra/ultramax-400', 'Oaxaca', 'stock'], ['kodak-kodachrome-64', 'Riviera', 'stock'],
  ['dew-august-kyoto', 'August Kyoto', 'style'], ['dew-may-europe', 'May Europe', 'style'], ['dew-love-letter', 'Love Letter', 'style'],
  ['dew-haya', 'Haya', 'style'], ['dew-british', 'British', 'style'], ['dew-kodahp', 'KodaHp', 'style'], ['dew-gustavo', 'Gustavo', 'style'],
  ['dew-new-orleans', 'New Orleans', 'style'], ['dew-revora', 'Revora', 'style'], ['dew-fondre', 'Fondre', 'style']
];
const DEW_REL = { same: '같은 색 자료', stock: '같은 필름, 색은 조금 달라요', style: '분위기만 따라 만든 근사' };
