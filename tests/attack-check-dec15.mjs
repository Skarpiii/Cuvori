// Checks of 15 December 2026: update 76 on GitHub, and lines 1-413 of netlify/lib/cuvori.mjs with the full test run. Each
// check below fails on the code that was on GitHub before this update (pricing-v2 d7fce74, merge-ready 440575a):
// D1-D3 a top-up's line written when its paid page is recorded again (its first recording stopped between counting it and
//    writing its line, and the recording is taken over later) is dated with Stripe's time of the payment, like every other
//    line added later (lines 1026, 1142, 1454): dated when it was written, after a later top-up's, a refund came from the
//    earlier top-up first (check of 15 December 2026, problem 1; lines 4185-4191)
// R1-R5 the full test run (tests/run-all.sh, page()): a page test is judged by its exit code, its PASS lines and no FAIL or
//    CRASH line, and never fails by itself: with "set -o pipefail", "echo | grep -q" stopped reading at the first match, and
//    echo, cut off, made the check fail on a busy machine (the merge-ready run of 15 December 2026: "FAILED (exit 0)" with
//    only PASS lines), or let a FAIL near the start of a long output through; and a page test that fails says why: its last
//    lines and a file with its whole output (main's run of 15 December 2026 kept only "}" and "Node.js v22")
// Run: node tests/attack-check-dec15.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, DBQ, hooks, mk, fund, reset, fns, F } = H;
const root = F.replace(/\/netlify\/functions\/$/, "");
const lib = await import(F + "../lib/cuvori.mjs");
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(x => (x && x.message) || String(x)).join(" "));
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${e && e.stack ? e.stack.split("\n").slice(0, 2).join(" ") : e}`); } finally { reset(); V56.on = false; DBQ.paging = false; hooks.db = null; hooks.stripe = null; } };
const fx = await fns();
STRIPE.balance = 50_000_000_000;
const jsonRes = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const fundLines = (c) => DB.order_payments.filter(p => p.order_id === c.id && p.kind === "fund");
const isFundSave = (method, table, body) => method === "POST" && table === "order_payments" && /"kind":"fund"/.test(String(body || ""));
const back = (pi) => STRIPE.refunds.filter(r => r.payment_intent === pi && !(r.metadata && r.metadata.kind === "fee_surplus")).reduce((a, r) => a + r.amount, 0);
const stripeAt = (s) => new Date(s * 1000).toISOString();
const isolate = () => { for (const x of DB.contracts) { if (x.funded_at && Date.parse(x.funded_at) > Date.now() - 31 * 86400e3) x.funded_at = ago(60 * 24 * 60); x.money_error = null; } };

// ---------- D1-D3 a top-up's line written when its recording is taken over: Stripe's time (lines 4185-4191) ----------
// A €100 Order paid; a €20 price increase (A) paid, its first recording stopped between counting it and writing its line (no
// line, no note, no claim of the line); a €30 increase (B) paid and saved; then A's paid page recorded again (Stripe sends
// the notice again, or the client opens A's return page again) after the takeover wait: the takeover writes A's line.
async function takeoverCase({ plan2 = false, noCreated = false } = {}) {
  isolate(); V56.on = plan2; DBQ.paging = true;
  const c = mk({ amount_cents: 10000, ...(plan2 ? { pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14 } : {}) });
  await fund(fx, c); const first = c.stripe_payment_intent;
  if (fundLines(c).length !== 1) throw new Error("the first payment's line is missing");
  await sleep(1100);
  c.amount_cents = 12000; c.price = 120;
  let failA = null, block = true;
  hooks.db = async (method, table, search, body) => (block && isFundSave(method, table, body) && (failA === null ? !String(body).includes(first) : String(body).includes(failA)) ? jsonRes(503, { message: "connection reset" }) : null);
  await fund(fx, c);
  const A = Object.keys(STRIPE.intents).filter(pi => pi !== first && !fundLines(c).some(l => l.provider_ref === pi) && STRIPE.intents[pi].metadata && STRIPE.intents[pi].metadata.contract_id === c.id).pop();
  if (!A) throw new Error("top-up A was not set up");
  const sA = Object.values(STRIPE.sessions).find(s => s.payment_intent === A);
  failA = A; for (const k of DB.money_keys) if (String(k.scope).includes(A)) k.created_at = ago(10);
  await sleep(1100);
  c.amount_cents = 15000; c.price = 150; await fund(fx, c);
  const B = fundLines(c).map(l => l.provider_ref).find(pi => pi !== first && pi !== A);
  if (!B || c.funded_cents !== 15000) throw new Error(`top-up B was not set up: ${c.funded_cents}`);
  await sleep(1100);
  block = false; for (const k of DB.money_keys) if (String(k.scope).includes(A)) k.created_at = ago(10);
  DB.money_keys = DB.money_keys.filter(k => k.scope !== "ledger:" + A); c.money_error = null;   // A's first recording stopped between the count and the line
  const chA = STRIPE.charges[STRIPE.intents[A].latest_charge];
  if (noCreated) delete chA.created;
  const again = await lib.applyPaidSession(sA);
  hooks.db = null;
  const lineA = fundLines(c).find(l => l.provider_ref === A), lineB = fundLines(c).find(l => l.provider_ref === B);
  return { c, first, A, B, chA, again, lineA, lineB };
}
await guard("D1", async () => {
  const x = await takeoverCase();
  const want = stripeAt(x.chA.created);
  await lib.refundToClient(DB.contracts.find(y => y.id === x.c.id), 3000);
  vuln(!x.lineA || x.lineA.created_at !== want || back(x.B) !== 3000 || back(x.A) !== 0,
    `D1 today's prices: a €20 top-up whose first recording stopped before its line, a €30 one paid and saved after it, then the €20 one's paid page recorded again -> ${x.again}; its line ${x.lineA ? "dated " + x.lineA.created_at : "missing"} (Stripe: ${want}; the €30 one's ${x.lineB && x.lineB.created_at}); €30 given back: from the €30 one ${back(x.B)}, from the €20 one ${back(x.A)} (must: Stripe's time; 3000 from the latest payment, 0 from the earlier)`);
});
await guard("D2", async () => {
  const x = await takeoverCase({ plan2: true });
  const want = stripeAt(x.chA.created);
  vuln(!x.lineA || x.lineA.created_at !== want || !x.lineA.entry_key,
    `D2 the new prices: the same, the €20 one's line written when its recording is taken over -> ${x.lineA ? "dated " + x.lineA.created_at + ", entry key " + (x.lineA.entry_key ? "yes" : "no") : "missing"} (Stripe: ${want}) (must: Stripe's time, with its entry key)`);
});
await guard("D3", async () => {
  // Stripe's record without a time: the line is still written (dated when it is written), never left out
  const x = await takeoverCase({ noCreated: true });
  vuln(!x.lineA || !x.lineA.created_at || x.again !== "already",
    `D3 the same with no time on Stripe's record of the €20 payment -> ${x.again}; its line ${x.lineA ? "written, dated " + x.lineA.created_at : "missing"} (must: written)`);
});

// ---------- R1-R5 the full test run's judgement of a page test (tests/run-all.sh, page()) ----------
const runAll = fs.readFileSync(path.join(root, "tests/run-all.sh"), "utf8");
const at = runAll.indexOf("page() {"), end = runAll.indexOf("fi; }", at);
const pageDef = at >= 0 && end > at ? runAll.slice(at, end + 5) : null;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cuvori-dec15-"));
const fake = (name, js) => { const f = path.join(tmp, name); fs.writeFileSync(f, js); return f; };
const LONG = 'const L = []; for (let i = 0; i < 6000; i++) L.push(';
const tests = {
  bigPass: fake("big-pass.js", `${LONG}"PASS step " + i + " " + "x".repeat(40)); console.log(L.join("\\n"));`),
  failFirst: fake("fail-first.js", `console.log("FAIL the first check went wrong"); ${LONG}"  detail " + i + " " + "x".repeat(40)); console.log(L.join("\\n")); console.log("PASS the last one");`),
  crash: fake("crash.js", `for (let i = 0; i < 100; i++) console.log("PASS step " + i); throw new Error("the reason dec15-R3");`),
  noPass: fake("no-pass.js", `console.log("the page opened"); console.log("no page errors");`),
  small: fake("small.js", `console.log("PASS one"); console.log("PASS two"); console.log("no page errors");`),
};
const judge = (file) => {
  if (!pageDef) return { r: null, text: "" };
  const script = `set -o pipefail\nr=0\n${pageDef}\npage ${JSON.stringify(file)}\necho "RESULT r=$r"\n`;
  const p = spawnSync("bash", ["-c", script], { encoding: "utf8", env: { ...process.env, TMPDIR: tmp }, maxBuffer: 64 * 1024 * 1024 });
  const m = /RESULT r=(\d)/.exec(p.stdout || "");
  return { r: m ? Number(m[1]) : null, text: p.stdout || "" };
};
await guard("R1", async () => {
  // a long page test (about 300 KB) whose every line passes, judged 10 times: never failed
  let failed = 0; for (let i = 0; i < 10; i++) if (judge(tests.bigPass).r !== 0) failed++;
  vuln(!pageDef || failed !== 0, `R1 a page test of 6,000 PASS lines (about 300 KB) that ran to its end, judged 10 times -> said failed ${failed} time(s) (must: 0: a check that passed is never reported failed)`);
});
await guard("R2", async () => {
  // a FAIL on its first line, then 6,000 other lines and a PASS at the end: failed, every time
  let passed = 0; for (let i = 0; i < 10; i++) if (judge(tests.failFirst).r !== 1) passed++;
  vuln(!pageDef || passed !== 0, `R2 a page test whose first line is FAIL, then 6,000 other lines and a PASS at the end, judged 10 times -> let through ${passed} time(s) (must: 0: a FAIL is never missed)`);
});
await guard("R3", async () => {
  // a page test that crashes: the run says why (the error, not only "Node.js v22"), and keeps its whole output in a file
  const j = judge(tests.crash);
  const kept = (/the whole output: ([^)\s]+)\)/.exec(j.text) || [])[1];
  const whole = kept && fs.existsSync(kept) ? fs.readFileSync(kept, "utf8") : "";
  vuln(j.r !== 1 || !/the reason dec15-R3/.test(j.text) || !/PASS step 0\n/.test(whole) || !/the reason dec15-R3/.test(whole),
    `R3 a page test that throws an error after 100 PASS lines -> said failed ${j.r === 1}; its error in the run's output ${/the reason dec15-R3/.test(j.text)}; its whole output kept ${kept ? (whole ? "in " + path.basename(kept) : "named but missing") : "no"} (must: failed, the error shown, the whole output in a file)`);
});
await guard("R4", async () => {
  const j = judge(tests.noPass), k = judge(tests.small);
  vuln(j.r !== 1 || k.r !== 0, `R4 a page test with no PASS line -> failed ${j.r === 1}; a short one with only PASS lines -> failed ${k.r === 1} (must: true, false)`);
});
await guard("R5", async () => {
  // every page test of the full run goes through page(), and nothing else in it reads a long output with "grep -q"
  const pageRuns = (runAll.match(/(^|;\s*)page [^\s;]+/gm) || []).length;
  const risky = runAll.split("\n").filter(l => /echo "\$out" \| grep -q/.test(l) && !/\$\(.*\| tail -1\); echo "\$out"; echo "\$out" \| grep -q/.test(l));
  vuln(!pageDef || pageRuns < 10 || risky.length, `R5 the full run -> page tests through page(): ${pageRuns}; other long outputs read with "echo | grep -q": ${risky.length}${risky.length ? " (" + risky.map(l => l.trim().slice(0, 50)).join(" | ") + ")" : ""} (must: at least 10, none)`);
});
fs.rmSync(tmp, { recursive: true, force: true });

console.log(out.join("\n"));
const badN = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${badN} vulnerable, ${out.filter(l => l.startsWith("safe")).length} safe`);
process.exit(badN ? 1 : 0);
