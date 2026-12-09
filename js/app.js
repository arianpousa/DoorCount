/* Counter page UI. The computer vision lives in js/cv/*.js; this file wires it to the page. */
'use strict';

const $ = (id) => document.getElementById(id);
const MAX_W = 640; // processing width cap: keeps phones fast

const video = $('video');
const srcCanvas = $('srcCanvas');
const outCanvas = $('outCanvas');
let W = 640, H = 360;

let cvOk = false;
let source = null;          // { kind: 'clip' | 'cam', label, stream? }
let running = false, stopRequested = false;
let pipe = null, recorder = null, chunks = [];
const ui = { line: 0.5, vertical: false, swap: false };

// ------------------------------------------------------------------ OpenCV
TC.cvReady.then(() => {
  cvOk = true;
  $('cvStatus').textContent = 'OpenCV ready';
  $('cvStatus').className = 'status ready';
  refreshButtons(); drawIdle();
}).catch((e) => {
  $('cvStatus').textContent = 'OpenCV failed to load';
  $('cvStatus').className = 'status error';
  console.error(e);
});

// ------------------------------------------------------------------ Settings
function bindRange(id, fmt = (v) => v) {
  const el = $(id), out = $(id + 'Out') || $(id.replace('Range', 'Out'));
  const sync = () => { if (out) out.textContent = fmt(el.value); };
  el.addEventListener('input', sync); sync();
}
['minArea', 'varThr', 'maxDist', 'maxGone', 'warmup'].forEach((id) => bindRange(id));
bindRange('lineRange', (v) => (+v).toFixed(2));

function detectionSettings() {
  return {
    ...ui,
    minArea: +$('minArea').value, varThreshold: +$('varThr').value,
    maxDistance: +$('maxDist').value, maxDisappeared: +$('maxGone').value,
    warmup: source && source.kind === 'cam' ? +$('warmup').value : +$('warmup').value,
  };
}

function setLine(patch) {
  Object.assign(ui, patch);
  $('lineRange').value = ui.line.toFixed(2);
  $('lineOut').textContent = ui.line.toFixed(2);
  if (pipe) pipe.setLine(patch);
  if (!running) drawIdle();
}
$('lineRange').addEventListener('input', (e) => setLine({ line: +e.target.value }));
$('verticalToggle').addEventListener('change', (e) => setLine({ vertical: e.target.checked }));
$('swapToggle').addEventListener('change', (e) => setLine({ swap: e.target.checked }));
$('maskToggle').addEventListener('change', (e) => {
  $('maskWrap').hidden = !e.target.checked;
  $('canvases').classList.toggle('withMask', e.target.checked);
});

// Drag the line directly on the video
(() => {
  let dragging = false;
  const fromEvent = (ev) => {
    const r = outCanvas.getBoundingClientRect();
    const f = ui.vertical ? (ev.clientX - r.left) / r.width : (ev.clientY - r.top) / r.height;
    setLine({ line: Math.min(0.95, Math.max(0.05, f)) });
  };
  outCanvas.addEventListener('pointerdown', (e) => {
    dragging = true; outCanvas.setPointerCapture(e.pointerId); fromEvent(e); $('dragHint').hidden = true;
  });
  outCanvas.addEventListener('pointermove', (e) => { if (dragging) fromEvent(e); });
  outCanvas.addEventListener('pointerup', () => { dragging = false; });
})();

// ------------------------------------------------------------------ Sources
async function useClip(fileOrUrl, label) {
  await stopRun();
  stopCam();
  try {
    const m = await TC.frames.load(video, fileOrUrl);
    source = { kind: 'clip', label };
    size(m.width, m.height);
    $('sourceInfo').textContent = `${label} · ${m.width}×${m.height} · ${m.duration.toFixed(1)} s`;
    await TC.frames.seek(video, Math.min(0.5, m.duration / 2));
    drawIdle(); resetResults(); refreshButtons();
  } catch (e) {
    $('sourceInfo').textContent = 'This video could not be opened. Try an MP4 or WebM clip.';
  }
}

$('fileInput').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) useClip(f, f.name); e.target.value = ''; });
$('captureInput').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) useClip(f, 'Recorded clip'); e.target.value = ''; });

$('demoBtn').addEventListener('click', async () => {
  const manifest = await (await fetch('testset/manifest.json')).json();
  const clip = manifest.clips.find((c) => c.id === 'medium_06');
  $('manIn').value = clip.truth.in; $('manOut').value = clip.truth.out;
  setLine({ line: manifest.line, vertical: false, swap: false });
  $('verticalToggle').checked = false; $('swapToggle').checked = false;
  await useClip(TC.clipUrl(clip), `Demo clip (${clip.id}: right answer ${clip.truth.in} in, ${clip.truth.out} out)`);
  if (cvOk) startRun();
});

$('camBtn').addEventListener('click', async () => {
  await stopRun();
  stopCam();
  try {
    const stream = await TC.frames.openCamera(video, 'environment');
    source = { kind: 'cam', label: 'Live camera', stream };
    size(video.videoWidth, video.videoHeight);
    $('sourceInfo').textContent = `Live camera · ${video.videoWidth}×${video.videoHeight} · keep the phone still, then press Start`;
    resetResults(); drawIdle(); refreshButtons();
  } catch (err) {
    $('sourceInfo').textContent = 'Camera unavailable: ' + err.message + '. You can upload or record a clip instead.';
  }
});

function stopCam() {
  if (source && source.kind === 'cam') TC.frames.stopStream(source.stream);
}

function size(vw, vh) {
  const k = Math.min(1, MAX_W / vw);
  W = Math.round(vw * k); H = Math.round(vh * k);
  for (const c of [outCanvas, $('maskCanvas'), srcCanvas]) { c.width = W; c.height = H; }
}

// ------------------------------------------------------------------ Drawing
function drawIdle() {
  const ctx = outCanvas.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  if (!source) {
    ctx.fillStyle = '#8b95a3'; ctx.font = '16px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(cvOk ? 'Choose a video to begin' : 'Loading OpenCV…', W / 2, H / 2);
    ctx.textAlign = 'left';
    return;
  }
  if (video.readyState >= 2) ctx.drawImage(video, 0, 0, W, H);
  TC.draw.line(ctx, Math.round((ui.vertical ? W : H) * ui.line), W, H, ui.vertical);
}

// ------------------------------------------------------------------ Run
function refreshButtons() {
  $('startBtn').disabled = !(cvOk && source) || running;
  $('stopBtn').disabled = !running;
}
$('startBtn').addEventListener('click', () => startRun());
$('stopBtn').addEventListener('click', () => stopRun());

async function startRun() {
  if (running || !cvOk || !source) return;
  running = true; stopRequested = false; refreshButtons(); resetResults();
  pipe = new TC.Pipeline(W, H, detectionSettings());
  startRecording();
  const fps = +$('fpsSel').value;
  const t0 = new Date();

  const onFrame = (i, t) => {
    const r = pipe.process(srcCanvas, t);
    const ctx = outCanvas.getContext('2d');
    ctx.drawImage(srcCanvas, 0, 0);
    TC.draw.overlay(ctx, pipe, r);
    if ($('maskToggle').checked) cv.imshow($('maskCanvas'), r.mask);
    for (const ev of r.events) addEvent(ev, source.kind === 'cam' ? new Date(t0.getTime() + ev.seconds * 1000) : null);
    $('metaInfo').textContent = `Frames: ${pipe.frame} · Tracked now: ${r.objects.size}` + (r.warming ? ' · learning background…' : '');
  };

  try {
    if (source.kind === 'clip') {
      await TC.frames.stepClip(video, srcCanvas, fps, async (i, t) => {
        onFrame(i, t);
        // Keep the page responsive. requestAnimationFrame pauses while the tab is hidden,
        // so fall back to a timer then: counting continues if the user switches tabs or apps.
        if (i % 3 === 0) await new Promise((r) => (document.hidden ? setTimeout(r, 0) : requestAnimationFrame(r)));
      }, () => stopRequested, setProgress);
    } else {
      await TC.frames.liveCamera(video, srcCanvas, onFrame, () => stopRequested);
    }
  } catch (e) {
    console.error(e);
    $('sourceInfo').textContent = 'Processing stopped: ' + (e.message || e);
  }
  await stopRecording();
  window.__result = { frames: pipe.frame, in: pipe.counts.in, out: pipe.counts.out };
  pipe.delete();
  running = false; refreshButtons();
  $('csvBtn').disabled = !pipe.events.length;
  renderSummary();
}

async function stopRun() {
  if (!running) return;
  stopRequested = true;
  while (running) await new Promise((r) => setTimeout(r, 20));
}

function startRecording() {
  recorder = null; chunks = [];
  if (!$('recordToggle').checked || !('MediaRecorder' in window) || !outCanvas.captureStream) return;
  try {
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4']
      .find((m) => MediaRecorder.isTypeSupported(m));
    recorder = new MediaRecorder(outCanvas.captureStream(30), mime ? { mimeType: mime } : undefined);
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.start(250);
  } catch (e) { recorder = null; }
}
async function stopRecording() {
  if (!recorder) return;
  const rec = recorder;
  await new Promise((res) => { rec.onstop = res; rec.stop(); });
  const type = rec.mimeType || 'video/webm';
  const blob = new Blob(chunks, { type });
  const link = $('videoLink');
  if (link.href) URL.revokeObjectURL(link.href);
  link.href = URL.createObjectURL(blob);
  link.download = type.includes('mp4') ? 'doorcount.mp4' : 'doorcount.webm';
  link.hidden = blob.size === 0;
}

// ------------------------------------------------------------------ Results
function addEvent(ev, clock) {
  ev.clock = clock ? clock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : null;
  $('inCount').textContent = pipe.counts.in;
  $('outCount').textContent = pipe.counts.out;
  $('insideCount').textContent = Math.max(0, pipe.counts.in - pipe.counts.out);
  const body = $('eventsBody');
  if (body.querySelector('.empty')) body.innerHTML = '';
  const tr = document.createElement('tr');
  tr.innerHTML = `<td>${ev.clock || ev.seconds.toFixed(2) + ' s'}</td><td>${ev.frame}</td><td>${ev.id}</td><td class="dir-${ev.dir}">${ev.dir}</td>`;
  body.prepend(tr);
  drawChart();
}

function resetResults() {
  ['inCount', 'outCount', 'insideCount'].forEach((id) => { $(id).textContent = '0'; });
  $('eventsBody').innerHTML = '<tr class="empty"><td colspan="4">No one counted yet</td></tr>';
  $('summaryBody').innerHTML = '<tr class="empty"><td colspan="3">—</td></tr>';
  $('csvBtn').disabled = true; $('videoLink').hidden = true; $('valOut').innerHTML = '';
  $('metaInfo').textContent = 'Frames: 0 · Tracked now: 0';
  setProgress(0);
  pipe = null;
  drawChart();
}

function renderSummary() {
  if (!pipe || !pipe.events.length) return;
  const per = new Map();
  for (const e of pipe.events) {
    const k = Math.floor(e.seconds / 60);
    const row = per.get(k) || { in: 0, out: 0, label: e.clock ? e.clock.slice(0, 5) : String(k) };
    row[e.dir]++; per.set(k, row);
  }
  $('summaryBody').innerHTML = [...per.entries()].sort((a, b) => a[0] - b[0])
    .map(([, r]) => `<tr><td>${r.label}</td><td>${r.in}</td><td>${r.out}</td></tr>`).join('');
}

function drawChart() {
  const c = $('chartCanvas'), ctx = c.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const cw = c.clientWidth || 600, ch = 220;
  c.width = Math.round(cw * dpr); c.height = Math.round(ch * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const pad = { l: 34, r: 12, t: 22, b: 26 };
  const pw = cw - pad.l - pad.r, ph = ch - pad.t - pad.b;
  const events = pipe ? pipe.events : [];
  const tMax = Math.max(1, ...events.map((e) => e.seconds), pipe ? pipe.frame / 30 : 1);
  const yMax = Math.max(1, pipe ? pipe.counts.in : 0, pipe ? pipe.counts.out : 0);

  ctx.font = '11px system-ui, sans-serif'; ctx.lineWidth = 1;
  const ticks = Math.min(yMax, 5);
  for (let i = 0; i <= ticks; i++) {
    const v = Math.round((yMax * i) / ticks), y = pad.t + ph - (v / yMax) * ph;
    ctx.strokeStyle = '#2a313b'; ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(pad.l + pw, y); ctx.stroke();
    ctx.fillStyle = '#8b95a3'; ctx.fillText(String(v), 8, y + 4);
  }
  ctx.fillText('0 s', pad.l, ch - 8);
  ctx.textAlign = 'right'; ctx.fillText(`${tMax.toFixed(0)} s`, pad.l + pw, ch - 8); ctx.textAlign = 'left';

  for (const [dir, col] of [['in', '#3ddc84'], ['out', '#ff7a59']]) {
    ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath();
    let n = 0; ctx.moveTo(pad.l, pad.t + ph);
    for (const e of events.filter((x) => x.dir === dir)) {
      const x = pad.l + (e.seconds / tMax) * pw;
      ctx.lineTo(x, pad.t + ph - (n / yMax) * ph); n++;
      ctx.lineTo(x, pad.t + ph - (n / yMax) * ph);
    }
    ctx.lineTo(pad.l + pw, pad.t + ph - (n / yMax) * ph); ctx.stroke();
  }
  ctx.fillStyle = '#3ddc84'; ctx.fillRect(pad.l, 6, 10, 3); ctx.fillStyle = '#e7eaee'; ctx.fillText('in', pad.l + 14, 11);
  ctx.fillStyle = '#ff7a59'; ctx.fillRect(pad.l + 44, 6, 10, 3); ctx.fillStyle = '#e7eaee'; ctx.fillText('out', pad.l + 58, 11);
}
window.addEventListener('resize', drawChart);

// ------------------------------------------------------------------ Export + validation
$('csvBtn').addEventListener('click', () => {
  if (!pipe || !pipe.events.length) return;
  const rows = ['time,seconds,frame,person_id,direction',
    ...pipe.events.map((e) => `${e.clock || ''},${e.seconds},${e.frame},${e.id},${e.dir}`)];
  const url = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' }));
  const a = document.createElement('a'); a.href = url; a.download = 'doorcount.csv'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

$('valBtn').addEventListener('click', () => {
  if (!pipe) { $('valOut').textContent = 'Run the counter first.'; return; }
  const mi = +$('manIn').value, mo = +$('manOut').value;
  const acc = (a, m) => (m ? `${Math.max(0, 100 * (1 - Math.abs(a - m) / m)).toFixed(0)}%` : (a === 0 ? '100%' : '—'));
  const ti = pipe.counts.in, to = pipe.counts.out;
  $('valOut').innerHTML =
    `<div><span>In: app ${ti} · you ${mi}</span><b>${acc(ti, mi)}</b></div>` +
    `<div><span>Out: app ${to} · you ${mo}</span><b>${acc(to, mo)}</b></div>` +
    `<div><span>Total: app ${ti + to} · you ${mi + mo}</span><b>${acc(ti + to, mi + mo)}</b></div>`;
});

function setProgress(f) { $('progressBar').style.width = `${Math.min(100, f * 100)}%`; }

drawChart();
drawIdle();
