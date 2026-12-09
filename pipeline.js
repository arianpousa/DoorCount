/* The full pipeline, shared by the counter page and the "How it works" evaluation:
 *
 *   frame (canvas) -> ForegroundMask (foreground.js) -> contours.find (contours.js)
 *                  -> CentroidTracker (tracker.js) -> line-crossing count (below)
 *
 * Line crossing: every time a tracked centroid moves from one side of the counting
 * line to the other it is counted. Moving up (or left) = IN, down (or right) = OUT;
 * `swap` flips that for cameras mounted the other way round. A dead band of
 * `band` (2% of the frame) on each side of the line means a person standing on the
 * line and jittering is not counted again and again.
 *
 * Why every crossing and not "each ID once": when two people pass each other their
 * blobs merge and the tracker can hand one person's ID to the other. With "once per
 * ID" the second person was never counted (found in the evaluation). Counting each
 * crossing also handles a customer who steps in and straight back out.
 */
'use strict';
window.TC = window.TC || {};

TC.DEFAULTS = Object.freeze({
  line: 0.5, vertical: false, swap: false,
  minArea: 800, varThreshold: 50, maxDistance: 80, maxDisappeared: 15, warmup: 30,
});

TC.Pipeline = class {
  constructor(width, height, settings = {}) {
    this.s = { ...TC.DEFAULTS, ...settings };
    this.width = width; this.height = height;
    this.fg = new TC.ForegroundMask({ varThreshold: this.s.varThreshold });
    this.tracker = new TC.CentroidTracker({ maxDisappeared: this.s.maxDisappeared, maxDistance: this.s.maxDistance,
                                            width, height });
    this.lastPos = new Map();
    this.counted = new Set();
    this.counts = { in: 0, out: 0 };
    this.events = [];
    this.frame = 0;
  }

  linePos() { return Math.round((this.s.vertical ? this.width : this.height) * this.s.line); }

  /** Change line position / orientation / direction mid-run without false counts. */
  setLine({ line, vertical, swap }) {
    if (line !== undefined) this.s.line = line;
    if (vertical !== undefined) this.s.vertical = vertical;
    if (swap !== undefined) this.s.swap = swap;
    this.lastPos.clear();
  }

  /** canvas: frame already drawn at width x height. t: seconds. */
  process(canvas, t) {
    this.frame++;
    const src = cv.imread(canvas);
    const mask = this.fg.apply(src);
    src.delete();
    const { boxes, centroids } = TC.contours.find(mask, this.s.minArea);

    if (this.frame <= this.s.warmup) {
      this.tracker.update([]);
      return { boxes: [], objects: new Map(), events: [], mask, warming: true };
    }

    const objects = this.tracker.update(centroids);
    const lp = this.linePos();
    const band = Math.max(2, Math.round((this.s.vertical ? this.width : this.height) * 0.02));
    const events = [];
    for (const [id, [cx, cy]] of objects) {
      const pos = this.s.vertical ? cx : cy;
      // Which side of the line is this person on? (null = inside the dead band)
      const side = pos < lp - band ? 'before' : pos > lp + band ? 'after' : null;
      const prev = this.lastPos.get(id); // last known side
      if (side && prev && side !== prev) {
        let dir = side === 'after' ? 'out' : 'in'; // moved down/right = out, up/left = in
        if (this.s.swap) dir = dir === 'in' ? 'out' : 'in';
        this.counted.add(id);
        this.counts[dir]++;
        const ev = { frame: this.frame, seconds: +t.toFixed(2), id, dir };
        this.events.push(ev); events.push(ev);
      }
      if (side) this.lastPos.set(id, side);
    }
    for (const id of [...this.lastPos.keys()]) if (!objects.has(id)) this.lastPos.delete(id);
    return { boxes, objects, events, mask, warming: false };
  }

  delete() { this.fg.delete(); }
};

/* Drawing helpers for the annotated view */
TC.draw = {
  line(ctx, p, w, h, vertical) {
    ctx.strokeStyle = '#f5c518'; ctx.lineWidth = 2;
    ctx.beginPath();
    if (vertical) { ctx.moveTo(p, 0); ctx.lineTo(p, h); } else { ctx.moveTo(0, p); ctx.lineTo(w, p); }
    ctx.stroke();
  },
  overlay(ctx, pipe, result) {
    const { width: w, height: h } = pipe;
    ctx.lineWidth = 2; ctx.strokeStyle = '#3ddc84';
    for (const [x, y, bw, bh] of result.boxes) ctx.strokeRect(x, y, bw, bh);
    TC.draw.line(ctx, pipe.linePos(), w, h, pipe.s.vertical);
    ctx.font = 'bold 12px system-ui, sans-serif';
    for (const [id, [cx, cy]] of result.objects) {
      ctx.fillStyle = pipe.counted.has(id) ? '#ff4d4d' : '#3fb3ff';
      ctx.beginPath(); ctx.arc(cx, cy, 4, 0, Math.PI * 2); ctx.fill();
      ctx.fillText(`ID ${id}`, cx - 14, cy - 9);
    }
    const inside = Math.max(0, pipe.counts.in - pipe.counts.out);
    ctx.fillStyle = 'rgba(0,0,0,.68)'; ctx.fillRect(6, 6, 132, 68);
    ctx.font = 'bold 15px system-ui, sans-serif'; ctx.fillStyle = '#fff';
    ctx.fillText(`In: ${pipe.counts.in}`, 14, 27);
    ctx.fillText(`Out: ${pipe.counts.out}`, 14, 47);
    ctx.fillStyle = '#f5c518'; ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText(`Inside: ${inside}`, 14, 66);
    if (result.warming) {
      ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(w - 170, 6, 164, 24);
      ctx.fillStyle = '#fff'; ctx.font = '12px system-ui, sans-serif';
      ctx.fillText('Learning background…', w - 160, 22);
    }
  },
};

/* Load OpenCV.js once and resolve when it is ready (works for both build styles). */
TC.cvReady = new Promise((resolve, reject) => {
  window.__onOpenCv = () => {
    try {
      if (window.cv && window.cv.Mat) return resolve();
      if (window.cv && typeof window.cv.then === 'function') return window.cv.then((m) => { window.cv = m; resolve(); });
      window.cv.onRuntimeInitialized = resolve;
    } catch (e) { reject(e); }
  };
  window.__onOpenCvError = () => reject(new Error('opencv.js failed to load'));
});

/* Pick a playable format for the bundled clips. */
TC.clipUrl = (clip) => {
  const v = document.createElement('video');
  return v.canPlayType('video/mp4; codecs="avc1.42E01E"') ? clip.mp4 : clip.webm;
};
