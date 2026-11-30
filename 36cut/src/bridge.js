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

  // 동영상처럼 큰 파일을 조각조각 받아 적는 창구. 녹화 중에 1초마다 나오는 조각을 바로 넘겨서 메모리에 쌓아 두지 않는다.
  // open()은 { write(blob), close(), abort() }를 돌려준다. 쓰기는 부른 순서대로 줄을 세워 하나씩 처리하고,
  // 한 번에 393216바이트(3의 배수라서 base64가 중간에 끊기지 않음)씩 보낸 뒤 화면이 멈칫하지 않게 잠깐 쉰다
  var SLICE = 393216;
  var chan = typeof MessageChannel === 'function' ? new MessageChannel() : null, waiters = [];
  if (chan) chan.port1.onmessage = function () { var r = waiters.shift(); if (r) r(); };
  // 화면이 가려지면 setTimeout은 1초에 한 번으로 느려지므로, 가려진 뒤에도 마무리가 밀리지 않게 메시지 채널로 쉼
  function breathe() { return new Promise(function (r) { if (chan) { waiters.push(r); chan.port2.postMessage(0); } else setTimeout(r, 0); }); }
  function b64(part) { var s = ''; for (var j = 0; j < part.length; j += 0x8000) s += String.fromCharCode.apply(null, part.subarray(j, j + 0x8000)); return btoa(s); }
  window.Film36Sink = {
    open: function (filename, mime) {
      return new Promise(function (resolve, reject) {
        var id = '';
        try { id = A.open(String(filename || '36cut'), String(mime || 'application/octet-stream')); } catch (e) { id = ''; }
        if (!id) { reject(fail('open')); return; }
        var tail = Promise.resolve(), err = null, ended = false, aborted = false;
        function run(fn) {   // 앞의 일이 끝난 뒤에 실행. 한 번 실패하면 뒤의 일은 모두 같은 이유로 실패
          var p = tail.then(function () { if (aborted) throw fail('aborted'); if (err) throw err; return fn(); });
          tail = p.then(function () {}, function (e) { if (!err) err = e; });
          return p;
        }
        async function put(blob) {
          var buf = new Uint8Array(await (blob instanceof Blob ? blob : new Blob([blob])).arrayBuffer());
          for (var i = 0; i < buf.length; i += SLICE) {
            if (aborted) throw fail('aborted');
            if (!A.write(id, b64(buf.subarray(i, i + SLICE)))) throw fail('write');
            await breathe();
          }
        }
        resolve({
          write: function (blob) { if (ended) return Promise.reject(fail('closed')); return run(function () { return put(blob); }); },
          close: function () {
            if (ended) return Promise.reject(fail('closed'));
            ended = true;
            var p = run(function () { var r = A.close(id); if (r !== 'saved') throw fail(r || 'close'); return 'saved'; });
            // 앞의 쓰기가 실패해 닫지 못했으면 반쯤 쓴 파일을 치움
            p.then(function () {}, function () { if (!aborted) { aborted = true; drop(); } });
            return p;
          },
          abort: function () {
            if (aborted || ended) return tail.then(function () {});   // 이미 닫았으면 되돌릴 수 없음
            ended = true; aborted = true;                               // 줄 서 있던 쓰기는 차례가 오면 그만둠
            return tail.then(drop);
          }
        });
        // 쓰다 만 파일 버리기. 지우는 기능(cancel)이 없는 옛 앱에서는 닫기만 함
        function drop() { try { if (typeof A.cancel === 'function') A.cancel(id); else A.close(id); } catch (e) { /* 이미 닫혔으면 할 일 없음 */ } }
      });
    }
  };
})();
