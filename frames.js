/* Technique: reading and processing video frame by frame (Course Lab 04, group B)
 *
 * Uploaded / recorded clips are stepped through by SEEKING to t = 0, 1/fps, 2/fps ...
 * so every frame is processed no matter how slow the device is (a phone gives the
 * same count as a laptop). The live camera is processed in real time instead.
 */
'use strict';
window.TC = window.TC || {};

TC.frames = (() => {
  function seek(video, t) {
    return new Promise((resolve) => {
      const done = () => { video.removeEventListener('seeked', done); resolve(); };
      video.addEventListener('seeked', done);
      video.currentTime = t;
    });
  }

  function once(el, ev) {
    return new Promise((res, rej) => {
      el.addEventListener(ev, res, { once: true });
      el.addEventListener('error', () => rej(new Error('Video could not be loaded')), { once: true });
    });
  }

  /** Load a URL or File into the <video> element and wait for its metadata. */
  async function load(video, srcOrFile) {
    video.srcObject = null;
    video.src = typeof srcOrFile === 'string' ? srcOrFile : URL.createObjectURL(srcOrFile);
    video.muted = true;
    await once(video, 'loadedmetadata');
    // iOS needs a decoded frame before seeking works reliably
    if (video.readyState < 2) await once(video, 'loadeddata').catch(() => {});
    return { width: video.videoWidth, height: video.videoHeight, duration: video.duration };
  }

  /**
   * Step through a clip frame by frame.
   * onFrame(index, seconds) is called after each frame is drawn into `canvas`.
   */
  async function stepClip(video, canvas, fps, onFrame, shouldStop, onProgress) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    video.pause();
    const n = Math.floor(video.duration * fps);
    for (let i = 0; i < n && !shouldStop(); i++) {
      const t = i / fps;
      await seek(video, Math.min(t + 0.5 / fps, video.duration)); // aim mid-frame
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      await onFrame(i + 1, t);
      if (onProgress) onProgress((i + 1) / n);
    }
  }

  async function openCamera(video, facing = 'environment') {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    video.removeAttribute('src');
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    return stream;
  }

  /** Process the live camera in real time until shouldStop() is true. */
  async function liveCamera(video, canvas, onFrame, shouldStop) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const t0 = performance.now();
    let i = 0;
    while (!shouldStop()) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      await onFrame(++i, (performance.now() - t0) / 1000);
      await new Promise((r) => requestAnimationFrame(r));
    }
  }

  function stopStream(stream) { if (stream) stream.getTracks().forEach((t) => t.stop()); }

  return { load, seek, stepClip, openCamera, liveCamera, stopStream };
})();
