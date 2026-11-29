#!/usr/bin/env node
// 36컷 현상소 빌드: src의 조각을 이어 붙여 www/index.html 한 파일을 만든다.
//   node tools/build.mjs            → www/index.html
//   node tools/build.mjs --check    → 합친 결과가 www/index.html과 같은지만 확인
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src'), OUT = path.join(ROOT, 'www', 'index.html');
const cat = dir => fs.readdirSync(path.join(SRC, dir)).filter(f => !f.startsWith('.')).sort().map(f => fs.readFileSync(path.join(SRC, dir, f), 'utf8')).join('');
let html = fs.readFileSync(path.join(SRC, 'index.template.html'), 'utf8');
const put = (mark, text) => { const at = html.indexOf(mark + '\n'); if (at < 0) throw new Error('표식 없음: ' + mark); html = html.slice(0, at) + text + html.slice(at + mark.length + 1); };
put('/*@@CSS@@*/', cat('css'));
put('<!--@@BODY@@-->', cat('html'));
put('/*@@BRIDGE@@*/', fs.readFileSync(path.join(SRC, 'bridge.js'), 'utf8'));
put('/*@@APP@@*/', cat('js'));
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (cur !== html) { console.error('www/index.html이 src와 달라요. node tools/build.mjs를 다시 돌려 주세요.'); process.exit(1); }
  console.log('ok: www/index.html이 src와 같아요.');
} else {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, html);
  console.log(`www/index.html ${Buffer.byteLength(html)} bytes`);
}
