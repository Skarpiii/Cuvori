// Check of 28 December 2026 (authtest.js line by line): a page test that breaks off, or whose page throws an error, never passes.
// Y1 the full run's judge (tests/run-all.sh, page()): an EXCEPTION line or an ERRORS: line fails a page test also with exit code 0, only
//    at the start of a line (before: both were let through).
// Y2 the page tests themselves: given a page on which they can't go on, or one that throws an error, they end with an exit code that
//    says so (before: authtest.js, realtest.js and jobstest.js stopped half-way with exit code 0; with an invisible invite button, so
//    that nobody could become a freelancer, the full run said that all page tests had passed).
// Y3 authtest.js does not depend on how fast the machine is: the profile form that opens by itself after an invite may come at once or
//    late (before: on a busy machine it covered the Sign out button, and the last 6 checks never ran: 2 of 105 full runs, unnoticed).
// Run: node tests/attack-check-dec28.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, spawn } from "node:child_process";
const H = await import("./fn-harness.mjs");
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${e && e.stack ? e.stack.split("\n").slice(0, 2).join(" ") : e}`); } };
const runAll = fs.readFileSync(path.join(root, "tests/run-all.sh"), "utf8");
const at = runAll.indexOf("page() {"), end = runAll.indexOf("fi; }", at), pageDef = at >= 0 && end > at ? runAll.slice(at, end + 5) : null;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cuvori-dec28-"));
const fake = (name, lines, exit = 0) => { const f = path.join(tmp, name); fs.writeFileSync(f, `console.log(${JSON.stringify(lines.join("\n"))}); process.exit(${exit});`); return f; };
// how the full run judges a page test: 0 passed, 1 failed (null: page() not found)
const judge = (file) => { if (!pageDef) return null; const p = spawnSync("bash", ["-c", `set -o pipefail\nr=0\n${pageDef}\npage ${JSON.stringify(file)}\necho "RESULT r=$r"\n`], { encoding: "utf8", env: { ...process.env, TMPDIR: tmp } }), m = /RESULT r=(\d)/.exec(p.stdout || ""); return m ? Number(m[1]) : null; };
const say = (r) => (r === 1 ? "failed" : r === 0 ? "passed" : "not judged");
// ---------- Y1 ----------
for (const [what, lines, want] of [
  ["stops half-way and writes EXCEPTION", ["PASS the page opens", "EXCEPTION page.click: Timeout 30000ms exceeded.", "no page errors"], 1],
  ["passes every check while the page throws an error", ["PASS the page opens", "PASS the form is sent", "ERRORS:", "Cannot read properties of null (reading 'click')"], 1],
  ["mentions EXCEPTION and ERRORS: inside its PASS lines", ["PASS an EXCEPTION to the rule is explained", "PASS the admin reads ERRORS: 0", "no page errors"], 0],
]) await guard("Y1", async () => { const r = judge(fake(`y1-${want}-${lines.length}.js`, lines)); vuln(r !== want, `Y1 a page test that ${what}, exit code 0 -> ${say(r)} (must: ${say(want)})`); });
// ---------- Y2, Y3 ----------
// a copy of the site with one thing changed on the page (everything else is linked), its scripts allowed again (tools/csp.py)
function copy(name, edits) {
  const d = path.join(tmp, name); fs.mkdirSync(d); for (const f of fs.readdirSync(root)) if (!["index.html", ".git", "shots"].includes(f)) fs.symlinkSync(path.join(root, f), path.join(d, f));
  let t = fs.readFileSync(path.join(root, "index.html"), "utf8"); for (const [a, b] of edits) { if (t.split(a).length !== 2) throw new Error(`not found once on the page: ${a.slice(0, 60)}`); t = t.replace(a, () => b); }
  fs.writeFileSync(path.join(d, "index.html"), t); const c = spawnSync("python3", [path.join(root, "tools/csp.py"), path.join(d, "index.html")], { encoding: "utf8" }); if (c.status) throw new Error("csp.py: " + c.stderr); return d;
}
const run = (test, dir) => new Promise((done) => { const cwd = fs.mkdtempSync(path.join(tmp, "run-")), p = spawn(process.execPath, [path.join(root, test)], { cwd, env: { ...process.env, TARGET: dir } }); let o = ""; p.stdout.on("data", x => { o += x; }); p.stderr.on("data", x => { o += x; }); const t = setTimeout(() => p.kill("SIGKILL"), 280e3); p.on("close", code => { clearTimeout(t); done({ code, pass: (o.match(/^PASS/gm) || []).length, fail: (o.match(/^FAIL/gm) || []).length, o }); }); });
const HIDDEN = [['id="inviteBtn" style="width:100%"', 'id="inviteBtn" style="display:none"']], NO_POST = [['id="publishJob"', 'id="publishJob" hidden style="display:none"']], THROWS = [["  initAuth();\n", "  initAuth();\n  setTimeout(()=>{ throw new Error(\"on purpose\"); },300);\n"]];
const cases = [["authtest.js", "the invite button is invisible", HIDDEN], ["realtest.js", "the invite button is invisible", HIDDEN], ["jobstest.js", "the button to publish a job is invisible", NO_POST], ["authtest.js", "the page throws an error", THROWS], ["galtest.js", "the page throws an error", THROWS], ["jobstest.js", "the page throws an error", THROWS]];
const y3 = [["at once", 0], ["after 3 seconds", 3000]];
const todo = [...cases.map(([test, what, e], i) => () => guard("Y2", async () => { const r = await run(test, copy(`y2-${i}`, e)); vuln(r.code === 0 || r.code === null, `Y2 ${test}, ${what} -> ${r.pass} checks passed, ${r.fail} failed, exit code ${r.code} (must: not 0)`); })),
  ...y3.map(([when, ms], i) => () => guard("Y3", async () => { const r = await run("authtest.js", copy(`y3-${i}`, [['if(r==="ok") setTimeout(goSetupProfile, 900);', `if(r==="ok") setTimeout(goSetupProfile, ${ms});`]])); vuln(r.code !== 0 || r.fail || !/PASS duplicate email message/.test(r.o), `Y3 authtest.js, the profile form opens ${when} after the invite -> ${r.pass} checks passed, ${r.fail} failed, exit code ${r.code}, ${/PASS duplicate email message/.test(r.o) ? "to the last check" : "BROKEN OFF"} (must: all, 0)`); }))];
await Promise.all([0, 1].map(async () => { for (let f; (f = todo.shift());) await f(); }));
// realtest.js takes ten minutes: that an error in the page fails it is read, not run
await guard("Y2", async () => { const l = ["authtest.js", "realtest.js", "jobstest.js", "galtest.js"].filter(f => !/process\.exit\(errs\.length\|\|log\.some\(l=>!l\.startsWith\('PASS'\)\)\?1:0\)/.test(fs.readFileSync(path.join(root, f), "utf8"))); vuln(l.length, `Y2 the older page tests end with an exit code that counts what went wrong -> ${l.length ? "NOT in " + l.join(", ") : "all four"}`); });
fs.rmSync(tmp, { recursive: true, force: true });

console.log(out.sort().join("\n"));
const badN = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${badN} vulnerable, ${out.filter(l => l.startsWith("safe")).length} safe`);
process.exit(badN ? 1 : 0);
