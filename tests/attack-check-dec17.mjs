// Check of 17 December 2026 (lines 423-800 of netlify/lib/cuvori.mjs, then lines 1-800 again with every copy of them on main
// and production: 570 rules broken on purpose, each run against the tests that reach it). Each check below fails on GitHub's
// code before this update, or on a break no test noticed:
// N1 the hourly look at Stripe's notices that never reached Cuvori asks for refund.updated and refund.failed too. Stripe's
//    refunds guide marks charge.refund.updated "Deprecated" ("Listen to `refund.updated` for updates on all refunds instead")
//    and says "In the rare instance that a refund fails, Stripe notifies you using the `refund.failed` event". Before, only
//    charge.refund.updated was looked for (and named in SETUP.md), so if Stripe stops it, a refund that fails at Stripe
//    afterwards (the client's card account closed) would never reach its Order: the Order would keep saying the money went
//    back to the client, who never got it
// N2 a refund.failed or refund.updated that never reached Cuvori holds the payouts on a date, as the other kinds do
// N3 SETUP.md names all nine where a destination is made (Part 5 step 4, Part 15 step 3), and the step that adds events to the
//    destination already there (Running v56, step 5) names the three refund notices
// N4 one failed refund arriving as any one of the three notices, or as all three in any order and more than once, is counted
//    once: the Order ends exactly as with the one notice (today's prices and the new prices)
// N5 a refund.updated that is not a failure (Stripe adding a reference number to a refund that went through) changes nothing
// G1 the older database key (a JWT) is sent on both headers, apikey and Authorization: Bearer, and Supabase's new secret key
//    on apikey only (break: the older key without Authorization, unnoticed)
// G2 every database write asks for the changed rows (Prefer: return=representation). Against a database that answers like
//    PostgREST ("With `Prefer: return=minimal`, no response body will be returned. This is the default mode for all write
//    requests.", its docs, v14), an Order is still claimed and paid out, and a row still written and read back (break:
//    return=minimal as the default, unnoticed: the test database gave rows back whatever was asked)
// G3 50 admin-page loads at the same moment ask Supabase about the database key once (break: 50 times, unnoticed)
// G4 "is schema v56 there?" is answered "no" only for PostgreSQL's 42703 (no such column); another refusal is an error, never
//    "no" (break: any 400 taken as "no", unnoticed)
// Run: node tests/attack-check-dec17.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// ---------- children: a key read when the code starts, or a module's own memory, so in a process of its own ----------
if (process.env.DEC17_CHILD) {
  const which = process.env.DEC17_CHILD;
  const H = await import("./fn-harness.mjs");
  for (const k of ["error", "warn", "log", "info"]) console[k] = () => {};
  // the test harness sets its own database key; the child's own keys replace it before the code reads them
  if (process.env.DEC17_SERVICE_ROLE != null) process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.DEC17_SERVICE_ROLE;
  if (process.env.DEC17_SECRET != null) process.env.SUPABASE_SECRET_KEY = process.env.DEC17_SECRET;
  const lib = await import(H.F + "../lib/cuvori.mjs");
  const outp = (o) => { process.stdout.write("@@RESULT@@" + JSON.stringify(o)); process.exit(0); };
  const sent = [], inner = globalThis.fetch;
  if (which === "headers") {
    globalThis.fetch = async (url, init = {}) => { const u = new URL(String(url)); if (u.pathname.startsWith("/rest/v1/")) sent.push({ apikey: (init.headers || {}).apikey || null, auth: (init.headers || {}).Authorization || null }); return inner(url, init); };
    await lib.db.one("contracts", "select=id").catch(() => null);
    outp({ ok: lib.SERVICE_KEY_OK, sent });
  }
  if (which === "key-questions") {
    let asked = 0, status = 200;
    globalThis.fetch = async (url, init = {}) => {
      const u = new URL(String(url));
      if (u.pathname === "/rest/v1/site_settings" && /select=key/.test(u.search)) { asked++; await new Promise(r => setTimeout(r, 50));
        return new Response(status === 200 ? "[]" : JSON.stringify({ message: "Invalid API key" }), { status, headers: { "content-type": "application/json" } }); }
      return inner(url, init);
    };
    const r1 = await Promise.all(Array.from({ length: 50 }, () => lib.databaseKeyRefused()));
    const first = asked; await lib.databaseKeyRefused(); const within = asked - first;
    const real = Date.now; Date.now = () => real() + 61e3; status = 401;
    const refused = await lib.databaseKeyRefused(); Date.now = real;
    outp({ fiftyAtOnce: first, refusedAtOnce: r1.filter(Boolean).length, aMomentLater: within, after61s401: refused, total: asked });
  }
  outp({ unknown: which });
}

const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, users, hooks, req, call, mk, fns, fund, signed, past, uuid, onlyDue, reset } = H;
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const lib = await import(H.F + "../lib/cuvori.mjs");
const fx = await fns();
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(String).join(" "));
const clean = () => { STRIPE.events = []; DB.money_keys.splice(0, DB.money_keys.length, ...DB.money_keys.filter(k => !String(k.scope).startsWith("hourly:") && !String(k.scope).startsWith("notice-"))); };
const guard = async (name, fn) => { clean(); try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { reset(); V56.on = false; clean(); } };
STRIPE.balance = 50_000_000_000;
function child(which, env) {
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, ...env, DEC17_CHILD: which }, encoding: "utf8", timeout: 120000 });
  const m = /@@RESULT@@(.*)$/s.exec(r.stdout || ""); return m ? JSON.parse(m[1]) : { failed: (r.stderr || "").slice(0, 300) };
}
const now = () => Math.floor(Date.now() / 1000);
const run = async () => (await fx.autoRelease()).json();
const paid = (c) => STRIPE.transfers.filter(t => t.contract === c.id).reduce((a, t) => a + t.amount, 0);
const row = (c) => DB.contracts.find(x => x.id === c.id) || c;
const funded = async (o = {}) => { const c = mk({ amount_cents: 10000, ...o }); const f = await fund(fx, c); if (row(c).status !== "funded") throw new Error("funding failed: " + JSON.stringify(f.checkout || f.webhook)); return { c, pi: f.session.payment_intent }; };
const due = async () => { const { c } = await funded(); Object.assign(row(c), { status: "delivered", delivered_at: past(200), auto_release_at: past(1) }); onlyDue(row(c)); return c; };
const evId = () => "evt_" + Math.random().toString(36).slice(2, 14);
const undelivered = (type, agoSecs = 3600, extra = {}) => { const e = { id: evId(), type, created: now() - agoSecs, pending_webhooks: 1, ...extra }; STRIPE.events.push(e); return e; };
const adminNotes = async () => { const r = await call(fx.status, req("GET", "x", { token: "tok_adm" })); return (r.json && r.json.settingsNotes) || []; };
const MISSED = /^Stripe's notices are not reaching Cuvori/;
const NINE = ["checkout.session.completed", "checkout.session.async_payment_succeeded", "charge.refunded", "charge.dispute.created", "charge.dispute.funds_withdrawn", "charge.dispute.closed", "charge.refund.updated", "refund.updated", "refund.failed"];
const REFUND_NOTICES = ["charge.refund.updated", "refund.updated", "refund.failed"];
const webhook = (ev) => call(fx.webhook, req("POST", "x", ev));
const resolve = (c, decision) => call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: c.id, decision, note: "Cuvori looked at the chat and the files." } }));
const disputed = (c) => Object.assign(row(c), { status: "disputed", dispute_by: users.cl.id, disputed_at: past(2), dispute_reason: "The work was not delivered." });

// ---------- N1: what the hourly run asks Stripe for ----------
await guard("N1", async () => {
  const kinds = Array.isArray(lib.NOTICE_KINDS) ? lib.NOTICE_KINDS : [];
  STRIPE.eventsAsked.length = 0; await run();
  const asked = STRIPE.eventsAsked[STRIPE.eventsAsked.length - 1] || "";
  const p = new URLSearchParams(asked);
  const types = [...p.keys()].filter(k => /^types\[\d*\]$/.test(k)).map(k => p.get(k));
  vuln(JSON.stringify([...kinds].sort()) !== JSON.stringify([...NINE].sort()) || JSON.stringify([...types].sort()) !== JSON.stringify([...NINE].sort()),
    `N1 the kinds of notice looked for -> ${JSON.stringify(kinds)}; asked of Stripe: ${types.length} kinds${REFUND_NOTICES.every(t => types.includes(t)) ? "" : ` (missing: ${REFUND_NOTICES.filter(t => !types.includes(t)).join(", ")})`} (must: the nine, with charge.refund.updated, refund.updated and refund.failed)`);
});

// ---------- N2: a refund notice that never reached Cuvori holds the payouts on a date ----------
for (const type of REFUND_NOTICES) {
  await guard(`N2 ${type}`, async () => {
    const c = await due();
    undelivered(type, 3600);
    const j = await run();
    const order = row(c).status, out1 = paid(c);
    const note = (await adminNotes()).find(n => MISSED.test(n)) || "";
    vuln(order !== "delivered" || out1 !== 0 || !note,
      `N2 a ${type} notice of an hour ago that Stripe could not deliver and that never reached Cuvori -> the Order due is ${order}, paid out ${out1}; the run says ${JSON.stringify(String(j.held || "nothing").slice(0, 60))}; admin page: ${note ? "says so" : "NOTHING"} (must: the payout waits, and the admin page says why)`);
  });
}

// ---------- N3: SETUP.md ----------
await guard("N3", async () => {
  const setup = fs.readFileSync(root + "/SETUP.md", "utf8");
  const paras = setup.split("\n");
  const part5 = paras.find(s => /^4\. Stripe → \*\*Developers\*\*/.test(s)) || "", part15 = paras.find(s => /^3\. \*\*Webhook\*\*/.test(s)) || "";
  const goLive = paras.find(s => /^5\. /.test(s) && s.includes("compare/main...")) || "";
  const missing = (p) => NINE.filter(e => !p.includes("`" + e + "`"));
  vuln(missing(part5).length || !/\bnine\b/.test(part5) || missing(part15).length || !/\bnine\b/.test(part15) || REFUND_NOTICES.some(e => !goLive.includes("`" + e + "`")) || !/\*\*Edit destination\*\* → \*\*Select events\*\*/.test(goLive),
    `N3 SETUP.md: Part 5 step 4 misses ${JSON.stringify(missing(part5))}${/\bnine\b/.test(part5) ? "" : ", does not say nine"}; Part 15 step 3 misses ${JSON.stringify(missing(part15))}${/\bnine\b/.test(part15) ? "" : ", does not say nine"}; Running v56 step 5 misses ${JSON.stringify(REFUND_NOTICES.filter(e => !goLive.includes("`" + e + "`")))} (must: all nine where a destination is made, the three refund notices where one already there is edited)`);
});

// ---------- N4: one failed refund, all three notices: counted once ----------
const failedRefundOrder = async (plan) => {
  V56.on = plan === 2;
  const { c, pi } = await funded(plan === 2 ? { pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14 } : { pricing_version: 1, commission_bps: 0, commission_cents: 0, auto_days: 7 });
  disputed(c);
  const d = await resolve(c, "refund");
  if (d.status !== 200) throw new Error(`refund decision ${d.status} ${JSON.stringify(d.json)}`);
  const r = STRIPE.refunds.find(x => x.payment_intent === pi && x.status === "succeeded" && !(x.metadata && ["fee_surplus", "late_payment"].includes(x.metadata.kind)));
  if (!r) throw new Error("no refund made");
  // the client's card account was closed: the refund fails at Stripe and the money comes back to Cuvori's balance
  r.status = "failed"; r.failure_reason = "expired_or_canceled_card"; const ch = STRIPE.charges[r.charge]; ch.amount_refunded -= r.amount; STRIPE.balance += r.amount;
  return { c, r };
};
const notice = (type, r) => signed({ id: evId(), type, data: { object: { ...r, object: "refund", status: "failed", currency: "eur", failure_reason: "expired_or_canceled_card" } } });
const state = (c) => { const x = row(c), ls = DB.order_payments.filter(p => p.order_id === c.id);
  return JSON.stringify({ status: x.status, funded: x.funded_cents, released: x.released_cents, refunded: x.refunded_cents, lines: ls.map(l => `${l.kind}:${l.amount_cents}`).sort(),
    notes: String(x.money_error || "").split(" · Also: ").filter(Boolean).map(n => n.replace(/re_[A-Za-z0-9_]+/g, "re_X").replace(/pi_[A-Za-z0-9_]+/g, "pi_X")).sort() }); };
for (const plan of [1, 2]) {
  await guard(`N4 plan ${plan}`, async () => {
    const a = await failedRefundOrder(plan);
    const wa = await webhook(notice("charge.refund.updated", a.r));
    const one = state(a.c);
    const results = [];
    for (const order of [["refund.failed"], ["refund.updated"], ["refund.failed", "refund.updated", "charge.refund.updated", "refund.failed"], ["charge.refund.updated", "refund.failed", "refund.updated", "charge.refund.updated"], ["refund.updated", "refund.updated", "refund.failed"]]) {
      const b = await failedRefundOrder(plan);
      const ws = []; for (const t of order) ws.push((await webhook(notice(t, b.r))).status);
      results.push({ order: order.join(", "), answers: ws, same: state(b.c) === one, state: state(b.c) });
    }
    const failedLines = JSON.parse(one).lines.filter(l => l.startsWith("refund_failed:")).length;
    const bad = results.filter(x => !x.same || x.answers.some(s => s !== 200));
    vuln(wa.status !== 200 || failedLines !== 1 || bad.length > 0,
      `N4 [plan ${plan}] a refund of the whole Order fails at Stripe; one charge.refund.updated -> ${wa.status}, ${failedLines} refund_failed line(s): ${one.slice(0, 160)}; the same refund as each of the others alone, and as all three in other orders and twice -> ${bad.length ? bad.map(x => `${x.order}: answers ${x.answers.join("/")}, ${x.same ? "same" : "DIFFERENT: " + x.state.slice(0, 160)}`).join(" | ") : "each time the same Order"} (must: one refund_failed line, the same Order whatever arrives)`);
  });
}

// ---------- N5: a refund.updated that is not a failure ----------
await guard("N5", async () => {
  const { c, pi } = await funded();
  disputed(c);
  const d = await resolve(c, "refund");
  const r = STRIPE.refunds.find(x => x.payment_intent === pi && x.status === "succeeded" && !(x.metadata && x.metadata.kind));
  const before = state(c);
  const w = await webhook(signed({ id: evId(), type: "refund.updated", data: { object: { ...r, object: "refund", status: "succeeded", currency: "eur", destination_details: { type: "card", card: { reference: "4567890123456", reference_status: "available", reference_type: "acquirer_reference_number" } } } } }));
  vuln(d.status !== 200 || !r || w.status !== 200 || state(c) !== before,
    `N5 a refund that went through gets its reference number (refund.updated, status succeeded) -> ${w.status}; the Order ${state(c) === before ? "unchanged" : "CHANGED: " + state(c).slice(0, 160)} (must: answered, nothing changed)`);
});

// ---------- G1: where the database key is sent ----------
await guard("G1", async () => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ iss: "supabase", ref: "tnxujwlfatcvxzevllfr", role: "service_role" })}.c2lnbmF0dXJlLW5vdC1jaGVja2Vk`;
  const old = child("headers", { DEC17_SERVICE_ROLE: jwt, DEC17_SECRET: "" });
  const neu = child("headers", { DEC17_SERVICE_ROLE: "", DEC17_SECRET: "sb_secret_dec17AbCdEf0123456789" });
  const o = (old.sent || [])[0] || {}, n = (neu.sent || [])[0] || {};
  vuln(old.ok !== true || o.apikey !== jwt || o.auth !== `Bearer ${jwt}` || neu.ok !== true || n.apikey !== "sb_secret_dec17AbCdEf0123456789" || n.auth !== null,
    `G1 the older service_role key (a JWT) -> usable ${old.ok}, apikey ${o.apikey === jwt ? "the key" : JSON.stringify(o.apikey)}, Authorization ${o.auth === `Bearer ${jwt}` ? "Bearer the key" : JSON.stringify(o.auth)}; the new secret key -> usable ${neu.ok}, apikey ${n.apikey === "sb_secret_dec17AbCdEf0123456789" ? "the key" : JSON.stringify(n.apikey)}, Authorization ${JSON.stringify(n.auth)}${old.failed || neu.failed ? " (" + (old.failed || neu.failed) + ")" : ""} (must: the older key on both headers, the new one on apikey only)`);
});

// ---------- G2: a database that answers writes like PostgREST ----------
await guard("G2", async () => {
  const inner = globalThis.fetch, writes = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url)), m = String(init.method || "GET").toUpperCase();
    if (!u.pathname.startsWith("/rest/v1/") || u.pathname.startsWith("/rest/v1/rpc/") || !["POST", "PATCH", "DELETE"].includes(m)) return inner(url, init);
    const prefer = String((init.headers || {}).Prefer || (init.headers || {}).prefer || "");
    writes.push({ m, table: u.pathname.slice(9), prefer });
    const r = await inner(url, init);
    if (/return=representation/.test(prefer) || !r.ok) return r;
    // PostgREST: "With Prefer: return=minimal, no response body will be returned. This is the default mode for all write requests."
    return new Response(null, { status: m === "POST" ? 201 : 204 });
  };
  try {
    const { c } = await funded();
    const claimed = await lib.db.claim(c.id, ["funded"], { status: "funded" });
    const key = "dec17:" + uuid();
    const inserted = await lib.db.insert("money_keys", { scope: key, key: "x" });
    Object.assign(row(c), { status: "delivered", delivered_at: past(2) });
    const rel = await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
    const plain = writes.filter(w => !/return=/.test(w.prefer));
    vuln(!claimed || claimed.id !== c.id || !Array.isArray(inserted) || !inserted.length || rel.status !== 200 || row(c).status !== "completed" || paid(c) !== 10000,
      `G2 a database answering writes like PostgREST (no rows unless asked for) -> an Order claimed: ${claimed && claimed.id === c.id ? "yes" : "NO"}; a row written and given back: ${Array.isArray(inserted) && inserted.length ? "yes" : "NO"}; the client approves -> ${rel.status} ${rel.status === 200 ? "" : JSON.stringify(rel.json).slice(0, 80)}, the Order ${row(c).status}, paid out ${paid(c)}; ${writes.length} writes, ${plain.length} without a return= preference (must: claimed, written, paid out 10000)`);
  } finally { globalThis.fetch = inner; }
});

// ---------- G3: Supabase asked about the key once for many admin-page loads ----------
await guard("G3", async () => {
  const r = child("key-questions", {});
  vuln(r.fiftyAtOnce !== 1 || r.aMomentLater !== 0 || r.after61s401 !== true || r.refusedAtOnce !== 0,
    `G3 50 admin-page loads at the same moment -> Supabase asked ${r.fiftyAtOnce}×; again a moment later -> ${r.aMomentLater}× more; a minute later, Supabase refusing the key -> refused: ${r.after61s401}${r.failed ? " (" + r.failed + ")" : ""} (must: asked once, not again within the minute, and a refusal seen after it)`);
});

// ---------- G4: "is v56 there?" ----------
await guard("G4", async () => {
  const inner = globalThis.fetch; let answer = null;
  globalThis.fetch = async (url, init = {}) => { const u = new URL(String(url));
    if (answer && u.pathname === "/rest/v1/contracts" && /select=pricing_version/.test(u.search)) return new Response(answer[1] == null ? "" : JSON.stringify(answer[1]), { status: answer[0], headers: { "content-type": "application/json" } });
    return inner(url, init); };
  const ask = async (a) => { answer = a; try { return String(await lib.newPricesInDb()); } catch (e) { return "error " + (e && e.status); } };
  try {
    const got = {
      v56: await ask([200, []]),
      noColumn: await ask([400, { code: "42703", details: null, hint: null, message: "column contracts.pricing_version does not exist" }]),
      badRequest: await ask([400, { code: "PGRST100", details: "unexpected", hint: null, message: "\"failed to parse select parameter (pricing_version)\"" }]),
      badValue: await ask([400, { code: "22P02", details: null, hint: null, message: "invalid input syntax" }]),
      keyRefused: await ask([401, { message: "Invalid API key" }]),
      down: await ask([503, { message: "upstream" }]),
    };
    vuln(got.v56 !== "true" || got.noColumn !== "false" || !/^error/.test(got.badRequest) || !/^error/.test(got.badValue) || !/^error/.test(got.keyRefused) || !/^error/.test(got.down),
      `G4 "is schema v56 there?" -> the column there: ${got.v56}; 42703 (no such column): ${got.noColumn}; another 400 (PGRST100): ${got.badRequest}; a 400 for a value (22P02): ${got.badValue}; key refused: ${got.keyRefused}; database down: ${got.down} (must: true, false, and an error for each of the others)`);
  } finally { globalThis.fetch = inner; }
});

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
