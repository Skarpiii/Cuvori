// Check of 20 December 2026, second round: update 85 as committed on GitHub. Update 85 writes a notice about Cuvori's own
// Stripe account down only once it has been handled, so a chargeback whose handling failed holds the automatic payouts on a
// date. But a payment Cuvori has to send back (it came after its Order was cancelled or changed) whose refund cannot be made
// yet (Stripe's fee on it not known yet, Stripe refusing or not answering) is answered with an error on purpose, so Stripe
// sends it again, while the hourly run tries the refund every hour (retryLateRefunds). That notice then held every automatic
// payout on a date: until Stripe's next delivery after the refund, and for up to 15 days once Stripe had stopped sending it
// (3 days in live mode). Tested: another Order due was paid 0, still 0 after the hourly run had made the refund, on day 4 too.
// G0 the comments and SETUP.md Part 5 say so; Part 5 also names a list that says there is more but can't be followed among
//    the answers Cuvori cannot read, and says the "webhook handler" log line is there for an error only.
// G1 a late payment whose refund waits for Stripe's fee: answered 500 as before, its refund on the hourly run's list, the
//    notice written down as received; another Order due is paid out on its date; the hourly run makes the refund once the
//    fee is known. G1b: the same through the notice of a payment that went through later (checkout.session.async_payment_succeeded).
// G2 the same, but the hourly run's list could not be written (the database refuses it): the notice is not written down,
//    and the payouts on a date wait (nothing takes care of that payment otherwise).
// G3 a chargeback's notice whose handling fails is still not written down (update 85), even on a payment Cuvori sends back
//    the money of: only a payment's own notice (checkout.session.*) counts as received through the hourly run's list.
// G4 a payment notice answered "still being recorded by another request" (the card payment still processing): not written
//    down (no check held this rule of update 85).
// Run: node tests/attack-check-dec20b.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, users, hooks, req, call, mk, fns, signed, reset, fund, pay, past, onlyDue } = H;
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const fx = await fns();
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(String).join(" ").slice(0, 300));
STRIPE.balance = 50_000_000_000;
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { reset(); V56.on = false; STRIPE.events = []; } };
const now = () => Math.floor(Date.now() / 1000);
const hourly = async () => (await call(fx.autoRelease, req("POST", "x", {}))).json || {};
const clearNotices = () => { DB.money_keys = DB.money_keys.filter(k => !String(k.scope).startsWith("notice-") && k.scope !== "hourly:notices_missed"); STRIPE.events = []; };
const written = (id) => DB.money_keys.some(k => k.scope === "notice-" + id);
const evId = () => "evt_1Dec20b" + Math.random().toString(36).slice(2, 12).replace(/[^a-z0-9]/g, "x");
const paidOut = (c) => STRIPE.transfers.filter(t => t.contract === c.id).reduce((a, t) => a + t.amount - (t.amount_reversed || 0), 0);
const backOf = (pi) => STRIPE.refunds.filter(r => r.payment_intent === pi).reduce((a, r) => a + r.amount, 0);
async function dueOrder() {
  STRIPE.accounts.acct_1EditorAAAAAAAA.payouts_enabled = true; DB.payout_details.find(p => p.id === users.ed.id).stripe_payouts_enabled = true;
  const c = mk({ amount_cents: 10000 }); await fund(fx, c);
  const x = DB.contracts.find(r => r.id === c.id); Object.assign(x, { status: "delivered", delivered_at: past(200), auto_release_at: past(1) }); onlyDue(x);
  return x;
}
// a late payment: its Order is cancelled in the instant before the card is charged, and Stripe's fee on it is not known yet
async function latePayment(id, type = "checkout.session.completed") {
  const c = mk({ amount_cents: 10000 }); await call(fx.checkout, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
  const s = pay(c.stripe_checkout_id, { feeLater: true }); const ch = STRIPE.charges[STRIPE.intents[s.payment_intent].latest_charge];
  hooks.stripe = async (p, m) => { if (m === "POST" && /\/capture$/.test(p)) { hooks.stripe = null; c.status = "cancelled"; } return null; };
  const w = await call(fx.webhook, req("POST", "x", signed({ id, type, data: { object: s } }))); hooks.stripe = null;
  STRIPE.events.push({ id, type, created: now() - 3600, pending_webhooks: 1 });   // Stripe: not delivered (it sends it again)
  return { c, s, ch, w };
}

// ---------- G0: the comments and SETUP.md ----------
{
  const read = (f) => { try { return fs.readFileSync(root + "/" + f, "utf8"); } catch { return ""; } };
  const L = read("netlify/lib/cuvori.mjs"), W = read("netlify/functions/stripe-webhook.mjs"), S = read("SETUP.md");
  const flat = (t) => t.replace(/\n\s*\/\/\s*/g, " ");
  const p5 = S.slice(S.indexOf("## Part 5"), S.indexOf("## Part 6"));
  const iW = W.indexOf("e.lateReminded"), wNear = iW < 0 ? "" : flat(W.slice(Math.max(0, iW - 900), iW + 200));
  const iL = L.indexOf("lateReminded"), lNear = iL < 0 ? "" : flat(L.slice(Math.max(0, iL - 900), iL + 300));
  const said = {
    "webhook: a payment on the hourly run's list counts as received": /hourly run's list/.test(wNear) && /check of 20 December 2026, second round/.test(wNear),
    "library: where the mark is set": /hourly run's list/.test(lNear) && /check of 20 December 2026, second round/.test(lNear),
    "SETUP Part 5: a payment sent back counts as received once on the hourly run's list": /send back[^.]*hourly run's list[^.]*counts as received/.test(p5),
    "SETUP Part 5: a list that says there is more but can't be followed": /says there is more but cannot be followed/.test(p5),
    "SETUP Part 5: the log line is there for an error": /"webhook handler" line for an error/.test(p5),
  };
  vuln(Object.values(said).some(v => !v), `G0 the comments and SETUP.md -> ${Object.entries(said).map(([k, v]) => `${k}: ${v ? "said" : "NOT SAID"}`).join("; ")}`);
}

// ---------- G1: a late payment whose refund waits for Stripe's fee ----------
await guard("G1", async () => {
  clearNotices(); const id = evId();
  const { s, ch, w } = await latePayment(id);
  const listed = DB.money_keys.some(k => k.scope === "late_refund:" + s.payment_intent), wrote = written(id);
  const x = await dueOrder(); const j1 = await hourly(); const paid1 = paidOut(x);
  ch.balance_transaction = ch._bt; await hourly();                          // Stripe's fee known now: the hourly run refunds it
  vuln(w.status !== 500 || !listed || !wrote || j1.held || paid1 !== 10000 || backOf(s.payment_intent) !== s.amount_total - ch._bt.fee,
    `G1 a late payment whose refund waits for Stripe's fee -> answered ${w.status}, on the hourly run's list: ${listed ? "yes" : "NO"}, written down as received: ${wrote ? "yes" : "NO"}; the hourly run: held ${j1.held ? "YES" : "no"}, another Order due paid ${paid1}; once the fee is known: ${backOf(s.payment_intent)} back (must: 500, listed, written down, not held, 10000 paid, ${s.amount_total - ch._bt.fee} back)`);
});

// ---------- G1b: the same through the notice of a payment that went through later (a bank debit) ----------
await guard("G1b", async () => {
  clearNotices(); const id = evId();
  const { s, w } = await latePayment(id, "checkout.session.async_payment_succeeded");
  const listed = DB.money_keys.some(k => k.scope === "late_refund:" + s.payment_intent), wrote = written(id);
  const x = await dueOrder(); const j = await hourly();
  vuln(w.status !== 500 || !listed || !wrote || j.held || paidOut(x) !== 10000,
    `G1b the same through checkout.session.async_payment_succeeded -> answered ${w.status}, listed: ${listed ? "yes" : "NO"}, written down: ${wrote ? "yes" : "NO"}; held ${j.held ? "YES" : "no"}, another Order due paid ${paidOut(x)} (must: 500, listed, written down, not held, 10000 paid)`);
});

// ---------- G2: the hourly run's list could not be written ----------
await guard("G2", async () => {
  clearNotices(); const id = evId();
  hooks.db = (method, table, search, body) => method === "POST" && table === "money_keys" && /"scope":"late_refund:/.test(body || "") ? new Response(JSON.stringify({ message: "upstream connect error" }), { status: 503, headers: { "content-type": "application/json" } }) : null;
  const { s, w } = await latePayment(id); hooks.db = null;
  const listed = DB.money_keys.some(k => k.scope === "late_refund:" + s.payment_intent), wrote = written(id);
  const x = await dueOrder(); const j = await hourly();
  vuln(w.status !== 500 || listed || wrote || !j.held || paidOut(x) !== 0,
    `G2 the same, the hourly run's list refused by the database -> answered ${w.status}, listed: ${listed ? "YES" : "no"}, written down: ${wrote ? "YES" : "no"}; held ${j.held ? "yes" : "NO"}, another Order paid ${paidOut(x)} (must: 500, not listed, not written down, held, nothing paid out)`);
});

// ---------- G3: a chargeback's notice still holds when its handling fails ----------
await guard("G3", async () => {
  clearNotices();
  const x = await dueOrder(); const pi = x.stripe_payment_intent, ch = STRIPE.intents[pi].latest_charge, id = evId();
  hooks.db = (method, table) => (method !== "GET" && table !== "money_keys") ? new Response(JSON.stringify({ message: "upstream connect error" }), { status: 503, headers: { "content-type": "application/json" } }) : null;
  const w = await call(fx.webhook, req("POST", "x", signed({ id, type: "charge.dispute.created", data: { object: { id: "dp_" + ch, object: "dispute", charge: ch, payment_intent: pi, amount: 10000, status: "needs_response", reason: "fraudulent" } } }))); hooks.db = null;
  STRIPE.events.push({ id, type: "charge.dispute.created", created: now() - 3600, pending_webhooks: 1 });
  const j = await hourly();
  vuln(w.status !== 500 || written(id) || !j.held || paidOut(x) !== 0, `G3 a chargeback's notice whose handling fails -> answered ${w.status}, written down: ${written(id) ? "YES" : "no"}; held ${j.held ? "yes" : "NO"}, paid out ${paidOut(x)} (must: 500, not written down, held, nothing paid out)`);
});

// ---------- G4: "still being recorded" ----------
await guard("G4", async () => {
  clearNotices(); const id = evId();
  const c = mk({ amount_cents: 10000 }); await call(fx.checkout, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
  const s = pay(c.stripe_checkout_id); STRIPE.intents[s.payment_intent].status = "processing";       // the card payment is still being processed
  const w = await call(fx.webhook, req("POST", "x", signed({ id, type: "checkout.session.completed", data: { object: s } })));
  vuln(w.status !== 500 || !/still being recorded/i.test(JSON.stringify(w.json || "")) || written(id),
    `G4 a payment notice answered "still being recorded" -> ${w.status} ${JSON.stringify(w.json || "").slice(0, 70)}, written down: ${written(id) ? "YES" : "no"} (must: 500, not written down)`);
});

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
