// 안드로이드 앱 안: 파일 저장을 앱 쪽 MediaStore 저장으로 넘김(앱의 downloads.save와 같은 모양)
(function () {
  var A = window.Film36Android; if (!A) return;
  function fail(m) { var e = new Error(m); e.code = 'failed'; return e; }
  async function save(o) {
    var blob = o.data instanceof Blob ? o.data : new Blob([o.data]);
    var id = A.open(String(o.filename || '36cut'), blob.type || 'application/octet-stream');
    if (!id) throw fail('open');
    var buf = new Uint8Array(await blob.arrayBuffer()), STEP = 786432;   // 3의 배수 바이트씩 base64로 보냄
    for (var i = 0; i < buf.length; i += STEP) {
      var part = buf.subarray(i, i + STEP), s = '';
      for (var j = 0; j < part.length; j += 0x8000) s += String.fromCharCode.apply(null, part.subarray(j, j + 0x8000));
      if (!A.write(id, btoa(s))) throw fail('write');
    }
    var r = A.close(id);
    if (r !== 'saved') throw fail(r);
    return { status: 'saved' };
  }
  window.claude = { use: async function (n) { return n === 'downloads' ? { save: save } : null; } };
})();
