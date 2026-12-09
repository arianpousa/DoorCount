"""
Generate the invented test set for the Foot Traffic Counter.

20 short clips of a doorway seen from above. Each "person" is drawn as a body
ellipse + head and walks straight up (IN = toward the store) or down (OUT).
Because the clips are generated, the right answer for every clip is known
exactly: a person counts once if their path crosses the line at mid-height.

Difficulty levels deliberately include conditions that break simple
background subtraction, so the evaluation shows real failure cases:
  - side-by-side walkers (blobs merge)
  - sudden lighting change
  - clothing close to the floor colour (low contrast)
  - heavy sensor noise
  - cast shadows

Output: testset/clips/*.mp4 and *.webm, testset/manifest.json
Run:    python tools/make_testset.py
"""
import json
import os
import subprocess

import cv2
import numpy as np

W, H, FPS = 640, 360, 30
LINE_Y = H // 2
ROOT = os.path.join(os.path.dirname(__file__), "..", "testset")
CLIPS = os.path.join(ROOT, "clips")
os.makedirs(CLIPS, exist_ok=True)


def make_background(rng, base=125):
    """Floor tiles + smooth texture, fixed for the whole clip."""
    bg = np.full((H, W, 3), base, np.float32)
    grad = np.linspace(-12, 12, W)[None, :, None]
    bg += grad
    tex = rng.normal(0, 10, (H // 8, W // 8)).astype(np.float32)
    tex = cv2.resize(tex, (W, H), interpolation=cv2.INTER_CUBIC)
    bg += tex[:, :, None]
    for x in range(0, W, 80):
        cv2.line(bg, (x, 0), (x, H), (base - 25,) * 3, 1)
    for y in range(0, H, 80):
        cv2.line(bg, (0, y), (W, y), (base - 25,) * 3, 1)
    # door frame strips on the sides
    bg[:, :30] -= 40
    bg[:, -30:] -= 40
    return bg


def person(x, start, speed, direction, color, size=1.0, shadow=False):
    return dict(x=x, start=start, speed=speed, dir=direction, color=color, size=size, shadow=shadow)


def y_at(p, f):
    """Centre y of person p at frame f (None if not yet started)."""
    t = f - p["start"]
    if t < 0:
        return None
    if p["dir"] == "in":     # walks up
        return H + 50 - t * p["speed"]
    return -50 + t * p["speed"]  # out: walks down


def draw_person(img, p, f):
    y = y_at(p, f)
    if y is None or y < -70 or y > H + 70:
        return
    s = p["size"]
    x = p["x"]
    if p["shadow"]:
        cv2.ellipse(img, (int(x + 22 * s), int(y + 10 * s)), (int(20 * s), int(32 * s)), 0, 0, 360,
                    tuple(float(v) for v in np.array(img[0, 0]) * 0 + 70), -1)
    cv2.ellipse(img, (int(x), int(y)), (int(18 * s), int(30 * s)), 0, 0, 360, p["color"], -1)
    head_y = y - 34 * s if p["dir"] == "in" else y + 34 * s
    cv2.circle(img, (int(x), int(head_y)), int(11 * s), tuple(c * 0.8 for c in p["color"]), -1)


def truth_counts(people, n_frames):
    cin = cout = 0
    for p in people:
        ys = [y_at(p, f) for f in range(n_frames)]
        ys = [y for y in ys if y is not None]
        if not ys:
            continue
        if p["dir"] == "in" and ys[0] > LINE_Y >= ys[-1]:
            cin += 1
        if p["dir"] == "out" and ys[0] < LINE_Y <= ys[-1]:
            cout += 1
    return cin, cout


def render(clip):
    rng = np.random.default_rng(clip["seed"])
    bg = make_background(rng, clip.get("floor", 125))
    raw = os.path.join("/tmp", clip["id"] + ".avi")
    vw = cv2.VideoWriter(raw, cv2.VideoWriter_fourcc(*"MJPG"), FPS, (W, H))
    for f in range(clip["frames"]):
        img = bg.copy()
        light = clip.get("light")
        if light and f >= light["frame"]:
            k = min(1.0, (f - light["frame"]) / light.get("ramp", 4))
            img *= 1 + (light["gain"] - 1) * k
        for p in clip["people"]:
            draw_person(img, p, f)
        if clip.get("noise", 2) > 0:
            img += rng.normal(0, clip.get("noise", 2), img.shape).astype(np.float32)
        vw.write(np.clip(img, 0, 255).astype(np.uint8))
    vw.release()
    base = os.path.join(CLIPS, clip["id"])
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", raw, "-c:v", "libx264", "-preset", "veryfast",
                    "-crf", "28", "-maxrate", "800k", "-bufsize", "1600k", "-pix_fmt", "yuv420p", "-movflags", "+faststart", base + ".mp4"], check=True)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", raw, "-c:v", "libvpx-vp9", "-b:v", "600k",
                    "-deadline", "realtime", "-cpu-used", "8", base + ".webm"], check=True)
    os.remove(raw)


# ----------------------------------------------------------------------
# Clip definitions
# ----------------------------------------------------------------------
DARK = [(60, 50, 140), (40, 90, 40), (150, 60, 40), (30, 30, 30), (90, 40, 110), (20, 70, 160)]
LIGHT = [(230, 230, 230), (210, 220, 240), (220, 200, 160)]


def rnd_people(rng, n, start0=40, gap=(25, 45), speeds=(3, 5), xs=(90, 550), colors=DARK):
    out, t = [], start0
    for i in range(n):
        out.append(person(int(rng.integers(*xs)), t, float(rng.uniform(*speeds)),
                          "in" if rng.random() < 0.5 else "out",
                          colors[int(rng.integers(len(colors)))]))
        t += int(rng.integers(*gap))
    return out


def build():
    clips = []
    rng = np.random.default_rng(7)

    # Easy: 1-4 people, well separated, good contrast
    for i in range(6):
        n = [1, 2, 2, 3, 3, 4][i]
        clips.append(dict(id=f"easy_{i+1:02d}", difficulty="easy", seed=100 + i, frames=60 + n * 45 + 140,
                          people=rnd_people(rng, n, gap=(40, 60)),
                          note="Well-separated walkers, good contrast."))

    # Medium: more people, overlapping in time, both directions at once
    for i in range(6):
        n = [5, 5, 6, 6, 7, 8][i]
        clips.append(dict(id=f"medium_{i+1:02d}", difficulty="medium", seed=200 + i, frames=60 + n * 25 + 160,
                          people=rnd_people(rng, n, gap=(12, 30), speeds=(2.5, 6)),
                          note="Several people at once, mixed directions and speeds."))

    # Hard: designed stress conditions
    def pair(x, start, d, speed=3.5, sep=40):
        return [person(x, start, speed, d, DARK[0]), person(x + sep, start, speed, d, DARK[3])]

    clips.append(dict(id="hard_merge_01", difficulty="hard", seed=301, frames=260,
                      people=pair(250, 40, "in") + [person(500, 80, 4, "out", DARK[2])],
                      highlight=95, note="Two people walk in shoulder to shoulder."))
    clips.append(dict(id="hard_merge_02", difficulty="hard", seed=302, frames=300,
                      people=pair(150, 40, "out") + pair(400, 110, "in"),
                      highlight=80, note="Two side-by-side pairs, one each direction."))
    clips.append(dict(id="hard_light_01", difficulty="hard", seed=303, frames=280,
                      people=[person(200, 40, 4, "in", DARK[1]), person(450, 120, 4, "out", DARK[4])],
                      light=dict(frame=105, gain=1.45, ramp=3),
                      highlight=110, note="Lights switch on mid-clip (brightness +45%)."))
    clips.append(dict(id="hard_light_02", difficulty="hard", seed=304, frames=280,
                      people=[person(320, 50, 3.5, "out", DARK[5]), person(150, 130, 3.5, "in", DARK[0])],
                      light=dict(frame=150, gain=0.6, ramp=3),
                      highlight=155, note="Cloud / lights dimmed mid-clip (brightness -40%)."))
    clips.append(dict(id="hard_contrast_01", difficulty="hard", seed=305, frames=260, floor=125,
                      people=[person(220, 40, 4, "in", (128, 126, 124)), person(430, 90, 4, "out", DARK[3])],
                      highlight=90, note="One person's clothes almost match the floor."))
    clips.append(dict(id="hard_noise_01", difficulty="hard", seed=306, frames=260, noise=14,
                      people=[person(200, 40, 4, "out", DARK[0]), person(420, 90, 4, "in", DARK[1]),
                              person(320, 140, 4, "out", DARK[2])],
                      highlight=100, note="Heavy sensor noise (low-light phone camera)."))
    clips.append(dict(id="hard_shadow_01", difficulty="hard", seed=307, frames=260,
                      people=[person(200, 40, 4, "in", DARK[4], shadow=True),
                              person(430, 100, 4, "out", DARK[5], shadow=True)],
                      highlight=90, note="Low sun casts a shadow beside each walker."))
    clips.append(dict(id="hard_light_bg_01", difficulty="hard", seed=308, frames=260, floor=200,
                      people=[person(220, 40, 4, "in", LIGHT[0]), person(420, 100, 4, "out", DARK[3])],
                      highlight=90, note="White shirt on a bright floor."))

    # Frame shown in the "How it works" failure figures for random clips
    # (chosen after inspecting the run: the moment two walkers meet on the line).
    HIGHLIGHT = {"medium_02": 133, "medium_04": 190, "medium_05": 205}
    for c in clips:
        c.setdefault("highlight", HIGHLIGHT.get(c["id"]))

    manifest = []
    for c in clips:
        render(c)
        cin, cout = truth_counts(c["people"], c["frames"])
        manifest.append(dict(id=c["id"], difficulty=c["difficulty"], frames=c["frames"], fps=FPS,
                             truth={"in": cin, "out": cout}, highlight=c.get("highlight"),
                             note=c["note"], mp4=f"testset/clips/{c['id']}.mp4",
                             webm=f"testset/clips/{c['id']}.webm"))
        print(f"{c['id']:<18} in={cin} out={cout} frames={c['frames']}")

    with open(os.path.join(ROOT, "manifest.json"), "w") as f:
        json.dump(dict(description="Invented doorway clips with exact ground truth. IN = walking up, OUT = walking down, "
                                   "line at mid-height. Generated by tools/make_testset.py.",
                       line=0.5, vertical=False, clips=manifest), f, indent=2)
    print(f"{len(manifest)} clips written")


if __name__ == "__main__":
    build()
