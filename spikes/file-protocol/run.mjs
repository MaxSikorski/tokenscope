// Runs test.html from file:// in Playwright's headless Chromium over the DevTools protocol and prints the results.
// Spike for docs/SPEC.md §10 risk 2. Usage: node run.mjs [page.html]
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const page = resolve(process.argv[2] || new URL("test.html", import.meta.url).pathname);
// Uses Playwright's Chromium (headless shell first, then Chrome for Testing); BROWSER_BIN overrides.
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
const pw = join(homedir(), "Library/Caches/ms-playwright");
const newest = prefix => { try { return readdirSync(pw).filter(d => d.startsWith(prefix + "-")).sort().reverse().map(d => join(pw, d)); } catch { return []; } };
const bins = [
  process.env.BROWSER_BIN,
  ...newest("chromium_headless_shell").flatMap(d => [join(d, "chrome-headless-shell-mac-arm64/chrome-headless-shell"), join(d, "chrome-mac-arm64/headless_shell"), join(d, "chrome-headless-shell-mac-x64/chrome-headless-shell")]),
  ...newest("chromium").flatMap(d => [join(d, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"), join(d, "chrome-mac/Chromium.app/Contents/MacOS/Chromium")]),
].filter(Boolean);
const bin = bins.find(existsSync);
if (!bin) { console.error("No Playwright Chromium found (run: npx playwright install chromium) and no BROWSER_BIN set."); process.exit(2); }
if (!existsSync(new URL("gen/hf-src.js", import.meta.url))) { console.error("gen/ is missing; build it with make_gen.py first."); process.exit(2); }
const profile = mkdtempSync(join(tmpdir(), "ts-spike-"));
const port = 9300 + Math.floor(Math.random() * 500);
const proc = spawn(bin, ["--headless", "--no-first-run",`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let targets;
for (let i = 0; i < 50 && !targets; i++) { await sleep(200); try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); } catch {} }
if (!targets) { console.error("The browser did not start its DevTools port."); proc.kill(); process.exit(3); }
const ws = new WebSocket(targets.find(t => t.type === "page").webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener("open", r));
let id = 0; const pending = new Map();
ws.addEventListener("message", e => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async expr => (await send("Runtime.evaluate", { expression: expr, returnByValue: true })).result.value;
await send("Page.navigate", { url: "file://" + page });
let title = "";
for (let i = 0; i < 300 && title !== "DONE"; i++) { await sleep(500); title = await evalJs("document.title"); }
console.log(await evalJs("document.getElementById('out').textContent"));
ws.close(); proc.kill(); await sleep(300); rmSync(profile, { recursive: true, force: true });
