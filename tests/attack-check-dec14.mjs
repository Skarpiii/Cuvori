// Checks of 14 December 2026: update 75 on GitHub (Stripe's list of notices that never reached Cuvori), and lines 839-1313 of
// netlify/lib/cuvori.mjs (the limit on tries, the pause, the price quote, the ledger, and the lines the hourly run adds from
// Stripe's record). Each check below fails on the code that was on GitHub before this update (pricing-v2 de0141e), or on a
// rule broken on purpose that no test noticed (117 rules were broken one at a time; 55 went unnoticed, 40 of them in the two
// hourly repairs checked here):
// T1-T5 Stripe's list read for at most 4 seconds: with another destination failing many notices that did reach Cuvori and
//    Stripe slow to answer, 20 lists took most of the hourly run's 30 seconds and the payouts due went out late or not at all,
//    with nothing on the admin page; now the reading stops, payouts wait, and the admin page says why (lines 644-664, 687)
// W1 SETUP.md and the payment library's comments said Stripe's whole list is read: it is read up to 2,000 notices and 4 seconds
// F1 a top-up's "line missing" note kept until its line is there: the same paid page recorded again (the next payment page,
//    or the notice sent again) while the database still refused the line took the note away, and an Order paid over 30 days
//    ago never got its line, nor the client the card-fee surplus on it (lines 4186-4196)
// F2 the first payment's line and a top-up's both missing: each waited for the other, neither was ever added, and money could
//    not be given back (Stripe refused to take all of it from the first payment) (lines 1012-1013, 1135, 1177)
// F3 a top-up's line added from Stripe's record carries Stripe's time of the payment at today's prices too: dated when it was
//    added, a refund came from that top-up before a later one (line 1142)
// U1-U23 the top-up lines the hourly run adds from Stripe's record (lines 1080-1200): which payment counts, and what is done
// M1-M13 the payout and re-payment lines it adds (lines 1206-1329)
// (Three rules no test can see, as another rule does the same: a top-up line is never added for the Order's first payment
// (line 1122: the first payment's line is either there already, and is given back as it is, or missing, and then nothing is
// added before it, line 1135); a top-up's note is removed only once its line is there (line 4194: while the line is missing
// the note is written again at once, line 4195); a re-payment line already there is looked for before the ledger is asked
// (line 1322: the ledger looks for it first too, since update 75).)
// Run: node tests/attack-check-dec14.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, DBQ, hooks, req, call, mk, fund, reset, fns, signed, users, uuid, onlyDue, F } = H;
const root = F.replace(/\/netlify\/functions\/$/, "");
const lib = await import(F + "../lib/cuvori.mjs");
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(x => (x && x.message) || String(x)).join(" "));
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${e && e.stack ? e.stack.split("\n").slice(0, 2).join(" ") : e}`); } finally { reset(); V56.on = false; DBQ.paging = false; } };
const fx = await fns();
STRIPE.balance = 50_000_000_000;
const jsonRes = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();
const DAY = 24 * 60;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const nz = (v) => (Number.isInteger(v) ? v : 0);
const hourly = async () => { const r = await call(fx.autoRelease, req("POST", "x", {})); return r.json || {}; };
const status = (token) => call(fx.status, req("GET", "x", token ? { token } : {}));
const chargeOf = (pi) => STRIPE.charges[STRIPE.intents[pi].latest_charge];
const fundLines = (c, pi) => DB.order_payments.filter(p => p.order_id === c.id && p.kind === "fund" && (!pi || p.provider_ref === pi));
const feeBack = (pi) => STRIPE.refunds.filter(r => r.payment_intent === pi && r.metadata && r.metadata.kind === "fee_surplus").reduce((a, r) => a + r.amount, 0);
const backFrom = (pi) => STRIPE.refunds.filter(r => r.payment_intent === pi && !(r.metadata && r.metadata.kind === "fee_surplus")).reduce((a, r) => a + r.amount, 0);
const stripeAt = (s) => new Date(s * 1000).toISOString();
const isFundSave = (method, table, body) => method === "POST" && table === "order_payments" && /"kind":"fund"/.test(String(body || ""));
const refuseFund = () => { hooks.db = async (method, table, search, body) => (isFundSave(method, table, body) ? jsonRes(503, { message: "connection reset" }) : null); };
const TNOTE = (pi) => `top-up ${pi} ${lib.TOPUP_LINE_FAILED} — check by hand`;
const topNoted = (c, pi) => lib.hasNote(c.money_error, n => n.startsWith(`top-up ${pi} `));
const PULLBACK = "chargeback: the pull-back of 100.00 EUR from the freelancer did not go through (Stripe said no); the hourly run tries again";
const retryKey = (kind, id) => DB.money_keys.find(k => k.scope === `retry:${kind}:${id}`);
// each check sees only its own Orders: the others are no longer recent, and their notes are gone
const isolate = () => { for (const x of DB.contracts) { if (x.funded_at && Date.parse(x.funded_at) > Date.now() - 31 * 86400e3) x.funded_at = ago(60 * DAY); x.money_error = null; } };
// Stripe's requests, counted by what they ask
const asked = [];
const counting = (also = async () => null) => { hooks.stripe = async (path, method, p) => { asked.push(`${method} ${path}${p && p.get && p.get("transfer_group") ? "?" + p.get("transfer_group") : ""}`); return also(path, method, p); }; };

// a price increase paid at Stripe on this Order's own page, built directly (the payment, its charge, its page), and what
// Cuvori's books say about it: its claim (when it was recorded), its history line, whether the Order counts it, its note
let seq = 0;
function stripeTopup(c, cents, { fee = 120, connect = 5, min = 10, claim = true, event = true, counted = true, note = false, createdMin = min } = {}) {
  const n = String(++seq).padStart(6, "0"), pi = `pi_dec14t${n}`, ch = `ch_dec14t${n}`, cs = `cs_dec14t${n}`, total = cents + fee + connect;
  const created = Math.floor(Date.now() / 1000) - createdMin * 60, group = `contract_${c.id}`;
  const bt = { id: `txn_dec14t${n}`, fee: 60, fee_details: [{ type: "stripe_fee", amount: 60 }], net: total - 60, status: "available", currency: "eur" };
  STRIPE.intents[pi] = { id: pi, amount: total, amount_received: total, latest_charge: ch, status: "succeeded", capture_method: "manual", transfer_group: group, metadata: { contract_id: c.id, kind: "topup" }, created };
  STRIPE.charges[ch] = { id: ch, currency: "eur", amount: total, amount_refunded: 0, sourced: 0, payment_intent: pi, captured: true, balance_transaction: bt, _bt: bt, _btLater: false, payment_method_details: { card: { fingerprint: "fp_one", brand: "visa", last4: "4242" } }, created, transfer_group: group };
  STRIPE.sessions[cs] = { id: cs, object: "checkout.session", created, mode: "payment", status: "complete", payment_status: "paid", payment_intent: pi, client_reference_id: c.id, amount_total: total, currency: "eur", metadata: { contract_id: c.id, kind: "topup", amount_cents: String(cents), fee_cents: String(fee), connect_cents: String(connect) } };
  STRIPE.balance += total - 60;
  if (claim) DB.money_keys.push({ scope: "apply:" + pi, key: "claim:dec14", created_at: ago(min) });
  if (event) DB.order_events.push({ id: DB.order_events.length + 100000, order_id: c.id, actor: c.client, event: "topped_up", data: { amount_cents: cents, fee_cents: fee, connect_cents: connect, total_cents: total, payment: lib.payTag(pi) }, created_at: ago(min) });
  if (counted) { c.funded_cents = nz(c.funded_cents) + cents; c.amount_cents = Math.max(nz(c.amount_cents), c.funded_cents); c.price = c.amount_cents / 100; }
  if (note) c.money_error = lib.addNote(c.money_error, TNOTE(pi));
  return { pi, ch, cs, total, fee, connect };
}
// the Order's next price increase paid through its own payment page (the real steps), its line refused by the database: the
// Order counts it and its note says the line is missing; its own recording `min` minutes ago
async function topupRefused(c, cents, min = 10) {
  c.amount_cents = nz(c.funded_cents) + cents; c.price = c.amount_cents / 100;
  refuseFund(); const r = await fund(fx, c); hooks.db = null;
  const s = r.session, pi = s && s.payment_intent;
  if (!pi || !r.webhook || r.webhook.status !== 200 || fundLines(c, pi).length || c.funded_cents !== c.amount_cents) throw new Error(`the top-up was not set up: ${r.checkout && r.checkout.status}, ${c.funded_cents}, lines ${pi ? fundLines(c, pi).length : "-"}`);
  for (const k of DB.money_keys) if (String(k.scope).includes(pi)) k.created_at = ago(min);
  return { s, pi };
}
// a €100 Order paid (its line saved) and a €20 price increase paid at Stripe that the Order counts, its line missing and its
// note saying so, recorded 10 minutes ago
async function topupCase(o = {}, t = {}) {
  isolate();
  const c = mk({ amount_cents: 10000, ...o }); await fund(fx, c);
  if (fundLines(c).length !== 1) throw new Error("the first payment's line is missing");
  const T = stripeTopup(c, 2000, { note: true, ...t });
  return { c, ...T };
}

// ---------- T1-T5 Stripe's list of notices read for at most 4 seconds (lines 644-664) ----------
const evId = (() => { let n = 0; return (tag) => `evt_${tag}${String(++n).padStart(8, "0")}`; })();
const now = () => Math.floor(Date.now() / 1000);
function longList(n) {
  STRIPE.events = []; DB.money_keys = DB.money_keys.filter(k => !String(k.scope).startsWith("notice-") && k.scope !== "hourly:notices_missed");
  for (let i = 0; i < n; i++) { const e = { id: evId("d14l"), type: "charge.refunded", created: now() - 3600 - i * 30, pending_webhooks: 1 }; STRIPE.events.push(e); DB.money_keys.push({ scope: "notice-" + e.id, key: e.type, created_at: new Date().toISOString() }); }
}
async function dueOrder() { isolate(); const c = mk({ amount_cents: 10000 }); await fund(fx, c); Object.assign(c, { status: "delivered", delivered_at: ago(15 * DAY), auto_release_at: ago(60) }); onlyDue(c); return c; }
const paidOut = (c) => STRIPE.transfers.filter(t => t.contract === c.id).reduce((a, t) => a + t.amount, 0);
const slowLists = (ms) => { hooks.stripe = async (path, method) => { if (path === "/events" && method === "GET") await sleep(ms); return null; }; };
await guard("T1", async () => {
  // 1,950 undelivered notices that all reached Cuvori (another destination fails them all), Stripe answering each list in 0.7 s
  longList(1950); const c = await dueOrder(); slowLists(700);
  const t0 = performance.now(); const m = await lib.noticesNotReceived(); const read = (performance.now() - t0) / 1000;
  const t1 = performance.now(); const j = await hourly(); const run = (performance.now() - t1) / 1000;
  hooks.stripe = null;
  const notes = (await status("tok_adm")).json.settingsNotes || [];
  vuln(read > 6 || run > 8 || !(m && m.more === true && m.slow === true) || !j.held || paidOut(c) !== 0 || !(notes[0] && /too long to read/.test(notes[0])) || notes[0].length > 400,
    `T1 1,950 notices listed as not delivered everywhere (all of them reached Cuvori), Stripe answering each list of 100 in 0.7 s -> read in ${read.toFixed(1)} s (${m && m.more ? "more" : "all"}${m && m.slow ? ", cut short" : ""}); the hourly run took ${run.toFixed(1)} s, payouts held ${j.held ? "yes" : "no"}, paid out ${paidOut(c)} cents; the admin page's first note (${(notes[0] || "").length} characters): ${JSON.stringify((notes[0] || "none").slice(0, 110))} (must: read in at most 4 s and one list, cut short, the hourly run within 8 s, payouts wait, the note says the list is too long to read in time, at most 400 characters)`);
  // the next run can't ask Stripe: what the last one found stands
  hooks.stripe = async (path, method) => (path === "/events" && method === "GET" ? [500, { error: { type: "api_error", message: "An error occurred with our connection to Stripe." } }] : null);
  const c2 = await dueOrder(); const j2 = await hourly(); hooks.stripe = null;
  vuln(!j2.held || paidOut(c2) !== 0, `T2 then a run that can't ask Stripe -> held ${j2.held ? "yes" : "no"}; paid out ${paidOut(c2)} cents (must: held: the last finding stands)`);
  // Stripe answers quickly again, with nothing missing: payouts go out again and the note goes
  STRIPE.events = [];
  const c3 = await dueOrder(); const j3 = await hourly();
  const notes3 = (await status("tok_adm")).json.settingsNotes || [];
  vuln(j3.held || paidOut(c3) !== 10000 || notes3.some(n => /too long to read|not reaching Cuvori|more than 2000/.test(n)), `T3 then Stripe answers at once, nothing missing -> held ${j3.held ? "yes" : "no"}; paid out ${paidOut(c3)} cents; the note still there: ${notes3.some(n => /too long to read/.test(n))} (must: not held, 10000, gone)`);
});
await guard("T4", async () => {
  // the same 1,950, Stripe answering at once: read to its end, nothing missing, payouts go out
  longList(1950); const c = await dueOrder();
  const t0 = performance.now(); const m = await lib.noticesNotReceived(); const read = (performance.now() - t0) / 1000;
  const j = await hourly();
  vuln(m.count !== 0 || m.more || m.slow || j.held || paidOut(c) !== 10000, `T4 the same 1,950, Stripe answering at once -> read in ${read.toFixed(1)} s: missing ${m.count}${m.more ? ", more" : ""}${m.slow ? ", cut short" : ""}; held ${j.held ? "yes" : "no"}; paid out ${paidOut(c)} cents (must: all read, none missing, not held, 10000: a quick list is never cut short)`);
  STRIPE.events = []; await hourly();
});
await guard("T5", async () => {
  const longest = lib.missedText({ count: 0, oldest: Math.floor(Date.UTC(2090, 8, 30, 23, 59) / 1000), more: true, slow: true });
  const saved = await (async () => { await lib.noticesMissedSave({ count: 3, oldest: now() - 86400, more: true, slow: true }); const r = await lib.noticesMissedSeen(); await lib.noticesMissedSave({ count: 0, oldest: null }); return r; })();
  vuln(longest.length > 400 || !/too long to read/.test(longest) || !saved || saved.slow !== true || saved.more !== true,
    `T5 the note for a list too long to read in time, with the longest date -> ${longest.length} characters: ${JSON.stringify(longest.slice(0, 90))}; saved and read back -> ${JSON.stringify(saved)} (must: at most 400, says so; kept as cut short)`);
});

// ---------- W1 the words: the list is read up to 2,000 notices and 4 seconds, never "the whole list" ----------
await guard("W1", async () => {
  const setup = fs.readFileSync(root + "/SETUP.md", "utf8"), src = fs.readFileSync(F + "../lib/cuvori.mjs", "utf8");
  const line = setup.split("\n").find(l => l.includes("`STRIPE_WEBHOOK_SECRET` = whsec_")) || "";
  const ms = Number((/NOTICE_READ_MS = (\d+)/.exec(src) || [])[1]);
  const says = /up to 2,000 notices and for at most (\d+) seconds/.exec(line);
  const stale = [/whole list/i.test(line) && "SETUP.md: \"whole list\"", /The list is read to its end/.test(src) && "lib: \"read to its end\"", /Stripe's whole list is read/.test(src) && "lib: \"whole list is read\""].filter(Boolean);
  vuln(!ms || !says || Number(says[1]) * 1000 !== ms || stale.length,
    `W1 SETUP.md and the payment library on how much of Stripe's list is read -> the code's limit ${ms ? ms / 1000 + " s" : "none"}; SETUP.md says ${says ? says[0] : "nothing of it"}; old words: ${stale.join(", ") || "none"} (must: SETUP.md says up to 2,000 notices and the code's seconds, nobody says the whole list)`);
});

// ---------- F1 a top-up's note kept until its line is there (lines 4186-4196) ----------
await guard("F1", async () => {
  isolate();
  const c = mk({ amount_cents: 10000 }); await fund(fx, c); c.funded_at = ago(40 * DAY);
  const { s, pi } = await topupRefused(c, 2000);
  const before = topNoted(c, pi);
  refuseFund(); const again = await lib.applyPaidSession(s); hooks.db = null;    // the same paid page recorded again, its line refused again
  const kept = topNoted(c, pi);
  await lib.repairTopupLines();
  const owed = Number(s.metadata.fee_cents) - chargeOf(pi)._bt.fee;
  vuln(!before || !kept || fundLines(c, pi).length !== 1 || feeBack(pi) !== owed,
    `F1 a top-up of an Order paid 40 days ago, its line refused, then its paid page recorded again (${again}) with the line refused again -> note before ${before}, after ${kept}; the hourly run: ${fundLines(c, pi).length} line(s), card-fee surplus back ${feeBack(pi)} of ${owed} cents (must: the note stays while the line is missing, then 1 line and the surplus back)`);
});
await guard("F1b", async () => {
  // the first recording stopped between counting the top-up and writing its line: no note; recorded again, the line refused
  isolate();
  const c = mk({ amount_cents: 10000 }); await fund(fx, c); c.funded_at = ago(40 * DAY);
  const { s, pi } = await topupRefused(c, 2000);
  c.money_error = lib.dropNote(c.money_error, n => n.startsWith(`top-up ${pi} `));
  refuseFund(); await lib.applyPaidSession(s); hooks.db = null;
  const said = topNoted(c, pi);
  await lib.repairTopupLines();
  vuln(!said || fundLines(c, pi).length !== 1, `F1b the same with no note yet (the first recording stopped before writing it) -> recorded again: note ${said}; the hourly run: ${fundLines(c, pi).length} line(s) (must: the Order says the line is missing, then 1 line)`);
});
await guard("F1c", async () => {
  // recorded again, the line refused, and the look-up whether it landed gets no answer: never taken for "the line is there"
  isolate();
  const c = mk({ amount_cents: 10000 }); await fund(fx, c);
  const { s, pi } = await topupRefused(c, 2000);
  let refused = false;
  hooks.db = async (method, table, search, body) => {
    if (isFundSave(method, table, body)) { refused = true; return jsonRes(503, { message: "connection reset" }); }
    if (refused && method === "GET" && table === "order_payments" && String(search).includes(pi)) throw new TypeError("fetch failed");
    return null;
  };
  await lib.applyPaidSession(s); hooks.db = null;
  vuln(!refused || !topNoted(c, pi), `F1c the same paid page recorded again, its line refused and the look-up after it unanswered -> the save tried ${refused}; note still there ${topNoted(c, pi)} (must: the note stays: nothing says the line is there)`);
});

// ---------- F2 the first payment's line and a top-up's both missing (lines 1012-1013) ----------
await guard("F2", async () => {
  isolate();
  const c = mk({ amount_cents: 10000 }); refuseFund(); await fund(fx, c); hooks.db = null;
  const first = c.stripe_payment_intent;
  c.funded_at = ago(10); for (const k of DB.money_keys) if (String(k.scope).includes(first)) k.created_at = ago(10);
  const { pi } = await topupRefused(c, 2000);
  const j = await hourly();
  const lines = fundLines(c).length, back = feeBack(first) + feeBack(pi);
  let refund; try { await lib.refundToClient(c, 12000); refund = "done"; } catch (e) { refund = "refused: " + e.message.slice(0, 100); }
  vuln(lines !== 2 || back <= 0 || refund !== "done" || backFrom(first) + backFrom(pi) !== 12000,
    `F2 the first payment's line and a top-up's both refused -> after one hourly run: ${lines} line(s), card-fee surplus back ${back} cents; all €120 given back: ${refund}, back to the client ${backFrom(first) + backFrom(pi)} cents (must: 2 lines, the surplus back, 12000 given back)`);
});

// ---------- F3 a top-up's line added from Stripe's record carries Stripe's time (line 1142) ----------
await guard("F3", async () => {
  isolate(); DBQ.paging = true;                                                       // the database reads the payments in their order, as Supabase does
  const c = mk({ amount_cents: 10000 }); await fund(fx, c);
  const A = stripeTopup(c, 2000, { note: true, createdMin: 10 });                     // paid 10 minutes ago, its line missing
  c.amount_cents = 15000; c.price = 150; const rB = await fund(fx, c); const B = rB.session.payment_intent;   // paid now, its line saved
  await lib.repairTopupLines();
  const a = fundLines(c, A.pi)[0];
  await lib.refundToClient(c, 3000);
  vuln(!a || a.created_at !== stripeAt(chargeOf(A.pi).created) || backFrom(B) !== 3000 || backFrom(A.pi) !== 0,
    `F3 a €20 top-up paid 10 minutes ago whose line was added later, and a €30 one paid now; €30 given back -> the added line dated ${a ? a.created_at : "none"} (Stripe: ${stripeAt(chargeOf(A.pi).created)}); back from the €30 one ${backFrom(B)}, from the €20 one ${backFrom(A.pi)} (must: Stripe's time; 3000 from the latest payment, 0 from the earlier)`);
});

// ---------- U1-U23 the top-up lines the hourly run adds from Stripe's record (lines 1080-1200) ----------
await guard("U1", async () => {
  // the control: a counted top-up whose line is missing gets it, and the card-fee surplus goes back right away
  const x = await topupCase();
  const r = await lib.repairTopupLines();
  const l = fundLines(x.c, x.pi)[0] || {};
  vuln(r.added !== 1 || l.amount_cents !== 2000 || l.fee_cents !== 120 || l.connect_cents !== 5 || topNoted(x.c, x.pi) || feeBack(x.pi) !== 60 || l.fee_refund_cents !== 60,
    `U1 a counted €20 top-up whose line is missing -> added ${r.added}: ${l.amount_cents} + card fee ${l.fee_cents} + payout fee ${l.connect_cents}; note still there ${topNoted(x.c, x.pi)}; card-fee surplus back ${feeBack(x.pi)} of 60 at once (must: 1 line of 2000 + 120 + 5, the note gone, 60 back)`);
});
// each case: one thing about the payment says it is not this Order's counted top-up (or not yet): no line, the note stays
const notAdded = async (label, change, o = {}, t = {}) => {
  const x = await topupCase(o, t); await change(x);
  const r = await lib.repairTopupLines();
  vuln(fundLines(x.c, x.pi).length !== 0 || !topNoted(x.c, x.pi), `${label} -> ${fundLines(x.c, x.pi).length} line(s) added (${r.added}); note still there ${topNoted(x.c, x.pi)} (must: none, the note stays)`);
  return x;
};
await guard("U2", async () => {
  // recorded a moment ago (its own save may still be on its way): not yet; 10 minutes later it is
  const x = await notAdded("U2 a top-up recorded a moment ago", async () => {}, {}, { min: 0 });
  for (const k of DB.money_keys) if (k.scope === "apply:" + x.pi) k.created_at = ago(10);
  await lib.repairTopupLines();
  vuln(fundLines(x.c, x.pi).length !== 1, `U2b the same 10 minutes later -> ${fundLines(x.c, x.pi).length} line(s) (must: 1)`);
});
await guard("U3", () => notAdded("U3 a payment Cuvori never claimed for counting", async () => {}, {}, { claim: false }));
await guard("U4", () => notAdded("U4 a late payment waiting to go back", async (x) => { DB.money_keys.push({ scope: "late_refund:" + x.pi, key: "x", created_at: new Date().toISOString() }); }));
await guard("U5", () => notAdded("U5 Stripe says the payment is still processing", async (x) => { STRIPE.intents[x.pi].status = "processing"; }));
await guard("U6", () => notAdded("U6 Stripe's payment says it is a first payment, not a top-up", async (x) => { STRIPE.intents[x.pi].metadata.kind = "fund"; }));
await guard("U7", () => notAdded("U7 Stripe's payment names another Order", async (x) => { STRIPE.intents[x.pi].metadata.contract_id = mk().id; }));
await guard("U8", () => notAdded("U8 the payment was in dollars", async (x) => { chargeOf(x.pi).currency = "usd"; }));
await guard("U9", () => notAdded("U9 the payment page belongs to another Order", async (x) => { STRIPE.sessions[x.cs].client_reference_id = uuid(); }));
await guard("U10", () => notAdded("U10 the page's total is not its price, card fee and payout fee", async (x) => { STRIPE.sessions[x.cs].amount_total += 100; STRIPE.intents[x.pi].amount_received += 100; }));
await guard("U11", () => notAdded("U11 Stripe received another amount than the page's total", async (x) => { STRIPE.intents[x.pi].amount_received -= 1; }));
await guard("U12", async () => {
  // the Order counts other top-ups whose lines are missing: one known only by its note (its history line missing too), and this
  // one claimed but never counted. The gap is the other one's, never this payment's
  isolate();
  const c = mk({ amount_cents: 10000 }); await fund(fx, c);
  const X = stripeTopup(c, 3000, { event: false, note: true, min: 0 });               // counted, recorded a moment ago
  const Y = stripeTopup(c, 2000, { counted: false, event: false, note: false });      // claimed, never counted
  await lib.repairTopupLines();
  vuln(fundLines(c, Y.pi).length !== 0, `U12 a €30 top-up counted (known only by its note) and a €20 one never counted -> the €20 one's line ${fundLines(c, Y.pi).length} (must: none: the €30 one is what the Order counts)`);
});
await guard("U12b", async () => {
  // the same, the other top-up known only by its history line (its note gone): the gap is still the other one's
  isolate();
  const c = mk({ amount_cents: 10000 }); await fund(fx, c);
  const X = stripeTopup(c, 3000, { event: true, note: false, min: 0 });               // counted, recorded a moment ago
  const Y = stripeTopup(c, 2000, { counted: false, event: false, note: false });      // claimed, never counted
  await lib.repairTopupLines();
  vuln(fundLines(c, Y.pi).length !== 0, `U12b a €30 top-up counted (known only by its history line) and a €20 one never counted -> the €20 one's line ${fundLines(c, Y.pi).length} (must: none)`);
});
await guard("U13", async () => {
  // the line can't be saved now: the note stays, and the Order counts as failing (it is tried less often)
  const x = await topupCase();
  refuseFund(); await lib.repairTopupLines(); hooks.db = null;
  vuln(fundLines(x.c, x.pi).length !== 0 || !topNoted(x.c, x.pi), `U13 the hourly run can't save the top-up's line -> lines ${fundLines(x.c, x.pi).length}; note still there ${topNoted(x.c, x.pi)} (must: 0, the note stays)`);
});
await guard("U14", async () => {
  // a top-up that can't be added: its Order counts as failing (one key, "retry:topupline:<Order>")
  const x = await topupCase();
  chargeOf(x.pi).currency = "usd"; await lib.repairTopupLines();
  const k = retryKey("topupline", x.c.id);
  vuln(!k, `U14 a noted top-up that can't be added -> its retry mark ${k ? k.key : "none"} (must: one: it failed)`);
});
await guard("U15", async () => {
  // the note behind a chargeback's note, the Order paid 40 days ago: found all the same
  const x = await topupCase();
  x.c.funded_at = ago(40 * DAY); x.c.money_error = lib.addNote(x.c.money_error, PULLBACK);
  await lib.repairTopupLines();
  vuln(fundLines(x.c, x.pi).length !== 1, `U15 a top-up's note behind a chargeback's, the Order paid 40 days ago -> ${fundLines(x.c, x.pi).length} line(s) (must: 1)`);
});
await guard("U16", async () => {
  // 20 Orders at the new prices with such a note come first in the list, then one at today's prices: it gets its line
  isolate(); V56.on = true; DBQ.paging = true;
  for (let i = 0; i < 20; i++) mk({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14, status: "funded", funded_cents: 10000, funded_at: ago(60 * DAY), money_error: TNOTE("pi_dec14p2" + i) });
  const c = mk({ id: "ffffffff-ffff-4fff-8fff-fffffffffffe", amount_cents: 10000 }); await fund(fx, c); c.funded_at = ago(40 * DAY);
  const T = stripeTopup(c, 2000, { note: true });
  await lib.repairTopupLines();
  vuln(fundLines(c, T.pi).length !== 1, `U16 20 Orders at the new prices noted first, then one at today's prices -> its top-up line ${fundLines(c, T.pi).length} (must: 1: the new prices' Orders are not on today's list)`);
});
await guard("U17", async () => {
  // the Order's lock is taken (a payout under way): nothing this run; the next run adds the line
  const x = await topupCase();
  DB.money_keys.push({ scope: `lock:${x.c.id}`, key: "claim:busy", created_at: new Date().toISOString() });
  await lib.repairTopupLines(); const busy = fundLines(x.c, x.pi).length;
  DB.money_keys = DB.money_keys.filter(k => k.scope !== `lock:${x.c.id}`);
  await lib.repairTopupLines();
  vuln(busy !== 0 || fundLines(x.c, x.pi).length !== 1, `U17 the Order busy with another money step -> lines ${busy}; after it, ${fundLines(x.c, x.pi).length} (must: 0, then 1)`);
});
await guard("U18", async () => {
  // a payment of the other Stripe mode: Stripe is not asked about the Order at all
  const x = await topupCase(); x.c.paid_mode = "live";
  asked.length = 0; counting(); await lib.repairTopupLines(); hooks.stripe = null;
  const q = asked.filter(a => a.includes(`contract_${x.c.id}`) || a.includes(x.pi));
  vuln(q.length || fundLines(x.c, x.pi).length, `U18 an Order paid in the other Stripe mode -> Stripe asked ${q.length} time(s) about it; lines ${fundLines(x.c, x.pi).length} (must: 0, 0: these keys can't see it)`);
});
await guard("U19", async () => {
  // the first payment's line is missing and can't be added: its top-ups wait without asking Stripe
  isolate();
  const c = mk({ amount_cents: 10000 }); refuseFund(); await fund(fx, c); hooks.db = null;
  STRIPE.intents[c.stripe_payment_intent].metadata = { ...STRIPE.intents[c.stripe_payment_intent].metadata, contract_id: uuid() };   // its record can't be matched
  c.funded_at = ago(10);
  const T = stripeTopup(c, 2000, { note: true });
  asked.length = 0; counting(); await lib.repairTopupLines(); hooks.stripe = null;
  const q = asked.filter(a => a.includes(`contract_${c.id}`) || a.includes(T.pi));
  vuln(q.length || fundLines(c, T.pi).length || retryKey("topupline", c.id), `U19 a top-up of an Order whose first line can't be added -> Stripe asked ${q.length} time(s) about it; lines ${fundLines(c, T.pi).length}; counted as failing ${!!retryKey("topupline", c.id)} (must: 0, 0, no: it waits for the first line)`);
});
await guard("U20", async () => {
  // a card hold that was let go (never charged) in the Order's group: never taken for a top-up, Stripe not asked about it
  const x = await topupCase();
  const hold = "pi_dec14hold", hch = "ch_dec14hold";
  STRIPE.intents[hold] = { id: hold, amount: 2125, amount_received: 0, latest_charge: hch, status: "canceled", transfer_group: `contract_${x.c.id}`, metadata: { contract_id: x.c.id, kind: "topup" }, created: now() - 1200 };
  STRIPE.charges[hch] = { id: hch, currency: "eur", amount: 2125, amount_refunded: 2125, refunded: true, sourced: 0, payment_intent: hold, captured: false, balance_transaction: null, created: now() - 1200, transfer_group: `contract_${x.c.id}` };
  DB.money_keys.push({ scope: "apply:" + hold, key: "claim:dec14", created_at: ago(20) });
  asked.length = 0; counting(); await lib.repairTopupLines(); hooks.stripe = null;
  const q = asked.filter(a => a.includes(hold));
  vuln(q.length || fundLines(x.c, hold).length || fundLines(x.c, x.pi).length !== 1, `U20 a card hold let go in the Order's group -> Stripe asked about it ${q.length} time(s); its lines ${fundLines(x.c, hold).length}; the real top-up's ${fundLines(x.c, x.pi).length} (must: 0, 0, 1)`);
});
await guard("U21", async () => {
  // Stripe's list of payment pages gives another payment's page as well: this payment's own page is the one used
  const x = await topupCase();
  const other = mk(); const ocs = "cs_dec14other";
  STRIPE.sessions[ocs] = { id: ocs, object: "checkout.session", created: now(), status: "complete", payment_status: "paid", payment_intent: "pi_dec14other", client_reference_id: other.id, amount_total: 999, currency: "eur", metadata: { contract_id: other.id, kind: "topup", amount_cents: "900", fee_cents: "99", connect_cents: "0" } };
  counting(async (path, method, p) => (path === "/checkout/sessions" && method === "GET" ? [200, { object: "list", has_more: false, data: [STRIPE.sessions[ocs], STRIPE.sessions[x.cs]] }] : null));
  await lib.repairTopupLines(); hooks.stripe = null;
  const l = fundLines(x.c, x.pi)[0];
  vuln(!l || l.amount_cents !== 2000, `U21 Stripe's list of pages has another payment's page first -> line ${l ? l.amount_cents : "none"} (must: 2000, from this payment's own page)`);
});
await guard("U22", async () => {
  // the Order's first payment just made, its line missing; a top-up claimed but never counted; a chargeback on it: the top-up
  // is not taken for the Order's money (the first line comes first)
  isolate();
  const c = mk({ amount_cents: 10000 }); refuseFund(); await fund(fx, c); hooks.db = null;
  const Y = stripeTopup(c, 2000, { counted: false, event: false, note: false });
  STRIPE.disputes[Y.ch] = { status: "needs_response" };
  await call(fx.webhook, req("POST", "x", signed({ type: "charge.dispute.created", data: { object: { id: "dp_" + Y.ch, object: "dispute", charge: Y.ch, payment_intent: Y.pi, amount: Y.total, status: "needs_response", reason: "fraudulent" } } })));
  vuln(fundLines(c, Y.pi).length !== 0, `U22 a chargeback on a top-up never counted, the Order's first line missing -> the top-up's line ${fundLines(c, Y.pi).length} (must: none)`);
});
await guard("U23", async () => {
  // an Order at the new prices, a chargeback on a payment whose page charged a card fee: not taken for the Order's top-up
  isolate(); V56.on = true;
  const c = mk({ amount_cents: 10000, pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14 }); await fund(fx, c);
  const Y = stripeTopup(c, 2000, { fee: 100, connect: 0, note: false });
  STRIPE.disputes[Y.ch] = { status: "needs_response" };
  await call(fx.webhook, req("POST", "x", signed({ type: "charge.dispute.created", data: { object: { id: "dp_" + Y.ch, object: "dispute", charge: Y.ch, payment_intent: Y.pi, amount: Y.total, status: "needs_response", reason: "fraudulent" } } })));
  vuln(c.pricing_version !== 2 || fundLines(c, Y.pi).length !== 0, `U23 an Order at the new prices, a chargeback on a payment whose page charged a €1.00 card fee -> its line ${fundLines(c, Y.pi).length} (must: none: no payment at the new prices charges a card fee)`);
});

// ---------- M1-M13 the payout and re-payment lines the hourly run adds (lines 1206-1329) ----------
const msLines = (m) => DB.order_payments.filter(p => p.kind === "release" && p.milestone_id === m.id);
const releaseSave = (method, table, body) => method === "POST" && table === "order_payments" && /"kind":"release"/.test(String(body || ""));
const refuseRelease = (also = () => true) => { hooks.db = async (method, table, search, body) => (releaseSave(method, table, body) && also(String(body)) ? jsonRes(503, { message: "connection reset" }) : null); };
const msNoted = (c) => lib.hasNote(c.money_error, n => n.startsWith(lib.MS_LINE_NOTE));
// a €100 Order in two €50 parts, paid; part 1 approved and paid out `min` minutes ago, its line refused (the Order's note says so)
async function partCase({ min = 10 } = {}) {
  isolate();
  const c = mk({ has_milestones: true }); await fund(fx, c);
  const ms = [1, 2].map(i => ({ id: uuid(), order_id: c.id, title: "Part " + i, amount_cents: 5000, status: "submitted", position: i }));
  DB.order_milestones.push(...ms); const m = ms[0];
  refuseRelease(); const r = await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id, milestone_id: m.id } })); hooks.db = null;
  if (r.status !== 200 || m.status !== "released" || msLines(m).length || !msNoted(c)) throw new Error(`the part was not set up: ${r.status} ${m.status} ${msLines(m).length} ${c.money_error}`);
  m.released_at = ago(min);
  return { c, m, ms, t: STRIPE.transfers.find(x => x.id === m.transfer_ref) };
}
await guard("M1", async () => {
  // the control, then a part paid out 10 days ago whose line is missing with no note: found by its date
  const x = await partCase(); await lib.repairPayoutLines();
  const a = { lines: msLines(x.m).length, noted: msNoted(x.c) };
  const y = await partCase({ min: 10 * DAY }); y.c.money_error = null; await lib.repairPayoutLines();
  vuln(a.lines !== 1 || a.noted || msLines(y.m).length !== 1, `M1 a part's payout line missing -> ${a.lines} line(s), note still there ${a.noted}; one paid out 10 days ago with no note -> ${msLines(y.m).length} (must: 1, gone, 1)`);
});
await guard("M2", async () => {
  // an Order that has failed for a day waits for its next try, even when its part was paid out lately
  const x = await partCase({ min: 10 * DAY });
  DB.money_keys.push({ scope: `retry:msline:${x.c.id}`, key: JSON.stringify({ tries: 30, next: ago(-60) }), created_at: ago(DAY) });
  await lib.repairPayoutLines();
  vuln(msLines(x.m).length !== 0, `M2 a noted Order failing for a day (its next try in an hour), its part paid out 10 days ago -> ${msLines(x.m).length} line(s) now (must: 0: it waits its turn)`);
});
await guard("M3", () => (async () => { const x = await partCase(); x.c.paid_mode = "live"; await lib.repairPayoutLines(); vuln(msLines(x.m).length !== 0, `M3 a part paid out in the other Stripe mode -> ${msLines(x.m).length} line(s) (must: 0: these keys can't see it)`); })());
await guard("M4", async () => {
  // Stripe's transfer is not the part's: another amount, then another part's: no line, the note stays, and the Order counts as failing
  const x = await partCase(); x.t.amount = 4999; await lib.repairPayoutLines();
  const a = { lines: msLines(x.m).length, noted: msNoted(x.c), failing: !!retryKey("msline", x.c.id) };
  const y = await partCase(); y.t.metadata = { ...y.t.metadata, milestone_id: y.ms[1].id }; await lib.repairPayoutLines();
  vuln(a.lines || !a.noted || !a.failing || msLines(y.m).length || !msNoted(y.c),
    `M4 the part's transfer at Stripe of 49.99 -> ${a.lines} line(s), note ${a.noted}, failing ${a.failing}; one naming the other part -> ${msLines(y.m).length}, note ${msNoted(y.c)} (must: 0, stays, yes; 0, stays)`);
});
await guard("M5", async () => {
  // both parts paid out, both lines missing; the second one's transfer doesn't match: the first gets its line, the note stays
  const x = await partCase(); const m2 = x.ms[1];
  refuseRelease(); await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: x.c.id, milestone_id: m2.id } })); hooks.db = null;
  m2.released_at = ago(10); STRIPE.transfers.find(t => t.id === m2.transfer_ref).amount = 4999;
  await lib.repairPayoutLines();
  vuln(msLines(x.m).length !== 1 || msLines(m2).length !== 0 || !msNoted(x.c), `M5 two parts' lines missing, the second's transfer not its own amount -> lines ${msLines(x.m).length} and ${msLines(m2).length}; note still there ${msNoted(x.c)} (must: 1, 0, stays)`);
});
await guard("M6", async () => {
  // the counter is behind (it does not count the payout either), and another step counts something at that very moment: the
  // counter is never written over
  const x = await partCase(); x.c.released_cents = 0;
  hooks.db = async (method, table, search, body) => { if (method === "PATCH" && table === "contracts" && /released_cents/.test(String(body || "")) && String(search).includes(x.c.id)) x.c.released_cents = 1234; return null; };
  await lib.repairPayoutLines(); hooks.db = null;
  vuln(x.c.released_cents !== 1234, `M6 the payout counter raised while another step changed it -> counter ${x.c.released_cents} (must: 1234: the other step's count is never written over)`);
});
await guard("M7", async () => {
  // a part paid out, pulled back after a chargeback and paid again (Cuvori won it); the second part's line missing: the counter
  // already counts it (the pull-back is on the lines too), so it is not raised again
  isolate();
  const c = mk({ has_milestones: true, status: "funded", funded_cents: 10000, released_cents: 10000, funded_at: ago(30) });
  const A = { id: uuid(), order_id: c.id, title: "Part 1", amount_cents: 5000, status: "released", position: 1, released_at: ago(20), transfer_ref: "tr_dec14a" };
  const B = { id: uuid(), order_id: c.id, title: "Part 2", amount_cents: 5000, status: "released", position: 2, released_at: ago(10), transfer_ref: "tr_dec14b" };
  DB.order_milestones.push(A, B);
  const tr = (id, amount, md, rev = 0) => STRIPE.transfers.push({ id, object: "transfer", created: now() - 600, amount, currency: "eur", destination: "acct_x", reversed: rev >= amount, amount_reversed: rev, contract: c.id, transfer_group: `contract_${c.id}`, metadata: { contract_id: c.id, ...md } });
  tr("tr_dec14a", 5000, { milestone_id: A.id }, 5000); tr("tr_dec14r", 5000, { purpose: "retransfer_dp_dec14" }); tr("tr_dec14b", 5000, { milestone_id: B.id });
  const line = (kind, amount, ref, extra = {}) => DB.order_payments.push({ id: uuid(), created_at: ago(15), order_id: c.id, provider: "stripe", status: "succeeded", kind, amount_cents: amount, provider_ref: ref, ...extra });
  line("release", 5000, "tr_dec14a", { milestone_id: A.id }); line("reversal", 5000, "tr_dec14a", { note: "chargeback dp_dec14" }); line("release", 5000, "tr_dec14r", { note: "chargeback_won" });
  c.money_error = `${lib.MS_LINE_NOTE}${B.id} (the hourly run adds it from Stripe's record; if this note stays, check by hand)`;
  await lib.repairPayoutLines();
  vuln(msLines(B).length !== 1 || c.released_cents !== 10000, `M7 a part paid out, pulled back and paid again, the other part's line missing -> its line ${msLines(B).length}; payout counter ${c.released_cents} (must: 1, 10000: never counted twice)`);
});
await guard("M8", async () => {
  // the new prices, a part paid out in parts (money held apart) that don't add up to it: no line
  isolate(); V56.on = true;
  const c = mk({ has_milestones: true, pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14, status: "funded", funded_cents: 10000, released_cents: 0, funded_at: ago(30) });
  const m = { id: uuid(), order_id: c.id, title: "Part 1", amount_cents: 5000, status: "released", position: 1, released_at: ago(10), transfer_ref: "tr_dec14p1" };
  DB.order_milestones.push(m);
  for (const [id, i] of [["tr_dec14p1", 1], ["tr_dec14p2", 2]]) STRIPE.transfers.push({ id, object: "transfer", created: now() - 600, amount: 2000, currency: "eur", destination: "acct_x", reversed: false, amount_reversed: 0, contract: c.id, transfer_group: `contract_${c.id}`, metadata: { contract_id: c.id, milestone_id: m.id, purpose: "release", part: String(i), payout_total_cents: "5000" } });
  c.money_error = `${lib.MS_LINE_NOTE}${m.id} (the hourly run adds it from Stripe's record; if this note stays, check by hand)`;
  await lib.repairPayoutLines();
  vuln(msLines(m).length !== 0 || c.released_cents !== 0, `M8 a €50 part paid in two parts of €20 at Stripe -> lines ${msLines(m).length}; payout counter ${c.released_cents} (must: 0, 0: the parts don't add up to it)`);
});
await guard("M9", async () => {
  // a part that can't get its line: its Order counts as failing
  const x = await partCase(); x.t.amount = 4999; await lib.repairPayoutLines();
  vuln(!retryKey("msline", x.c.id), `M9 a part's line that can't be added -> retry mark ${retryKey("msline", x.c.id) ? "yes" : "none"} (must: yes)`);
});
// a won chargeback whose re-payment line was refused (the Order's note says so)
async function repayCase() {
  isolate();
  const dispute = (type, ch, extra = {}) => signed({ type, data: { object: { id: "dp_" + ch.id, object: "dispute", charge: ch.id, payment_intent: ch.payment_intent, amount: ch.amount, status: "needs_response", reason: "fraudulent", ...extra } } });
  const c = mk(); await fund(fx, c); c.status = "delivered";
  await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
  const ch = chargeOf(c.stripe_payment_intent); STRIPE.disputes[ch.id] = { status: "needs_response" };
  await call(fx.webhook, req("POST", "x", dispute("charge.dispute.created", ch)));
  STRIPE.disputes[ch.id] = { status: "won" };
  refuseRelease(b => /chargeback_won/.test(b)); await call(fx.webhook, req("POST", "x", dispute("charge.dispute.closed", ch, { status: "won" }))); hooks.db = null;
  const repay = STRIPE.transfers.filter(t => t.metadata.contract_id === c.id && /^retransfer_/.test(t.metadata.purpose || ""));
  if (!lib.hasNote(c.money_error, n => n.startsWith(lib.REPAY_LINE_NOTE)) || repay.length !== 1) throw new Error(`the re-payment was not set up: ${c.money_error}, ${repay.length}`);
  return { c, t: repay[0] };
}
const repayLines = (c) => DB.order_payments.filter(p => p.order_id === c.id && p.kind === "release" && p.note === "chargeback_won");
const repayNoted = (c) => lib.hasNote(c.money_error, n => n.startsWith(lib.REPAY_LINE_NOTE));
await guard("M10", async () => {
  // a re-payment pulled back (reversed) before the real one: the real one gets the line
  const x = await repayCase();
  STRIPE.transfers.splice(STRIPE.transfers.indexOf(x.t), 0, { ...x.t, id: "tr_dec14gone", reversed: true, amount_reversed: x.t.amount });
  await lib.repairPayoutLines();
  const l = repayLines(x.c);
  vuln(l.length !== 1 || l[0].provider_ref !== x.t.id, `M10 a re-payment reversed at Stripe, then the real one -> lines ${l.length} for ${l.map(y => y.provider_ref === x.t.id ? "the real one" : y.provider_ref).join(", ") || "none"} (must: 1, the real one)`);
});
await guard("M11", async () => {
  // another payout of the Order (not the re-payment) listed first: never taken for it
  const x = await repayCase();
  STRIPE.transfers.splice(STRIPE.transfers.indexOf(x.t), 0, { ...x.t, id: "tr_dec14split", metadata: { ...x.t.metadata, purpose: "split" } });
  await lib.repairPayoutLines();
  const l = repayLines(x.c);
  vuln(l.length !== 1 || l[0].provider_ref !== x.t.id, `M11 another payout of the Order listed before the re-payment -> lines ${l.length} for ${l.map(y => y.provider_ref === x.t.id ? "the re-payment" : y.provider_ref).join(", ") || "none"} (must: 1, the re-payment)`);
});
await guard("M12", async () => {
  // the re-payment's line can't be saved now: the note stays
  const x = await repayCase();
  refuseRelease(); await lib.repairPayoutLines(); hooks.db = null;
  vuln(repayLines(x.c).length !== 0 || !repayNoted(x.c), `M12 the re-payment's line refused again -> lines ${repayLines(x.c).length}; note still there ${repayNoted(x.c)} (must: 0, stays)`);
});
await guard("M13", async () => {
  // a re-payment line already there (an earlier run's) and its note back: nothing is added, and none is counted as added
  const x = await repayCase();
  const r1 = await lib.repairPayoutLines();
  x.c.money_error = lib.addNote(x.c.money_error, `${lib.REPAY_LINE_NOTE}${x.t.id} (the hourly run adds it from Stripe's record; if this note stays, check by hand)`);
  const r2 = await lib.repairPayoutLines();
  vuln(r1.added !== 1 || r2.added !== 0 || repayLines(x.c).length !== 1 || repayNoted(x.c), `M13 a re-payment line added, then its note back -> added ${r1.added}, then ${r2.added}; lines ${repayLines(x.c).length}; note ${repayNoted(x.c)} (must: 1, 0, 1, gone)`);
});

console.log(out.join("\n"));
const badN = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${badN} vulnerable, ${out.filter(l => l.startsWith("safe")).length} safe`);
process.exit(badN ? 1 : 0);
