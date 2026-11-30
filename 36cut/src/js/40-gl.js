/* ================= WebGL2 ================= */
const glCanvas = document.createElement('canvas');
const gl = glCanvas.getContext('webgl2', { alpha: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
let floatRT = false;

const VS = `#version 300 es
layout(location=0) in vec2 a_pos; out vec2 v_uv;
void main(){ v_uv = a_pos*0.5+0.5; gl_Position = vec4(a_pos,0.0,1.0); }`;
const COMMON = `#version 300 es
precision highp float; precision highp int; precision highp sampler3D;
in vec2 v_uv; out vec4 o;
uniform bool u_enc;
const vec3 LUMA = vec3(0.2126,0.7152,0.0722);
vec4 encRT(vec4 v){ return u_enc ? v/(1.0+v) : v; }
vec4 decRT(vec4 e){ return u_enc ? e/max(1.0-e, vec4(1e-4)) : e; }
vec3 toSrgb(vec3 l){ l = clamp(l,0.0,1.0); return mix(l*12.92, 1.055*pow(l, vec3(1.0/2.4))-0.055, step(vec3(0.0031308), l)); }
`;
// 1단계: 1/4 크기로 줄이면서 선형값과 아주 밝은 부분의 세기(알파)를 저장
const FS_PRE = COMMON + `
uniform sampler2D u_src; uniform float u_expo; uniform vec3 u_wb; uniform float u_thr;
uniform vec4 u_srcT;   // 원본에서 읽을 자리(시작 xy, 크기 zw). 카메라 화면을 자르고 확대할 때 씀. 사진은 늘 (0,0,1,1)
void main(){
  vec2 suv = u_srcT.xy + v_uv * u_srcT.zw;
  vec3 lin = texture(u_src, suv).rgb * u_wb * u_expo;
  float l = dot(lin, LUMA);
  o = encRT(vec4(lin, l * smoothstep(u_thr, u_thr + 0.2, l)));
}`;
// 가우스 흐림(한 방향). 선형 보간을 이용한 5번 읽기 근사. 읽는 간격을 1.25배(작은 단계는 1.5배)로 넓혀 9칸 가우스보다 조금 넓게 흐림
const FS_BLUR = COMMON + `
uniform sampler2D u_tex; uniform vec2 u_dir;
void main(){
  vec2 d1 = u_dir*1.3846153846, d2 = u_dir*3.2307692308;
  vec4 s = texture(u_tex, v_uv)*0.2270270270;
  s += (texture(u_tex, v_uv+d1) + texture(u_tex, v_uv-d1))*0.3162162162;
  s += (texture(u_tex, v_uv+d2) + texture(u_tex, v_uv-d2))*0.0702702703;
  o = s;
}`;
const FS_COPY = COMMON + `
uniform sampler2D u_tex;
void main(){ o = texture(u_tex, v_uv); }`;
// 최종 합성: 노출 → 할레이션과 확산 → 비네팅 → 빛샘 → 밝은 부분 눌러 주기 → 필름 LUT → 페이드 → 입자
const FS_COMP = COMMON + `
uniform sampler2D u_src, u_blurA, u_blurB; uniform sampler3D u_lut;
uniform float u_lutN, u_lutMix; uniform vec3 u_dmin, u_dmax;
uniform float u_expo; uniform vec3 u_wb;
uniform bool u_bypass, u_useBlur, u_mono;
uniform float u_hal, u_bloom, u_vig, u_leak, u_grain, u_cells, u_fade, u_white, u_leakRad, u_clar;
uniform vec2 u_res, u_leakPos; uniform vec3 u_leakCol; uniform uint u_seed;
uniform vec4 u_srcT;

uint pcg(uint v){ uint s = v*747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s)*277803737u; return (w >> 22u) ^ w; }
float rnd(ivec2 p, uint salt){ return float(pcg(uint(p.x) ^ pcg(uint(p.y) ^ salt)))*(1.0/4294967295.0); }
float vnoise(vec2 x, uint salt){
  vec2 i = floor(x), f = x - i, u = f*f*(3.0 - 2.0*f); ivec2 p = ivec2(i);
  float a = rnd(p, salt), b = rnd(p + ivec2(1,0), salt), c = rnd(p + ivec2(0,1), salt), d = rnd(p + ivec2(1,1), salt);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) - 0.5;
}
float grainAt(vec2 x, uint salt){
  return (vnoise(x, salt) + 0.5*vnoise(mat2(0.8,-0.6,0.6,0.8)*x*1.93 + 31.7, salt ^ 0x9E3779B9u))*3.4;
}
// 0.5 위쪽만 부드럽게 눌러서 최댓값 m이 1이 되게 함. m이 1이면 아무것도 바꾸지 않음(확장 라인하르트 곡선)
vec3 shoulder(vec3 x, float m){
  const float k = 0.5;
  float w = max((m - k)/(1.0 - k), 1.0);
  vec3 t = max(x - k, 0.0)/(1.0 - k);
  vec3 g = t*(1.0 + t/(w*w))/(1.0 + t);
  return mix(x, k + (1.0 - k)*g, step(vec3(k), x));
}
vec3 lut(vec3 c){
  c = clamp((c - u_dmin)/(u_dmax - u_dmin), 0.0, 1.0);
  return texture(u_lut, c*((u_lutN - 1.0)/u_lutN) + 0.5/u_lutN).rgb;
}
void main(){
  vec2 suv = u_srcT.xy + v_uv * u_srcT.zw;
  vec3 lin = texture(u_src, suv).rgb;   // sRGB 텍스처라서 읽을 때 이미 선형값
  vec2 px = v_uv*u_res;
  if (u_bypass){ o = vec4(toSrgb(lin), 1.0); return; }
  lin *= u_wb*u_expo;
  float aspect = u_res.x/u_res.y;
  vec3 add = vec3(0.0);   // 할레이션과 빛샘처럼 새로 더해지는 빛
  if (u_useBlur){
    vec4 a = decRT(texture(u_blurA, v_uv)), b = decRT(texture(u_blurB, v_uv));
    if (u_clar != 0.0){   // 클래리티: 둘레(흐린 사진)보다 밝은 곳은 더 밝게, 어두운 곳은 더 어둡게. 로그 밝기 차이에 비례
      float Y = dot(lin, LUMA), Yb = dot(b.rgb, LUMA);
      float d = clamp(log2((Y + 0.003)/(Yb + 0.003)), -2.0, 2.0);
      float w = smoothstep(0.0, 0.02, Y)*(1.0 - 0.7*smoothstep(0.5, 1.0, Y));   // 아주 어두운 잡음과 밝은 부분은 덜 건드림
      lin *= exp2(u_clar*0.6*d*w);
    }
    add = u_hal*1.6*(a.a*0.5 + b.a*0.5)*vec3(1.0, 0.32, 0.10);   // 붉은 번짐
    lin = mix(lin, a.rgb*0.35 + b.rgb*0.65, u_bloom*0.55);         // 빛을 둘레로 나눠 주는 확산
  }
  vec2 q = (v_uv - 0.5)*vec2(aspect, 1.0);
  float tn = length(q)/length(vec2(aspect, 1.0)*0.5)*abs(u_vig)*(u_vig < 0.0 ? 0.6 : 1.2);   // tanθ
  float vg = 1.0/((1.0 + tn*tn)*(1.0 + tn*tn));                    // cos⁴θ
  if (u_vig < 0.0) vg = 1.0/vg;                                    // 음수: 가장자리를 밝게(주변부 밝기를 지나치게 보정한 모양)
  lin *= vg; add *= vg;   // 렌즈를 지난 빛이 필름에서 번지므로 할레이션도 함께 어두워짐
  if (u_leak > 0.0){      // 빛샘은 렌즈를 거치지 않고 카메라 틈으로 들어온 빛
    vec2 lp = (v_uv - u_leakPos)*vec2(aspect, 1.0);
    add += u_leak*1.4*exp(-dot(lp, lp)/(u_leakRad*u_leakRad))*u_leakCol;
  }
  // 빛이 더해진 곳에서만 흰 점을 올려서, 빛이 닿지 않은 곳의 밝은 부분은 그대로 둠
  // 가장자리를 밝게 했으면 그만큼 흰 점도 올려서 밝아진 곳이 하얗게 잘리지 않고 부드럽게 눌리게 함
  vec3 c = toSrgb(shoulder(lin + add, (u_white + max(add.r, max(add.g, add.b)))*(u_vig < 0.0 ? vg : 1.0)));
  if (u_lutMix > 0.0) c = mix(c, lut(c), u_lutMix);
  c = mix(c, 0.075 + c*0.9, u_fade);
  if (u_grain > 0.0){
    vec2 gp = px*(u_cells/max(u_res.x, u_res.y));
    float l = dot(c, LUMA);
    float cellPx = max(u_res.x, u_res.y)/u_cells;   // 입자 한 칸이 차지하는 픽셀 수
    // 한 픽셀에 입자 여러 칸이 들어가면 줄여 본 사진처럼 평균이 되어 약해짐
    float amp = u_grain*0.085*(0.3 + 0.7*clamp(4.0*l*(1.0 - l), 0.0, 1.0))*min(cellPx, 1.0);
    float n = grainAt(gp, u_seed);
    if (u_mono) c += n*amp;
    else c += amp*(0.75*n + 0.45*vec3(grainAt(gp, u_seed + 101u), grainAt(gp, u_seed + 202u), grainAt(gp, u_seed + 303u)));
  }
  c += (rnd(ivec2(px), u_seed + 7u) - 0.5)/255.0;   // 계단 무늬를 줄이는 아주 약한 디더링
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

function compile(type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
function program(fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl.VERTEX_SHADER, VS)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, 'a_pos'); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  return { p, u: name => (name in u ? u[name] : (u[name] = gl.getUniformLocation(p, name))) };
}
let P = null, vao = null, dummy3D = null, chain = null, thumbRT = null;
function texParams(target, minF, magF) {
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, minF); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, magF);
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (target === gl.TEXTURE_3D) gl.texParameteri(target, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
}
function makeRT(w, h, forceByte) {
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  if (floatRT && !forceByte) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  texParams(gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR);
  const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex, fb, w, h, ok };
}
function freeRT(rt) { if (rt) { gl.deleteTexture(rt.tex); gl.deleteFramebuffer(rt.fb); } }
function initGL() {
  if (!gl) return false;
  if (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')) {
    floatRT = true; const t = makeRT(4, 4); floatRT = t.ok; freeRT(t);
  }
  P = { pre: program(FS_PRE), blur: program(FS_BLUR), copy: program(FS_COPY), comp: program(FS_COMP) };
  vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  dummy3D = uploadLut({ N: 2, data: new Uint8Array([0,0,0, 255,0,0, 0,255,0, 255,255,0, 0,0,255, 255,0,255, 0,255,255, 255,255,255]), isFloat: false });
  return true;
}
function uploadLut(lut) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, t);
  // 3D 텍스처는 뒤집기 옵션을 켜면 오류가 나므로 꼭 끔
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const N = lut.N;
  let data = lut.data;
  if (lut.isFloat) { data = new Uint8Array(lut.data.length); for (let i = 0; i < data.length; i++) data[i] = Math.round(clamp(lut.data[i], 0, 1) * 255); }
  while (gl.getError() !== gl.NO_ERROR) { /* 전에 쌓인 오류 비움 */ }
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, N, N, N, 0, gl.RGB, gl.UNSIGNED_BYTE, data);
  const err = gl.getError();
  texParams(gl.TEXTURE_3D, gl.LINEAR, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  if (err) { gl.deleteTexture(t); throw new Error('lut-upload ' + err); }
  return t;
}
function uploadPhoto(source, mip) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  // SRGB8_ALPHA8: 읽을 때 GPU가 sRGB를 선형값으로 바꿔 줌. 축소용 밉맵도 선형값 기준으로 평균
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  if (mip) { gl.generateMipmap(gl.TEXTURE_2D); texParams(gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR); }
  else texParams(gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR);
  return t;
}
function ensureChain(w, h) {
  const aw = Math.max(1, Math.ceil(w / 4)), ah = Math.max(1, Math.ceil(h / 4));
  const bw = Math.max(1, Math.ceil(w / 8)), bh = Math.max(1, Math.ceil(h / 8));
  if (chain && chain.a.w === aw && chain.a.h === ah) return chain;
  if (chain) Object.values(chain).forEach(freeRT);
  chain = { a: makeRT(aw, ah), ta: makeRT(aw, ah), b: makeRT(bw, bh), tb: makeRT(bw, bh) };
  return chain;
}
function bindTex(unit, target, tex) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target, tex); }
function drawTo(rt, w, h) { gl.bindFramebuffer(gl.FRAMEBUFFER, rt ? rt.fb : null); gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3); }
function blurPass(src, dst, dx, dy) {
  gl.useProgram(P.blur.p); bindTex(0, gl.TEXTURE_2D, src.tex);
  gl.uniform1i(P.blur.u('u_tex'), 0); gl.uniform2f(P.blur.u('u_dir'), dx, dy);
  drawTo(dst, dst.w, dst.h);
}

// 렌더링 값 준비
const SRC_ALL = [0, 0, 1, 1];
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
// 카메라가 켜져 있는 동안만 쓰는 덧값(66-camera.js가 채움). gain: 기기가 노출 보정을 못 할 때의 소프트웨어 이득,
// lut: 카메라 화이트 밸런스를 직접 맞췄을 때 남은 차이만 흉내 내는 LUT. 현상소에서는 늘 null이라 결과가 달라지지 않음
let camOver = null;
function renderParams(over) {
  const a = state.adjust, e = state.effects, co = state.mode === 'camera' ? camOver : null;
  const t = a.temp / 100, ti = a.tint / 100;
  let wb = [1 + 0.2 * t, 1 - 0.12 * ti, 1 - 0.2 * t];
  const y = wb[0] * 0.2126 + wb[1] * 0.7152 + wb[2] * 0.0722; wb = wb.map(v => v / y);
  const expo = co ? Math.pow(2, a.exposure) * co.gain : Math.pow(2, a.exposure);
  const rnd = mulberry32(state.seed), side = Math.floor(rnd() * 4), along = 0.15 + rnd() * 0.7;
  const leakPos = [[along, -0.05], [1.05, along], [along, 1.05], [-0.05, along]][side];
  const warmPick = rnd();
  const look = looks.get(state.lookId);
  const lut = look && look.status === 'ready' ? (co && co.lut && co.lutFor === look.lut ? co.lut : look.lut) : null;
  return Object.assign({
    bypass: state.compare, lut, lutMix: lut ? a.mix / 100 : 0,
    expo, wb, fade: a.fade / 100,
    hal: e.halation / 100, bloom: e.bloom / 100, vig: e.vignette / 100, leak: e.leak / 100, clar: (e.clarity || 0) / 100,
    grain: e.grain / 100, cells: 1800 - 1350 * (e.grainSize / 100),
    leakPos, leakRad: 0.32 + rnd() * 0.25, leakCol: warmPick < 0.5 ? [1, 0.36, 0.1] : [1, 0.55, 0.22],
    white: Math.max(1, expo * Math.max(...wb)),
    mono: !!(lut && (lut.monoGrain ?? lut.mono))
  }, over || {});
}
function renderGL(srcTex, w, h, R, target) {
  const srcT = R.srcT || SRC_ALL;
  const useBlur = !R.bypass && (R.hal > 0.001 || R.bloom > 0.001 || Math.abs(R.clar || 0) > 0.001);
  if (useBlur) {
    const C = ensureChain(w, h);
    gl.useProgram(P.pre.p); bindTex(0, gl.TEXTURE_2D, srcTex);
    gl.uniform1i(P.pre.u('u_src'), 0); gl.uniform1i(P.pre.u('u_enc'), floatRT ? 0 : 1);
    gl.uniform1f(P.pre.u('u_expo'), R.expo); gl.uniform3fv(P.pre.u('u_wb'), R.wb); gl.uniform1f(P.pre.u('u_thr'), 0.72);
    gl.uniform4fv(P.pre.u('u_srcT'), srcT);
    drawTo(C.a, C.a.w, C.a.h);
    gl.useProgram(P.blur.p); gl.uniform1i(P.blur.u('u_enc'), floatRT ? 0 : 1);
    blurPass(C.a, C.ta, 1.25 / C.a.w, 0); blurPass(C.ta, C.a, 0, 1.25 / C.a.h);
    gl.useProgram(P.copy.p); bindTex(0, gl.TEXTURE_2D, C.a.tex); gl.uniform1i(P.copy.u('u_tex'), 0);
    drawTo(C.b, C.b.w, C.b.h);
    blurPass(C.b, C.tb, 1.5 / C.b.w, 0); blurPass(C.tb, C.b, 0, 1.5 / C.b.h);
  }
  if (!target) {
    if (glCanvas.width !== w) glCanvas.width = w;
    if (glCanvas.height !== h) glCanvas.height = h;
    if (gl.drawingBufferWidth < w || gl.drawingBufferHeight < h) throw new Error('drawing-buffer');
  }
  const U = P.comp.u;
  gl.useProgram(P.comp.p);
  bindTex(0, gl.TEXTURE_2D, srcTex);
  bindTex(1, gl.TEXTURE_2D, useBlur ? chain.a.tex : null);
  bindTex(2, gl.TEXTURE_2D, useBlur ? chain.b.tex : null);
  bindTex(3, gl.TEXTURE_3D, R.lut ? R.lut.tex : dummy3D);
  gl.uniform1i(U('u_src'), 0); gl.uniform1i(U('u_blurA'), 1); gl.uniform1i(U('u_blurB'), 2); gl.uniform1i(U('u_lut'), 3);
  gl.uniform1i(U('u_enc'), floatRT ? 0 : 1);
  gl.uniform1i(U('u_bypass'), R.bypass ? 1 : 0); gl.uniform1i(U('u_useBlur'), useBlur ? 1 : 0); gl.uniform1i(U('u_mono'), R.mono ? 1 : 0);
  gl.uniform1f(U('u_lutN'), R.lut ? R.lut.N : 2); gl.uniform1f(U('u_lutMix'), R.lutMix);
  gl.uniform3fv(U('u_dmin'), R.lut ? R.lut.dmin : [0, 0, 0]); gl.uniform3fv(U('u_dmax'), R.lut ? R.lut.dmax : [1, 1, 1]);
  gl.uniform1f(U('u_expo'), R.expo); gl.uniform3fv(U('u_wb'), R.wb);
  gl.uniform1f(U('u_hal'), R.hal); gl.uniform1f(U('u_bloom'), R.bloom); gl.uniform1f(U('u_vig'), R.vig);
  gl.uniform1f(U('u_leak'), R.leak); gl.uniform1f(U('u_grain'), R.grain); gl.uniform1f(U('u_cells'), R.cells);
  gl.uniform1f(U('u_fade'), R.fade); gl.uniform1f(U('u_white'), R.white); gl.uniform1f(U('u_leakRad'), R.leakRad); gl.uniform1f(U('u_clar'), R.clar || 0);
  gl.uniform2f(U('u_res'), w, h); gl.uniform2fv(U('u_leakPos'), R.leakPos); gl.uniform3fv(U('u_leakCol'), R.leakCol);
  gl.uniform4fv(U('u_srcT'), srcT);
  gl.uniform1ui(U('u_seed'), (R.seed == null ? state.seed : R.seed) >>> 0);   // 카메라는 장면마다 다른 값을 줘서 입자가 살아 움직임
  drawTo(target, w, h);
}

