/* Evaluation runner: plays every clip in the test set through the SAME pipeline the
 * counter page uses, with default settings, and compares the result with the known
 * right answer. Used live by the "How it works" page and to produce
 * assets/eval/results.json.
 */
'use strict';
window.TC = window.TC || {};

TC.evaluate = async function (manifest, { video, canvas, outCanvas, onClip, shouldStop = () => false, fps = 30 }) {
  const results = [];
  for (const clip of manifest.clips) {
    if (shouldStop()) break;
    const meta = await TC.frames.load(video, TC.clipUrl(clip));
    canvas.width = outCanvas.width = meta.width;
    canvas.height = outCanvas.height = meta.height;
    const pipe = new TC.Pipeline(meta.width, meta.height, { line: manifest.line, vertical: manifest.vertical });
    const octx = outCanvas.getContext('2d');
    let snap = null;
    const highlight = clip.highlight || Math.round(meta.duration * fps * 0.45);

    await TC.frames.stepClip(video, canvas, fps, (i, t) => {
      const r = pipe.process(canvas, t);
      if (i === highlight) {
        octx.drawImage(canvas, 0, 0);
        TC.draw.overlay(octx, pipe, r);
        const m = document.createElement('canvas');
        cv.imshow(m, r.mask);
        snap = { frame: i, annotated: outCanvas.toDataURL('image/jpeg', 0.85), mask: m.toDataURL('image/png'),
                 boxes: r.boxes.length };
      }
    }, shouldStop);

    const pred = { ...pipe.counts };
    pipe.delete();
    const t = clip.truth;
    const res = {
      id: clip.id, difficulty: clip.difficulty, note: clip.note, truth: t, pred,
      exact: pred.in === t.in && pred.out === t.out,
      absError: Math.abs(pred.in - t.in) + Math.abs(pred.out - t.out),
      correct: Math.min(pred.in, t.in) + Math.min(pred.out, t.out),
      missed: Math.max(0, t.in - pred.in) + Math.max(0, t.out - pred.out),
      extra: Math.max(0, pred.in - t.in) + Math.max(0, pred.out - t.out),
      snapshot: snap,
    };
    results.push(res);
    if (onClip) onClip(res, results.length, manifest.clips.length);
  }
  return TC.summarize(results);
};

TC.summarize = function (results) {
  const sum = (k, rs = results) => rs.reduce((a, r) => a + r[k], 0);
  const truthTotal = results.reduce((a, r) => a + r.truth.in + r.truth.out, 0);
  const byDiff = {};
  for (const d of ['easy', 'medium', 'hard']) {
    const rs = results.filter((r) => r.difficulty === d);
    if (!rs.length) continue;
    const tt = rs.reduce((a, r) => a + r.truth.in + r.truth.out, 0);
    byDiff[d] = { clips: rs.length, exact: rs.filter((r) => r.exact).length, people: tt,
                  correct: sum('correct', rs), missed: sum('missed', rs), extra: sum('extra', rs) };
  }
  return {
    clips: results.length,
    exactClips: results.filter((r) => r.exact).length,
    people: truthTotal,
    correct: sum('correct'), missed: sum('missed'), extra: sum('extra'),
    mae: results.length ? sum('absError') / results.length : 0,
    countAccuracy: truthTotal ? sum('correct') / truthTotal : 0,
    byDifficulty: byDiff,
    results,
  };
};
