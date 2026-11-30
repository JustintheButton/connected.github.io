#!/usr/bin/env node
// Renders og/card.html to og/relatable.png, the image shown when someone shares a link to the game.
// Needs Google Chrome; set CHROME to its binary if it is not in the usual macOS place.
// Usage:  node og/render.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const chrome = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const out = join(here, "relatable.png");
const profile = mkdtempSync(join(tmpdir(), "relatable-og-"));   // its own profile, so a running Chrome is left alone
try {
  execFileSync(chrome, [
    "--headless=new", "--hide-scrollbars", "--no-first-run", "--user-data-dir=" + profile,
    "--window-size=1200,630", "--force-device-scale-factor=2",   // 2400×1260, sharp on high-density screens
    "--virtual-time-budget=8000", "--screenshot=" + out,
    pathToFileURL(join(here, "card.html")).href,
  ], { stdio: "pipe" });
} finally {
  rmSync(profile, { recursive: true, force: true });
}
console.log("Wrote " + out + " (" + Math.round(statSync(out).size / 1024) + " KB)");
