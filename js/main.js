import { Visualizer } from './visualizer.js';

// the classic <script> in index.html exposes everything under window.strudel
const S = window.strudel;

const $ = (sel) => document.querySelector(sel);
const editor = $('#editor');
const statusEl = $('#status');
const toastEl = $('#toast');
const panel = $('#editor-panel');

const DEFAULT_CODE = `// strudel.vj — ctrl+enter to run, ctrl+. to stop
setcpm(112/4)

stack(
  s("bd*2 [~ bd] bd ~").gain(.95),
  s("~ sd ~ <sd [sd sd?]>").room(.25),
  s("hh*8").gain("[.4 .7]*4").pan(sine.range(.2,.8)),
  note("<c2 c2 eb2 g1>(5,8)").s("sawtooth")
    .lpf(perlin.range(300,900)).gain(.5),
  note("<c4 eb4 g4 bb4>(3,8,1)").s("triangle")
    .delay(.35).gain(.35)
)`;

editor.value = DEFAULT_CODE;

const viz = new Visualizer($('#gl'));

function status(msg) { statusEl.textContent = msg; }

let toastTimer;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 6000);
}

// Custom output: tap every hap for the visualizer, route all audio through
// the 'vj' analyser (fft: 5 => fftSize 1024, must match getAnalyserById below),
// then hand off to strudel's normal webaudio output.
function vjOutput(hap, deadline, duration, cps, time) {
  try {
    hap.ensureObjectValue?.();
    const v = hap.value;
    if (v && typeof v === 'object') {
      if (v.analyze == null) { v.analyze = 'vj'; v.fft = 5; }
      viz.onHap(v, time ?? S.getAudioContext().currentTime + deadline, duration, cps);
    }
  } catch (err) {
    console.warn('[viz] hap error', err);
  }
  return S.webaudioOutput(hap, deadline, duration, cps, time);
}

status('loading sounds…');
const ready = S.initStrudel({
  defaultOutput: vjOutput,
  prebake: () => S.samples('github:tidalcycles/dirt-samples'),
}).then(() => {
  viz.setAudio(S.getAudioContext(), () => S.getAnalyserById('vj', 1024, 0.85));
  status('ready');
}).catch((err) => {
  status('load failed');
  toast('failed to load strudel: ' + err.message);
  throw err;
});

async function run() {
  await ready;
  editor.classList.add('flash');
  setTimeout(() => editor.classList.remove('flash'), 200);
  try {
    await S.evaluate(editor.value);
    toastEl.hidden = true;
    status('playing');
  } catch (err) {
    toast(String(err.message ?? err));
    status('error');
  }
}

function stop() {
  try { S.hush(); } catch { /* not initialized yet */ }
  viz.setPlaying(false);
  status('stopped');
}

function toggleEditor() {
  panel.classList.toggle('hidden');
}

$('#run').addEventListener('click', run);
$('#stop').addEventListener('click', stop);
$('#toggle-editor').addEventListener('click', toggleEditor);

$('#start').addEventListener('click', async (e) => {
  e.target.disabled = true;
  await ready.catch(() => {});
  $('#splash').classList.add('gone');
  run();
});

window.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key === 'Enter') { e.preventDefault(); run(); }
  else if (mod && e.key === '.') { e.preventDefault(); stop(); }
  else if (e.key === 'Escape') { e.preventDefault(); toggleEditor(); }
  else if (e.key.toLowerCase() === 'v' && e.target !== editor) {
    status('preset: ' + viz.nextPreset());
  }
});

// tab inserts two spaces instead of leaving the editor
editor.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') {
    e.preventDefault();
    const { selectionStart: a, selectionEnd: b } = editor;
    editor.setRangeText('  ', a, b, 'end');
  }
});

// surface strudel's own error logs (e.g. unknown sample names)
document.addEventListener('strudel.log', (e) => {
  const { message, type } = e.detail ?? {};
  if (type === 'error') toast(message);
});
