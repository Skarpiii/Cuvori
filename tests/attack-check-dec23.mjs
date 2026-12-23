// Check of 22-23 December 2026: lines 423-809 of netlify/lib/cuvori.mjs, and what every payment step does with them.
// Three ways an Order was paid out, or a payment lost, without a word to the owner:
// K  Stripe sends a notice only to a destination that is switched on and has that kind ticked, and calls "not delivered" only
//    what it tried to deliver. With Cuvori's destination switched off, deleted or a kind not ticked, a chargeback or a refund
//    made in Stripe's dashboard was therefore on no list, nothing was held, and the Order was paid out. Now Stripe is asked
//    about the Order's own payments right before an automatic payout, and before the client's approval or Cuvori's decision pays out
//    (every try of those since update 89: attack-check-dec23b.mjs).
//    K1 a whole Order on its date; K2 a part on its date; K3 a payout that had started and stopped; K4 a chargeback on the
//    price increase's payment; K5 Stripe not answering about the payment: the payout waits, and goes out the next hour;
//    K6 nothing wrong (nothing refunded, the card-fee surplus back, a chargeback or an inquiry decided for Cuvori): paid in
//    full, no note; K7 the bank only asks: waits; K8 a chargeback the bank already decided for the client; K9 a refund of a
//    part of the money; K10 the client's approval, of a whole Order and of a part; K11 the approval goes through when Stripe
//    does not answer that one question; K12 Cuvori's decision for the freelancer, the same way; K13 what Cuvori knows already is not said as found;
//    K14 the bank's decision on a chargeback, its notice not sent either: Stripe is asked about every open chargeback, so the
//    Order is never frozen for good; K15 the same when one answer failed half-way through recording it.
// L  When Cuvori could not find out which notices are missing (Stripe or the database not answering), the last finding stood,
//    and with none the Orders were paid out. Now they wait until the next hour, and the admin page says so.
//    L1 every step of the question failing in every way; L2 a finding that could not be saved; L3 the finding of missing
//    notices is not replaced by "could not find out"; L4 the note keeps its first time, and goes once Stripe answers;
//    L5 what a person decided goes on; L6 a kept finding in a form Cuvori never writes is not one.
// M  A success with nothing in it from the database was read as "there is no such row". M1 every kind of question and write;
//    M2 an Order in two parts closed with a part unpaid; M3 a price increase sent back but counted; M4 a chargeback's notice
//    answered "received" and not recorded; M5 "pause new payments" not seen.
// N  SETUP.md says how the destination must be, and what the admin page's new note means.
// Run: node tests/attack-check-dec23.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, users, hooks, req, call, mk, fns, signed, reset, fund, pay, past, onlyDue } = H;
const lib = await import(H.F + "../lib/cuvori.mjs");
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const fx = await fns();
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(String).join(" ").slice(0, 300));
STRIPE.balance = 50_000_000_000;
const now = () => Math.floor(Date.now() / 1000);
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { reset(); V56.on = false; STRIPE.events = []; } };
const hourly = async () => (await call(fx.autoRelease, req("POST", "x", {}))).json || {};
const MISSED = "hourly:notices_missed";
const clearNotices = () => { DB.money_keys = DB.money_keys.filter(k => !String(k.scope).startsWith("notice-") && k.scope !== MISSED); STRIPE.events = []; };
const adminNotes = async () => ((await call(fx.status, req("GET", "x", { token: "tok_adm" }))).json || {}).settingsNotes || [];
const paidOut = (c) => STRIPE.transfers.filter(t => t.contract === c.id).reduce((a, t) => a + t.amount - (t.amount_reversed || 0), 0);
const row = (c) => DB.contracts.find(r => r.id === c.id);
const parts = (c) => DB.order_milestones.filter(m => m.order_id === c.id);
const chargeOf = (pi) => STRIPE.charges[STRIPE.intents[pi].latest_charge];
let n = 0; const eid = () => "evt_1Dec23" + String(++n).padStart(6, "0");
const ready = () => { STRIPE.accounts.acct_1EditorAAAAAAAA.payouts_enabled = true; DB.payout_details.find(p => p.id === users.ed.id).stripe_payouts_enabled = true; };
const PLAN2 = { pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14 };
const GETS = { 1: 10000, 2: 9500 };                       // what the freelancer of a 100.00 Order gets at each price plan
async function funded(plan, o = {}) { ready(); V56.on = plan === 2; const c = mk({ amount_cents: 10000, ...(plan === 2 ? PLAN2 : {}), ...o }); const r = await fund(fx, c); if (!row(c) || row(c).status !== "funded") throw new Error("not funded: " + JSON.stringify(r.webhook || r.checkout)); return row(c); }
async function due(plan, o = {}) { const c = await funded(plan, o); Object.assign(c, { status: "delivered", delivered_at: past(400), auto_release_at: past(1) }); onlyDue(c); return c; }
// an Order in two parts, 60.00 and 40.00, the first handed in with its review period over (or not)
async function inParts(plan, isDue = true) {
  const c = await funded(plan, { has_milestones: true });
  const id = () => (typeof crypto !== "undefined" ? crypto : globalThis.crypto).randomUUID();
  const base = { order_id: c.id, currency: "EUR", transfer_ref: null, approved_at: null, released_at: null, created_at: past(500) };
  DB.order_milestones.push({ ...base, id: id(), position: 1, title: "one", amount_cents: 6000, status: "submitted", submitted_at: past(400), auto_release_at: isDue ? past(1) : past(-200) },
                           { ...base, id: id(), position: 2, title: "two", amount_cents: 4000, status: "pending", submitted_at: null, auto_release_at: null });
  onlyDue(c); return c;
}
// what happened at Stripe without a notice: no destination was switched on for it, so its event is delivered to nobody and
// is not "undelivered" either (pending_webhooks 0)
const unsent = (type) => STRIPE.events.push({ id: eid(), type, created: now() - 7200, pending_webhooks: 0 });
function chargeback(pi, status = "needs_response") {
  const ch = chargeOf(pi), d = { id: "dp_1Dec23" + String(++n).padStart(5, "0"), object: "dispute", charge: ch.id, payment_intent: pi, amount: ch.amount, currency: "eur", status, reason: "fraudulent" };
  STRIPE.disputes[ch.id] = d; STRIPE.disputeObjs = STRIPE.disputeObjs || {}; STRIPE.disputeObjs[d.id] = d; ch.disputed = true; unsent("charge.dispute.created"); return d;
}
function dashboardRefund(pi, cents = null) {
  const ch = chargeOf(pi), amount = cents ?? ch.amount - (ch.amount_refunded || 0);
  STRIPE.refunds.push({ id: "re_1Dec23" + String(++n).padStart(5, "0"), object: "refund", charge: ch.id, payment_intent: pi, amount, status: "succeeded", metadata: {}, created: now() - 7200 });
  ch.amount_refunded = (ch.amount_refunded || 0) + amount; ch.refunded = ch.amount_refunded >= ch.amount; unsent("charge.refunded");
}
const DEST = /destination/;                               // the Order's note names Cuvori's destination at Stripe
const state = (c) => `Order ${row(c).status}${row(c).chargeback_status ? "/" + row(c).chargeback_status : ""}`;

// ---------- K1: a whole Order on its date ----------
for (const plan of [1, 2]) for (const what of ["chargeback", "chargeback, the charge without its 'disputed' mark", "refund of everything"]) await guard("K1", async () => {
  clearNotices(); const c = await due(plan);
  if (what.startsWith("chargeback")) { chargeback(c.stripe_payment_intent); if (what !== "chargeback") delete chargeOf(c.stripe_payment_intent).disputed; } else dashboardRefund(c.stripe_payment_intent);
  await hourly(); await hourly(); const x = row(c);
  const recorded = what.startsWith("chargeback") ? x.chargeback_status === "open" && x.status === "delivered" : x.status === "refunded";
  vuln(paidOut(c) !== 0 || !recorded || !DEST.test(x.money_error || ""),
    `K1 plan ${plan}, ${what} while Cuvori's destination was switched off, the Order due on its date -> paid out ${paidOut(c)}, ${state(c)}, note about the destination: ${DEST.test(x.money_error || "") ? "yes" : "NONE"} (must: 0, recorded, yes)`);
});
// ---------- K2: a part on its date ----------
for (const plan of [1, 2]) for (const what of ["chargeback", "refund of everything"]) await guard("K2", async () => {
  clearNotices(); const c = await inParts(plan);
  if (what === "chargeback") chargeback(c.stripe_payment_intent); else dashboardRefund(c.stripe_payment_intent);
  const j = await hourly(); await hourly(); const x = row(c);
  const recorded = what === "chargeback" ? x.chargeback_status === "open" : x.status === "refunded";
  vuln(paidOut(c) !== 0 || !recorded || j.failed !== 0, `K2 plan ${plan}, ${what} while the destination was off, a part due on its date -> paid out ${paidOut(c)}, ${state(c)}, said as failed ${j.failed} (must: 0, recorded, 0)`);
});
// ---------- K3: a payout on its date that had started and stopped at Stripe ----------
for (const plan of [1, 2]) for (const what of ["chargeback", "refund of everything"]) await guard("K3", async () => {
  clearNotices(); const c = await due(plan);
  hooks.stripe = async (p, m) => (p === "/transfers" && m === "POST" ? [400, { error: { type: "invalid_request_error", code: "balance_insufficient", message: "You have insufficient funds" } }] : null);
  await hourly(); hooks.stripe = null; const between = row(c).status; row(c).resolved_at = past(1);
  if (what === "chargeback") chargeback(c.stripe_payment_intent); else dashboardRefund(c.stripe_payment_intent);
  const j = await hourly(), recorded = what === "chargeback" ? row(c).chargeback_status === "open" : row(c).status === "refunded";
  vuln(between !== "releasing" || paidOut(c) !== 0 || !recorded || j.failed !== 0, `K3 plan ${plan}, the payout started and Stripe refused it (Order ${between}), then a ${what} with the destination off -> paid out ${paidOut(c)}, ${state(c)}, said as failed ${j.failed} (must: 0, recorded, 0)`);
});
// ---------- K4: the chargeback is on the price increase's payment ----------
for (const plan of [1, 2]) await guard("K4", async () => {
  clearNotices(); const c = await funded(plan); row(c).amount_cents = 12000; row(c).price = 120; row(c).stripe_checkout_id = null;
  const r = await fund(fx, row(c)); const top = r.session && r.session.payment_intent;
  Object.assign(row(c), { status: "delivered", delivered_at: past(400), auto_release_at: past(1) }); onlyDue(row(c));
  if (!top || row(c).funded_cents !== 12000) { vuln(true, `K4 plan ${plan}: the increase was not paid in (${JSON.stringify(r.checkout && r.checkout.json)})`); return; }
  chargeback(top); await hourly();
  vuln(paidOut(c) !== 0 || row(c).chargeback_status !== "open", `K4 plan ${plan}, a chargeback on the 20.00 increase's payment, the destination off -> paid out ${paidOut(c)}, ${state(c)} (must: 0, recorded)`);
});
for (const plan of [1, 2]) await guard("K4", async () => {
  clearNotices(); const c = await due(plan); DB.order_payments = DB.order_payments.filter(p => !(p.order_id === c.id && p.kind === "fund")); chargeback(c.stripe_payment_intent); await hourly();
  vuln(paidOut(c) !== 0 || row(c).chargeback_status !== "open", `K4 plan ${plan}, a chargeback on the first payment, its line missing in the books, the destination off -> paid out ${paidOut(c)}, ${state(c)} (must: 0, recorded)`);
});
// ---------- K5: Stripe not answering about the payment ----------
const cut = () => { throw new TypeError("fetch failed"); };
const stripeFails = { "500": () => [500, { error: { message: "x" } }], "429": () => [429, { error: { message: "x" } }], "no answer": cut, "the payment without its charge": () => [200, { id: "pi_x", object: "payment_intent", latest_charge: null }], "nothing": () => [200, null],
  "the charge of another payment": (pi) => [200, { id: pi, latest_charge: { ...chargeOf(pi), payment_intent: "pi_another" } }], "a charge without what was refunded": (pi) => [200, { id: pi, latest_charge: { ...chargeOf(pi), amount_refunded: undefined } }], "a charge without its id": (pi) => [200, { id: pi, latest_charge: { ...chargeOf(pi), id: undefined } }] };
for (const plan of [1, 2]) for (const [name, answer] of Object.entries(stripeFails)) await guard("K5", async () => {
  clearNotices(); const c = await due(plan), pi = c.stripe_payment_intent; let asked = 0;
  hooks.stripe = async (p, m) => (m === "GET" && p === "/payment_intents/" + pi ? (asked++, answer(pi)) : null);
  await hourly(); const first = paidOut(c), was = row(c).status; hooks.stripe = null; await hourly();
  vuln(!asked || first !== 0 || was !== "delivered" || paidOut(c) !== GETS[plan], `K5 plan ${plan}, asking Stripe about the payment: ${name} -> asked ${asked > 0 ? "yes" : "NO"}, paid out ${first} (Order ${was}), the next hour ${paidOut(c)} (must: asked, 0, still delivered, then ${GETS[plan]})`);
});
for (const plan of [1, 2]) await guard("K5", async () => {
  clearNotices(); const c = await due(plan); chargeback(c.stripe_payment_intent);
  hooks.stripe = async (p, m) => (m === "GET" && p === "/disputes" ? [500, { error: { message: "x" } }] : null);
  await hourly(); const first = paidOut(c); hooks.stripe = async (p, m) => (m === "GET" && p === "/disputes" ? [200, { data: null }] : null);
  await hourly(); let second = paidOut(c), odd = 0;
  for (const entry of [{ status: "needs_response" }, { id: "dp_1Odd" }, null]) { hooks.stripe = async (p, m) => (m === "GET" && p === "/disputes" ? [200, { data: [entry] }] : null); await hourly(); if (paidOut(c) || row(c).chargeback_status) odd++; }
  hooks.stripe = null; await hourly();
  vuln(first || second || odd || paidOut(c) || row(c).chargeback_status !== "open", `K5 plan ${plan}, a disputed payment whose chargebacks Stripe does not list (500, no list, entries without id or status) -> paid out ${first}, ${second}, acted on an entry it can't read ${odd} time(s), then ${paidOut(c)}, ${state(c)} (must: 0, 0, 0, 0, recorded)`);
});
// ---------- K6: nothing wrong ----------
for (const plan of [1, 2]) for (const [name, before] of [
  ["nothing happened", () => {}],
  ["a chargeback decided for Cuvori", (c) => chargeback(c.stripe_payment_intent, "won")],
  ["an inquiry that ended", (c) => chargeback(c.stripe_payment_intent, "warning_closed")],
]) await guard("K6", async () => {
  clearNotices(); const c = await due(plan); before(c); await hourly(); await hourly();
  vuln(paidOut(c) !== GETS[plan] || row(c).status !== "completed" || row(c).money_error, `K6 plan ${plan}, ${name} -> paid out ${paidOut(c)}, ${state(c)}, note: ${row(c).money_error || "none"} (must: ${GETS[plan]}, completed, none)`);
});
await guard("K6", async () => {   // the card-fee surplus given back is Cuvori's own refund: asked about, never taken for one made in the dashboard
  clearNotices(); const c = await due(1), f = DB.order_payments.find(p => p.order_id === c.id && p.kind === "fund"); const back = chargeOf(c.stripe_payment_intent).amount_refunded;
  f.fee_refund_cents = null; f.fee_refund_ref = null; f.created_at = new Date().toISOString();
  await hourly(); vuln(!(back > 0) || paidOut(c) !== 10000 || row(c).status !== "completed" || /outside Cuvori|destination/.test(row(c).money_error || ""), `K6 plan 1, the card-fee surplus (${back}) back on the card, its mark on the line lost -> paid out ${paidOut(c)}, ${state(c)} (must: 10000, completed)`);
});
// ---------- K7: the bank only asks ----------
for (const plan of [1, 2]) for (const part of [false, true]) await guard("K7", async () => {
  clearNotices(); const c = part ? await inParts(plan) : await due(plan), want = part ? (plan === 1 ? 6000 : 5700) : GETS[plan], d = chargeback(c.stripe_payment_intent, "warning_needs_response"); await hourly();
  const first = paidOut(c), note = row(c).money_error || "", cb = row(c).chargeback_status; d.status = "warning_closed"; await hourly(); await hourly();
  vuln(first !== 0 || !/bank asked about payment/.test(note) || cb || paidOut(c) !== want, `K7 plan ${plan}, ${part ? "a part" : "an Order"} due, the bank only asks (an inquiry), the destination off -> paid out ${first}, note ${/bank asked/.test(note) ? "yes" : "NONE"}, chargeback ${cb || "none"}; once it ended ${paidOut(c)} (must: 0, yes, none, then ${want})`);
});
// ---------- K8: decided for the client before Cuvori heard of it ----------
for (const plan of [1, 2]) await guard("K8", async () => {
  clearNotices(); const c = await due(plan); chargeback(c.stripe_payment_intent, "lost"); await hourly(); await hourly(); await hourly(); const x = row(c);
  const lines = DB.order_payments.filter(p => p.order_id === c.id && p.kind === "chargeback").length;
  vuln(paidOut(c) !== 0 || x.chargeback_status !== "lost" || lines !== 1, `K8 plan ${plan}, a chargeback the bank already decided for the client, the destination off -> paid out ${paidOut(c)}, ${state(c)}, in the books ${lines} time(s) (must: 0, lost, once)`);
});
// ---------- K9: a part of the money refunded in the dashboard ----------
for (const plan of [1, 2]) await guard("K9", async () => {
  clearNotices(); const c = await due(plan); dashboardRefund(c.stripe_payment_intent, 4000); await hourly(); await hourly(); const x = row(c);
  vuln(paidOut(c) !== 0 || x.status !== "disputed" || x.refunded_cents !== 4000 || !DEST.test(x.money_error || ""), `K9 plan ${plan}, 40.00 refunded in the dashboard, the destination off -> paid out ${paidOut(c)}, ${state(c)}, counted as given back ${x.refunded_cents} (must: 0, disputed, 4000)`);
});
// ---------- K10: the client approves ----------
for (const plan of [1, 2]) for (const what of ["chargeback", "refund of everything"]) for (const part of [false, true]) await guard("K10", async () => {
  clearNotices(); const c = part ? await inParts(plan, false) : await due(plan); if (!part) row(c).auto_release_at = past(-200);
  if (what === "chargeback") chargeback(c.stripe_payment_intent); else dashboardRefund(c.stripe_payment_intent);
  const r = await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id, ...(part ? { milestone_id: parts(c)[0].id } : {}) } }));
  const recorded = what === "chargeback" ? row(c).chargeback_status === "open" : row(c).status === "refunded", code = what === "chargeback" ? "chargeback_open" : "nothing_to_release";
  vuln(r.status !== 409 || (r.json || {}).code !== code || paidOut(c) !== 0 || !recorded, `K10 plan ${plan}, ${what} with the destination off, the client approves ${part ? "a part" : "the Order"} -> answered ${r.status} ${(r.json || {}).code || ""}, paid out ${paidOut(c)}, ${state(c)} (must: 409 ${code}, 0, recorded)`);
});
for (const plan of [1, 2]) await guard("K10", async () => {
  clearNotices(); const c = await due(plan); row(c).auto_release_at = past(-200); chargeback(c.stripe_payment_intent, "lost");
  const r = await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } })), lines = DB.order_payments.filter(p => p.order_id === c.id && p.kind === "chargeback").length;
  vuln(r.status === 200 || paidOut(c) !== 0 || row(c).chargeback_status !== "lost" || lines !== 1, `K10 plan ${plan}, a chargeback the bank already decided for the client, the destination off, the client approves -> answered ${r.status} ${(r.json || {}).code || ""}, paid out ${paidOut(c)}, ${state(c)}, in the books ${lines} time(s) (must: refused, 0, lost, once)`);
});
// ---------- K11: the approval is not stopped by that one question ----------
for (const plan of [1, 2]) await guard("K11", async () => {
  clearNotices(); const c = await due(plan), pi = c.stripe_payment_intent; row(c).auto_release_at = past(-200); let first = true;
  hooks.stripe = async (p, m) => { if (first && m === "GET" && p === "/payment_intents/" + pi) { first = false; return [500, { error: { message: "x" } }]; } return null; };
  const r = await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
  vuln(r.status !== 200 || paidOut(c) !== GETS[plan], `K11 plan ${plan}, the client approves and Stripe does not answer the question about the payment -> answered ${r.status}, paid out ${paidOut(c)} (must: 200, ${GETS[plan]})`);
});
// ---------- K12: Cuvori's decision pays out ----------
for (const plan of [1, 2]) for (const what of ["chargeback", "refund of everything", "refund of 40.00"]) await guard("K12", async () => {
  clearNotices(); const c = await due(plan); Object.assign(row(c), { status: "disputed", dispute_reason: "x", disputed_at: past(5), dispute_by: users.cl.id, auto_release_at: null });
  if (what === "chargeback") chargeback(c.stripe_payment_intent); else dashboardRefund(c.stripe_payment_intent, what.endsWith("40.00") ? 4000 : null);
  const r = await call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: c.id, decision: "release", note: "the work was handed in" } }));
  const want = what.endsWith("40.00") ? [200, plan === 1 ? 6000 : 5700] : [409, 0];
  vuln(r.status !== want[0] || paidOut(c) !== want[1] || (what === "chargeback" && row(c).chargeback_status !== "open"), `K12 plan ${plan}, ${what} with the destination off, you decide for the freelancer -> answered ${r.status}, paid out ${paidOut(c)}, ${state(c)} (must: ${want.join(", ")})`);
});
await guard("K12", async () => {
  clearNotices(); const c = await due(1), pi = c.stripe_payment_intent; Object.assign(row(c), { status: "disputed", dispute_reason: "x", disputed_at: past(5), dispute_by: users.cl.id, auto_release_at: null }); let first = true;
  hooks.stripe = async (p, m) => { if (first && m === "GET" && p === "/payment_intents/" + pi) { first = false; return [500, { error: { message: "x" } }]; } return null; };
  const r = await call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: c.id, decision: "release", note: "the work was handed in" } }));
  vuln(r.status !== 200 || paidOut(c) !== 10000, `K12 you decide for the freelancer and Stripe does not answer the question about the payment -> answered ${r.status}, paid out ${paidOut(c)} (must: 200, 10000)`);
});
// ---------- K13: what Cuvori knows already is not said as found, and costs no more than it must ----------
const tell = (d, type = "charge.dispute.created") => call(fx.webhook, req("POST", "x", signed({ id: eid(), type, data: { object: { ...d } } })));
for (const plan of [1, 2]) for (const [name, before, calls] of [
  ["nothing happened, the card-fee surplus back at today's prices", async (c) => { chargeOf(c.stripe_payment_intent).disputed = false; }, 2],   // (the payment, and its chargebacks: both at once)
  ["an open chargeback its notice told", async (c) => { await tell(chargeback(c.stripe_payment_intent)); }],
  ["a second chargeback noted while the first is open", async (c) => { await tell(chargeback(c.stripe_payment_intent)); const x = chargeback(c.stripe_payment_intent); await tell(x); }],
  ["an inquiry its notice told", async (c) => { await tell(chargeback(c.stripe_payment_intent, "warning_needs_response")); }],
  ["a lost chargeback its notices told", async (c) => { const d = chargeback(c.stripe_payment_intent); await tell(d); d.status = "lost"; await tell(d, "charge.dispute.closed"); }],
  ["the same, only the Order's row says so", async (c) => { const d = chargeback(c.stripe_payment_intent); await tell(d); d.status = "lost"; await tell(d, "charge.dispute.closed"); DB.money_keys = DB.money_keys.filter(k => !String(k.scope).startsWith("chargeback_result:")); }],
  ["the same, only its result is kept (another chargeback is the Order's now)", async (c) => { const d = chargeback(c.stripe_payment_intent); await tell(d); d.status = "lost"; await tell(d, "charge.dispute.closed"); row(c).chargeback_id = "dp_1Another"; row(c).chargeback_status = "won"; }],
  ["a refund in the dashboard its notice told", async (c) => { dashboardRefund(c.stripe_payment_intent, 4000); const ch = chargeOf(c.stripe_payment_intent); await call(fx.webhook, req("POST", "x", signed({ id: eid(), type: "charge.refunded", data: { object: { ...ch, object: "charge" } } }))); }],
  ["paid in Stripe's other mode", async (c) => { row(c).paid_mode = "live"; chargeback(c.stripe_payment_intent); }, 0],
]) await guard("K13", async () => {
  clearNotices(); const c = await due(plan); await before(c); const was = JSON.stringify(row(c)), lines = DB.order_payments.length; let n = 0;
  hooks.stripe = async (p, m) => { n++; return null; }; const x = await lib.unheardCounted({ ...row(c) }); reset();
  vuln(JSON.stringify(row(c)) !== was || DB.order_payments.length !== lines || x.id !== c.id || (calls != null && n !== calls), `K13 plan ${plan}, ${name} -> the Order ${JSON.stringify(row(c)) === was ? "as it was" : "CHANGED: " + String(row(c).money_error).slice(0, 120)}, new lines ${DB.order_payments.length - lines}, Stripe asked ${n} time(s)${calls != null ? ` (must: as it was, 0, ${calls})` : " (must: as it was, 0)"}`);
});
// ---------- K14: the bank decides, and that notice does not come either ----------
const decide = (d, status) => { d.status = status; STRIPE.disputeObjs[d.id] = d; for (const [ch, x] of Object.entries(STRIPE.disputes)) if (x.id === d.id) STRIPE.disputes[ch] = d; };   // (a notice sent leaves a copy)
const later = () => { for (const k of DB.money_keys) { k.created_at = new Date(Date.parse(k.created_at || new Date().toISOString()) - 2 * 3600e3).toISOString(); if (String(k.scope).startsWith("retry:") || /"next"/.test(String(k.key))) { try { const v = JSON.parse(k.key); v.next = past(1); k.key = JSON.stringify(v); } catch {} } } };
for (const plan of [1, 2]) for (const told of [false, true]) for (const [how, end, gets] of [["won", "won", GETS[plan]], ["warning_closed", "won", GETS[plan]], ["lost", "lost", 0], ["needs_response", "open", 0], ["under_review", "open", 0]]) await guard("K14", async () => {
  clearNotices(); const c = await due(plan), d = chargeback(c.stripe_payment_intent); if (told) await tell(d); STRIPE.events = [];
  await hourly(); const first = row(c).chargeback_status; decide(d, how); later(); await hourly(); row(c).auto_release_at = row(c).auto_release_at && past(1); later(); await hourly(); later(); await hourly();
  const lines = DB.order_payments.filter(p => p.order_id === c.id && p.kind === "chargeback").length;
  vuln(first !== "open" || row(c).chargeback_status !== end || paidOut(c) !== gets || lines !== (end === "lost" ? 1 : 0), `K14 plan ${plan}, a chargeback ${told ? "its notice told" : "found at Stripe"}, then "${how}" at Stripe without a notice -> ${first}, then ${state(c)}, paid out ${paidOut(c)}, in the books as lost ${lines} time(s) (must: open, then ${end}, ${gets})`);
});
await guard("K14", async () => {
  clearNotices(); const c = await due(1), d = chargeback(c.stripe_payment_intent); await tell(d); STRIPE.events = []; decide(d, "won");
  const ask = "/disputes/" + d.id, seen = []; let n = 0;
  for (const [name, a] of [["500", () => [500, { error: { message: "x" } }]], ["no answer", cut], ["nothing", () => [200, null]], ["another chargeback", () => [200, { ...d, id: "dp_1Another" }]]]) { n = 0; hooks.stripe = async (p, m) => (m === "GET" && p === ask ? (n++, a()) : null); later(); const j = await hourly(); hooks.stripe = null; seen.push(`${name}: asked ${n > 0 ? "yes" : "NO"}, said as failed ${j.failed}, ${row(c).chargeback_status}`); }
  row(c).paid_mode = "live"; n = 0; hooks.stripe = async (p, m) => { if (m === "GET" && p === ask) n++; return null; }; later(); await hourly(); const other = n; hooks.stripe = null; row(c).paid_mode = "test"; later(); await hourly();
  vuln(seen.some(x => !/asked yes, said as failed 1, open$/.test(x)) || other !== 0 || row(c).chargeback_status !== "won", `K14 Stripe not answering about an open chargeback -> ${seen.join("; ")}; paid in Stripe's other mode: asked ${other} time(s); then, answering: ${row(c).chargeback_status} (must: asked, said as failed and still open each time, 0, won)`);
});
// ---------- K15: one answer failing half-way ----------
for (const plan of [1, 2]) await guard("K15", async () => {
  const bad = []; let tried = 0;
  for (const [what, which] of [["the client's flag", (m, t) => m === "GET" && t === "user_flags"], ["the Order after it was recorded", (m, t, s) => m === "GET" && t === "contracts" && s.includes("select=*") && s.includes("limit=1")], ["its payments in the books", (m, t, s) => m === "GET" && t === "order_payments" && s.includes("kind=eq.fund")]]) {
    clearNotices(); const c = await due(plan); chargeback(c.stripe_payment_intent, "lost"); let hit = false;
    hooks.db = (m, t, s) => { if (!hit && row(c).chargeback_status === "open" && which(m, t, decodeURIComponent(s || ""))) { hit = true; return new Response("{}", { status: 503 }); } return null; };
    await hourly(); reset(); V56.on = plan === 2; if (hit) tried++; later(); await hourly(); later(); await hourly();
    if (row(c).chargeback_status !== "lost" || paidOut(c) !== 0) bad.push(`${what}: ${state(c)}, paid ${paidOut(c)}`);
  }
  vuln(bad.length || tried !== 3, `K15 plan ${plan}, a chargeback decided for the client, the database not answering once after it was recorded (${tried} places) -> left wrong: ${bad.join("; ") || "none"} (must: none, 3 places)`);
});

// ---------- L1: every step of "which notices are missing" failing ----------
const dbFails = { "503": () => new Response("{}", { status: 503 }), "no answer": cut, "a web page": () => new Response("<html>", { status: 200 }), "nothing": () => new Response("", { status: 200 }) };
const listFails = { "500": () => [500, { error: { message: "x" } }], "429": () => [429, { error: { message: "x" } }], "no answer": cut, "403, the key may not read events": () => [403, { error: { type: "invalid_request_error", message: "The provided key does not have the required permissions" } }] };
const seenNotice = (i) => { const id = "evt_1Dec23seen" + String(i).padStart(4, "0"); STRIPE.events.push({ id, type: "charge.refunded", created: now() - 3600 - i, pending_webhooks: 1 }); DB.money_keys.push({ scope: "notice-" + id, key: "charge.refunded", created_at: new Date().toISOString() }); };
const SURE = /could not find out/;
async function unsure(step, name, on, many = 0) {
  await guard("L1", async () => {
    clearNotices(); const c = await due(1); for (let i = 0; i < Math.max(many, 1); i++) seenNotice(i);
    on(); const j = await hourly(); reset(); const first = paidOut(c), notes = (await adminNotes()).filter(t => SURE.test(t));
    const j2 = await hourly(), after = (await adminNotes()).filter(t => SURE.test(t));
    vuln(first !== 0 || !j.held || notes.length !== 1 || j2.held || paidOut(c) !== 10000 || after.length, `L1 ${step}: ${name} -> held ${j.held ? "yes" : "NO"}, paid out ${first}, the admin page says so: ${notes.length ? "yes" : "NO"}; the next hour, all answering: paid ${paidOut(c)}, note ${after.length ? "STILL THERE" : "gone"} (must: held, 0, yes, 10000, gone)`);
  });
}
for (const [k, a] of Object.entries(listFails)) await unsure("Stripe's list, first page", k, () => { hooks.stripe = async (p) => (p === "/events" ? a() : null); });
for (const [k, a] of Object.entries(listFails)) await unsure("Stripe's list, second page", k, () => { let i = 0; hooks.stripe = async (p) => (p === "/events" && ++i === 2 ? a() : null); }, 101);
for (const [k, a] of Object.entries(dbFails)) await unsure("which notices arrived, asked of the database", k, () => { hooks.db = (m, t, s) => (t === "money_keys" && m === "GET" && /scope=in\./.test(decodeURIComponent(s || "")) ? a() : null); });
// ---------- L2: a finding that could not be saved, then Stripe not answering ----------
for (const [k, a] of Object.entries(dbFails)) await guard("L2", async () => {
  clearNotices(); const c = await due(1); STRIPE.events.push({ id: eid(), type: "charge.dispute.created", created: now() - 7200, pending_webhooks: 1 });
  hooks.db = (m, t, s, b) => (t === "money_keys" && m !== "GET" && (decodeURIComponent(s || "") + JSON.stringify(b || "")).includes("notices_missed") ? a() : null);
  const j1 = await hourly(); reset(); hooks.stripe = async (p) => (p === "/events" ? [500, { error: { message: "x" } }] : null); const j2 = await hourly();
  vuln(!j1.held || !j2.held || paidOut(c) !== 0, `L2 a missing notice found, saving that: ${k}; the next hour Stripe does not answer -> held ${j1.held ? "yes" : "NO"} and ${j2.held ? "yes" : "NO"}, paid out ${paidOut(c)} (must: yes, yes, 0)`);
});
// ---------- L3: the finding of missing notices stands, and is what the admin page says ----------
await guard("L3", async () => {
  clearNotices(); const c = await due(1); STRIPE.events.push({ id: eid(), type: "charge.dispute.created", created: now() - 7200, pending_webhooks: 1 }); await hourly();
  const was = DB.money_keys.find(k => k.scope === MISSED).key; hooks.stripe = async (p) => (p === "/events" ? [500, { error: { message: "x" } }] : null); const j = await hourly(); reset();
  const is = (DB.money_keys.find(k => k.scope === MISSED) || {}).key, notes = await adminNotes();
  vuln(is !== was || !j.held || paidOut(c) !== 0 || !/not reaching Cuvori: 1 since/.test(notes[0] || ""), `L3 one notice missing, then Stripe not answering -> the finding ${is === was ? "stands" : "REPLACED: " + is}, held ${j.held ? "yes" : "NO"}, the admin page: ${String(notes[0]).slice(0, 60)}`);
  hooks.stripe = async (p) => (p === "/events" ? [500, { error: { message: "x" } }] : null); hooks.db = (m, t, s) => (t === "money_keys" && m === "GET" && decodeURIComponent(s || "").includes("notices_missed") ? new Response("{}", { status: 503 }) : null);
  const j2 = await hourly(); reset(); const still = (DB.money_keys.find(k => k.scope === MISSED) || {}).key;
  vuln(still !== was || !j2.held || paidOut(c) !== 0, `L3 the same, and the last finding can't be read either -> the finding ${still === was ? "stands" : "REPLACED: " + still}, held ${j2.held ? "yes" : "NO"}, paid out ${paidOut(c)} (must: stands, yes, 0)`);
});
// ---------- L4: "since" is the first hour, the whole note fits, and it goes ----------
await guard("L4", async () => {
  clearNotices(); const c = await due(1); hooks.stripe = async (p) => (p === "/events" ? [403, { error: { message: "no permission" } }] : null); await hourly();
  const k = DB.money_keys.find(x => x.scope === MISSED), f = k ? JSON.parse(k.key) : {}, off = Math.abs((f.oldest || 0) - now()); if (k) k.key = JSON.stringify({ ...f, oldest: Date.UTC(2026, 11, 20, 9, 5) / 1000 });
  await hourly(); const note = (await adminNotes())[0] || ""; const first = paidOut(c); reset(); await hourly(); const left = DB.money_keys.some(x => x.scope === MISSED);
  vuln(!/20 December 2026, 09:05 UTC/.test(note) || note.length > 400 || !/automatic payouts wait/.test(note) || !/Events/.test(note) || first || paidOut(c) !== 10000 || left || off > 60, `L4 Stripe refusing the question for days -> the admin page: "${note}" (${note.length} characters; must name the first hour and the key's access to Events, at most 400), paid out ${first}; once it answers ${paidOut(c)}, the finding ${left ? "STILL THERE" : "gone"}; the time first written down was ${off <= 60 ? "right" : "WRONG by " + off + " seconds"}`);
});
// ---------- L5: what a person decided goes on ----------
await guard("L5", async () => {
  clearNotices(); const c = await due(1); row(c).auto_release_at = past(-200); hooks.stripe = async (p) => (p === "/events" ? [500, { error: { message: "x" } }] : null); await hourly();
  const r = await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
  vuln(r.status !== 200 || paidOut(c) !== 10000, `L5 automatic payouts waiting, the client approves -> answered ${r.status}, paid out ${paidOut(c)} (must: 200, 10000)`);
});
// ---------- L6: forms Cuvori never writes ----------
await guard("L6", async () => {
  const bad = [];
  for (const [v, good] of [[{ count: 0, oldest: 1, unsure: true }, true], [{ count: 0, oldest: 1, unsure: false }, false], [{ count: 0, oldest: 1, unsure: 1 }, false], [{ count: 3, oldest: 1, unsure: true }, false], [{ count: 0, oldest: 1, more: true, unsure: true }, false], [{ count: 0, oldest: 1, part: true, unsure: true }, false], [{ count: 0, oldest: 1 }, false], [{ count: 2, oldest: 1 }, true]]) {
    clearNotices(); DB.money_keys.push({ scope: MISSED, key: JSON.stringify(v), created_at: past(1) }); if (!!(await lib.noticesMissedSeen()) !== good) bad.push(JSON.stringify(v)); }
  clearNotices(); vuln(bad.length, `L6 a kept finding is read only in the forms Cuvori writes -> read wrongly: ${bad.join(" ") || "none"}`);
});

// ---------- M1: a success with nothing in it, for every question and write ----------
await guard("M1", async () => {
  const id = "11111111-1111-4111-8111-111111111111", bad = [];
  const all = { select: () => lib.db.select("contracts", "id=eq.x"), one: () => lib.db.one("contracts", "id=eq.x&select=*"), update: () => lib.db.update("contracts", "id=eq.x", { title: "x" }), insert: () => lib.db.insert("messages", { body: "x" }), remove: () => lib.db.remove("money_keys", "scope=eq.x"),
    contract: () => lib.db.contract(id), milestone: () => lib.db.milestone(id), claim: () => lib.db.claim(id, ["funded"], { status: "delivered" }), claimMilestone: () => lib.db.claimMilestone(id, ["submitted"], { status: "approved" }) };
  for (const [name, ask] of Object.entries(all)) for (const [form, body] of [["nothing", ""], ["null", "null"]]) {
    hooks.db = () => new Response(body, { status: 200 }); let e = null, v; try { v = await ask(); } catch (x) { e = x; } if (!e || e.db !== true) bad.push(`${name} (${form}) -> ${e ? "error not marked as the database's" : JSON.stringify(v)}`); }
  hooks.db = () => new Response("[]", { status: 200 }); const none = [await lib.db.one("contracts", "id=eq.x&select=*"), (await lib.db.select("contracts", "id=eq.x")).length, await lib.db.claim(id, ["funded"], {})]; reset();
  vuln(bad.length || none[0] !== null || none[1] !== 0 || none[2] !== null, `M1 an answer with nothing in it is an error, an empty list is "no such row" -> taken for an answer: ${bad.join("; ") || "none"}; an empty list: ${JSON.stringify(none)} (must: none; [null,0,null])`);
});
// one answer of the database comes back empty, although the step was carried out
const emptyOnce = (which) => { let hit = 0; const inner = hooks.db; hooks.db = async (m, t, s, b) => { if (!hit && which(m, t, decodeURIComponent(s || ""), b || {})) { hit = 1; return new Response("", { status: 200 }); } return inner ? inner(m, t, s, b) : null; }; return () => hit; };
// ---------- M2: "which parts are left?" ----------
for (const plan of [1, 2]) await guard("M2", async () => {
  clearNotices(); const c = await inParts(plan, false), [one, two] = parts(c);
  const hit = emptyOnce((m, t, s) => m === "GET" && t === "order_milestones" && s.includes("status=neq.released") && s.includes("select=id"));
  await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id, milestone_id: one.id } })); const asked = hit(); reset(); await hourly(); const after = row(c).status;
  Object.assign(DB.order_milestones.find(m => m.id === two.id), { status: "submitted", submitted_at: past(1), auto_release_at: past(-200) });
  const r = await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id, milestone_id: two.id } }));
  vuln(!asked || after !== "funded" || r.status !== 200 || paidOut(c) !== GETS[plan] || row(c).status !== "completed", `M2 plan ${plan}, parts of 60.00 and 40.00, "which parts are left?" answered with nothing -> Order ${after} after the first; the second approved: ${r.status}, paid out ${paidOut(c)}, Order ${row(c).status} (must: funded, 200, ${GETS[plan]}, completed)`);
});
// ---------- M3: a price increase counted, the answer empty ----------
for (const plan of [1, 2]) await guard("M3", async () => {
  clearNotices(); const c = await funded(plan); row(c).amount_cents = 12000; row(c).price = 120; row(c).stripe_checkout_id = null;
  await call(fx.checkout, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } })); const s = pay(row(c).stripe_checkout_id), ev = signed({ id: eid(), type: "checkout.session.completed", data: { object: s } });
  let hit = false;                                          // (carried out, then answered with nothing)
  hooks.db = async (m, t, s0, b) => { const v = typeof b === "string" && b ? JSON.parse(b) : b || {}; if (!hit && m === "PATCH" && t === "contracts" && v.funded_cents === 12000) { hit = true; Object.assign(row(c), v); return new Response("", { status: 200 }); } return null; };
  const w1 = await call(fx.webhook, req("POST", "x", ev)); reset();
  // Stripe sends the notice again later (its first retries are minutes, then hours apart), when the broken-off try is over
  for (const k of DB.money_keys) k.created_at = new Date(Date.parse(k.created_at || new Date().toISOString()) - 30 * 60e3).toISOString();
  const w2 = await call(fx.webhook, req("POST", "x", ev)); await hourly(); await hourly();
  const back = STRIPE.refunds.filter(r => r.payment_intent === s.payment_intent && (r.metadata || {}).kind !== "fee_surplus").reduce((a, r) => a + r.amount, 0), lines = DB.order_payments.filter(p => p.order_id === c.id && p.kind === "fund").reduce((a, p) => a + p.amount_cents, 0);
  vuln(!hit || w1.status !== 500 || w2.status !== 200 || back !== 0 || row(c).funded_cents !== 12000 || lines !== 12000, `M3 plan ${plan}, an increase of 20.00 paid and counted, the answer with nothing in it -> asked ${hit ? "yes" : "NO"}, the notice ${w1.status}, again ${w2.status}; sent back ${back}, the Order counts ${row(c).funded_cents}, the books ${lines} (must: 500, 200, 0, 12000, 12000)`);
});
// ---------- M4: "whose payment is this?" at a chargeback's notice ----------
for (const plan of [1, 2]) await guard("M4", async () => {
  clearNotices(); const c = await due(plan), d = chargeback(c.stripe_payment_intent); STRIPE.events = []; const ev = signed({ id: eid(), type: "charge.dispute.created", data: { object: { ...d } } });
  const hit = emptyOnce((m, t) => m === "GET" && t === "contracts"); const w = await call(fx.webhook, req("POST", "x", ev)); const asked = hit(); reset();
  vuln(!asked || w.status !== 500, `M4 plan ${plan}, a chargeback's notice, "which Order is this?" answered with nothing -> the notice answered ${w.status} (must: 500, so Stripe sends it again)`);
});
// ---------- M5: "are new payments paused?" ----------
await guard("M5", async () => {
  ready(); const c = mk({ amount_cents: 10000 }); const hit = emptyOnce((m, t) => m === "GET" && t === "site_settings");
  const r = await call(fx.checkout, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } })); const asked = hit(); reset();
  vuln(asked && (r.status === 200 || row(c).stripe_checkout_id), `M5 "are new payments paused?" answered with nothing -> asked ${asked ? "yes" : "no"}, answered ${r.status}, a payment page ${row(c).stripe_checkout_id ? "OPENED" : "not opened"} (must: not opened)`);
});

// ---------- N: SETUP.md ----------
{
  const s = fs.readFileSync(root + "/SETUP.md", "utf8"), p5 = s.slice(s.indexOf("## Part 5"), s.indexOf("## Part 6"));
  const said = {
    "the destination must stay on, with the nine events ticked": /destination must stay switched on, with all nine events ticked/.test(p5),
    "what Cuvori does when it was off": /asks Stripe about the Order's own payments right before every payout to the freelancer/.test(p5),
    "the admin page's new note": /could not find out which of Stripe's notices/.test(p5),
    "the bank's decision is asked for": /asks Stripe whether the bank has decided a chargeback that is still open/.test(p5),
    "a restricted key's access": /is a restricted key \(`rk_…`\), give the key read access to \*\*Events\*\*/.test(p5),
  };
  vuln(Object.values(said).some(v => !v), `N SETUP.md Part 5 -> ${Object.entries(said).map(([k, v]) => `${k}: ${v ? "said" : "NOT SAID"}`).join("; ")}`);
}

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
