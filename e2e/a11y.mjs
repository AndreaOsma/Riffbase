/**
 * Accessibility gate: axe-core (WCAG 2.0/2.1/2.2 A + AA) on the main screens, in day and
 * night themes, plus a 320px reflow check (WCAG 1.4.10). Exits 1 on any violation.
 *
 * Runs against a *fresh* Riffbase (empty DB): it creates the first admin and seeds a few
 * songs + a legacy TAB so lists and the score view have content.
 *
 *   BASE_URL=http://127.0.0.1:8080 node e2e/a11y.mjs
 *   BROWSER_CHANNEL=msedge …   # use an installed browser instead of Playwright's
 *
 * In CI it runs inside the official Playwright image (see .gitea/workflows/deploy-riffbase.yml).
 */

import { AxeBuilder } from "@axe-core/playwright";
import { chromium } from "playwright";

const BASE = (process.env.BASE_URL || "http://127.0.0.1:8080").replace(/\/$/, "");
const EMAIL = "a11y@example.com";
// Throwaway account on a throwaway database (CI container with a tmpfs /data).
const PASSWORD = "a11y-check-only";
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

const PAGES = [
  ["home", "/"],
  ["songs", "/?view=songs"],
  ["song", "/?view=song&song=1"],
  ["score", "/?song=1"],
  ["score-classic", "/?song=1&legacyTab=1"],
  ["setlists", "/?view=setlists"],
  ["calendar", "/?view=calendar"],
  ["tasks", "/?view=tasks"],
  ["albums", "/?view=albums"],
  ["members", "/?view=members"],
  ["socials", "/?view=socials"],
  ["videoclips", "/?view=videoclips"],
  ["organization", "/?view=organization"],
  ["settings", "/?view=settings"],
];

async function seed(request) {
  let res = await request.post(`${BASE}/api/auth/setup`, {
    data: { email: EMAIL, name: "A11y", password: PASSWORD, mode: "band" },
  });
  if (res.status() !== 201) {
    res = await request.post(`${BASE}/api/auth/login`, { data: { email: EMAIL, password: PASSWORD } });
    if (!res.ok()) throw new Error(`login failed: ${res.status()} ${await res.text()}`);
  }
  const songs = await (await request.get(`${BASE}/api/songs`)).json();
  if (songs.length) return;
  const lyrics = JSON.stringify([{ name: "Verso", text: "la la la" }]);
  for (const [title, key, bpm] of [["Canción del Mar", "Am", 96], ["Noche Eléctrica", "E", 128], ["Balada", "D", 72]]) {
    const { id } = await (await request.post(`${BASE}/api/songs`, { data: { title } })).json();
    await request.patch(`${BASE}/api/songs/${id}`, { data: { key_center: key, bpm, duration_seconds: 215, lyrics } });
  }
  // A legacy canvas TAB on song 1 → the score view migrates it into the alphaTab editor.
  const [arr] = await (await request.get(`${BASE}/api/songs/1/arrangements`)).json();
  const [track] = await (await request.get(`${BASE}/api/arrangements/${arr.id}/tracks`)).json();
  const n6 = (o) => Array.from({ length: 6 }, (_, i) => (i in o ? o[i] : null));
  const tab = {
    format: "tab-canvas-v1",
    activeTrack: 0,
    tracks: [{ id: "t1", name: "Guitar", instrument: "guitar", measures: [
      { beats: [{ dur: "q", rest: false, notes: n6({ 5: 0 }) }, { dur: "q", rest: false, notes: n6({ 5: 3 }) }, { dur: "h", rest: true, notes: n6({}) }] },
    ] }],
  };
  await request.put(`${BASE}/api/arrangement-tracks/${track.id}/tab`, {
    data: { tab_text: JSON.stringify(tab), tab_instrument: "guitar", revision: 0 },
  });
}

async function settle(page, name) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForSelector("#main-content h1, #main-content .panel", { timeout: 15000 }).catch(() => {});
  if (name.startsWith("score")) {
    await page.waitForSelector("#score-doc-container .at-surface svg, .tab-measure-canvas, #tab-canvas-view", { timeout: 20000 }).catch(() => {});
  }
  await page.waitForTimeout(800);
}

const browser = await chromium.launch(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {});
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await seed(context.request);
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (err) => pageErrors.push(String(err).slice(0, 200)));

let failures = 0;
for (const theme of ["day", "night"]) {
  await page.goto(BASE + "/");
  await page.evaluate((t) => localStorage.setItem("studio-appearance", t), theme);
  for (const [name, path] of PAGES) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(BASE + path);
    await settle(page, name);
    const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    const nodes = violations.reduce((n, v) => n + v.nodes.length, 0);
    console.log(`${theme.padEnd(5)} ${name.padEnd(14)} ${nodes ? `✗ ${nodes} issue(s)` : "✓"}`);
    for (const v of violations) {
      for (const node of v.nodes.slice(0, 5)) {
        console.log(`      [${v.impact}] ${v.id}: ${node.target.join(" ")} — ${(node.failureSummary || "").split("\n").slice(1, 2).join(" ").trim()}`);
      }
    }
    failures += nodes;

    if (theme === "day") {
      await page.setViewportSize({ width: 320, height: 700 });
      await page.waitForTimeout(400);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 2) {
        console.log(`      [reflow] ${name}: ${overflow}px horizontal scroll at 320px (WCAG 1.4.10)`);
        failures += 1;
      }
    }
  }
}

await browser.close();
if (pageErrors.length) console.log(`page errors (not failing the gate):\n  ${[...new Set(pageErrors)].join("\n  ")}`);
console.log(failures ? `\nAccessibility gate FAILED: ${failures} issue(s).` : "\nAccessibility gate passed.");
process.exit(failures ? 1 : 0);
