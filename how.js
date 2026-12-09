/* "How it works" page: shows the saved evaluation and can re-run it live. */
'use strict';

const $ = (id) => document.getElementById(id);
let manifest = null, explanations = {};

const pct = (x) => `${(100 * x).toFixed(0)}%`;

function render(summary, { live = false } = {}) {
  $('hAcc').textContent = pct(summary.countAccuracy);
  $('hAccSub').textContent = `${summary.correct} of ${summary.people} people · ${summary.extra} false counts`;
  $('hExact').textContent = `${summary.exactClips} / ${summary.clips}`;
  $('hMae').textContent = summary.mae.toFixed(2);

  $('diffBody').innerHTML = Object.entries(summary.byDifficulty).map(([d, s]) =>
    `<tr><td>${d}</td><td>${s.clips}</td><td>${s.exact}</td><td>${s.people}</td><td>${s.correct}</td><td>${s.missed}</td><td>${s.extra}</td></tr>`
  ).join('') +
    `<tr class="totalRow"><td>All</td><td>${summary.clips}</td><td>${summary.exactClips}</td><td>${summary.people}</td><td>${summary.correct}</td><td>${summary.missed}</td><td>${summary.extra}</td></tr>`;

  $('clipBody').innerHTML = summary.results.map((r) =>
    `<tr class="${r.exact ? '' : 'miss'}"><td><code>${r.id}</code></td><td>${r.note}</td>
      <td>${r.truth.in} / ${r.truth.out}</td><td>${r.pred.in} / ${r.pred.out}</td>
      <td>${r.exact ? '<span class="ok">✓ exact</span>' : `<span class="bad">✗ ${r.missed ? r.missed + ' missed' : ''}${r.missed && r.extra ? ', ' : ''}${r.extra ? r.extra + ' extra' : ''}</span>`}</td></tr>`
  ).join('');

  renderFailures(summary, live);
}

function renderFailures(summary, live) {
  // Two failure cases: the clips with the largest error, preferring different causes
  const wrong = summary.results.filter((r) => !r.exact).sort((a, b) => b.absError - a.absError);
  const picked = [];
  const seenCause = new Set();
  for (const r of wrong) {
    const cause = r.id.split('_')[1];
    if (!seenCause.has(cause)) { picked.push(r); seenCause.add(cause); }
    if (picked.length === 2) break;
  }
  for (const r of wrong) { if (picked.length < 2 && !picked.includes(r)) picked.push(r); }

  if (!picked.length) { $('failures').innerHTML = '<p>No failures in this run.</p>'; return; }
  $('failures').innerHTML = picked.map((r) => {
    const ex = explanations[r.id] || { title: r.note, why: 'See the frame and mask above.' };
    const img = (kind, alt) => {
      const src = live && r.snapshot ? r.snapshot[kind] : `assets/eval/${r.id}_${kind}.${kind === 'mask' ? 'png' : 'jpg'}`;
      return `<figure><img src="${src}" alt="${alt}"><figcaption>${alt}</figcaption></figure>`;
    };
    return `<div class="failure">
      <h3>${ex.title} <small><code>${r.id}</code> · right answer ${r.truth.in} in / ${r.truth.out} out · app ${r.pred.in} in / ${r.pred.out} out</small></h3>
      <div class="figs">${img('annotated', 'What the app saw (frame ' + (r.snapshot ? r.snapshot.frame : '') + ')')}${img('mask', 'Foreground mask')}</div>
      <p>${ex.why}</p></div>`;
  }).join('');
}

async function init() {
  [manifest, explanations] = await Promise.all([
    fetch('testset/manifest.json').then((r) => r.json()),
    fetch('assets/eval/explanations.json').then((r) => r.json()).catch(() => ({})),
  ]);
  try {
    const baked = await fetch('assets/eval/results.json').then((r) => r.json());
    if (baked.generated) $('bakedWhen').textContent = `a saved run (${baked.generated})`;
    render(TC.summarize(baked.results));
  } catch (e) {
    $('rerunInfo').textContent = 'No saved results yet. Run the test set to see the score.';
  }
}

TC.cvReady.then(() => {
  $('cvStatus').textContent = 'OpenCV ready';
  $('cvStatus').className = 'status ready';
  $('rerunBtn').disabled = false;
}).catch(() => { $('cvStatus').textContent = 'OpenCV failed to load'; $('cvStatus').className = 'status error'; });

$('rerunBtn').addEventListener('click', async () => {
  $('rerunBtn').disabled = true;
  $('evalOut').hidden = false;
  const summary = await TC.evaluate(manifest, {
    video: $('video'), canvas: $('srcCanvas'), outCanvas: $('evalOut'),
    onClip: (r, i, n) => {
      $('progressBar').style.width = `${(100 * i) / n}%`;
      $('rerunInfo').textContent = `Ran ${i} of ${n} clips (last: ${r.id}, ${r.exact ? 'exact' : 'wrong'})`;
    },
  });
  $('evalOut').hidden = true;
  window.__evalSummary = summary;
  render(summary, { live: true });
  $('rerunInfo').textContent = `Live result from this browser, ${new Date().toLocaleString()}.`;
  $('rerunBtn').disabled = false;
});

init();
