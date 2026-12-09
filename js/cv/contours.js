/* Technique: contours, counting and shape measurement (Course Lab 05, group B)
 *
 * cv.findContours traces the outline of every white blob in the mask. Each outline
 * is measured with cv.contourArea; blobs smaller than `minArea` (noise, a hand, a
 * pet) are rejected. Survivors become a bounding box (cv.boundingRect) and a
 * centroid, which is what the tracker follows.
 */
'use strict';
window.TC = window.TC || {};

TC.contours = {
  /** mask: binary cv.Mat. Returns { boxes: [[x,y,w,h]], centroids: [[cx,cy]], areas: [] } */
  find(mask, minArea) {
    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();
    const work = mask.clone(); // findContours may modify its input in older builds
    cv.findContours(work, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

    const boxes = [], centroids = [], areas = [];
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      const area = cv.contourArea(c);
      if (area >= minArea) {
        const r = cv.boundingRect(c);
        boxes.push([r.x, r.y, r.width, r.height]);
        centroids.push([r.x + Math.floor(r.width / 2), r.y + Math.floor(r.height / 2)]);
        areas.push(area);
      }
      c.delete();
    }
    contours.delete(); hierarchy.delete(); work.delete();
    return { boxes, centroids, areas };
  },
};
