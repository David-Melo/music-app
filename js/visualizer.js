// WebGL "synesthesia" renderer. Two input streams drive it:
//  1. discrete haps (kick/snare/hat/tone events with audio-clock timestamps)
//  2. a live FFT analyser tapping everything strudel plays
// Both are folded into shader uniforms each frame.

const MAX_EVENTS = 24;

export const TYPE = { KICK: 0, SNARE: 1, HAT: 2, TONE: 3 };

// Visual presets cycled on the beat. Params map onto the u_style* uniforms:
//   a: [kaleido segments, domain warp, tunnel mix, swirl]
//   b: [grid, stars, nebula, spectrum ring]
//   c: [hue spread, saturation, zoom]
export const PRESETS = [
  { name: 'nebula',    a: [0, 0.0, 0, 0.00], b: [0.0, 1.0, 1.00, 1.0], c: [1.0, 1.00, 1.00] },
  { name: 'kaleido',   a: [6, 0.8, 0, 0.50], b: [0.0, 0.7, 1.15, 1.2], c: [1.6, 1.10, 0.80] },
  { name: 'wormhole',  a: [0, 0.2, 1, 0.15], b: [0.4, 0.4, 0.90, 1.4], c: [1.2, 1.05, 1.00] },
  { name: 'neon grid', a: [0, 0.0, 0, 0.00], b: [1.2, 0.5, 0.25, 1.1], c: [0.8, 1.15, 1.05] },
  { name: 'vortex',    a: [0, 1.0, 0, 1.30], b: [0.0, 1.8, 0.80, 0.8], c: [1.4, 1.00, 0.90] },
];

const KICKS_PER_PRESET = 16;   // advance after this many kicks…
const PRESET_MAX_SECONDS = 20; // …or this long, for kickless patterns

const VERT = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

const FRAG = `
precision highp float;

uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_high;
uniform float u_kick;
uniform float u_snare;
uniform float u_hat;
uniform float u_tone;
uniform float u_kicks;
uniform sampler2D u_fft;

// preset style params (crossfaded on the CPU, switched on the beat)
uniform vec4 u_styleA; // x kaleido segments (0 = off), y domain warp, z tunnel mix, w swirl
uniform vec4 u_styleB; // x grid, y stars, z nebula, w spectrum ring
uniform vec4 u_styleC; // x hue spread, y saturation, z zoom

#define N_EVENTS ${MAX_EVENTS}
// per event: x = age in seconds (<0 = empty slot), y = type, z = intensity, w = param
uniform vec4 u_evt[N_EVENTS];

#define PI 3.14159265
#define TAU 6.2831853

float hash11(float p) { p = fract(p * 443.8975); p *= p + 19.19; return fract(p * p); }
vec2 hash21(float p) { return vec2(hash11(p), hash11(p + 17.13)); }
float hash12(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.03 + 11.7;
    a *= 0.5;
  }
  return v;
}

vec3 hsv2rgb(vec3 c) {
  vec3 rgb = clamp(abs(mod(c.x * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  return c.z * mix(vec3(1.0), rgb, c.y);
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);

  // snare -> horizontal slice glitch
  float slice = hash12(vec2(floor(p.y * 36.0), floor(u_time * 90.0)));
  float glitch = u_snare * step(0.72, hash12(vec2(floor(p.y * 36.0) + floor(u_time * 24.0), 3.7)));
  p.x += (slice - 0.5) * 0.13 * glitch;

  // preset coordinate rig: zoom, swirl, kaleidoscope fold
  p *= u_styleC.z;
  float pr = length(p);
  float rot = u_styleA.w * (u_time * 0.22 + pr * 1.7);
  p = mat2(cos(rot), -sin(rot), sin(rot), cos(rot)) * p;
  if (u_styleA.x > 0.9) {
    float m = TAU / u_styleA.x;
    float ka = abs(mod(atan(p.y, p.x), m) - m * 0.5);
    // off-center the folded wedge so radial features become petals
    p = vec2(cos(ka), sin(ka)) * pr - vec2(0.22, 0.0);
  }

  float r = length(p);
  float ang = atan(p.y, p.x);
  float a01 = abs(ang) / PI; // mirrored 0..1 around vertical axis
  float hs = u_styleC.x;  // hue spread
  float sat = u_styleC.y; // saturation scale

  // base hue drifts with time, jumps on every kick
  float hue = fract(u_time * 0.008 + u_kicks * 0.13);

  // --- background nebula (warped / bent into a tunnel by the preset) ---
  vec2 q = p * 2.2 + vec2(u_time * 0.05, -u_time * 0.03);
  q += u_styleA.y * 1.5 * (vec2(fbm(q * 1.4 + u_time * 0.07), fbm(q * 1.4 - u_time * 0.06)) - 0.5);
  if (u_styleA.z > 0.001) {
    vec2 tq = vec2(ang * 2.0 / PI, 0.55 / (r + 0.18) + u_time * 0.45) * 2.0;
    q = mix(q, tq, u_styleA.z);
  }
  float n = fbm(q + fbm(q + u_time * 0.02));
  vec3 col = hsv2rgb(vec3(hue + n * 0.12 * hs, 0.7 * sat, 1.0))
           * (0.05 + 0.18 * u_mid + 0.06 * u_bass + 0.08 * u_tone) * (n * n + 0.18)
           * u_styleB.z;
  col *= mix(smoothstep(1.25, 0.3, r), 0.15 + 0.85 * smoothstep(0.0, 0.3, r), u_styleA.z);

  // --- neon perspective grid (depth rings rushing inward + radial spokes) ---
  if (u_styleB.x > 0.001) {
    float gz = 0.6 / (r + 0.12) + u_time * (1.1 + u_bass * 1.5);
    float lines = pow(abs(sin(gz * TAU)), 14.0)
                + pow(abs(cos(ang * 8.0)), 30.0) * smoothstep(0.12, 0.4, r);
    col += hsv2rgb(vec3(hue + 0.45, 0.9 * sat, 1.0)) * lines * u_styleB.x
         * (0.10 + u_bass * 0.45 + u_kick * 0.5) * smoothstep(0.06, 0.4, r);
  }

  // --- circular spectrum ring ---
  float amp = texture2D(u_fft, vec2(mix(0.01, 0.65, a01), 0.5)).r;
  amp = pow(amp, 1.35);
  float ringR = 0.30 + 0.10 * amp + 0.06 * u_kick + 0.02 * u_bass;
  float dRing = abs(r - ringR);
  vec3 ringCol = hsv2rgb(vec3(hue + 0.5 + a01 * 0.25 * hs, 0.8 * sat, 1.0));
  col += ringCol * exp(-dRing * 90.0) * (0.15 + amp * 1.6) * u_styleB.w;

  // --- kick core ---
  float core = exp(-r * 7.0) * (0.22 + u_kick * 2.2 + u_bass * 0.5);
  col += hsv2rgb(vec3(hue + 0.03, 0.55 * sat, 1.0)) * core;

  // --- hi-hat starfield twinkle ---
  vec2 sp = p * 22.0;
  vec2 cell = floor(sp);
  vec2 fr = fract(sp) - 0.5;
  float star = hash12(cell);
  if (star > 0.91) {
    float tw = hash12(cell + 7.0) * TAU;
    float s = exp(-dot(fr, fr) * 22.0) * max(0.0, sin(u_time * 8.0 + tw));
    col += vec3(0.9, 0.95, 1.0) * s * (u_hat * 1.4 + u_high * 0.35) * u_styleB.y;
  }

  // --- discrete events ---
  for (int i = 0; i < N_EVENTS; i++) {
    vec4 e = u_evt[i];
    float age = e.x;
    if (age < 0.0) continue;
    float k = e.z;

    if (e.y < 0.5) {
      // kick: expanding shockwave ring
      float rr = 0.22 + age * 1.1;
      float d = abs(r - rr);
      col += hsv2rgb(vec3(hue + 0.04, 0.6, 1.0)) * exp(-d * 70.0) * exp(-age * 2.6) * k * 0.9;
    } else if (e.y < 1.5) {
      // snare: jagged burst ring
      float spikes = 0.5 + 0.5 * sin(ang * 18.0 + e.w * 40.0);
      float rr = (0.12 + age * 1.9) * (1.0 + spikes * 0.07);
      float d = abs(r - rr);
      col += vec3(1.0, 0.85, 0.8) * exp(-d * 55.0) * exp(-age * 4.5) * k * 0.8;
    } else if (e.y < 2.5) {
      // hat: glint at a random point
      vec2 pos = (hash21(e.w * 113.7) - 0.5) * vec2(1.5, 0.9);
      float d2 = length(p - pos);
      float glint = exp(-d2 * 40.0)
                  + exp(-abs(p.x - pos.x) * 120.0) * exp(-d2 * 9.0) * 0.4
                  + exp(-abs(p.y - pos.y) * 120.0) * exp(-d2 * 9.0) * 0.4;
      col += vec3(0.85, 0.95, 1.0) * glint * exp(-age * 9.0) * k * 0.5;
    } else {
      // tone: orb placed on an arc by pitch, colored by pitch
      float aa = PI * 0.5 + (e.w - 0.5) * PI * 1.6;
      float rr = 0.52 + 0.06 * sin(age * 3.0 + e.w * 20.0);
      vec2 pos = vec2(cos(aa), sin(aa)) * rr;
      float d2 = length(p - pos);
      float glow = exp(-d2 * 26.0) * exp(-age * 1.8) * k;
      col += hsv2rgb(vec3(fract(0.55 + e.w * 0.9), 0.75, 1.0)) * glow * 0.8;
    }
  }

  // snare flash + vignette + soft tonemap
  col += u_snare * u_snare * vec3(0.5, 0.5, 0.55) * 0.35;
  col *= 1.0 - 0.45 * smoothstep(0.6, 1.4, r);
  col = 1.0 - exp(-col * 1.6);

  gl_FragColor = vec4(col, 1.0);
}
`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error('shader: ' + gl.getShaderInfoLog(sh));
  }
  return sh;
}

export class Visualizer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl', { antialias: false, alpha: false });
    if (!gl) throw new Error('WebGL is not available in this browser');
    this.gl = gl;

    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error('link: ' + gl.getProgramInfoLog(prog));
    }
    gl.useProgram(prog);

    // fullscreen triangle
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    this.u = {};
    for (const name of [
      'u_res', 'u_time', 'u_bass', 'u_mid', 'u_high',
      'u_kick', 'u_snare', 'u_hat', 'u_tone', 'u_kicks', 'u_fft',
      'u_styleA', 'u_styleB', 'u_styleC',
    ]) {
      this.u[name] = gl.getUniformLocation(prog, name);
    }
    this.u.evt = gl.getUniformLocation(prog, 'u_evt[0]');

    // FFT texture (single channel, updated every frame when an analyser is attached)
    this.fftTex = gl.createTexture();
    this.fftWidth = 0;
    gl.bindTexture(gl.TEXTURE_2D, this.fftTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.ensureFftTexture(2);
    gl.uniform1i(this.u.u_fft, 0);

    // event slots: x age, y type, z intensity, w param
    this.evtData = new Float32Array(MAX_EVENTS * 4).fill(-1);
    this.pending = []; // haps scheduled in the future, by audio-clock time
    this.active = [];  // { t, type, gain, param } currently rendered
    this.env = { kick: 0, snare: 0, hat: 0, tone: 0 };
    this.bands = { bass: 0, mid: 0, high: 0 };
    this.kickCount = 0;

    this.presetIndex = 0;
    this.presetKicks = 0;
    this.lastPresetSwitch = 0;
    this.style = {
      a: [...PRESETS[0].a],
      b: [...PRESETS[0].b],
      c: [...PRESETS[0].c, 0],
    };

    this.audioCtx = null;
    this.getAnalyser = null;
    this.analyser = null;
    this.freq = null;

    this.startedAt = performance.now() / 1000;
    this.lastFrame = this.startedAt;

    this.resize();
    window.addEventListener('resize', () => this.resize());
    requestAnimationFrame(() => this.frame());
  }

  // getAnalyser is a function so we always track the current analyser node,
  // even if strudel recreates it on a new audio context.
  setAudio(audioCtx, getAnalyser) {
    this.audioCtx = audioCtx;
    this.getAnalyser = getAnalyser;
  }

  onHap(value, time, duration) {
    const type = classify(value);
    const gain = Math.min(1.3, Math.max(0.15, value.gain ?? value.velocity ?? 1));
    const param = type === TYPE.TONE ? pitch01(value) : Math.random();
    this.pending.push({ t: time, type, gain, param, dur: duration });
    if (this.pending.length > 256) this.pending.splice(0, this.pending.length - 256);
  }

  setPlaying(playing) {
    if (!playing) this.pending.length = 0;
  }

  // Advance to the next preset. Called on the audio clock (on a kick) so the
  // look changes land on the beat; also bindable to a key for manual VJing.
  nextPreset(now = this.audioCtx ? this.audioCtx.currentTime : performance.now() / 1000) {
    this.presetIndex = (this.presetIndex + 1) % PRESETS.length;
    this.presetKicks = 0;
    this.lastPresetSwitch = now;
    // the kaleidoscope fold can't crossfade smoothly, so it snaps on the beat
    this.style.a[0] = PRESETS[this.presetIndex].a[0];
    return PRESETS[this.presetIndex].name;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(this.canvas.clientWidth * dpr) || 1;
    const h = Math.floor(this.canvas.clientHeight * dpr) || 1;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.gl.viewport(0, 0, w, h);
    }
  }

  ensureFftTexture(width) {
    if (this.fftWidth === width) return;
    this.fftWidth = width;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.fftTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, width, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, null);
  }

  updateAudio(dt, now) {
    // pull events whose audio-clock time has arrived
    let sawEvent = false;
    this.pending = this.pending.filter((ev) => {
      if (ev.t > now) return true;
      if (now - ev.t < 0.25) {
        this.active.push(ev);
        sawEvent = true;
        const boost = ev.gain;
        if (ev.type === TYPE.KICK) {
          this.env.kick = Math.max(this.env.kick, boost);
          this.kickCount++;
          this.presetKicks++;
        }
        else if (ev.type === TYPE.SNARE) this.env.snare = Math.max(this.env.snare, boost);
        else if (ev.type === TYPE.HAT) this.env.hat = Math.max(this.env.hat, boost * 0.8);
        else this.env.tone = Math.max(this.env.tone, boost * 0.7);
      }
      return false; // too stale or just consumed
    });

    // cycle the look on the beat: every N kicks, or on any event if the
    // pattern has no kicks for a while
    if (sawEvent && this.lastPresetSwitch === 0) this.lastPresetSwitch = now;
    if (this.presetKicks >= KICKS_PER_PRESET) this.nextPreset(now);
    else if (sawEvent && now - this.lastPresetSwitch > PRESET_MAX_SECONDS) this.nextPreset(now);
    this.active = this.active.filter((ev) => now - ev.t < 3);
    while (this.active.length > MAX_EVENTS) this.active.shift();

    // decay envelopes
    this.env.kick *= Math.exp(-dt * 9);
    this.env.snare *= Math.exp(-dt * 7);
    this.env.hat *= Math.exp(-dt * 14);
    this.env.tone *= Math.exp(-dt * 5);

    // spectrum bands
    const analyser = this.getAnalyser ? this.getAnalyser() : null;
    if (analyser && analyser !== this.analyser) {
      this.analyser = analyser;
      this.freq = new Uint8Array(analyser.frequencyBinCount);
      this.ensureFftTexture(analyser.frequencyBinCount);
    }
    if (this.analyser && this.audioCtx) {
      this.analyser.getByteFrequencyData(this.freq);
      const binHz = this.audioCtx.sampleRate / this.analyser.fftSize;
      const avg = (lo, hi) => {
        const a = Math.max(1, Math.floor(lo / binHz));
        const b = Math.min(this.freq.length - 1, Math.ceil(hi / binHz));
        let sum = 0;
        for (let i = a; i <= b; i++) sum += this.freq[i];
        return sum / ((b - a + 1) * 255);
      };
      const target = { bass: avg(30, 150), mid: avg(150, 2000), high: avg(4000, 12000) };
      for (const k of ['bass', 'mid', 'high']) {
        const t = target[k];
        const rate = t > this.bands[k] ? 28 : 7; // fast attack, slow release
        this.bands[k] += (t - this.bands[k]) * Math.min(1, dt * rate);
      }
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.fftTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.freq.length, 1, gl.LUMINANCE, gl.UNSIGNED_BYTE, this.freq);
    }
  }

  frame() {
    const gl = this.gl;
    const wall = performance.now() / 1000;
    const dt = Math.min(0.1, wall - this.lastFrame);
    this.lastFrame = wall;
    const now = this.audioCtx ? this.audioCtx.currentTime : wall;

    this.resize();
    this.updateAudio(dt, now);

    // crossfade style params toward the current preset (~half a second)
    const target = PRESETS[this.presetIndex];
    const k = Math.min(1, dt * 4);
    for (const key of ['a', 'b', 'c']) {
      for (let i = 0; i < target[key].length; i++) {
        this.style[key][i] += (target[key][i] - this.style[key][i]) * k;
      }
    }

    this.evtData.fill(-1);
    for (let i = 0; i < this.active.length; i++) {
      const ev = this.active[i];
      this.evtData[i * 4 + 0] = now - ev.t;
      this.evtData[i * 4 + 1] = ev.type;
      this.evtData[i * 4 + 2] = ev.gain;
      this.evtData[i * 4 + 3] = ev.param;
    }

    gl.uniform2f(this.u.u_res, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.u.u_time, wall - this.startedAt);
    gl.uniform1f(this.u.u_bass, this.bands.bass);
    gl.uniform1f(this.u.u_mid, this.bands.mid);
    gl.uniform1f(this.u.u_high, this.bands.high);
    gl.uniform1f(this.u.u_kick, this.env.kick);
    gl.uniform1f(this.u.u_snare, this.env.snare);
    gl.uniform1f(this.u.u_hat, this.env.hat);
    gl.uniform1f(this.u.u_tone, this.env.tone);
    gl.uniform1f(this.u.u_kicks, this.kickCount % 1024);
    gl.uniform4fv(this.u.u_styleA, this.style.a);
    gl.uniform4fv(this.u.u_styleB, this.style.b);
    gl.uniform4fv(this.u.u_styleC, this.style.c);
    gl.uniform4fv(this.u.evt, this.evtData);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fftTex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    requestAnimationFrame(() => this.frame());
  }
}

// ---- hap classification ------------------------------------------------

const SYNTHS = new Set([
  'sine', 'square', 'triangle', 'sawtooth', 'saw', 'tri',
  'supersaw', 'pulse', 'organ', 'piano', 'fm', 'fm4', 'sub', 'z_sine', 'z_saw',
]);

function classify(value) {
  const s = String(value.s ?? '').toLowerCase();
  const has = (...names) => names.some((n) => s === n || s.startsWith(n));
  if (has('bd', 'kick', 'boom', 'clubkick', 'hardkick', 'gabba')) return TYPE.KICK;
  if (has('sd', 'sn', 'snare', 'cp', 'clap', 'rim', 'handclap')) return TYPE.SNARE;
  if (has('hh', 'oh', 'ch', 'hat', 'hc', 'cym', 'ride', 'crash', 'shaker', 'tamb', 'tick')) return TYPE.HAT;
  if (value.note != null || value.freq != null || SYNTHS.has(s) || s.startsWith('gm_')) return TYPE.TONE;
  return TYPE.HAT; // unknown percussion reads best as a sparkle
}

const NOTE_OFFSETS = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

function pitch01(value) {
  let midi;
  if (typeof value.note === 'number') {
    midi = value.note;
  } else if (typeof value.note === 'string') {
    const m = value.note.toLowerCase().match(/^([a-g])([#bs]*)(-?\d+)?$/);
    if (m) {
      let semis = NOTE_OFFSETS[m[1]];
      for (const acc of m[2]) semis += acc === 'b' ? -1 : 1;
      midi = semis + 12 * ((m[3] != null ? parseInt(m[3], 10) : 3) + 1);
    }
  } else if (typeof value.freq === 'number' && value.freq > 0) {
    midi = 69 + 12 * Math.log2(value.freq / 440);
  } else if (typeof value.n === 'number') {
    midi = 48 + value.n;
  }
  if (midi == null || !isFinite(midi)) return 0.5;
  return Math.min(1, Math.max(0, (midi - 28) / 64));
}
