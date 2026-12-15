// Check of 12-13 December 2026 (lines 383-803 of netlify/lib/cuvori.mjs: checkStripePlatform to limitTries; each rule and
// each place the lines are used broken on purpose; 295 of 839 breaks went unnoticed). Each check below fails on a break no
// test noticed before (line numbers as on GitHub before this update):
// M1 an admin replacing a stuck 'refund' decision whose refund Stripe made (its answer lost) with 'release': refused, as the
//    refund is at Stripe (broken, the client was refunded 100.00 and the freelancer paid 100.00 too: stripe-resolve.mjs 25)
// M2 a professional with no payout details saved sets up Stripe payouts for the first time (stripe-connect.mjs 86: broken,
//    "Your Stripe setup changed a moment ago" on every press, and that freelancer could never be paid)
// M3 the test database now answers like Supabase: only the columns asked for (tests/fn-harness.mjs, project). The sign-in's
//    profile read names "banned" and "is_admin" (line 779), the remembered Stripe account its value (line 388)
// M4 the admin log rows of a decision and of finishing a freelancer's own cancel (stripe-resolve.mjs 49 and 92; the test
//    database had no admin log table, so no test could see them)
// M5 times as Supabase writes them ("+00:00"; PostgREST reads a bare "+" as a space: from 6.0.2, its changelog, to at least
//    8.0.0, its source; its current docs don't say): a money key, and a decision already told, are found again (lines
//    1637, 2736, 2807)
// M6 a client approving the work of a banned freelancer: refused, and the Order (or the part) stays as it was (broken, the
//    Order was left "releasing": stripe-release.mjs 16)
// A1-A3 (check of 13 December 2026, update 73 checked) the admin log comes with schema v56: the test database has it only
//    then, and before it a decision and the end of a freelancer's own cancel still go through
// P1-P4 payments paused because the database gives back no remembered Stripe account: said as that, never as "keys of a
//    different Stripe account" (the new wording is the only change to the payment code); payments go again the moment the
//    database answers; the account read at most once a minute; the log naming both accounts when they differ
// F1-F38 Stripe's fee from its Fees report (lines 478-584), S1-S15 the sign-in check, N1-N12 the note about Stripe's notices
//    that never reached Cuvori, W1-W8 the webhook signature, B1-B2 the card brands held apart and the preview version,
//    K1-K21 Stripe and Supabase requests, keys, the database helpers and the 8-second limits, R1-R6 paths no test ran (a
//    chargeback's payout line, a retry note written by another run, a part's and a price increase's counter meeting another
//    one, a late payment's reminder after "Mark as handled", a part's review date given back after a chargeback)
// Run: node tests/attack-check-dec13.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// ---------- children: a setting read when the code starts, so in a process of its own ----------
if (process.env.DEC13_CHILD) {
  const which = process.env.DEC13_CHILD;
  const H = await import("./fn-harness.mjs");
  for (const k of ["error", "warn", "log", "info"]) console[k] = () => {};
  const logged = []; console.error = (...a) => logged.push(a.map(String).join(" "));
  // the test harness sets its own database key; the child's own keys replace it before the code reads them
  if (process.env.DEC13_SERVICE_ROLE != null) process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.DEC13_SERVICE_ROLE;
  const lib = await import(H.F + "../lib/cuvori.mjs");
  const outp = (o) => { process.stdout.write("@@RESULT@@" + JSON.stringify(o)); process.exit(0); };
  const sent = [], real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => { const u = new URL(String(url)); sent.push({ host: u.hostname, path: u.pathname, auth: (init.headers || {}).Authorization || null, apikey: (init.headers || {}).apikey || null }); return real(url, init); };
  if (which === "nokey-db") {           // no database key at all: K9
    let err = null; try { await lib.db.one("contracts", "select=id"); } catch (e) { err = { status: e.status, code: e.code, message: e.message }; }
    outp({ err, sent: sent.filter(s => s.host !== "api.stripe.com").length });
  }
  if (which === "secret-key") {         // Supabase's new secret key: on the apikey header only (K11)
    await lib.db.one("contracts", "select=id").catch(() => null);
    outp({ sent: sent.filter(s => s.path.startsWith("/rest/v1/")) });
  }
  if (which === "badkey-log") {         // a database key with a space: said in the log once per start (K10)
    for (let i = 0; i < 3; i++) await lib.db.one("contracts", "select=id").catch(() => null);
    outp({ lines: logged.filter(l => /Database paused/.test(l)).length });
  }
  if (which === "key-ok") outp({ ok: lib.SERVICE_KEY_OK });
  outp({ unknown: which });
}

const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, hooks, req, call, mk, reset, fns, pay, signed, users, F, urls } = H;
const root = F.replace(/\/netlify\/functions\/$/, "");
const lib = await import(F + "../lib/cuvori.mjs");
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(x => (x && x.message) || String(x)).join(" "));
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${e && e.stack ? e.stack.split("\n").slice(0, 2).join(" ") : e}`); } finally { reset(); } };
const fx = await fns();
V56.on = true;
STRIPE.balance = 50_000_000_000;
const read = (f) => fs.readFileSync(root + "/" + f, "utf8");
const mk1 = (o = {}) => mk({ pricing_version: 1, commission_bps: 0, commission_cents: 0, auto_days: 7, ...o });
const mk2 = (o = {}) => mk({ pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14, ...o });
const row = (c) => DB.contracts.find(x => x.id === c.id) || c;
const lines = (c, kind) => DB.order_payments.filter(p => p.order_id === c.id && (!kind || p.kind === kind));
const jsonRes = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const checkout = (c, token = "tok_cl") => call(fx.checkout, req("POST", "x", { token, body: { contract_id: c.id } }));
const completed = (s) => signed({ type: "checkout.session.completed", data: { object: s } });
const webhook = (ev) => call(fx.webhook, req("POST", "x", ev));
const resolve = (c, decision, extra = {}) => call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: c.id, decision, note: "Cuvori looked at the chat and the files.", ...extra } }));
const release = (c, extra = {}, token = "tok_cl") => call(fx.release, req("POST", "x", { token, body: { contract_id: c.id, ...extra } }));
const hourly = () => call(fx.autoRelease, req("POST", "x", {}));
const sentOut = (c) => STRIPE.transfers.filter(t => t.metadata && t.metadata.contract_id === c.id).reduce((a, t) => a + t.amount - (t.amount_reversed || 0), 0);
const backAtStripe = (pi) => STRIPE.refunds.filter(r => r.payment_intent === pi && r.status === "succeeded" && !(r.metadata && r.metadata.kind)).reduce((a, r) => a + r.amount, 0);
async function payFor(c) {
  const r = await checkout(c); if (r.status !== 200) throw new Error("payment page " + r.status + " " + JSON.stringify(r.json));
  const s = pay(row(c).stripe_checkout_id); const w = await webhook(completed(s));
  return { s, pi: s.payment_intent, w };
}
const profile = (u) => DB.profiles.find(p => p.id === u.id);
// a child process of this file with other settings (TARGET is followed: the child loads the copy under test)
function child(which, env) {
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, ...env, DEC13_CHILD: which }, encoding: "utf8", timeout: 120000 });
  const m = /@@RESULT@@(.*)$/s.exec(r.stdout || ""); return m ? JSON.parse(m[1]) : { failed: (r.stderr || "").slice(0, 300) };
}

// ---------- M1 a stuck 'refund' decision whose refund went out with its answer lost, replaced by 'release' ----------
await guard("M1", async () => {
  for (const plan of [1, 2]) {
    const c = plan === 2 ? mk2() : mk1();
    const { pi } = await payFor(c);
    Object.assign(row(c), { status: "resolving", resolution: "refund", refund_cents: 10000, split_editor_cents: 0, resolved_by: users.adm.id, resolved_at: new Date(Date.now() - 3600e3).toISOString() });
    // Stripe made the refund; its answer never came back, so neither the Order nor the books show it
    STRIPE.refunds.push({ id: "re_m1lost" + plan + c.id.slice(0, 6), object: "refund", payment_intent: pi, charge: STRIPE.intents[pi].latest_charge, amount: 10000, status: "succeeded", metadata: { contract_id: c.id, reason: "settlement" }, contract: c.id });
    const r = await resolve(c, "release");
    const paid = sentOut(c), back = backAtStripe(pi);
    vuln(r.status !== 409 || paid !== 0 || back !== 10000 || row(c).status !== "resolving",
      `M1 [plan ${plan}] the admin replaces a stuck 'refund' (its 100.00 refund made at Stripe, its answer lost) with 'release' -> ${r.status} ${JSON.stringify(r.json).slice(0, 90)}; paid to the freelancer ${paid}, back to the client ${back}, Order ${row(c).status} (must: refused, 0 paid out: the refund went out already)`);
  }
});

// ---------- M2 the first Stripe setup of a professional with no payout details ----------
await guard("M2", async () => {
  const me = profile(users.cl2), was = me.role;
  me.role = "editor";                    // an invited professional who has not saved any payout details yet
  try {
    const before = DB.payout_details.filter(r => r.id === me.id).length;
    const mine = () => Object.values(STRIPE.accounts || {}).filter(a => a.metadata && a.metadata.cuvori_user === me.id).map(a => a.id);
    const r1 = await call(fx.connect, req("POST", "x", { token: "tok_cl2", body: {} }));
    const saved = DB.payout_details.find(r => r.id === me.id);
    const savedId = saved && (saved.stripe_test_account_id || saved.stripe_account_id) || null;
    const r2 = await call(fx.connect, req("POST", "x", { token: "tok_cl2", body: {} }));
    const made = mine();
    vuln(before !== 0 || r1.status !== 200 || r2.status !== 200 || made.length !== 1 || savedId !== made[0],
      `M2 a professional with no payout details sets up Stripe payouts, twice -> ${r1.status}, ${r2.status} ${JSON.stringify(r2.json).slice(0, 70)}; Stripe accounts made ${made.length}, saved ${savedId} (must: 200, 200, one account, saved)`);
  } finally { me.role = was; DB.payout_details = DB.payout_details.filter(r => r.id !== me.id); }
});

// ---------- M3 only the columns asked for (like Supabase): banned, is_admin and the remembered Stripe account ----------
await guard("M3", async () => {
  const c = mk2();
  // the test database answers like Supabase: a column not asked for is not in the answer
  const r0 = await fetch(`${process.env.SUPABASE_URL}/rest/v1/profiles?id=eq.${users.cl.id}&select=id`, { headers: { apikey: "x" } }).then(r => r.json()).catch(() => null);
  vuln(!Array.isArray(r0) || !r0[0] || Object.keys(r0[0]).join(",") !== "id", `M3a the test database answers only the columns asked for (select=id) -> ${JSON.stringify(r0)} (must: only id)`);
  const cl = profile(users.cl); cl.banned = true;
  const r1 = await checkout(c);
  cl.banned = false;
  vuln(r1.status !== 403 || !r1.json || r1.json.code !== "account_suspended", `M3b a banned client presses Pay -> ${r1.status} ${JSON.stringify(r1.json).slice(0, 80)} (must: 403 account_suspended)`);
  const d = mk1(); await payFor(d); Object.assign(row(d), { status: "disputed", disputed_at: new Date().toISOString(), dispute_by: users.cl.id });
  const r2 = await resolve(d, "refund");
  vuln(r2.status !== 200, `M3c the admin decides a dispute -> ${r2.status} ${JSON.stringify(r2.json).slice(0, 80)} (must: 200: the sign-in reads is_admin)`);
  lib.forgetStripeMode();
  const e = mk2(); const r3 = await checkout(e);
  vuln(r3.status !== 200, `M3d a payment page after the remembered Stripe account is read again -> ${r3.status} ${JSON.stringify(r3.json).slice(0, 80)} (must: 200)`);
});

// ---------- M4 the admin log rows of a decision and of finishing a freelancer's own cancel ----------
await guard("M4", async () => {
  const c = mk1(); await payFor(c);
  Object.assign(row(c), { status: "disputed", disputed_at: new Date().toISOString(), dispute_by: users.cl.id });
  const r1 = await resolve(c, "refund");
  const dec = DB.admin_audit.filter(a => a.target_id === c.id && a.action === "order.decide");
  vuln(r1.status !== 200 || dec.length !== 1 || dec[0].actor !== users.adm.id || dec[0].target_table !== "contracts" || !dec[0].detail || dec[0].detail.decision !== "refund",
    `M4a the admin decides 'refund' -> ${r1.status}; admin log rows 'order.decide' ${dec.length} ${JSON.stringify(dec[0] || null).slice(0, 160)} (must: one, the admin, the decision)`);
  const d = mk2(); await payFor(d);
  Object.assign(row(d), { status: "resolving", resolution: "refund", refund_cents: 10000, split_editor_cents: 0, resolved_by: users.ed.id, resolved_at: new Date(Date.now() - 3600e3).toISOString() });
  const r2 = await resolve(d, "refund", { note: "" });
  const fin = DB.admin_audit.filter(a => a.target_id === d.id && a.action === "order.finish_cancel");
  vuln(r2.status !== 200 || fin.length !== 1 || fin[0].actor !== users.adm.id || !fin[0].detail || fin[0].detail.cancelled_by !== "freelancer" || fin[0].detail.refund_cents !== 10000,
    `M4b the admin finishes the freelancer's own cancel whose refund stopped -> ${r2.status}; admin log rows 'order.finish_cancel' ${fin.length} ${JSON.stringify(fin[0] || null).slice(0, 160)} (must: one, the admin, 100.00, cancelled by the freelancer)`);
});

// ---------- M5 times as Supabase writes them ("+00:00") ----------
await guard("M5", async () => {
  const pg = (ms) => new Date(ms).toISOString().replace("Z", "+00:00");      // how Supabase sends a time back
  const scope = `transfer:${H.uuid()}::release:${pg(Date.now() - 60e3)}`;
  const k1 = await lib.moneyKey(scope); let k2 = null, err = null;
  try { k2 = await lib.moneyKey(scope); } catch (e) { err = e.message; }
  vuln(!k1 || k1 !== k2, `M5a a payout key whose name holds a time as Supabase writes it, asked for twice -> ${k1 === k2 ? "the same key" : "another key: " + (err || k2)} (must: the same key: a retry asks Stripe with the same key, never a second payout)`);
  // a decision already told to both sides, its time as Supabase writes it
  const c = mk1({ status: "completed", resolution: "refund", resolved_by: users.adm.id, resolved_at: pg(Date.now() - 3 * 3600e3) });
  const attempt = row(c).resolved_at;
  DB.order_events.push({ id: H.uuid(), created_at: new Date(Date.now() - 3 * 3600e3).toISOString(), order_id: c.id, event: "decision", actor: users.adm.id, data: { attempt, decision: "refund", note: "x", tell_once: true } });
  DB.money_keys.push({ scope: `decision_told:${c.id}:${attempt}`, key: "told", created_at: new Date().toISOString() });
  const n0 = urls.length; await lib.tellDecisions();
  const asked = urls.slice(n0).filter(u => u.includes(`/contracts?`) && u.includes(c.id)).length;
  vuln(asked !== 0, `M5b the hourly run reaches a decision already told (time "+00:00") -> its Order read ${asked} time(s) (must: 0: it is found told)`);
  const n1 = urls.length; const told = await lib.announceDecision(row(c), attempt);
  const more = urls.slice(n1).filter(u => u.includes("/order_events?") || u.includes("/messages?") || u.includes("/user_flags?")).length;
  vuln(told !== true || more !== 0, `M5c a decision already told is told again (time "+00:00") -> ${told}, ${more} more question(s) to the database (must: true, none)`);
});

// ---------- M6 the client approves while the freelancer is banned ----------
await guard("M6", async () => {
  const ed = profile(users.ed);
  for (const plan of [1, 2]) {
    const c = plan === 2 ? mk2() : mk1(); await payFor(c);
    Object.assign(row(c), { status: "delivered", delivered_at: new Date().toISOString() });
    ed.banned = true; const r = await release(c); ed.banned = false;
    vuln(r.status !== 409 || !r.json || r.json.code !== "under_review" || row(c).status !== "delivered" || sentOut(c) !== 0,
      `M6a [plan ${plan}] the client approves, the freelancer is banned -> ${r.status} ${JSON.stringify(r.json).slice(0, 80)}; Order ${row(c).status}, paid ${sentOut(c)} (must: 409 under_review, still delivered, nothing paid)`);
    const d = (plan === 2 ? mk2 : mk1)({ has_milestones: true }); await payFor(d); row(d).status = "funded";
    const m = { id: H.uuid(), order_id: d.id, title: "A", amount_cents: 10000, status: "submitted", position: 1, submitted_at: new Date().toISOString(), delivery_url: "https://example.com/a" };
    DB.order_milestones.push(m);
    ed.banned = true; const r2 = await release(d, { milestone_id: m.id }); ed.banned = false;
    vuln(r2.status !== 409 || !r2.json || r2.json.code !== "under_review" || m.status !== "submitted" || row(d).status !== "funded" || sentOut(d) !== 0,
      `M6b [plan ${plan}] the client approves a part, the freelancer is banned -> ${r2.status} ${JSON.stringify(r2.json).slice(0, 80)}; part ${m.status}, Order ${row(d).status}, paid ${sentOut(d)} (must: 409 under_review, part still handed in, nothing paid)`);
  }
});

// ---------- A1-A3 the admin log comes with schema v56 (check of 13 December 2026: update 73 checked) ----------
// The real database has the admin log (admin_audit) only from schema v56 on; before it, the two writes to it
// (stripe-resolve.mjs 49 and 92) must stop nothing. Update 73 gave the test database the table whatever its schema, and
// no test noticed any more when their guard went: before v56 the admin's decision, and the admin finishing a freelancer's own
// stuck cancel, then answered "Something went wrong", and the Order waited for the hourly run, which finished both (it
// refunded the client) within the hour. (This note and update 74's commit message said the stuck cancel could never be
// finished and its client never refunded: wrong, the check of 13 December 2026 found the hourly run finishes it.)
await guard("A", async () => {
  const ask = () => fetch(`${process.env.SUPABASE_URL}/rest/v1/admin_audit?select=id`, { headers: { apikey: "x" } }).then(r => r.status);
  V56.on = false; const before = await ask(); V56.on = true; const at = await ask();
  vuln(before !== 404 || at !== 200, `A1 the admin log in the test database before schema v56, then at v56 -> ${before}, ${at} (must: 404, the table not there yet, then 200: like the real database)`);
  V56.on = false;
  try {
    const c = mk1(); await payFor(c);
    Object.assign(row(c), { status: "disputed", disputed_at: new Date().toISOString(), dispute_by: users.cl.id });
    const r1 = await resolve(c, "refund");
    vuln(r1.status !== 200 || row(c).status !== "refunded", `A2 before schema v56 (no admin log), the admin decides a dispute -> ${r1.status} ${JSON.stringify(r1.json).slice(0, 80)}; Order ${row(c).status} (must: 200, refunded)`);
    const d = mk1(); const { pi } = await payFor(d);
    Object.assign(row(d), { status: "resolving", resolution: "refund", refund_cents: 10000, split_editor_cents: 0, resolved_by: users.ed.id, resolved_at: new Date(Date.now() - 3600e3).toISOString() });
    const r2 = await resolve(d, "refund", { note: "" });
    vuln(r2.status !== 200 || row(d).status !== "refunded" || backAtStripe(pi) !== 10000,
      `A3 before schema v56 (no admin log), the admin finishes a freelancer's own cancel whose refund stopped -> ${r2.status} ${JSON.stringify(r2.json).slice(0, 80)}; Order ${row(d).status}, back to the client ${backAtStripe(pi)} (must: 200, refunded, 100.00 back)`);
  } finally { V56.on = true; }
});

// ---------- P1-P4 the Stripe account Cuvori remembers (lines 383-398) ----------
await guard("P1", async () => {
  const platformReads = () => urls.filter(u => /\/site_settings\?key=eq\.stripe_platform_/.test(u)).length;
  // the database answers, but gives back no remembered account, not even after writing it
  hooks.db = async (method, table, search) => (table === "site_settings" && /stripe_platform_/.test(String(search)) ? (method === "GET" ? jsonRes(200, []) : new Response("", { status: 201 })) : null);
  lib.forgetStripeMode(); const l0 = logs.length;
  const c = mk2(); const r1 = await checkout(c);
  const said = logs.slice(l0).join(" | ");
  vuln(r1.status !== 503 || !r1.json || r1.json.code !== "payments_paused" || /different Stripe account/i.test(r1.json.error || "") || !/database/i.test(r1.json.error || "") || !/database/i.test(said) || /mismatch/i.test(said),
    `P1 the database gives back no remembered Stripe account -> ${r1.status} ${r1.json && r1.json.code} "${String(r1.json && r1.json.error).slice(0, 120)}"; log "${said.slice(0, 120)}" (must: paused, saying the database did not give it back, never "a different Stripe account")`);
  hooks.db = null;
  const r2 = await checkout(mk2());
  vuln(r2.status !== 200, `P2 the database answers again, the same minute -> ${r2.status} ${JSON.stringify(r2.json).slice(0, 80)} (must: 200: read again at once while nothing is remembered)`);
  const n0 = platformReads(); await checkout(mk2()); await checkout(mk2());
  vuln(platformReads() !== n0, `P3 two more payment pages within the minute -> the remembered account read ${platformReads() - n0} more time(s) (must: 0: read at most once a minute)`);
  STRIPE.platform = "acct_1OtherCompanyBB"; lib.forgetStripeMode(); const l1 = logs.length;
  const r3 = await checkout(mk2());
  STRIPE.platform = "acct_1CuvoriPlatformAA"; lib.forgetStripeMode();
  const said3 = logs.slice(l1).join(" | ");
  vuln(r3.status !== 503 || !/acct_1OtherCompanyBB/.test(said3) || !/acct_1CuvoriPlatformAA/.test(said3),
    `P4 keys of another Stripe account -> ${r3.status}; log "${said3.slice(0, 160)}" (must: paused, the log naming both accounts)`);
});

// ---------- F1-F38 Stripe's fee from its Fees report (lines 478-584) ----------
// Stripe's report types and runs are answered here (the runs list honours `limit`, like Stripe); the report's file is served
// by the test Stripe from STRIPE.files. Every run and file has a new id: a file read once is kept for the function's run.
const DAY = 86400, nowS = () => Math.floor(Date.now() / 1000);
let feeN = 0;
const fileReqs = [], runPosts = [];
{
  const inner = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.hostname === "files.stripe.com") fileReqs.push({ url: String(url), version: (init.headers || {})["Stripe-Version"] || null });
    if (u.hostname === "api.stripe.com" && u.pathname === "/v1/reporting/report_runs" && (init.method || "GET") === "POST") {
      const p = new URLSearchParams(String(init.body || ""));
      runPosts.push({ type: p.get("report_type"), start: +p.get("parameters[interval_start]"), end: +p.get("parameters[interval_end]"), key: (init.headers || {})["Idempotency-Key"] || null });
    }
    return inner(url, init);
  };
}
const csvOf = (rows, end = "\n") => [["incurred_by", "incurred_by_type", "amount", "tax", "currency", "fee_description"], ...rows].map(r => r.join(",")).join("\n") + end;
const fileFor = (text) => { const id = "file_dec13f" + (++feeN) + "x"; STRIPE.files[id] = text; return { id, url: `https://files.stripe.com/v1/files/${id}/contents` }; };
const runOf = (start, end, text, o = {}) => { const f = text == null ? null : fileFor(text); return { id: "frr_dec13r" + (++feeN), object: "reporting.report_run", report_type: o.type || lib.FEE_REPORT, status: o.status || "succeeded", parameters: { interval_start: start, interval_end: end }, result: o.noResult ? null : f ? { id: f.id, object: "file", url: o.url ? o.url(f.id) : f.url } : null }; };
const chargeOf = (o = {}) => ({ id: o.id || "ch_dec13c" + (++feeN) + "aaaa", created: o.created ?? nowS() - 5 * DAY, ...(o.bt ? { balance_transaction: o.bt } : {}) });
// world: report types and runs Stripe gives; returns what was asked of Stripe
function feeWorld({ end = nowS() - 3600, start = 1500000000, types = null, runs = [] } = {}) {
  const asked = { types: 0, runs: 0, limit: null };
  const T = types || [{ id: "balance.summary.1", data_available_start: start, data_available_end: end }, { id: lib.FEE_REPORT, data_available_start: start, data_available_end: end }];
  hooks.stripe = (path, method, p) => {
    if (path === "/reporting/report_types" && method === "GET") { asked.types++; return [200, { object: "list", data: T }]; }
    if (path === "/reporting/report_runs" && method === "GET") { asked.runs++; asked.limit = p.get("limit"); return [200, { object: "list", data: runs.slice(0, Number(p.get("limit") || 10)) }]; }
    if (path === "/reporting/report_runs" && method === "POST") return [200, { id: "frr_dec13p" + (++feeN), object: "reporting.report_run", report_type: p.get("report_type"), status: "pending", result: null, parameters: { interval_start: +p.get("parameters[interval_start]"), interval_end: +p.get("parameters[interval_end]") } }];
    return null;
  };
  return asked;
}
async function feeOf(ch, world, once = null) {
  const f0 = fileReqs.length, p0 = runPosts.length;
  let fee = null, err = null;
  try { fee = await lib.reportedFee(ch, "eur", once); } catch (e) { err = e.message || String(e); }
  return { fee, err, files: fileReqs.length - f0, posts: runPosts.slice(p0), types: world.types, runs: world.runs };
}
const said = (x) => `fee ${x.fee}${x.err ? `, refused: "${x.err.slice(0, 70)}"` : ""}, file read ${x.files}×, reports asked for ${x.posts.length}`;
const around = (t) => [t - DAY, t + DAY];         // a run covering time t
await guard("F", async () => {
  const row1 = (ch, amount = "1.50", tax = "0.20", cur = "eur", type = "charge") => [ch.id, type, amount, tax, cur, "Payments, card"];
  const simple = async (rowsFn, end = "\n", chO = {}) => { const ch = chargeOf(chO); const [a, b] = around(ch.created); const w = feeWorld({ runs: [runOf(a, b, csvOf(rowsFn(ch), end))] }); return feeOf(ch, w); };
  let x;
  x = await simple(ch => [row1(ch)]);
  vuln(x.fee !== 170 || x.files !== 1, `F1 a payment's fee in Stripe's Fees report (1.50 + 0.20 tax) -> ${said(x)} (must: 170)`);
  x = await simple(ch => [row1(ch, "1.234", "0.00")]);
  vuln(x.fee !== null, `F2 an amount with three decimals ("1.234") -> ${said(x)} (must: not taken, null)`);
  x = await simple(ch => [row1(ch, " 1.50 ", " 0.20 ")]);
  vuln(x.fee !== 170, `F3 amounts with spaces around them -> ${said(x)} (must: 170)`);
  x = await simple(ch => [row1(ch)], "");
  vuln(x.fee !== 170, `F4 the report's last row without a line break after it -> ${said(x)} (must: 170: the last row is read)`);
  { const ch = chargeOf(); const [a, b] = around(ch.created); const w = feeWorld({ runs: [runOf(a, b, "\n" + csvOf([row1(ch)]))] }); x = await feeOf(ch, w); }
  vuln(x.fee !== 170, `F5 the report starting with an empty line -> ${said(x)} (must: 170: empty lines are not rows)`);
  x = await simple(ch => [row1(ch, "1.50", "")]);
  vuln(x.fee !== 150, `F6 a row with no tax written ("") -> ${said(x)} (must: 150: the amount, no tax)`);
  { const ch = chargeOf(); const [a, b] = around(ch.created); const text = "incurred_by,incurred_by_type,fee,tax,currency\n" + [ch.id, "charge", "1.50", "0.20", "eur"].join(",") + "\n";
    const w = feeWorld({ runs: [runOf(a, b, text)] }); x = await feeOf(ch, w); }
  vuln(!x.err || !/amount column/.test(x.err), `F7 a report with no amount column -> ${said(x)} (must: refused, saying the column is missing)`);
  x = await simple(ch => [row1(ch, "1.50", "0.00"), row1(ch, "0.40", "0.00", "eur", "refund")]);
  vuln(x.fee !== 150, `F8 a row of another kind (a refund's fee) under the payment's id -> ${said(x)} (must: 150: only the payment's own fee)`);
  x = await simple(ch => [row1(ch, "1.50", "0.20", "EUR")]);
  vuln(x.fee !== 170, `F9 the currency in capitals ("EUR") -> ${said(x)} (must: 170)`);
  x = await simple(ch => [row1(ch, "1.00", "0.00", ""), row1(ch, "0.50", "0.00", "eur"), row1(ch, "0.20", "0.00", "usd")]);
  vuln(x.fee !== null, `F10 rows of one payment in two currencies, the first with none written -> ${said(x)} (must: null: amounts in two currencies are never added)`);
  { const c1 = chargeOf(), c2 = chargeOf({ created: c1.created + 60 }); const [a, b] = around(c1.created);
    const w = feeWorld({ runs: [runOf(a, b, csvOf([row1(c1), row1(c2, "2.00", "0.00")]))] }); const once = {};
    const y1 = await feeOf(c1, w, once), y2 = await feeOf(c2, w, once);
    vuln(y1.fee !== 170 || y2.fee !== 200 || y1.files + y2.files !== 1, `F11 two payments in the same report, one hourly run -> fees ${y1.fee}, ${y2.fee}; file read ${y1.files + y2.files}× (must: 170, 200, read once)`); }
  for (const [n, ch, why] of [["F12", { id: undefined, created: nowS() - 5 * DAY }, "a charge without an id"], ["F13", { id: "ch_dec13nocreated", created: undefined }, "a charge without its time"],
    ["F14", { created: nowS() - 3600 }, "a payment made an hour ago (its fee is in the report within 96 hours)"], ["F15", { created: nowS() - 2 * 3600 }, "a payment made two hours ago"]]) {
    const w = feeWorld({ runs: [] }); const c = { ...chargeOf(), ...ch }; if ("id" in ch && ch.id === undefined) delete c.id; if ("created" in ch && ch.created === undefined) delete c.created;
    x = await feeOf(c, w);
    vuln(x.fee !== null || x.types + x.runs + x.posts.length !== 0, `${n} ${why} -> ${said(x)}, Stripe asked ${x.types + x.runs}× (must: null, nothing asked)`);
  }
  { const ch = chargeOf(); const [a, b] = around(ch.created); const w = feeWorld({ end: ch.created + DAY, runs: [runOf(a, b, csvOf([row1(ch)]))] });
    ch.balance_transaction = { created: ch.created + 3 * DAY + 0.5 }; x = await feeOf(ch, w); }
  vuln(x.fee !== 170, `F16 a charge time that is not a whole number of seconds -> ${said(x)} (must: 170: the payment's own time is used)`);
  { const ch = chargeOf(); const w = feeWorld({ types: [{ id: lib.FEE_REPORT, data_available_start: 1500000000 }] }); x = await feeOf(ch, w); }
  vuln(x.fee !== null || x.runs !== 0 || x.posts.length !== 0 || x.err, `F17 Stripe's report type without how far its data reaches -> ${said(x)}, runs asked ${x.runs}× (must: null, nothing more asked)`);
  { const ch = chargeOf(); const w = feeWorld({ types: [{ id: "balance.summary.1", data_available_start: 1500000000, data_available_end: nowS() }] }); x = await feeOf(ch, w); }
  vuln(x.fee !== null || x.err || x.posts.length !== 0, `F18 Stripe lists no Fees report type -> ${said(x)} (must: null, nothing asked, no error)`);
  { const ch = chargeOf(); const w = feeWorld({ runs: [runOf(ch.created, ch.created + DAY, csvOf([row1(ch)]))] }); x = await feeOf(ch, w); }
  vuln(x.fee !== 170, `F19 a report starting the very second of the payment -> ${said(x)} (must: 170: it covers the payment)`);
  { const ch = chargeOf(); const w = feeWorld({ runs: [runOf(ch.created - DAY, ch.created, csvOf([]))] }); x = await feeOf(ch, w); }
  vuln(x.posts.length !== 1, `F20 a report ending the very second of the payment (no row for it) -> ${said(x)} (must: a newer report asked for: that one ends before it)`);
  { const ch = chargeOf(); const [a, b] = around(ch.created); const w = feeWorld({ runs: [runOf(a, b, csvOf([row1(ch)]), { status: "failed" })] }); x = await feeOf(ch, w); }
  vuln(x.fee !== null || x.files !== 0, `F21 a report Stripe could not finish (with a file named) -> ${said(x)} (must: null, its file never read)`);
  { const ch = chargeOf(); const [a, b] = around(ch.created); const w = feeWorld({ runs: [runOf(a, b, csvOf([row1(ch)]), { noResult: true })] }); x = await feeOf(ch, w); }
  vuln(x.fee !== null || x.err || x.posts.length !== 1, `F22 a finished report with no file -> ${said(x)} (must: null, no error, a new report asked for)`);
  { const ch = chargeOf(); const later = ch.created + 2 * DAY; ch.balance_transaction = { created: later };
    const w = feeWorld({ runs: [runOf(ch.created - DAY, ch.created + DAY, csvOf([row1(ch)]))] }); x = await feeOf(ch, w); }
  vuln(x.fee !== 170, `F23 a hold charged 2 days after it was made; only a report of the day it was made has its row -> ${said(x)} (must: 170)`);
  { const ch = chargeOf(); const later = ch.created + 2 * DAY; ch.balance_transaction = { created: later };
    const runs = [runOf(ch.created - DAY, ch.created + DAY, csvOf([])), runOf(later - DAY, later + DAY, csvOf([row1(ch)]))];
    const w = feeWorld({ runs }); x = await feeOf(ch, w); }
  vuln(x.fee !== 170, `F24 a hold charged later: a report of the charge's day with its row, one of the day it was made without -> ${said(x)} (must: 170: the charge's report first)`);
  { const ch = chargeOf(); const [a, b] = around(ch.created); const w = feeWorld({ runs: [runOf(a, b, csvOf([]))] }); x = await feeOf(ch, w); }
  vuln(x.fee !== null || x.posts.length !== 0, `F25 a finished report covering the payment, without its row -> ${said(x)} (must: null, no newer report asked for)`);
  { const ch = chargeOf(); const end = nowS() - 3600; const w = feeWorld({ end, runs: [] }); x = await feeOf(ch, w);
    const start = Math.floor(ch.created / DAY) * DAY - 30 * DAY, p = x.posts[0] || {};
    vuln(x.posts.length !== 1 || p.type !== lib.FEE_REPORT || p.start !== start || p.end !== end || p.key !== `feereport:${start}:${end}`,
      `F26 no report yet: one asked for -> ${JSON.stringify(x.posts)} (must: one Fees report from the start of the payment's day less 30 days to Stripe's end of data, under the key feereport:<start>:<end>)`); }
  { const ch = chargeOf(); const ds = ch.created - 3 * DAY; const w = feeWorld({ start: ds, runs: [] }); x = await feeOf(ch, w); const p = x.posts[0] || {};
    vuln(p.start !== ds, `F27 Stripe's data starts 3 days before the payment -> report asked from ${p.start} (must: ${ds}, never before Stripe's data)`); }
  { const c1 = chargeOf(), c2 = chargeOf(); const w = feeWorld({ runs: [] }); const once = {}; const y1 = await feeOf(c1, w, once), y2 = await feeOf(c2, w, once);
    vuln(y1.posts.length + y2.posts.length !== 1, `F28 two payments waiting for their fee, one hourly run -> reports asked for ${y1.posts.length + y2.posts.length} (must: 1: the second sees the one waiting)`); }
  { const ch = chargeOf(); const w = feeWorld({ types: [{ id: "balance.summary.1", data_available_start: 1500000000, data_available_end: nowS() }, { id: lib.FEE_REPORT, data_available_start: 1500000000, data_available_end: ch.created - 60 }] });
    x = await feeOf(ch, w); }
  vuln(x.fee !== null || x.runs !== 0 || x.posts.length !== 0, `F29 another report type's data reaches the payment, the Fees report's does not yet -> ${said(x)}, runs asked ${x.runs}× (must: null, nothing more asked)`);
  { const ch = chargeOf(); const [a, b] = around(ch.created); const w = feeWorld({ runs: [runOf(a, b, csvOf([row1(ch)]), { type: "balance.summary.1" })] }); x = await feeOf(ch, w); }
  vuln(x.fee !== null || x.files !== 0, `F30 a finished run of another report covering the payment -> ${said(x)} (must: null, never read)`);
  { const ch = chargeOf(); const [a, b] = around(ch.created); const w = feeWorld({ runs: [runOf(ch.created + 10 * DAY, ch.created + 11 * DAY, csvOf([])), runOf(a, b, csvOf([row1(ch)]))] }); x = await feeOf(ch, w); }
  vuln(x.fee !== 170, `F31 the report with the payment is the second newest -> ${said(x)} (must: 170: the runs are read, not only the newest)`);
  for (const [n, mkUrl, why] of [["F32", (id) => `http://files.stripe.com/v1/files/${id}/contents`, "http, not https"], ["F33", (id) => `https://files.stripe.com/v1/files/${id}/contents?expand=1`, "with a query after it"],
    ["F34", (id) => `https://files.stripe.com/v1/files/${id}/other`, "another path"]]) {
    const ch = chargeOf(); const [a, b] = around(ch.created); const w = feeWorld({ runs: [runOf(a, b, csvOf([row1(ch)]), { url: mkUrl })] }); x = await feeOf(ch, w);
    vuln(!x.err || x.files !== 0, `${n} a report file at an address of Stripe's files ${why} -> ${said(x)} (must: refused, never fetched: the secret key goes with it)`);
  }
  { // the mode and the Stripe account are checked right before the file is fetched (the runs were read earlier in the run)
    const ch = chargeOf(); const [a, b] = around(ch.created); const runs = [runOf(a, b, csvOf([row1(ch)]))];
    const once = { feeReport: { type: { id: lib.FEE_REPORT, data_available_start: 1500000000, data_available_end: nowS() - 3600 }, runs } };
    const w = feeWorld({ runs });
    DB.site_settings.push({ key: "stripe_mode", value: "live" }); lib.forgetStripeMode();
    x = await feeOf(ch, w, once);
    DB.site_settings = DB.site_settings.filter(r => r.key !== "stripe_mode"); lib.forgetStripeMode();
    vuln(x.files !== 0 || !x.err, `F35 the database switched to live while the keys are test ones -> ${said(x)} (must: refused, the file never fetched)`);
    const ch2 = chargeOf(); const runs2 = [runOf(a, b, csvOf([row1(ch2)]))];
    const once2 = { feeReport: { type: { id: lib.FEE_REPORT, data_available_start: 1500000000, data_available_end: nowS() - 3600 }, runs: runs2 } };
    STRIPE.platform = "acct_1OtherCompanyBB"; lib.forgetStripeMode();
    x = await feeOf(ch2, feeWorld({ runs: runs2 }), once2);
    STRIPE.platform = "acct_1CuvoriPlatformAA"; lib.forgetStripeMode();
    vuln(x.files !== 0 || !x.err, `F36 the keys now of another Stripe account -> ${said(x)} (must: refused, the file never fetched)`);
  }
  { const f0 = fileReqs.length; await simple(ch => [row1(ch)]); const v = fileReqs.slice(f0).map(f => f.version);
    vuln(v.length !== 1 || v[0] !== lib.STRIPE_VERSION, `F37 the report file asked for with Stripe's API version -> ${JSON.stringify(v)} (must: ["${lib.STRIPE_VERSION}"])`); }
  const ef = [lib.entryFee({ fee: 12.5 }), lib.entryFee({ fee: 0 }), lib.entryFee({ fee: 30 }), lib.entryFee({ fee: "30" }), lib.entryFee(null)];
  vuln(JSON.stringify(ef) !== JSON.stringify([null, null, 30, null, null]), `F38 Stripe's fee on a balance entry: 12.5, 0, 30, "30", none -> ${JSON.stringify(ef)} (must: [null,null,30,null,null]: only a whole number of cents above 0)`);
});

// ---------- S1-S15 the sign-in check (lines 755-787): what Supabase's answers about a sign-in mean ----------
let authAnswer = null; const authAsked = [];
{
  const inner = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.pathname === "/auth/v1/user") { authAsked.push((init.headers || {}).Authorization || ""); if (authAnswer) return new Response(typeof authAnswer.body === "string" ? authAnswer.body : JSON.stringify(authAnswer.body), { status: authAnswer.status, headers: { "content-type": "application/json" } }); }
    return inner(url, init);
  };
}
const signIn = async (answer, header = "Bearer tok_cl") => {
  authAnswer = answer; const a0 = authAsked.length;
  try { const me = await lib.userFromRequest(new Request("https://cuvori.test/x", { headers: header == null ? {} : { authorization: header } })); return { me, asked: authAsked.length - a0 }; }
  catch (e) { return { err: { status: e.status, code: e.code, message: e.message }, asked: authAsked.length - a0 }; }
  finally { authAnswer = null; }
};
const sIn = (x) => x.err ? `${x.err.status} ${x.err.code} "${String(x.err.message).slice(0, 60)}"` : x.me ? `signed in as ${x.me.first_name}` : "signed out (no user)";
await guard("S", async () => {
  // Supabase Auth's codes for a sign-in that is no longer valid: the person signs in again (never "contact support")
  let n = 0;
  for (const code of ["bad_jwt", "session_not_found", "session_expired", "user_not_found", "no_authorization", "invalid_credentials"]) {
    n++;
    for (const [shape, body] of [["error_code", { code: 403, error_code: code, msg: "x" }], ["code", { code, message: "x" }]]) {
      const x = await signIn({ status: 403, body });
      vuln(!!x.err || x.me !== null, `S${n} Supabase answers 403 with the code ${code} (written as ${shape}) -> ${sIn(x)} (must: signed out, so the page asks to sign in again)`);
    }
  }
  let x = await signIn({ status: 403, body: { code: 403, msg: "invalid JWT: token is expired" } });
  vuln(!!x.err || x.me !== null, `S7 Supabase answers 403 with only a number as its code, saying the token expired -> ${sIn(x)} (must: signed out)`);
  x = await signIn({ status: 401, body: { error_code: "some_new_code", msg: "JWT expired" } });
  vuln(!x.err || x.err.status !== 503 || x.err.code !== "signin_unavailable", `S8 Supabase answers with a code Cuvori does not know, its words saying "JWT expired" -> ${sIn(x)} (must: 503 signin_unavailable: a code is read by itself, never by its words)`);
  x = await signIn({ status: 401, body: { message: "Invalid API key (JWT expired)" } });
  vuln(!x.err || x.err.status !== 503, `S9 Supabase says the API key failed, mentioning a JWT -> ${sIn(x)} (must: 503: the key is the backend's problem; signing in again would not help)`);
  x = await signIn({ status: 403, body: { message: "JWT expired" } });
  vuln(!!x.err || x.me !== null, `S10 Supabase answers 403 with no code, "JWT expired" -> ${sIn(x)} (must: signed out)`);
  x = await signIn({ status: 500, body: { message: "internal" } });
  vuln(!x.err || x.err.status !== 503 || !/temporarily/.test(x.err.message), `S11 Supabase answers 500 -> ${sIn(x)} (must: 503 "temporarily unavailable, try again shortly")`);
  x = await signIn(null, "bearer tok_cl");
  vuln(!x.me || x.me.id !== users.cl.id, `S12 the sign-in header written "bearer" in small letters -> ${sIn(x)} (must: signed in: the word is read in any letters)`);
  x = await signIn(null, "Bearer tok_cl extra");
  vuln(x.me !== null || !!x.err || x.asked !== 0, `S13 a sign-in header with a space inside the token -> ${sIn(x)}, Supabase asked ${x.asked}× (must: signed out, Supabase never asked)`);
  x = await signIn(null, null);
  vuln(x.me !== null || !!x.err || x.asked !== 0, `S14 no sign-in at all -> ${sIn(x)}, Supabase asked ${x.asked}× (must: no user, no error, Supabase never asked)`);
  x = await signIn({ status: 200, body: { id: "not-a-uuid", email: "x@t.com" } });
  vuln(!x.err || x.err.status !== 503 || x.err.code !== "signin_unavailable", `S15 Supabase answers a user whose id is not one -> ${sIn(x)} (must: 503 signin_unavailable)`);
});

// ---------- N1-N12 Stripe's notices that never reached Cuvori (lines 603-657) ----------
await guard("N", async () => {
  const notes = () => DB.money_keys.filter(k => k.scope.startsWith("notice-"));
  const n0 = notes().length;
  await lib.noticeArrived({ type: "charge.refunded" });
  await lib.noticeArrived({ id: "evt_dec13n1aaaa", type: "x".repeat(300) });
  const mine = notes().slice(n0);
  vuln(mine.length !== 1 || mine[0].scope !== "notice-evt_dec13n1aaaa" || mine[0].key.length !== 100,
    `N1 a notice without an id, then one with a 300-character kind, written down -> ${JSON.stringify(mine.map(k => [k.scope, k.key.length]))} (must: only the one with an id, its kind cut to 100 characters)`);
  const s = Math.floor(Date.now() / 1000);
  const events = (list) => { hooks.stripe = (path, method) => (path === "/events" && method === "GET" ? [200, { object: "list", data: list }] : null); };
  events([{ id: "evt_dec13old1aaa", type: "charge.refunded", created: s - 7200 }, { id: "evt_dec13new1aaa", type: "charge.dispute.created", created: s - 3600 }, { type: "charge.refunded", created: s - 9000 }]);
  let m = await lib.noticesNotReceived();
  vuln(m.count !== 2 || m.oldest !== s - 7200, `N2 Stripe lists 3 notices not delivered (one without an id), none arrived -> ${JSON.stringify(m)} (must: 2, the oldest of those with an id: ${s - 7200})`);
  events([]); const u0 = urls.length;
  m = await lib.noticesNotReceived();
  const dbAsked = urls.slice(u0).filter(u => u.includes("/rest/v1/")).length;
  vuln(m.count !== 0 || m.oldest !== null || dbAsked !== 0, `N3 Stripe lists none -> ${JSON.stringify(m)}, the database asked ${dbAsked}× (must: 0, null, never asked)`);
  events([{ id: "evt_dec13nocrea1", type: "charge.refunded" }]);
  m = await lib.noticesNotReceived(s * 1000);
  vuln(m.count !== 1 || m.oldest !== s, `N4 a notice listed without its time -> ${JSON.stringify(m)} (must: 1, counted from now: ${s})`);
  hooks.stripe = null;
  const setSeen = (key) => { DB.money_keys = DB.money_keys.filter(k => k.scope !== "hourly:notices_missed"); if (key != null) DB.money_keys.push({ scope: "hourly:notices_missed", key, created_at: new Date().toISOString() }); };
  for (const [n, key, why] of [["N5", JSON.stringify({ count: 0, oldest: s - 60 }), "a count of 0"], ["N6", JSON.stringify({ count: 3 }), "a count without its time"], ["N7", "not json {", "a note that cannot be read"]]) {
    setSeen(key); const seen = await lib.noticesMissedSeen(); const notesNow = await lib.noticesMissedNote();
    vuln(seen !== null || notesNow.length !== 0, `${n} the hourly run's note holds ${why} -> ${JSON.stringify(seen)}, admin page notes ${notesNow.length} (must: nothing missing, no note)`);
  }
  setSeen(null); await lib.noticesMissedSave({ count: 0, oldest: s - 60 });
  const kept = DB.money_keys.filter(k => k.scope === "hourly:notices_missed");
  vuln(kept.length !== 0, `N8 the hourly run finds nothing missing -> its note kept: ${JSON.stringify(kept.map(k => k.key))} (must: none written)`);
  const t = Date.UTC(2026, 11, 12, 9, 5, 0) / 1000;
  const txt = lib.missedText({ count: 3, oldest: t });
  vuln(!txt.includes("3 since 12 December 2026, 09:05 UTC") || txt.includes("or more"), `N9 the admin's note for 3 notices since 09:05 UTC on 12 December 2026 -> "${txt.slice(0, 120)}" (must: "3 since 12 December 2026, 09:05 UTC")`);
  // (since update 75 the list is read 100 at a time; a count is given only when it was read to its end: exact, never "or more")
  const t100 = lib.missedText({ count: 100, oldest: t }), t99 = lib.missedText({ count: 99, oldest: t });
  vuln(!t100.includes(": 100 since") || !t99.includes(": 99 since") || /or more/.test(t100 + t99), `N10 100 notices, then 99 -> "${t100.slice(0, 70)}" / "${t99.slice(0, 70)}" (must: "100 since", "99 since": the count is exact)`);
  vuln(!/within 15 days/.test(txt) || /within 30 days/.test(txt), `N11 how long Stripe lets a notice be sent again, in the note -> ${(/within \d+ days/.exec(txt) || ["none"])[0]} (must: within 15 days, as Stripe's dashboard allows)`);
  const longest = lib.missedText({ count: 2000, oldest: Date.UTC(2026, 8, 30, 23, 59, 0) / 1000 });
  vuln(longest.length > 400, `N12 the longest note (2000, the most one run reads, the longest date) -> ${longest.length} characters (must: at most 400, what the admin page shows)`);
  setSeen(null);
});

// ---------- W1-W7 the webhook signature (lines 586-601) ----------
await guard("W", async () => {
  const secret = "whsec_dec13test", body = JSON.stringify({ id: "evt_dec13w", type: "charge.refunded" });
  const sig = (t, b = body) => crypto.createHmac("sha256", secret).update(`${t}.${b}`).digest("hex");
  const now = Math.floor(Date.now() / 1000);
  const verdict = (header) => { try { lib.verifyWebhook(body, header, secret); return "taken"; } catch (e) { return `refused (${e.message})`; } };
  let v = verdict(`t=${now},v1=${sig(now)},ta`);
  vuln(v !== "taken", `W1 a signed notice whose header has a part without "=" ("ta") -> ${v} (must: taken: such a part is skipped)`);
  v = verdict(`t=${now}, v1=${sig(now)}`);
  vuln(v !== "taken", `W2 spaces after the commas -> ${v} (must: taken)`);
  v = verdict(`t=${now},v0=${sig(now)}`);
  vuln(v === "taken", `W3 only a v0 signature (Stripe's docs: v0 is for test events only, to be ignored), however it is made -> ${v} (must: refused)`);
  v = verdict(`t=${now - 10000},t=${now},v1=${sig(now)}`);
  vuln(v !== "taken", `W4 two times, the signed one last -> ${v} (must: taken: the last one counts, as signed)`);
  const tx = `${now - 100000}abc`;
  v = verdict(`t=${tx},v1=${sig(tx)}`);
  vuln(v === "taken", `W5 a time with letters after it, signed as written (an old notice) -> ${v} (must: refused: only digits are a time)`);
  v = verdict(`t=${now + 360},v1=${sig(now + 360)}`);
  vuln(v === "taken", `W6 a notice signed 6 minutes in the future -> ${v} (must: refused: 5 minutes either way)`);
  v = verdict(`t=${now},v1=abc,v1=${sig(now)}`);
  vuln(v !== "taken", `W7 a short v1 entry, then the right one (a secret being rolled) -> ${v} (must: taken)`);
  v = verdict(`t=${now},v1=abc`);
  vuln(v !== "refused (bad signature)", `W8 only a short v1 entry -> ${v} (must: refused (bad signature))`);
});

// ---------- B1-B2 the card brands Stripe holds apart, and the preview version (lines 412-432) ----------
await guard("B", async () => {
  // (Stripe writes a card's brand as one of amex, cartes_bancaires, diners, discover, eftpos_au, jcb, link, mastercard, unionpay,
  // visa or unknown: stripe-node 23.3.0, Charges.d.ts)
  const brands = ["visa", "Visa", "mastercard", "MASTERCARD", "amex", "discover", "Discover", "jcb", "diners", "unionpay", "cartes_bancaires", "eftpos_au", "link", "unknown", "", null];
  const got = brands.map(b => lib.fsBrandOk(b)), want = [true, true, true, true, true, true, true, false, false, false, false, false, false, false, false, false];
  vuln(JSON.stringify(got) !== JSON.stringify(want), `B1 card brands held apart (Stripe's docs: Visa, Mastercard, American Express, Discover) ${JSON.stringify(brands)} -> ${JSON.stringify(got)} (must: ${JSON.stringify(want)})`);
  const was = process.env.STRIPE_PREVIEW_VERSION, seen = [];
  for (const v of ["2026-12-01.preview", " 2026-12-01.Preview ", "x2026-12-01.preview", "2026-12-01.preview2", "2026-12-01"]) { process.env.STRIPE_PREVIEW_VERSION = v; seen.push(lib.fsPreview()); }
  if (was == null) delete process.env.STRIPE_PREVIEW_VERSION; else process.env.STRIPE_PREVIEW_VERSION = was;
  const d = lib.FS_PREVIEW_VERSION, wantP = ["2026-12-01.preview", "2026-12-01.preview", d, d, d];
  vuln(JSON.stringify(seen) !== JSON.stringify(wantP), `B2 the preview version setting: a date, with spaces and capitals, with something before it, after it, without ".preview" -> ${JSON.stringify(seen)} (must: ${JSON.stringify(wantP)})`);
});

// ---------- K1-K18 Stripe and Supabase requests, keys and the database helpers ----------
await guard("K", async () => {
  vuln(typeof lib.REPLAYED !== "symbol" || typeof lib.IDEM_KEY !== "symbol", `K1 the marks on Stripe's answers (replayed, the key used) -> ${typeof lib.REPLAYED}, ${typeof lib.IDEM_KEY} (must: symbols: never sent anywhere, never saved with the answer)`);
  // what the requests carry
  const heads = [];
  { const inner = globalThis.fetch; globalThis.fetch = async (url, init = {}) => { const u = new URL(String(url)); if (u.hostname === "api.stripe.com" && (init.method || "GET") === "POST") heads.push(init.headers || {}); return inner(url, init); }; }
  hooks.stripe = (path, method) => (path === "/reporting/report_runs" && method === "POST" ? [200, { id: "frr_dec13k2", object: "reporting.report_run", report_type: lib.FEE_REPORT, status: "pending" }] : null);
  await lib.stripe("POST", "/reporting/report_runs", { report_type: lib.FEE_REPORT });
  hooks.stripe = null;
  vuln(!heads.length || heads[heads.length - 1]["content-type"] !== "application/x-www-form-urlencoded", `K2 a request sent to Stripe says what it holds -> content-type ${JSON.stringify(heads.length && heads[heads.length - 1]["content-type"])} (must: application/x-www-form-urlencoded, as Stripe reads it)`);
  // a request Stripe never gets: Node's error, never its text
  let failWith = null;
  { const inner = globalThis.fetch; globalThis.fetch = async (url, init = {}) => { if (failWith && new URL(String(url)).hostname === "api.stripe.com") { const e = new TypeError("fetch failed"); e.cause = failWith; throw e; } return inner(url, init); }; }
  const tryStripe = async () => { try { await lib.stripe("GET", "/balance"); return "answered"; } catch (e) { return e.message; } };
  failWith = { code: "ERR_INVALID_CHAR Authorization: Bearer sk_test_SECRETKEY" }; const m1 = await tryStripe();
  failWith = { code: "ECONNRESET" }; const m2 = await tryStripe(); failWith = null;
  vuln(/SECRETKEY|Bearer/.test(m1) || !/no connection|could not be sent/.test(m1) || !/ECONNRESET/.test(m2),
    `K3 Stripe never reached: an error whose code holds the key's text, then ECONNRESET -> "${m1}" / "${m2}" (must: the key's text never in it; a plain code named)`);
  // the answers about Stripe's retry key
  const ib = [lib.idemBusy({ stripe: { code: "idempotency_key_in_use", type: "invalid_request_error" }, status: 400 }), lib.idemBusy({ status: 409, db: true }), lib.idemBusy({ stripe: {}, status: 409 })];
  vuln(JSON.stringify(ib) !== "[true,false,true]", `K4 "another request with this key is running": its code without a 409, the database's own 409, Stripe's 409 -> ${JSON.stringify(ib)} (must: [true,false,true])`);
  const f1 = lib.stripeFingerprint("/transfers", { amount: 100 }), f2 = lib.stripeFingerprint("/transfers", { amount: 100 }, true);
  vuln(f1 === f2, `K5 a retry key's fingerprint of the same request with and without the preview version -> ${f1} / ${f2} (must: different: Stripe reads them under different versions)`);
  // the database helpers
  const u0 = urls.length; await lib.db.one("contracts", "select=id");
  const oneUrl = urls.slice(u0).find(u => u.includes("/rest/v1/contracts")) || "";
  vuln(!/[?&]limit=1(&|$)/.test(oneUrl), `K6 a question for one row asks the database for one row -> ${oneUrl.slice(-60)} (must: limit=1)`);
  const tag = H.uuid().slice(0, 8);
  DB.order_events.push({ id: "a" + tag, order_id: tag + "-first", event: "x" + tag, created_at: "1" }, { id: "b" + tag, order_id: tag + "-second", event: "x" + tag, created_at: "2" });
  hooks.db = async (method, table, search) => (table === "order_events" && String(search).includes("x" + tag) ? jsonRes(200, DB.order_events.filter(e => e.event === "x" + tag)) : null);
  const first = await lib.db.one("order_events", `event=eq.x${tag}&select=order_id`); hooks.db = null;
  vuln(!first || first.order_id !== tag + "-first", `K7 the database answers two rows to a question for one -> ${JSON.stringify(first)} (must: the first)`);
  const bodies = []; { const inner = globalThis.fetch; globalThis.fetch = async (url, init = {}) => { if (String(url).includes("/rest/v1/rpc/")) bodies.push(init.body); return inner(url, init); }; }
  await lib.db.rpc("expire_jobs");
  vuln(bodies[bodies.length - 1] !== "{}", `K8 a database function asked without arguments -> body ${JSON.stringify(bodies[bodies.length - 1])} (must: "{}")`);
  const refusedId = async (fn) => { try { await fn(); return "asked"; } catch (e) { return `${e.status} ${e.code}`; } };
  const evil = `${H.uuid()}&status=eq.funded`;
  const ids = [await refusedId(() => lib.db.milestone(evil)), await refusedId(() => lib.db.claim(evil, ["funded"], { status: "completed" })), await refusedId(() => lib.db.claimMilestone(evil, ["submitted"], { status: "approved" }))];
  vuln(JSON.stringify(ids) !== JSON.stringify(["400 milestone_changed", "400 not_your_order", "400 milestone_changed"]), `K9 an id with more after it (a filter added to the question) for a part, an Order's claim, a part's claim -> ${JSON.stringify(ids)} (must: each refused, 400)`);
  const c = mk1({ status: "disputed" });
  const got = await lib.db.claim(c.id, ["funded", "delivered"], { status: "completed" });
  vuln(got !== null || row(c).status !== "disputed", `K10 an Order claimed from funded or delivered while it is disputed -> ${got ? got.status : null}, Order ${row(c).status} (must: not claimed, still disputed)`);
  const m = { id: H.uuid(), order_id: c.id, title: "A", amount_cents: 100, status: "released", position: 1 }; DB.order_milestones.push(m);
  const gotM = await lib.db.claimMilestone(m.id, ["submitted", "approved"], { status: "approved" });
  vuln(gotM !== null || m.status !== "released", `K11 a part claimed from handed in or approved while it is paid out already -> ${gotM ? gotM.status : null}, part ${m.status} (must: not claimed, still paid out)`);
  const u1 = urls.length; const none = await lib.contractByPi("not_a_payment");
  vuln(none !== null || urls.slice(u1).some(u => u.includes("/rest/v1/")), `K12 the Order behind something that is not a payment id -> ${JSON.stringify(none)}, the database asked ${urls.slice(u1).filter(u => u.includes("/rest/v1/")).length}× (must: none, never asked)`);
  // the database's answers that cannot be read
  hooks.db = async (method, table) => (table === "contracts" ? new Response("<html>gateway</html>", { status: 200 }) : null);
  const a1 = await refusedId(() => lib.db.select("contracts", "select=id"));
  hooks.db = null;
  let rpcAnswer = null; hooks.rpc = null;
  { const inner = globalThis.fetch; globalThis.fetch = async (url, init = {}) => { if (rpcAnswer && String(url).includes("/rest/v1/rpc/")) return new Response(rpcAnswer.body, { status: rpcAnswer.status }); return inner(url, init); }; }
  rpcAnswer = { status: 200, body: "ok" }; let a2; try { a2 = "answered " + JSON.stringify(await lib.db.rpc("rate_limit_tries", {})); } catch (e) { a2 = `refused: ${e.message} (db ${e.db})`; }
  rpcAnswer = { status: 502, body: "<html>Bad gateway</html>" }; let a3; try { a3 = "answered " + JSON.stringify(await lib.db.rpc("rate_limit_tries", {})); } catch (e) { a3 = `${e.status} "${e.message}" db ${e.db}`; }
  rpcAnswer = null;
  vuln(!/Unreadable|Unexpected/.test(a1) && a1 === "asked", `K13 the database answers a page that is not JSON -> ${a1} (must: refused)`);
  vuln(!/^refused: Unreadable database response/.test(a2), `K14 a database function answers "ok" without JSON -> ${a2} (must: refused as unreadable, never taken as "ok")`);
  vuln(!/^502 "Supabase 502" db true$/.test(a3), `K15 the database answers 502 with a page -> ${a3} (must: 502 "Supabase 502", the page's text never taken as its message)`);
});

// ---------- K16-K19 a key read when the code starts (each in a process of its own) ----------
await guard("K16", async () => {
  const a = child("nokey-db", { SUPABASE_SECRET_KEY: "", DEC13_SERVICE_ROLE: "" });
  vuln(!a.err || a.err.status !== 503 || !/no database key/.test(a.err.message || "") || a.sent !== 0, `K16 no database key in Netlify -> ${JSON.stringify(a).slice(0, 200)} (must: 503 "no database key", nothing sent)`);
  const b = child("secret-key", { SUPABASE_SECRET_KEY: "sb_secret_dec13AbCdEf0123456789" });
  const s = (b.sent || [])[0] || {};
  vuln(!b.sent || !b.sent.length || s.auth !== null || s.apikey !== "sb_secret_dec13AbCdEf0123456789", `K17 Supabase's secret key: where it is sent -> apikey ${JSON.stringify(s.apikey)}, Authorization ${JSON.stringify(s.auth)} (must: the apikey header only: Supabase's docs say not on Authorization: Bearer)`);
  const c = child("badkey-log", { SUPABASE_SECRET_KEY: "sb_secret_with space" });
  vuln(c.lines !== 1, `K18 a database key with a space, three requests -> said in the log ${c.lines}× (must: once per start)`);
  const role = (r) => Buffer.from(JSON.stringify({ role: r })).toString("base64url");
  const d = child("key-ok", { SUPABASE_SECRET_KEY: `abcdef.${role("anon")}` });
  vuln(d.ok !== true, `K19 a database key of two parts, the second readable as an anon role -> usable ${d.ok} (must: true: only a JWT, three parts, is read for its role; the rest is left to Supabase)`);
});

// ---------- K20-K21 a request that never gets an answer is given up after 8 seconds ----------
await guard("K20", async () => {
  let hang = null;
  { const inner = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      const u = new URL(String(url));
      if (hang && ((hang === "stripe" && u.hostname === "api.stripe.com") || (hang === "db" && u.pathname.startsWith("/rest/v1/contracts")))) {
        return new Promise((res, rej) => {
          const sig = init.signal; const t = setTimeout(() => rej(new Error("the check gave up after 20 seconds")), 20000);
          if (sig) sig.addEventListener("abort", () => { clearTimeout(t); rej(sig.reason); });
        });
      }
      return inner(url, init);
    }; }
  hang = "stripe"; let t0 = Date.now(), m1;
  try { await lib.stripe("GET", "/balance"); m1 = "answered"; } catch (e) { m1 = e.message; }
  const s1 = (Date.now() - t0) / 1000;
  hang = "db"; t0 = Date.now(); let m2;
  try { await lib.db.one("contracts", "select=id"); m2 = "answered"; } catch (e) { m2 = `${e.name} db ${e.db}`; }
  const s2 = (Date.now() - t0) / 1000; hang = null;
  vuln(s1 < 7 || s1 > 12 || !/no answer within 8 seconds/.test(m1), `K20 Stripe does not answer -> given up after ${s1.toFixed(1)} s: "${m1}" (must: after 8 s, saying so; Netlify stops a function after 60 s, the hourly job after 30 s)`);
  vuln(s2 < 7 || s2 > 12 || m2 !== "TimeoutError db true", `K21 the database does not answer -> given up after ${s2.toFixed(1)} s: ${m2} (must: after 8 s, marked as the database's)`);
});

// ---------- R1-R6 paths no test ran ----------
const lostOnce = { pred: null };
{ const inner = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (lostOnce.pred && lostOnce.pred(u, init)) { lostOnce.pred = null; await inner(url, init); const e = new TypeError("fetch failed"); e.cause = { code: "UND_ERR_SOCKET" }; throw e; }   // it reached Stripe; the answer was lost
    return inner(url, init);
  }; }
const chOfPi = (pi) => STRIPE.charges[STRIPE.intents[pi].latest_charge];
const cbEvent = (type, ch, extra = {}) => signed({ type, data: { object: { id: extra.id || "dp_" + ch.id, object: "dispute", charge: ch.id, payment_intent: ch.payment_intent, amount: extra.amount || ch.amount, currency: "eur", status: extra.status || "needs_response", reason: "fraudulent",
  created: (STRIPE.disputes[ch.id] && STRIPE.disputes[ch.id].created) || Math.floor(Date.now() / 1000) } } });
const chargeback = (ch, status, extra = {}) => {
  STRIPE.disputes[ch.id] = { created: Math.floor(Date.now() / 1000), ...(STRIPE.disputes[ch.id] || {}), id: extra.id || "dp_" + ch.id, status, ...(extra.amount ? { amount: extra.amount } : {}) };
  return webhook(cbEvent(["won", "lost", "warning_closed"].includes(status) ? "charge.dispute.closed" : "charge.dispute.created", ch, { status, ...extra }));
};
const partsOf = (c, amounts, status = "submitted", extra = {}) => amounts.map((a, i) => { const m = { id: H.uuid(), order_id: c.id, title: "part " + (i + 1), amount_cents: a, status, position: i + 1, ...extra }; DB.order_milestones.push(m); return m; });
await guard("R1", async () => {
  // today's prices: part 1 (60.00) paid out, Stripe's answer lost; 50.00 refunded in the Stripe dashboard; the bank charges
  // back the other 50.00: the books can't take the payout before the pull-back (paid out and given back would be more than
  // paid in), so it is counted once the pull-back is (line 4609)
  const c = mk1({ has_milestones: true }); const { pi } = await payFor(c); row(c).status = "funded";
  const [m1] = partsOf(c, [6000, 4000]);
  lostOnce.pred = (u, init) => u.includes("api.stripe.com/v1/transfers") && init.method === "POST" && !u.includes("reversals");
  await release(c, { milestone_id: m1.id }); lostOnce.pred = null;
  const ch = chOfPi(pi); ch.amount_refunded += 5000; STRIPE.balance -= 5000;
  STRIPE.refunds.push({ id: "re_dashR1" + c.id.slice(0, 6), created: Date.now() / 1000, amount: 5000, contract: null, metadata: {}, payment_intent: pi, charge: ch.id, status: "succeeded" });
  await webhook(signed({ type: "charge.refunded", data: { object: { id: ch.id, object: "charge", payment_intent: pi, amount: ch.amount, amount_refunded: ch.amount_refunded, refunded: false, currency: "eur" } } }));
  const w = await chargeback(ch, "needs_response", { amount: 5000 });
  const t = STRIPE.transfers.find(x => x.metadata.contract_id === c.id && x.metadata.milestone_id === m1.id);
  const line = t && lines(c, "release").find(l => l.provider_ref === t.id);
  vuln(w.status !== 200 || !t || !line || line.amount_cents !== 6000 || line.milestone_id !== m1.id,
    `R1 [plan 1] a part's payout made with its answer lost, 50.00 refunded in the dashboard, the other 50.00 charged back -> notice ${w.status}; the payout ${t ? t.id : "none"}; its line in the books ${line ? line.amount_cents + " " + line.note : "none"} (must: the payout's line, 60.00, for the part, once the pull-back is counted)`);
});
await guard("R2", async () => {
  // the hourly run's retry note for a payment, written meanwhile by another run (this run read none): taken over, never an error
  const id = H.uuid(), scope = `retry:fee:${id}`;
  DB.money_keys.push({ scope, key: JSON.stringify({ tries: 5, next: new Date(Date.now() - 60e3).toISOString() }), created_at: new Date().toISOString() });
  let err = null; try { await lib.retryLater("fee", id, null); } catch (e) { err = e.message; }
  const k = DB.money_keys.filter(x => x.scope === scope).map(x => JSON.parse(x.key));
  vuln(!!err || k.length !== 1 || k[0].tries !== 1, `R2 a retry note written by another run meanwhile -> ${err || JSON.stringify(k)} (must: one note, this run's)`);
});
await guard("R3", async () => {
  // a part paid out while another part's payout moves the Order's counter at that very moment: counted on the second try
  const c = mk1({ has_milestones: true }); await payFor(c); row(c).status = "funded";
  const [m1] = partsOf(c, [6000, 4000]);
  let bumped = false;
  hooks.db = async (method, table, search, body) => {
    if (!bumped && method === "PATCH" && table === "contracts" && /released_cents=eq\.0/.test(String(search)) && /"released_cents":6000/.test(String(body))) { bumped = true; return jsonRes(200, []); }
    return null;
  };
  const r = await release(c, { milestone_id: m1.id }); hooks.db = null;
  vuln(!bumped || r.status !== 200 || row(c).released_cents !== 6000 || DB.order_milestones.find(m => m.id === m1.id).status !== "released",
    `R3 a part's payout whose counter update meets another one at the same moment -> ${r.status}; paid out per the books ${row(c).released_cents}, part ${DB.order_milestones.find(m => m.id === m1.id).status} (must: 200, 6000, paid out: counted on the next try)`);
});
await guard("R4", async () => {
  // a late payment (its Order cancelled meanwhile) the client charged back; the bank took 50.00 and Stripe allows no refund of
  // the rest. You mark the note as handled: the hourly run stops for good
  const c = mk1(); await checkout(c); const s = pay(row(c).stripe_checkout_id); const ch = chOfPi(s.payment_intent);
  ch.disputed = true; STRIPE.disputes[ch.id] = { id: "dp_" + ch.id, status: "lost", amount: 5000, is_charge_refundable: false, created: Math.floor(Date.now() / 1000) };
  hooks.stripe = async (p, m) => { if (m === "POST" && /\/capture$/.test(p)) row(c).status = "cancelled"; return null; };
  const w = await webhook(completed(s)); hooks.stripe = null;
  const noted = row(c).money_error;
  const reminders = () => DB.money_keys.filter(k => k.scope === "late_refund:" + s.payment_intent).length;
  const before = reminders();
  row(c).money_error = null;                                       // Mark as handled
  // Stripe delivers the same notice again (its docs: an event can arrive more than once): the reminder goes at once
  const w2 = await webhook(completed(s)); const afterDup = reminders();
  await hourly(); await hourly();
  const left = reminders();
  vuln(!/could not go back/.test(String(noted || "")) || before !== 1 || afterDup !== 0 || left !== 0 || row(c).money_error != null || STRIPE.refunds.some(r => r.payment_intent === s.payment_intent),
    `R4 a late payment charged back, its rest refused by Stripe, the note marked as handled, the notice delivered again -> webhooks ${w.status}, ${w2.status}; note ${JSON.stringify(String(noted || "").slice(0, 90))}; reminders ${before}, after the notice again ${afterDup}, after the hourly runs ${left}; note back: ${row(c).money_error != null} (must: noted; then no reminder, no note, no refund)`);
});
await guard("R5", async () => {
  // a price increase paid in while the Order's paid-in counter moves at that very moment: counted on the second try
  const c = mk1({ amount_cents: 10000 }); await payFor(c); row(c).status = "funded";
  row(c).amount_cents = 12000;
  let bumped = false;
  hooks.db = async (method, table, search, body) => {
    if (!bumped && method === "PATCH" && table === "contracts" && /funded_cents=eq\.10000/.test(String(search)) && /"funded_cents":12000/.test(String(body))) { bumped = true; return jsonRes(200, []); }
    return null;
  };
  const r = await checkout(c); const s = pay(row(c).stripe_checkout_id); const w = await webhook(completed(s)); hooks.db = null;
  const back = STRIPE.refunds.filter(x => x.payment_intent === s.payment_intent && !(x.metadata && x.metadata.kind === "fee_surplus")).reduce((a, x) => a + x.amount, 0);
  vuln(!bumped || r.status !== 200 || w.status !== 200 || row(c).funded_cents !== 12000 || back !== 0,
    `R5 a 20.00 price increase paid in, its counter update meeting another one -> page ${r.status}, notice ${w.status}; paid in per the books ${row(c).funded_cents}, sent back ${back} (must: 12000, nothing sent back)`);
});
await guard("R6", async () => {
  // a part handed in 6 days ago (7-day review: 1 day left); a chargeback opened 3 days ago (4 days were left), decided for
  // Cuvori now: the part's review date is given back the 4 days it had (line 4938)
  const c = mk1({ has_milestones: true }); const { pi } = await payFor(c); row(c).status = "funded";
  const due = Date.now() + 86400e3;
  const [m1] = partsOf(c, [6000, 4000], "submitted", { submitted_at: new Date(Date.now() - 6 * 86400e3).toISOString(), auto_release_at: new Date(due).toISOString() });
  const ch = chOfPi(pi);
  STRIPE.disputes[ch.id] = { created: Math.floor(Date.now() / 1000) - 3 * 86400, id: "dp_" + ch.id, status: "needs_response" };
  const w1 = await chargeback(ch, "needs_response"); const w2 = await chargeback(ch, "won");
  const at = Date.parse(DB.order_milestones.find(m => m.id === m1.id).auto_release_at || "");
  const days = (at - Date.now()) / 864e5;
  vuln(w1.status !== 200 || w2.status !== 200 || !(days > 3.9 && days < 4.1),
    `R6 a part with 4 days of review left when a chargeback came, decided for Cuvori -> notices ${w1.status}, ${w2.status}; its review now ends in ${Number.isFinite(days) ? days.toFixed(2) : "never"} days (must: 4)`);
});

const bad = out.filter(l => l.startsWith("VULNERABLE"));
console.log(out.join("\n"));
console.log(`${bad.length} vulnerable, ${out.length - bad.length} safe`);
process.exit(bad.length ? 1 : 0);
