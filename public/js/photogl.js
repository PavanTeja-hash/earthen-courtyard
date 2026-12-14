/* PhotoGL: tiny raw-WebGL photo renderer.
   - displacement + light-sweep transitions between photos
   - a warm "lantern" that follows the cursor (or device tilt)
   - fake-3D depth parallax from a procedural depth map (ground near, canopy far)
   Throws/rejects when WebGL or CORS textures are unavailable so callers can fall back to <img>. */
const VS = `attribute vec2 p; varying vec2 vUv; void main(){ vUv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
const FS = `precision highp float;
varying vec2 vUv;
uniform sampler2D uA, uB;
uniform vec2 uRes, uSizeA, uSizeB, uMouse;
uniform float uMix, uTime, uLight, uDepth, uWarm, uDark;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), u.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), u.x), u.y); }
float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
vec2 cover(vec2 uv, vec2 img){ float rs = uRes.x / uRes.y, ri = img.x / img.y;
  vec2 s = rs > ri ? vec2(1.0, ri / rs) : vec2(rs / ri, 1.0); return (uv - 0.5) * s + 0.5; }
float depthAt(vec2 uv){ // procedural depth: lower frame is near (ground), upper frame far (canopy)
  return clamp(1.0 - uv.y * 1.15 + (fbm(uv * 3.0) - 0.5) * 0.25, 0.0, 1.0); }
void main(){
  vec2 uv = vUv;
  vec2 m = uMouse - 0.5;
  float d = depthAt(uv);
  vec2 par = m * uDepth * (0.35 + d) * vec2(-1.0, 0.6);
  float n = fbm(uv * 4.0 + uTime * 0.05);
  float t = uMix;
  float v = n * 0.8 + (1.0 - uv.x) * 0.2 + 0.1;
  float edge = smoothstep(0.0, 0.25, v - (t * 1.3 - 0.15));
  vec2 ua = cover(uv + par + (n - 0.5) * 0.12 * t, uSizeA);
  vec2 ub = cover(uv + par - (n - 0.5) * 0.12 * (1.0 - t), uSizeB);
  ua = (ua - 0.5) * (1.0 - 0.06 * t) + 0.5; ub = (ub - 0.5) * (1.0 + 0.06 * (1.0 - t)) + 0.5;
  vec3 a = texture2D(uA, ua).rgb, b = texture2D(uB, ub).rgb;
  vec3 col = mix(b, a, edge);
  // light sweep riding the transition edge
  float band = smoothstep(0.0, 0.08, edge) * smoothstep(0.32, 0.0, edge) * step(0.001, t) * step(t, 0.999);
  col += vec3(1.0, 0.82, 0.55) * band * 0.45;
  // lantern: warm pool of light around the cursor, gentle falloff elsewhere
  vec2 asp = vec2(uRes.x / uRes.y, 1.0);
  float r = length((uv - uMouse) * asp);
  float lamp = exp(-r * r * 7.0) * uLight;
  col *= mix(1.0 - uDark, 1.0, clamp(lamp * 1.6 + 0.35, 0.0, 1.0));
  col += vec3(1.0, 0.78, 0.45) * lamp * 0.22 * uWarm;
  // vignette + filmic grain
  float vig = smoothstep(1.25, 0.35, length((uv - 0.5) * asp));
  col *= mix(0.7, 1.0, vig);
  col += (hash(uv * uRes + uTime) - 0.5) * 0.025;
  gl_FragColor = vec4(col, 1.0);
}`;

export class PhotoGL {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.opts = Object.assign({ depth: 0.02, light: 1, dark: 0.18, warm: 1, dpr: Math.min(window.devicePixelRatio || 1, 1.75) }, opts);
    const gl = canvas.getContext("webgl", { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("no webgl");
    this.gl = gl;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error("link");
    gl.useProgram(pr); this.pr = pr;
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.u = {}; ["uA", "uB", "uRes", "uSizeA", "uSizeB", "uMouse", "uMix", "uTime", "uLight", "uDepth", "uWarm", "uDark"].forEach((n) => (this.u[n] = gl.getUniformLocation(pr, n)));
    gl.uniform1i(this.u.uA, 0); gl.uniform1i(this.u.uB, 1);
    this.tex = [gl.createTexture(), gl.createTexture()]; this.size = [[1, 1], [1, 1]];
    this.mix = 0; this.mouse = [0.5, 0.45]; this.mouseT = [0.5, 0.45]; this.visible = true; this.t0 = performance.now(); this.cache = new Map();
    this.resize(); this._ro = new ResizeObserver(() => this.resize()); this._ro.observe(canvas);
    this._loop = this._loop.bind(this); this._raf = requestAnimationFrame(this._loop);
  }
  resize() {
    const r = this.canvas.getBoundingClientRect(), d = this.opts.dpr;
    this.canvas.width = Math.max(2, Math.round(r.width * d)); this.canvas.height = Math.max(2, Math.round(r.height * d));
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }
  load(url) {
    if (this.cache.has(url)) return this.cache.get(url);
    const p = new Promise((ok, bad) => {
      const img = new Image(); img.crossOrigin = "anonymous"; img.referrerPolicy = "no-referrer"; img.decoding = "async";
      img.onload = () => (img.decode ? img.decode() : Promise.resolve()).then(() => ok(img), () => ok(img));
      img.onerror = () => bad(new Error("img " + url)); img.src = url;
    });
    this.cache.set(url, p); return p;
  }
  _upload(slot, img) {
    const gl = this.gl;
    gl.activeTexture(slot ? gl.TEXTURE1 : gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex[slot]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img); // throws SecurityError if CORS is missing
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.size[slot] = [img.naturalWidth, img.naturalHeight];
  }
  /** show first image instantly */
  async first(url) { const img = await this.load(url); this._upload(0, img); this._upload(1, img); this.mix = 0; this.ready = true; }
  /** transition to url over dur seconds */
  async to(url, dur = 1.6) {
    const img = await this.load(url);
    // current visible lives in slot 0; put next in slot 1 then animate mix 0->1 meaning "show B"
    this._upload(1, img);
    return new Promise((done) => {
      const t0 = performance.now();
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / (dur * 1000));
        this.mix = 1 - Math.pow(1 - k, 3);
        if (k < 1) requestAnimationFrame(step); else { this._upload(0, img); this.mix = 0; done(); }
      };
      requestAnimationFrame(step);
    });
  }
  setMouse(x, y) { this.mouseT = [x, y]; }
  setVisible(v) { this.visible = v; }
  _loop() {
    this._raf = requestAnimationFrame(this._loop);
    if (!this.visible || !this.ready) return;
    const gl = this.gl, u = this.u, o = this.opts;
    this.mouse[0] += (this.mouseT[0] - this.mouse[0]) * 0.07; this.mouse[1] += (this.mouseT[1] - this.mouse[1]) * 0.07;
    gl.uniform2f(u.uRes, this.canvas.width, this.canvas.height);
    // shader mixes B->A by "edge": with mix=0 show A (slot 0)
    gl.uniform2f(u.uSizeA, this.size[0][0], this.size[0][1]); gl.uniform2f(u.uSizeB, this.size[1][0], this.size[1][1]);
    gl.uniform2f(u.uMouse, this.mouse[0], 1 - this.mouse[1]);
    gl.uniform1f(u.uMix, this.mix); gl.uniform1f(u.uTime, (performance.now() - this.t0) / 1000);
    gl.uniform1f(u.uLight, o.light); gl.uniform1f(u.uDepth, o.depth); gl.uniform1f(u.uWarm, o.warm); gl.uniform1f(u.uDark, o.dark);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex[0]);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.tex[1]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  dispose() { cancelAnimationFrame(this._raf); this._ro.disconnect(); const gl = this.gl; this.tex.forEach((t) => gl.deleteTexture(t)); gl.deleteProgram(this.pr); const ext = gl.getExtension("WEBGL_lose_context"); ext && ext.loseContext(); }
}
