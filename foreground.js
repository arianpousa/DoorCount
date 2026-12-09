/* Techniques: pixel arithmetic, thresholding and masks (Course Labs 01-02, group A)
 *
 * 1. MOG2 background subtraction models every pixel as a mixture of Gaussians and
 *    marks pixels that do not fit the learned background. Output: 255 = foreground,
 *    127 = shadow (darker, same colour as background), 0 = background.
 * 2. A global threshold at 200 keeps only confident foreground, which removes shadows.
 * 3. Morphological OPEN (erode -> dilate) deletes speckle noise; CLOSE (dilate -> erode)
 *    fills holes inside a person; a final DILATE joins a body that split in two.
 * The result is a clean binary mask with one white blob per moving person.
 */
'use strict';
window.TC = window.TC || {};

TC.ForegroundMask = class {
  constructor({ varThreshold = 50, history = 500, kernelSize = 5 } = {}) {
    this.mog = new cv.BackgroundSubtractorMOG2(history, varThreshold, true);
    this.kernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(kernelSize, kernelSize));
    this.raw = new cv.Mat();   // MOG2 output with shadows (for display)
    this.mask = new cv.Mat();  // cleaned binary mask
    this.anchor = new cv.Point(-1, -1);
  }

  /** src: RGBA cv.Mat of the current frame. Returns the cleaned mask (owned by this object). */
  apply(src) {
    this.mog.apply(src, this.raw);
    cv.threshold(this.raw, this.mask, 200, 255, cv.THRESH_BINARY);
    cv.morphologyEx(this.mask, this.mask, cv.MORPH_OPEN, this.kernel, this.anchor, 1);
    cv.morphologyEx(this.mask, this.mask, cv.MORPH_CLOSE, this.kernel, this.anchor, 2);
    cv.dilate(this.mask, this.mask, this.kernel, this.anchor, 1);
    return this.mask;
  }

  /** Share of the frame marked as foreground: a sudden jump means a lighting change. */
  foregroundRatio() {
    return cv.countNonZero(this.mask) / (this.mask.rows * this.mask.cols);
  }

  delete() {
    this.mog.delete(); this.kernel.delete(); this.raw.delete(); this.mask.delete();
  }
};
