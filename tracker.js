/* Technique: object tracking (Course Lab 16, group B)
 *
 * Centroid tracker. Each frame, every known person is matched to the nearest new
 * centroid (greedy, closest pairs first) as long as it moved less than
 * `maxDistance` pixels. Unmatched detections get a new ID; a person missing for
 * more than `maxDisappeared` frames is dropped. Persistent IDs are what let the
 * app count each person once, with a direction.
 *
 * Exit rule: a person who vanishes while their centroid is within `edgeMargin`
 * of the frame border has walked out of view, so their ID is dropped at once.
 * Without this, the next person entering at the same spot inherited the old
 * (already counted) ID and was never counted. This was found during evaluation.
 */
'use strict';
window.TC = window.TC || {};

TC.CentroidTracker = class {
  constructor({ maxDisappeared = 15, maxDistance = 80, width = 0, height = 0, edgeMargin = 0.12 } = {}) {
    this.nextId = 0;
    this.objects = new Map();     // id -> [x, y]
    this.disappeared = new Map(); // id -> frames missing
    this.maxDisappeared = maxDisappeared;
    this.maxDistance = maxDistance;
    this.width = width; this.height = height; this.edgeMargin = edgeMargin;
  }

  register(c) { this.objects.set(this.nextId, c); this.disappeared.set(this.nextId, 0); this.nextId++; }
  deregister(id) { this.objects.delete(id); this.disappeared.delete(id); }
  nearEdge([x, y]) {
    if (!this.width || !this.height) return false;
    const mx = this.width * this.edgeMargin, my = this.height * this.edgeMargin;
    return x < mx || y < my || x > this.width - mx || y > this.height - my;
  }
  age(id) {
    if (this.nearEdge(this.objects.get(id))) { this.deregister(id); return; }
    const d = this.disappeared.get(id) + 1;
    this.disappeared.set(id, d);
    if (d > this.maxDisappeared) this.deregister(id);
  }

  update(centroids) {
    if (centroids.length === 0) {
      for (const id of [...this.disappeared.keys()]) this.age(id);
      return this.objects;
    }
    if (this.objects.size === 0) {
      centroids.forEach((c) => this.register(c));
      return this.objects;
    }
    const ids = [...this.objects.keys()];
    const old = ids.map((id) => this.objects.get(id));
    const D = old.map((o) => centroids.map((c) => Math.hypot(o[0] - c[0], o[1] - c[1])));

    const rowMin = D.map((r) => Math.min(...r));
    const rows = rowMin.map((_, i) => i).sort((a, b) => rowMin[a] - rowMin[b]);
    const usedR = new Set(), usedC = new Set();
    for (const r of rows) {
      const c = D[r].indexOf(rowMin[r]);
      if (usedR.has(r) || usedC.has(c) || D[r][c] > this.maxDistance) continue;
      this.objects.set(ids[r], centroids[c]);
      this.disappeared.set(ids[r], 0);
      usedR.add(r); usedC.add(c);
    }
    ids.forEach((id, r) => { if (!usedR.has(r)) this.age(id); });
    centroids.forEach((c, j) => { if (!usedC.has(j)) this.register(c); });
    return this.objects;
  }
};
