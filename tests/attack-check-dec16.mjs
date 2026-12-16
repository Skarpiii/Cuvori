// Checks of 16 December 2026: update 77 before it was uploaded. Three rules of the full test run (tests/run-all.sh, page())
// that update 77 kept as they were, and that no check noticed when one was broken on purpose (14 breaks, 3 unnoticed):
// C1 a CRASH line fails a page test even when it ends with exit code 0 (pricing-page.js writes "CRASH ..." and goes on)
// C2 FAIL and CRASH count only at the start of a line: a PASS line that mentions a failed payment is still a pass
// C3 PASS counts only at the start of a line: "PASS" inside a sentence is no pass
// Run: node tests/attack-check-dec16.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const H = await import("./fn-harness.mjs");
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${e && e.stack ? e.stack.split("\n").slice(0, 2).join(" ") : e}`); } };

const runAll = fs.readFileSync(path.join(root, "tests/run-all.sh"), "utf8");
const at = runAll.indexOf("page() {"), end = runAll.indexOf("fi; }", at);
const pageDef = at >= 0 && end > at ? runAll.slice(at, end + 5) : null;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cuvori-dec16-"));
const fake = (name, lines, exit = 0) => { const f = path.join(tmp, name); fs.writeFileSync(f, `console.log(${JSON.stringify(lines.join("\n"))}); process.exit(${exit});`); return f; };
// how the full run judges a page test: 0 passed, 1 failed (null: page() not found)
const judge = (file) => {
  if (!pageDef) return null;
  const script = `set -o pipefail\nr=0\n${pageDef}\npage ${JSON.stringify(file)}\necho "RESULT r=$r"\n`;
  const p = spawnSync("bash", ["-c", script], { encoding: "utf8", env: { ...process.env, TMPDIR: tmp } });
  const m = /RESULT r=(\d)/.exec(p.stdout || "");
  return m ? Number(m[1]) : null;
};

await guard("C1", async () => {
  // as pricing-page.js does: its steps pass, one crashes and is written down as "CRASH ...", and the test ends normally
  const r = judge(fake("crash-line.js", ["PASS the page opens", "PASS the prices show", "CRASH TypeError: Cannot read properties of null (reading 'click')", "no page errors"]));
  vuln(r !== 1, `C1 a page test with a CRASH line among its PASS lines that ends with exit code 0 -> ${r === 1 ? "failed" : r === 0 ? "passed" : "not judged"} (must: failed)`);
});
await guard("C2", async () => {
  // PASS lines that mention a failed payment or the crash report screen: a pass
  const r = judge(fake("mentions.js", ["PASS a FAILED refund is shown to the client", "PASS the CRASH report screen opens", "PASS the admin reads FAIL: card declined", "no page errors"]));
  vuln(r !== 0, `C2 a page test whose PASS lines mention FAIL and CRASH inside them -> ${r === 0 ? "passed" : r === 1 ? "failed" : "not judged"} (must: passed: only a line that starts with FAIL or CRASH fails it)`);
});
await guard("C3", async () => {
  // "PASS" only inside sentences, no line starting with it: no pass
  const r = judge(fake("no-pass-line.js", ["the PASS button is shown", "step 1 PASSED its checks", "no page errors"]));
  vuln(r !== 1, `C3 a page test with "PASS" only inside its lines, none starting with it -> ${r === 1 ? "failed" : r === 0 ? "passed" : "not judged"} (must: failed)`);
});
fs.rmSync(tmp, { recursive: true, force: true });

console.log(out.join("\n"));
const badN = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${badN} vulnerable, ${out.filter(l => l.startsWith("safe")).length} safe`);
process.exit(badN ? 1 : 0);
