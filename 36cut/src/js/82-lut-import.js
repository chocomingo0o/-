/* ================= LUT 가져오기 ================= */
async function importLut(file) {
  try {
    let lut, title = file.name.replace(/\.[^.]+$/, '');
    if (/\.cube$/i.test(file.name)) { lut = parseCube(await file.text()); if (lut.title) title = lut.title; }
    else lut = await decodeHald(file);
    const id = 'imp-' + Date.now();
    addLook({ id, name: title.slice(0, 30), cat: 'import', sub: '가져온 LUT. 이 창을 닫으면 사라져요.', kind: 'cube' });
    replaceLut(looks.get(id), lut);
    state.cat = 'import'; renderCats(); renderFilms(); selectLook(id);
    toast('LUT을 가져왔어요. sRGB 사진용 LUT이 아니면 색이 이상할 수 있어요.');
  } catch (e) {
    const msg = { 'cube-1d': '1D LUT은 지원하지 않아요. 3D LUT(.cube)을 골라 주세요.', 'cube-size': '.cube 파일에 LUT_3D_SIZE가 없거나 지원 범위(2~129)를 벗어났어요.',
      'cube-count': '.cube 파일의 숫자 줄 수가 LUT_3D_SIZE와 맞지 않아요.', 'cube-domain': '.cube 파일의 DOMAIN 값이 올바르지 않아요.',
      'hald-size': 'Hald PNG가 아니에요. 가로세로가 같고 한 변이 세제곱수(예: 512, 1728)인 이미지여야 해요.' }[e.message];
    toast(msg || 'LUT 파일을 읽지 못했어요.');
  }
}

