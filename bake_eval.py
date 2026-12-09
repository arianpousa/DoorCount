"""
Run the 20-clip evaluation in a real browser (headless Chrome, the same JS the
site runs) and save the result for the "How it works" page:
  assets/eval/results.json
  assets/eval/<clip>_annotated.jpg and <clip>_mask.png for every clip that failed

Needs: pip install playwright  (and a Chrome/Chromium install)
Run:   python tools/bake_eval.py [path-to-chrome]
"""
import asyncio
import base64
import datetime as dt
import json
import os
import subprocess
import sys
import time

from playwright.async_api import async_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT = os.path.join(ROOT, "assets", "eval")
PORT = 8791
CHROME = sys.argv[1] if len(sys.argv) > 1 else None


def save_data_url(url, path):
    with open(path, "wb") as f:
        f.write(base64.b64decode(url.split(",", 1)[1]))


async def main():
    os.makedirs(OUT, exist_ok=True)
    srv = subprocess.Popen([sys.executable, os.path.join(ROOT, "tools", "serve.py"), str(PORT)],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    try:
        async with async_playwright() as p:
            kw = {"executable_path": CHROME} if CHROME else {}
            browser = await p.chromium.launch(**kw)
            page = await browser.new_page()
            page.on("pageerror", lambda e: print("PAGE ERROR:", e))
            await page.goto(f"http://localhost:{PORT}/how-it-works.html")
            await page.wait_for_selector("#cvStatus.ready", timeout=90000)
            print("format:", await page.evaluate("TC.clipUrl({mp4:'mp4', webm:'webm'})"))
            await page.click("#rerunBtn")
            await page.wait_for_function("window.__evalSummary", timeout=900000)
            s = await page.evaluate("window.__evalSummary")
            await browser.close()
    finally:
        srv.terminate()

    for r in s["results"]:
        snap = r.get("snapshot")
        if snap and not r["exact"]:
            save_data_url(snap["annotated"], os.path.join(OUT, f"{r['id']}_annotated.jpg"))
            save_data_url(snap["mask"], os.path.join(OUT, f"{r['id']}_mask.png"))
        if snap:
            r["snapshot"] = {"frame": snap["frame"], "boxes": snap["boxes"]}
        status = "exact" if r["exact"] else f"missed {r['missed']} extra {r['extra']}"
        print(f"{r['id']:<18} truth {r['truth']['in']}/{r['truth']['out']}  app {r['pred']['in']}/{r['pred']['out']}  {status}")

    with open(os.path.join(OUT, "results.json"), "w") as f:
        json.dump({"generated": dt.date.today().isoformat(), "results": s["results"]}, f, indent=1)
    print(f"\nPeople correct {s['correct']}/{s['people']} ({100*s['countAccuracy']:.1f}%), "
          f"exact clips {s['exactClips']}/{s['clips']}, MAE {s['mae']:.2f}, extra {s['extra']}")


asyncio.run(main())
