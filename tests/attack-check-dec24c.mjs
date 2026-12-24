// Third check of 24 December 2026 (update 91 on GitHub): what stopped takes turns, and a note or a sentence that is no longer true goes.
// Y1 a good payout whose question went unanswered once, behind 55 older ones that can never be paid (the question refused every time;
//    the freelancer's Stripe setup never finished; Stripe refusing the transfer every time): it is paid (update 91: it went to the
//    back of the queue, oldest first, behind those 55, and was never tried again).
// Y2 what nothing is known against still goes first, oldest first; every fifth place goes to one that stopped, so a run whose time is
//    up early (slow answers, more payouts due than it can make) gives them turns too, Orders due and stopped approvals alike.
// Y3 the note "could not find out" when the chargeback or the bank's inquiry comes by Stripe's own notice, or the work is sent back, or
//    a dispute is opened: gone after the next run (update 91: it stayed); on an Order whose payout does wait it stays, also while the
//    bank asks about a payment the client approved; more such Orders than one page, and a page that can't be read.
// Y4 Stripe refusing another question every time (the Order's payment page, its earlier transfers): the payout waits and its Order says
//    so (it waited without a word); one refused once: paid the next hour, no note left; nothing written over a note already there.
// Y5 SETUP.md says it as it is.
// The page: tests/payout-waits-page.js.
// Run: node tests/attack-check-dec24c.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, users, hooks, req, call, mk, fns, reset, fund, past, onlyDue, signed } = H;
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const fx = await fns();
const out = [], REAL = performance.now;
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
console.error = () => {};
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { performance.now = REAL; reset(); V56.on = false; if (H.DBQ) H.DBQ.paging = false; } };
let n = 0;
const row = (c) => DB.contracts.find(r => r.id === c.id), parts = (c) => DB.order_milestones.filter(m => m.order_id === c.id);
const paidOut = (c) => STRIPE.transfers.filter(t => t.contract === c.id).reduce((a, t) => a + t.amount - (t.amount_reversed || 0), 0);
const hourly = async () => (await call(fx.autoRelease, req("POST", "x", {}))).json || {};
const note = (c) => String(row(c).money_error || "");
const net = (plan, cents) => (plan === 2 ? cents * 95 / 100 : cents);
const PLAN2 = { pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14 };
const later = (c) => {
  const was = row(c).resolved_at, to = past(2);
  if (was) { row(c).resolved_at = to; for (const e of DB.order_events) if (e.order_id === c.id && e.data) e.data = JSON.parse(JSON.stringify(e.data).split(JSON.stringify(was)).join(JSON.stringify(to))); for (const t of STRIPE.transfers) if (t.metadata && t.metadata.attempt === was) t.metadata.attempt = to; }
  for (const k of DB.money_keys) { if (was && String(k.scope).includes(was)) k.scope = String(k.scope).split(was).join(to); k.created_at = past(2); if (/"next"/.test(String(k.key))) k.key = JSON.stringify({ ...JSON.parse(k.key), next: past(1) }); }
};
function clean() { for (const t of ["contracts", "order_payments", "order_events", "order_milestones", "messages", "user_flags", "money_keys"]) if (Array.isArray(DB[t])) DB[t].length = 0; STRIPE.transfers.length = 0; STRIPE.refunds.length = 0; STRIPE.reversals.length = 0; STRIPE.events = []; STRIPE.balance = 50_000_000_000; }
async function order(plan, part = false, due = false, keep = false) {
  if (!keep) clean(); reset(); V56.on = plan === 2; STRIPE.accounts.acct_1EditorAAAAAAAA.payouts_enabled = true; DB.payout_details.find(p => p.id === users.ed.id).stripe_payouts_enabled = true;
  const c = mk({ amount_cents: 10000, ...(plan === 2 ? PLAN2 : {}), ...(part ? { has_milestones: true } : {}) }); await fund(fx, c); const x = row(c);
  if (part) for (const [i, a] of [[1, 6000], [2, 4000]]) DB.order_milestones.push({ order_id: x.id, currency: "EUR", transfer_ref: null, approved_at: null, released_at: null, created_at: past(500), id: globalThis.crypto.randomUUID(), position: i, title: "p" + i, amount_cents: a, status: i === 1 ? "submitted" : "pending", submitted_at: i === 1 ? past(400) : null, auto_release_at: i === 1 ? past(due ? 1 : -200) : null });
  else Object.assign(x, { status: "delivered", delivered_at: past(400), auto_release_at: past(due ? 1 : -200) });
  if (!keep) onlyDue(x); return x;
}
function chargeback(pi, status) { const ch = STRIPE.charges[STRIPE.intents[pi].latest_charge], d = { id: "dp_1Dec24" + String(++n).padStart(5, "0"), object: "dispute", charge: ch.id, payment_intent: pi, amount: ch.amount, currency: "eur", status, reason: "fraudulent" }; STRIPE.disputes[ch.id] = d; STRIPE.disputeObjs = STRIPE.disputeObjs || {}; STRIPE.disputeObjs[d.id] = d; ch.disputed = true; return d; }
const cut = () => { throw new TypeError("fetch failed"); }, noPermission = () => [403, { error: { type: "invalid_request_error", message: "The provided key does not have the required permissions for this endpoint" } }];
const refuse = (pi, how) => { const [path, a] = how; hooks.stripe = async (p, m, q) => (m === "GET" && (path === "/disputes" ? p === "/disputes" && q.get("payment_intent") === pi : p === "/payment_intents/" + pi) ? a() : null); };
const WAYS = { "the key may not read chargebacks": ["/disputes", noPermission], "the key may not read payments": ["pi", noPermission], "an error of Stripe's": ["pi", () => [500, { error: { message: "x" } }]], "no answer": ["/disputes", cut], "an answer that can't be read": ["pi", () => [200, { id: "pi_x", latest_charge: null }]] };
const SAYS = /could not find out whether this payment has a chargeback or a refund/, NEEDS = /restricted Stripe key \(rk_\) needs read access to Payment Intents, Charges and Disputes/, WHOLE = /see the Netlify log\.$/;
const OLD = (c) => SAYS.test(note(c));
const refund = (pi) => { const ch = STRIPE.charges[STRIPE.intents[pi].latest_charge]; STRIPE.refunds.push({ id: "re_1Dec24b" + String(++n).padStart(5, "0"), object: "refund", charge: ch.id, payment_intent: pi, amount: ch.amount - (ch.amount_refunded || 0), status: "succeeded", metadata: {}, created: 1 }); ch.amount_refunded = ch.amount; ch.refunded = true; };
const state = (c) => `Order ${row(c).status}${row(c).chargeback_status ? "/" + row(c).chargeback_status : ""}`;
const decide = (c, d, pct) => call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: c.id, decision: d, ...(pct ? { editor_percent: pct } : {}), note: "the work was handed in" } }));
const disputed = (c) => Object.assign(row(c), { status: "disputed", dispute_reason: "x", disputed_at: past(5), dispute_by: users.cl.id, auto_release_at: null });
const approve = (c, part) => call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id, ...(part ? { milestone_id: parts(c)[0].id } : {}) } }));

let eid = 0; const evt = (type, object) => call(fx.webhook, req("POST", "x", signed({ id: "evt_1Dec24c" + String(++eid).padStart(5, "0"), type, data: { object: { ...object } } })));
const chargeOf = (c) => STRIPE.charges[STRIPE.intents[c.stripe_payment_intent].latest_charge];
const PART = (kind) => kind.startsWith("a part");
const many = async (plan, kind) => { H.DBQ.paging = true;     // (lists handed out page by page, as the real database does)
  // 55 older ones and a good one, all waiting for the same kind of payout
  const all = []; for (let i = 0; i < 56; i++) { const c = await order(plan, PART(kind), kind !== "a client's approval that stopped", i > 0); all.push(c); if (kind === "a part") parts(c)[0].auto_release_at = past(300 - i); else if (kind === "a part the client approved that stopped") Object.assign(parts(c)[0], { status: "approved", approved_at: past(300 - i), auto_release_at: null }); else if (kind === "an Order") row(c).auto_release_at = past(300 - i); else Object.assign(row(c), { status: "releasing", resolution: "release", split_editor_cents: 10000, refund_cents: 0, resolved_by: users.cl.id, resolved_at: past(300 - i), auto_release_at: null }); }
  return [all.slice(0, 55), all[55]];
};
const KINDS = ["an Order", "a part", "a client's approval that stopped", "a part the client approved that stopped"];
const dateOf = (c, kind) => kind === "an Order" ? [row(c), "auto_release_at"] : kind === "a part" ? [parts(c)[0], "auto_release_at"] : PART(kind) ? [parts(c)[0], "status"] : [row(c), "resolved_at"];   // (an approved part has no date to wait for: "pending" holds it back)
function neverReady(list) {                                   // their freelancer never finished the Stripe setup
  const id = "eeeeeeee-0000-4000-8000-0000000000aa", acct = "acct_1NeverReadyAAAA", p = DB.profiles.find(x => x.id === users.ed.id), d = DB.payout_details.find(x => x.id === users.ed.id);
  if (!DB.profiles.some(x => x.id === id)) { DB.profiles.push({ ...p, id }); DB.payout_details.push({ ...d, id, stripe_account_id: acct, stripe_payouts_enabled: false }); STRIPE.accounts[acct] = { ...STRIPE.accounts.acct_1EditorAAAAAAAA, id: acct, payouts_enabled: false }; }
  for (const c of list) { row(c).editor = id; if (row(c).payout_account) row(c).payout_account = acct; }
}
const isGet = (m, p, pis) => m === "GET" && p.startsWith("/payment_intents/") && pis.has(p.split("/").pop());

// ---------- Y1 ----------
for (const plan of [1, 2]) for (const why of ["the question refused every time", "their freelancer's Stripe setup never finished", "Stripe refusing the transfer every time"]) for (const kind of KINDS) await guard("Y1", async () => {
  if (why.startsWith("their") && !["an Order", "a part"].includes(kind)) return;
  const [old, good] = await many(plan, kind), pis = new Set(old.map(c => c.stripe_payment_intent)), ids = new Set(old.map(c => c.id)), one = new Set([good.stripe_payment_intent]), gets = net(plan, PART(kind) ? 6000 : 10000); let once = false;
  if (why.startsWith("their")) neverReady(old);
  hooks.stripe = async (p, m, q) => (once && isGet(m, p, one)) || (why.startsWith("the question") && isGet(m, p, pis)) || (why.startsWith("Stripe") && m === "POST" && p === "/transfers" && [...ids].some(id => String(q).includes(id))) ? noPermission() : null;
  const [o, k] = dateOf(good, kind), due = o[k]; o[k] = k === "status" ? "pending" : past(-600); for (let h = 0; h < 2; h++) await hourly(); o[k] = due;   // the older ones have been tried; then the good one's hour comes
  once = true; let tries = 0; while (!OLD(good) && ++tries <= 40) await hourly(); const had = OLD(good); once = false; let run = 0; while (!paidOut(good) && ++run <= 40) await hourly();
  vuln(!had || paidOut(good) !== gets || old.some(c => paidOut(c)), `Y1 plan ${plan}, ${kind}, one unanswered question (${had ? "noted" : "NOT NOTED"}) behind 55 older ones (${why}) -> ${paidOut(good) ? `paid ${paidOut(good)}` : "NOT PAID in 40 runs"}, the older ones ${old.filter(c => paidOut(c)).length} paid (must: ${gets}, 0)`);
});
for (const plan of [1, 2]) for (const [why, runs] of [["their freelancer's Stripe setup never finished, never tried yet", 1], ["Stripe refusing their account check every time", 2]]) for (const kind of ["an Order", "a part"]) await guard("Y1", async () => {
  const [old, good] = await many(plan, kind), gets = net(plan, PART(kind) ? 6000 : 10000); neverReady(old); if (runs === 2) { DB.payout_details.find(x => x.id === row(old[0]).editor).stripe_payouts_enabled = true; hooks.stripe = async (p, m) => m === "GET" && p === "/accounts/acct_1NeverReadyAAAA" ? noPermission() : null; }
  let run = 0; while (!paidOut(good) && ++run <= 5) await hourly(); DB.payout_details.find(x => x.id === row(old[0]).editor).stripe_payouts_enabled = false;
  vuln(run > runs || paidOut(good) !== gets || old.some(c => paidOut(c)), `Y1 plan ${plan}, ${kind} nothing is known against, behind 55 older ones (${why}) -> ${paidOut(good) ? `paid ${paidOut(good)} on run ${run}` : "NOT PAID in 5 runs"} (must: ${gets}, by run ${runs})`);
});
// ---------- Y2 ----------
for (const plan of [1, 2]) for (const [kind, total, max] of [["an Order", 112, 100], ["a part", 56, 50]]) await guard("Y2", async () => {      // how many one run makes, and which: the oldest
  const [old, good] = await many(plan, kind), all = [...old, good]; if (kind === "an Order") for (let i = 0; i < 56; i++) { const c = await order(plan, false, true, true); all.push(c); row(c).auto_release_at = past(200 - i); }
  await hourly(); const n1 = all.map(c => paidOut(c) ? 1 : 0), first = n1.lastIndexOf(1) + 1, sum = n1.reduce((a, b) => a + b, 0); await hourly(); const n2 = all.filter(c => paidOut(c)).length;
  vuln(all.length !== total || sum !== max || first !== max || n2 !== total, `Y2 plan ${plan}, ${total} due (${kind}), none stopped before -> the first run pays ${sum}, the oldest ${first === sum}, the second the rest ${n2 === total} (must: ${max}, true, true)`);
});
// (a clock of the run's own: each question to Stripe takes `ms`, so the 12 seconds for Orders are up after a few)
const slow = (ms, more) => { let t = REAL.call(performance); performance.now = () => t; hooks.stripe = async (p, m, q) => { t += ms; return more ? more(p, m, q) : null; }; };
for (const plan of [1, 2]) await guard("Y2", async () => {      // an approval whose payout was cut off (no note), and more due than a run takes: it does not wait for them
  const [old, good] = await many(plan, "an Order"); for (let i = 0; i < 56; i++) row(await order(plan, false, true, true)).auto_release_at = past(200 - i);
  Object.assign(row(good), { status: "releasing", resolution: "release", split_editor_cents: 10000, refund_cents: 0, resolved_by: users.cl.id, resolved_at: past(20), auto_release_at: null }); await hourly();
  vuln(paidOut(good) !== net(plan, 10000), `Y2 plan ${plan}, 111 due and one approval whose payout was cut off -> paid ${paidOut(good)} in the first run (must: ${net(plan, 10000)})`);
});
for (const plan of [1, 2]) await guard("Y2", async () => {      // 30 due that nothing is known against, 20 older ones that stopped; the order they are asked about in
  const [all] = await many(plan, "an Order"), stopped = all.slice(0, 20), fresh = all.slice(20, 50), pis = new Set(stopped.map(c => c.stripe_payment_intent)); for (const c of all.slice(50)) row(c).auto_release_at = past(-600); for (const c of DB.contracts.slice(55)) c.auto_release_at = past(-600);
  for (const c of fresh) row(c).auto_release_at = past(-600); hooks.stripe = async (p, m) => isGet(m, p, pis) ? noPermission() : null; await hourly(); const noted = stopped.filter(OLD).length;
  fresh.forEach((c, i) => { row(c).auto_release_at = past(200 - i); }); const asked = []; hooks.stripe = async (p, m) => { if (m === "GET" && p.startsWith("/payment_intents/") && !asked.includes(p.split("/").pop())) asked.push(p.split("/").pop()); return isGet(m, p, pis) ? noPermission() : null; }; await hourly();
  const first = asked.slice(0, 35), at = first.map((x, i) => pis.has(x) ? i + 1 : 0).filter(Boolean), good = asked.filter(x => !pis.has(x));
  vuln(noted !== 20 || at.join() !== "5,10,15,20,25,30,35" || good.join() !== fresh.map(c => c.stripe_payment_intent).join() || asked.length !== 50, `Y2 plan ${plan}, 30 due and 20 older ones that stopped (${noted} noted) -> of the first 35 tried those that stopped are at ${at.join()} (must: 5,10,15,20,25,30,35), the others oldest first ${good.join() === fresh.map(c => c.stripe_payment_intent).join()}, ${asked.length} tried (must: 50)`);
});
for (const plan of [1, 2]) for (const [what, kindGood] of [["an Order on its date", "an Order"], ["a client's approval", "a client's approval that stopped"]]) await guard("Y2", async () => {      // slow answers: a run has time for a few only
  const [old, good] = await many(plan, "an Order"), pis = new Set(old.map(c => c.stripe_payment_intent)), one = new Set([good.stripe_payment_intent]); if (kindGood !== "an Order") Object.assign(row(good), { status: "releasing", resolution: "release", split_editor_cents: 10000, refund_cents: 0, resolved_by: users.cl.id, resolved_at: past(-600), auto_release_at: null }); else row(good).auto_release_at = past(-600);
  hooks.stripe = async (p, m) => isGet(m, p, pis) ? noPermission() : null; for (let h = 0; h < 2; h++) await hourly(); const [o, k] = dateOf(good, kindGood); o[k] = past(20); hooks.stripe = async (p, m) => isGet(m, p, pis) || isGet(m, p, one) ? noPermission() : null; let i = 0; while (!OLD(good) && ++i <= 40) await hourly(); const had = OLD(good);
  let run = 0; while (!paidOut(good) && ++run <= 300) { slow(400, (p, m) => isGet(m, p, pis) ? noPermission() : null); await hourly(); performance.now = REAL; }
  vuln(!had || !paidOut(good), `Y2 plan ${plan}, ${what} that stopped once (${had ? "noted" : "NOT NOTED"}), 55 older ones that are refused, 0.4 s an answer -> ${paidOut(good) ? "paid" : "NOT PAID in 300 runs"} (must: paid)`);
});
for (const plan of [1, 2]) await guard("Y2", async () => {      // more due than a run has time for, every hour: the ones that stopped still get a turn
  const [old, good] = await many(plan, "an Order"); row(good).money_error = "Money step stopped (automatic payout): Cuvori's Stripe key is missing a permission (Netlify log ref ab12cd34)"; let run = 0; const left = () => old.filter(c => !paidOut(c)).length;
  slow(300); await hourly(); performance.now = REAL; while (!paidOut(good) && ++run <= 5) { slow(300); await hourly(); performance.now = REAL; } const l = left();
  vuln(!paidOut(good) || l < 10, `Y2 plan ${plan}, 55 due before one that stopped, 0.3 s an answer -> ${paidOut(good) ? `paid while ${l} of the others still wait` : `NOT PAID after 6 runs, ${l} of the others still wait`} (must: paid while others wait)`);
});
// ---------- Y3 ----------
for (const plan of [1, 2]) for (const part of [false, true]) for (const [what, go, seen] of [
  ["Stripe's notice of a chargeback", (c) => evt("charge.dispute.created", chargeback(c.stripe_payment_intent, "needs_response")), (c) => row(c).chargeback_status === "open"],
  ["Stripe's notice of the bank's inquiry", (c) => evt("charge.dispute.created", chargeback(c.stripe_payment_intent, "warning_needs_response")), (c) => /the client's bank asked about payment/.test(note(c))],
  ["the client sending the work back", (c) => part ? Object.assign(parts(c)[0], { status: "pending", submitted_at: null, auto_release_at: null }) : Object.assign(row(c), { status: "funded", auto_release_at: null }), (c) => row(c).status === "funded"],
  ["the work sent back and handed in again, the date ahead", (c) => { if (part) parts(c)[0].auto_release_at = past(-200); else row(c).auto_release_at = past(-200); }, (c) => ["funded", "delivered"].includes(row(c).status)],
  ["the client opening a dispute", (c) => disputed(c), (c) => row(c).status === "disputed"]]) await guard("Y3", async () => {
    const c = await order(plan, part, true); refuse(c.stripe_payment_intent, WAYS["no answer"]); await hourly(); const had = OLD(c); hooks.stripe = null; await go(c); const ok = seen(c); await hourly();
    vuln(!had || !ok || !seen(c) || OLD(c) || paidOut(c), `Y3 plan ${plan}, ${part ? "a part" : "an Order"} due, the question unanswered (${had ? "noted" : "NOT NOTED"}), then ${what} -> after the next run ${state(c)}, the old note ${OLD(c) ? "STILL THERE" : "gone"}, paid ${paidOut(c)} (must: noted, gone, 0)`);
  });
for (const plan of [1, 2]) for (const part of [false, true]) for (const [what, ask] of [["nothing else", null], ["the bank asking about the payment (an inquiry)", (c) => evt("charge.dispute.created", chargeback(c.stripe_payment_intent, "warning_needs_response"))]]) await guard("Y3", async () => {
  const c = await order(plan, part); if (ask) await ask(c); refuse(c.stripe_payment_intent, WAYS["the key may not read payments"]); await approve(c, part); const had = OLD(c); for (let h = 0; h < 3; h++) { later(c); await hourly(); } const stays = OLD(c); hooks.stripe = null;
  if (part) { row(c).money_error = String(note(c)).split(" · Also: ").filter(n => !SAYS.test(n)).join(" · Also: ") || null; refuse(c.stripe_payment_intent, WAYS["the key may not read payments"]); await hourly(); hooks.stripe = null; } const again = OLD(c);
  for (let h = 0; h < 2; h++) { later(c); await hourly(); }
  vuln(!had || !stays || !again || OLD(c) || paidOut(c) !== net(plan, part ? 6000 : 10000), `Y3 plan ${plan}, ${part ? "a part" : "an Order"} the client approved, refused every hour, ${what} -> noted ${had}, three runs later ${stays ? "still said" : "NOT SAID"}${part ? `, taken away and refused again ${again ? "said again" : "NOT SAID"}` : ""}; once answered ${OLD(c) ? "STILL THERE" : "gone"}, paid ${paidOut(c)} (must: said while it waits, then gone and paid)`);
});
for (const plan of [1, 2]) await guard("Y3", async () => {      // a person's own step gets the answer: gone at once, not an hour later
  const c = await order(plan, false, true); refuse(c.stripe_payment_intent, WAYS["no answer"]); await hourly(); const had = OLD(c); hooks.stripe = null; chargeback(c.stripe_payment_intent, "needs_response"); await approve(c);
  vuln(!had || OLD(c) || row(c).chargeback_status !== "open" || paidOut(c), `Y3 plan ${plan}, noted ${had}, then the client approves and Stripe answers with a chargeback -> ${state(c)}, the old note ${OLD(c) ? "STILL THERE" : "gone"} at once, paid ${paidOut(c)} (must: open, gone, 0)`);
});
const LIST = (m, t, q) => m === "GET" && t === "contracts" && /could(%20|\+| )not(%20|\+| )find/.test(String(q));
for (const plan of [1, 2]) for (const [what, change] of [["closed as refunded", (c) => Object.assign(row(c), { status: "refunded" })], ["in a dispute", (c) => Object.assign(row(c), { status: "disputed" })], ["with an open chargeback", (c) => Object.assign(row(c), { chargeback_id: "dp_1Dec24cNow", chargeback_status: "open" })]]) await guard("Y3", async () => {      // not written in the first place (the clean-up after it can't read its list)
  const c = await order(plan, false, true); hooks.stripe = async (p, m) => { if (m === "GET" && p === "/payment_intents/" + c.stripe_payment_intent) { change(c); return [500, { error: { message: "x" } }]; } return null; }; let hit = 0; hooks.db = (m, t, q) => LIST(m, t, q) ? (hit++, new Response("{}", { status: 503 })) : null;
  const j = await hourly(); vuln(!hit || !j.failed || OLD(c), `Y3 plan ${plan}, the question unanswered, the Order ${what} by the end of the run, the clean-up not possible (${hit}) -> ${OLD(c) ? "THE NOTE WRITTEN" : "no note"} (must: no note)`);
});
await guard("Y3", async () => {      // more than one page of them, some of them waiting for real, some with another note beside it
  await many(1, "an Order"); H.DBQ.paging = true; const text = "Money step stopped (automatic payout): Cuvori could not find out whether this payment has a chargeback or a refund, so the payout waits. If this stays: a restricted Stripe key (rk_) needs read access to Payment Intents, Charges and Disputes; else see the Netlify log.";
  const all = [...DB.contracts]; const base = all[0], extra = [], OTHER = "Money step stopped (milestone 00000000-0000-4000-8000-000000000001): Cuvori's Stripe key is missing a permission (Netlify log ref ab12cd34)"; for (const c of all) c.auto_release_at = past(-600); for (let i = 0; i < 450; i++) { const wait = i % 3 === 0, x = { ...base, id: globalThis.crypto.randomUUID(), status: wait ? "resolving" : ["completed", "disputed", "funded"][i % 3], resolution: "release", split_editor_cents: 10000, resolved_by: users.adm ? users.adm.id : users.cl.id, resolved_at: past(1), auto_release_at: null, stripe_payment_intent: null, money_error: i % 2 ? text : `Refund of 5.00 EUR made outside Cuvori · Also: ${text} · Also: ${OTHER}` }; extra.push(x); DB.contracts.push(x); }
  await hourly(); const waits = extra.filter(x => x.status === "resolving"), over = extra.filter(x => x.status !== "resolving"), kept = waits.filter(x => SAYS.test(String(x.money_error))).length, stale = over.filter(x => SAYS.test(String(x.money_error))).length, other = extra.filter((x, i) => !(i % 2) && !(String(x.money_error).includes("Refund of 5.00 EUR made outside Cuvori") && String(x.money_error).includes(OTHER))).length;
  vuln(kept !== waits.length || stale || other, `Y3 450 Orders with the note, ${waits.length} of them really waiting -> after one run ${kept} of those keep it, ${stale} others still have it, another note beside it lost on ${other} (must: ${waits.length}, 0, 0)`);
});
for (const plan of [1, 2]) await guard("Y3", async () => {      // the list of notes can't be read: the run goes on, the next one does it
  const c = await order(plan, false, true); refuse(c.stripe_payment_intent, WAYS["no answer"]); await hourly(); hooks.stripe = null; disputed(c); let hit = 0;
  hooks.db = (m, t, q) => { if (LIST(m, t, q)) { hit++; return new Response("{}", { status: 503 }); } return null; }; const j = await hourly(), first = OLD(c); hooks.db = null; await hourly();
  vuln(!hit || !first || OLD(c) || !("released" in j), `Y3 plan ${plan}, the list of such notes can't be read (${hit}) -> the run ${"released" in j ? "goes on" : "STOPPED"}, the note gone the hour after ${!OLD(c)} (must: goes on, true)`);
});
// ---------- Y4 ----------
const PAGE = (p, m) => m === "GET" && p.startsWith("/checkout/sessions/"), MOVES = (p, m) => m === "GET" && p === "/transfers", STOPS = /^Money step stopped \((automatic payout|settlement|milestone [0-9a-f-]{36})\): Cuvori's Stripe key is missing a permission \(Netlify log ref [0-9a-f]{8}\)$/;
for (const plan of [1, 2]) for (const [what, part, hit, pre] of [["the Order's payment page", false, PAGE], ["its earlier transfers", false, MOVES], ["its earlier transfers", true, MOVES], ["its earlier transfers, a client's approval", false, MOVES, (c) => approve(c)]]) await guard("Y4", async () => {
  const c = await order(plan, part, !pre); hooks.stripe = async (p, m) => hit(p, m) ? noPermission() : null; if (pre) await pre(c); for (let h = 0; h < 2; h++) { later(c); await hourly(); } const one = note(c), paid0 = paidOut(c); let writes = 0; hooks.db = (m, t, q, b) => { if (m === "PATCH" && t === "contracts" && String(b).includes("Money step stopped")) writes++; return null; }; later(c); await hourly(); const two = note(c); hooks.db = null; hooks.stripe = null; for (let h = 0; h < 2; h++) { later(c); await hourly(); }
  const own = plan === 2 && !part && hit === MOVES, noRef = (t) => t.replace(/ref [0-9a-f]{8}/, "ref");   // (the settlement at the new prices says it itself, each time with the new log ref)
  vuln(!STOPS.test(one) || (own ? noRef(two) !== noRef(one) || writes > 1 : two !== one || writes) || paid0 || note(c) || paidOut(c) !== net(plan, part ? 6000 : 10000), `Y4 plan ${plan}, ${part ? "a part" : "an Order"} due, Stripe refusing ${what} -> the note "${one.slice(0, 110) || "NONE"}", ${writes} written again the next hour, paid ${paid0}; once allowed paid ${paidOut(c)}, the note ${note(c) ? "STILL THERE" : "gone"} (must: said, ${own ? "at most 1" : 0}, then paid and gone)`);
});
for (const plan of [1, 2]) for (const part of [false, true]) await guard("Y4", async () => {      // the freelancer's account check refused: its own note says it, once
  const c = await order(plan, part, true); hooks.stripe = async (p, m) => m === "GET" && p.startsWith("/accounts/") ? noPermission() : null; for (let h = 0; h < 2; h++) await hourly(); const t = note(c); hooks.stripe = null; await hourly();
  vuln(!/^Stripe check failed: Cuvori's Stripe key is missing a permission \(Netlify log ref [0-9a-f]{8}\)$/.test(t) || note(c) || paidOut(c) !== net(plan, part ? 6000 : 10000), `Y4 plan ${plan}, ${part ? "a part" : "an Order"} due, Stripe refusing the freelancer's account check -> the note "${t}"; once allowed paid ${paidOut(c)}, the note ${note(c) ? "STILL THERE" : "gone"} (must: one sentence, then paid and gone)`);
});
for (const plan of [1, 2]) await guard("Y4", async () => {      // closed, disputed, or with a chargeback by the end of the run; or changed by someone meanwhile: nothing written
  for (const [what, change] of [["refunded", (c) => Object.assign(row(c), { status: "refunded" })], ["in a dispute", (c) => Object.assign(row(c), { status: "disputed" })], ["with an open chargeback", (c) => Object.assign(row(c), { chargeback_id: "dp_1Dec24cOpen", chargeback_status: "open" })], ["gone", (c) => { DB.contracts.splice(DB.contracts.indexOf(row(c)), 1); }]]) {
    const c = await order(plan, false, true); hooks.stripe = async (p, m) => { if (PAGE(p, m)) { change(c); return noPermission(); } return null; }; const j = await hourly(), t = row(c) ? note(c) : "";
    vuln(!j.failed || /Money step stopped/.test(t), `Y4 plan ${plan}, a refused question, the Order ${what} by the end of the run -> ${/Money step stopped/.test(t) ? "THE NOTE WRITTEN" : "no note"} (must: no note)`);
  }
  const c = await order(plan, true, true); let done = false; hooks.db = (m, t, q, b) => { if (!done && m === "PATCH" && t === "order_milestones") { done = true; return new Response("[]", { status: 200, headers: { "content-type": "application/json" } }); } return null; }; const j = await hourly(); hooks.db = null; const t = note(c); await hourly();
  vuln(!done || t || paidOut(c) !== net(plan, 6000), `Y4 plan ${plan}, a part someone changed at the same moment (${(j.failures || []).map(f => f.why).join() || "no failure"}) -> note "${t || "none"}", paid the next hour ${paidOut(c)} (must: none, ${net(plan, 6000)})`);
});

// ---------- Y5 ----------
{
  const s = fs.readFileSync(root + "/SETUP.md", "utf8");
  const said = {
    "the note goes once answered, or within the hour when nothing waits for it": /The note goes once Stripe answers, whatever the answer is, or within the hour when no payout waits for that answer any more \(a chargeback has come in, the work was sent back, a dispute was opened\)/.test(s),
    "stopped ones take turns": /Payouts that stopped take turns after the others \(every fifth place in the hourly run is theirs\)/.test(s),
    "no promise that they never hold others up": !/so it never holds them up/.test(s),
    "both sides read it only while it waits": /both sides read on the Order that the payment waits for Cuvori to check it, instead of a payout date gone by/.test(s),
  };
  vuln(Object.values(said).some(v => !v), `Y5 SETUP.md -> ${Object.entries(said).map(([k, v]) => `${k}: ${v ? "said" : "NOT SAID"}`).join("; ")}`);
}

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
