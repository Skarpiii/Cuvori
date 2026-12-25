// Check of 25 December 2026 (update 92 on GitHub): what waits for its card money keeps its order, a stopped payout's note goes when
// nothing waits for it, and a payout is never recorded without the number Stripe gives it.
// Z1 approvals and parts whose card money is still settling: the oldest go first again (update 92 drew them by lot with the ones that
//    stopped, so with 60 of them one waited up to 20 hours after its money had settled); every second of their places is theirs,
//    the other goes by lot to one that stopped, so neither keeps the other waiting.
// Z2 the note of a payout that stopped (an automatic one, a part's) goes within the hour when that payout does not wait any more: the work
//    was sent back, a dispute, a chargeback, the bank's inquiry (update 92: it stayed); the note of a part that still waits stays, and so
//    does what is not about a payout.
// Z3 Stripe answering a transfer or a refund without its number: not taken for made (an Order at today's prices was marked as paid, with
//    nothing to show for it); looked up the next hour, counted once when it was made, said on the Order when it was not.
// Z4 a question Stripe refuses with a 409 every time is said on the Order too.
// Z5 SETUP.md says it as it is.
// Z6 a part's payout on its date that started and stopped waits like an Order's while the bank asks about the payment, or while Stripe's
//    notices do not reach Cuvori (it went on, as if the client had approved the part); one the client approved goes on.
// The page: tests/payout-waits-page.js.
// Run: node tests/attack-check-dec25.mjs   (TARGET=<folder> checks another copy)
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

let eid = 0; const evt = (type, object) => call(fx.webhook, req("POST", "x", signed({ id: "evt_1Dec25" + String(++eid).padStart(5, "0"), type, data: { object: { ...object } } })));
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

const SETTLE = "The card payment is still settling at the payment provider. Cuvori retries this every hour; nothing needs to be done.", REFUSED = "Cuvori's Stripe key is missing a permission (Netlify log ref ab12cd34)";
const stop = (what, said) => `Money step stopped (${what}): ${said}`;
// the run's own clock: an answer of Stripe takes 0.2 s, one of the database 0.03 s, so its time is up after a few payouts
async function slowly(fn, more) { let t = REAL.call(performance); performance.now = () => t; hooks.stripe = async (p, m, q) => { t += 200; return more ? more(p, m, q) : null; }; hooks.db = () => { t += 30; return null; }; try { return await fn(); } finally { performance.now = REAL; hooks.stripe = null; hooks.db = null; } }
const settling = (c) => Object.assign(row(c), { money_error: stop("settlement", SETTLE) });
const insufficient = (ok) => (p, m, q) => m === "POST" && p === "/transfers" && ![...ok].some(id => String(q).includes(id)) ? [400, { error: { type: "invalid_request_error", code: "balance_insufficient", message: "Insufficient funds" } }] : null;
const approval = (c, min) => Object.assign(row(c), { status: "releasing", resolution: "release", split_editor_cents: 10000, refund_cents: 0, resolved_by: users.cl.id, resolved_at: past(min), auto_release_at: null });

// ---------- Z1 ----------
for (const plan of [1, 2]) await guard("Z1", async () => {      // 60 approvals wait for their card money, 3 of them settle every hour: each is paid in the hour its money is there
  const all = []; for (let i = 0; i < 60; i++) { const c = await order(plan, false, false, i > 0); all.push(c); approval(c, 3000 - i); settling(c); } H.DBQ.paging = true;
  const ok = new Set(), late = []; for (let h = 1; h <= 20; h++) { for (const c of all.slice(3 * h - 3, 3 * h)) ok.add(c.id); await slowly(hourly, insufficient(ok)); late.push(all.filter(c => ok.has(c.id) && !paidOut(c)).length); }
  vuln(late.some(Boolean) || all.some(c => paidOut(c) !== net(plan, 10000)), `Z1 plan ${plan}, 60 approvals waiting for their card money, 3 settle an hour, slow answers -> settled but not paid at the end of each hour: ${late.join(",")} (must: 0 every hour, all paid)`);
});
for (const plan of [1, 2]) for (const kind of ["approvals", "parts"]) await guard("Z1", async () => {      // whose places: 20 nothing is known against, 8 settling, 8 that stopped
  const g = [], part = kind === "parts"; for (let i = 0; i < 36; i++) { const c = await order(plan, part, false, i > 0); g.push(c); if (part) Object.assign(parts(c)[0], { status: "approved", approved_at: past(900 - i), auto_release_at: null }); else approval(c, 900 - i); } H.DBQ.paging = true;
  const wait = g.slice(0, 8), dead = g.slice(8, 16), fresh = g.slice(16), what = (c) => part ? `milestone ${parts(c)[0].id}` : "settlement"; for (const c of wait) row(c).money_error = stop(what(c), SETTLE); for (const c of dead) row(c).money_error = stop(what(c), REFUSED);
  row(dead[0]).money_error = `${stop("milestone 00000000-0000-4000-8000-000000000001", SETTLE)} · Also: ${stop(what(dead[0]), REFUSED)}`;      // one that waits for its money and stopped as well: with the ones that stopped
  const seen = []; hooks.stripe = async (p, m) => { const pi = p.split("/").pop(), c = m === "GET" && p.startsWith("/payment_intents/") && g.find(x => x.stripe_payment_intent === pi); if (c && !seen.includes(c)) seen.push(c); return null; }; await hourly();
  const tag = seen.map(c => wait.includes(c) ? "w" : dead.includes(c) ? "s" : "."), order1 = wait.map(c => seen.indexOf(c)), freshIn = seen.filter(c => fresh.includes(c));
  const t = tag.join(""), front = t.slice(0, t.lastIndexOf(".") + 1), at = [...front].flatMap((x, i) => x === "." ? [] : [i]), right = /^((ws){8}|(sw){8})$/.test(t.replace(/\./g, "")) && at.length >= 4 && at[0] <= 4 && at.every((x, i) => x === at[0] + 5 * i);
  vuln(!right || order1.some((x, i) => i && x < order1[i - 1]) || freshIn.join() !== fresh.join() || seen.length !== 36, `Z1 plan ${plan}, ${kind}: 20 fresh (.), 8 waiting for their card money (w), 8 that stopped (s) -> tried as ${tag.join("")}, those waiting for money oldest first ${!order1.some((x, i) => i && x < order1[i - 1])} (must: one of the others in every fifth place, w and s in turn, true)`);
});
for (const plan of [1, 2]) await guard("Z1", async () => {      // answers so slow that a run makes one or two payouts, and far more due: both kinds still get their turn
  const all = []; for (let i = 0; i < 114; i++) { const c = await order(plan, false, true, i > 0); all.push(c); row(c).auto_release_at = past(3000 - i); } H.DBQ.paging = true; const [w, s] = all.slice(112); for (const c of [w, s]) approval(c, 20); settling(w); row(s).money_error = stop("settlement", REFUSED);
  let run = 0; while ((!paidOut(w) || !paidOut(s)) && ++run <= 150) { let t = REAL.call(performance); performance.now = () => t; hooks.stripe = async () => { t += 900; return null; }; hooks.db = () => { t += 100; return null; }; try { await hourly(); } finally { performance.now = REAL; hooks.stripe = null; hooks.db = null; } } const left = all.slice(0, 112).filter(c => !paidOut(c)).length;
  vuln(!paidOut(w) || !paidOut(s) || left < 5, `Z1 plan ${plan}, 112 due, a run has time for ${((112 - left) / run).toFixed(1)}: one whose money settled ${paidOut(w) ? "paid" : "NOT PAID"}, one that failed once ${paidOut(s) ? "paid" : "NOT PAID"}, while ${left} of the others still wait (must: both paid while others wait)`);
});
for (const plan of [1, 2]) await guard("Z1", async () => {      // neither keeps the other waiting: 60 that settle never, and one that failed once; 60 refused for good, and one whose money has settled
  const all = []; for (let i = 0; i < 61; i++) { const c = await order(plan, false, false, i > 0); all.push(c); approval(c, 3000 - i); } H.DBQ.paging = true; const good = all[60]; for (const c of all.slice(0, 60)) settling(c); row(good).money_error = stop("settlement", REFUSED); let a = 0; while (!paidOut(good) && ++a <= 10) await slowly(hourly, insufficient(new Set([good.id])));
  for (const c of all) { row(c).money_error = stop("settlement", REFUSED); } Object.assign(row(good), { status: "refunded" }); const two = all[59]; settling(two); let b = 0; const no = (p, m, q) => m === "POST" && p === "/transfers" && !String(q).includes(two.id) ? noPermission() : null; while (!paidOut(two) && ++b <= 10) await slowly(hourly, no);
  vuln(!paidOut(good) || a > 1 || !paidOut(two) || b > 1, `Z1 plan ${plan}, behind 60 that never settle one that failed once is paid on run ${paidOut(good) ? a : "NEVER"}; behind 59 refused for good one whose money settled on run ${paidOut(two) ? b : "NEVER"} (must: 1, 1)`);
});
for (const plan of [1, 2]) await guard("Z1", async () => {      // the same slow runs, three that never settle: one that failed once does not wait behind them
  const all = []; for (let i = 0; i < 116; i++) { const c = await order(plan, false, true, i > 0); all.push(c); row(c).auto_release_at = past(3000 - i); } H.DBQ.paging = true; const s = all[115], never = all.slice(112, 115); for (const c of all.slice(112)) approval(c, 20); for (const c of never) settling(c); row(s).money_error = stop("settlement", REFUSED);
  let run = 0; while (!paidOut(s) && ++run <= 150) { let t = REAL.call(performance); performance.now = () => t; hooks.stripe = async (p, m, q) => { t += 900; return never.some(c => String(q).includes(c.id)) ? insufficient(new Set())(p, m, q) : null; }; hooks.db = () => { t += 100; return null; }; try { await hourly(); } finally { performance.now = REAL; hooks.stripe = null; hooks.db = null; } } const left = all.slice(0, 112).filter(c => !paidOut(c)).length;
  vuln(!paidOut(s) || left < 5, `Z1 plan ${plan}, 112 due, three that never settle, a run has time for one or two: one that failed once ${paidOut(s) ? "paid" : "NOT PAID"} while ${left} of the others still wait (must: paid while others wait)`);
});
// ---------- Z2 ----------
const FAILS = { "the Order's payment page": (p, m) => m === "GET" && p.startsWith("/checkout/sessions/"), "its earlier transfers": (p, m) => m === "GET" && p === "/transfers", "the transfer": (p, m) => m === "POST" && p === "/transfers" };
const GO = {
  "the client sending the work back": (c, part) => part ? Object.assign(parts(c)[0], { status: "pending", submitted_at: null, auto_release_at: null }) : Object.assign(row(c), { status: "funded", auto_release_at: null }),
  "the work handed in again, the date ahead": (c, part) => { if (part) parts(c)[0].auto_release_at = past(-200); else row(c).auto_release_at = past(-200); },
  "the client opening a dispute": (c) => disputed(c),
  "Stripe's notice of a chargeback": (c) => evt("charge.dispute.created", chargeback(c.stripe_payment_intent, "needs_response")),
  "Stripe's notice of the bank's inquiry": (c) => evt("charge.dispute.created", chargeback(c.stripe_payment_intent, "warning_needs_response")) };
const STEP = /Money step stopped \((automatic payout|milestone [0-9a-f-]{36})\)/;
for (const plan of [1, 2]) for (const part of [false, true]) for (const [f, hit] of Object.entries(FAILS)) for (const [g, go] of Object.entries(GO)) await guard("Z2", async () => {
  const c = await order(plan, part, true); hooks.stripe = async (p, m) => hit(p, m) ? noPermission() : null; await hourly(); const had = STEP.test(note(c)); hooks.stripe = null;
  if (!had || ((part ? parts(c)[0].status === "approved" && !g.startsWith("the client opening") : row(c).status === "releasing") && !g.startsWith("Stripe's notice"))) return;      // (a part has no payment page of its own; a payout that has started can't be sent back, an Order's can't be disputed)
  await go(c, part); await hourly(); const t = note(c);
  vuln(STEP.test(t) || paidOut(c), `Z2 plan ${plan}, ${part ? "a part" : "an Order"} on its date, Stripe refusing ${f}, then ${g} -> after the next run ${state(c)}, the note ${STEP.test(t) ? "STILL THERE" : "gone"}, paid ${paidOut(c)} (must: gone, 0)`);
});
for (const plan of [1, 2]) for (const [why, set] of [["banned", (c) => { DB.profiles.find(p => p.id === c.editor).banned = true; }], ["without a finished Stripe setup", (c) => { DB.payout_details.find(p => p.id === c.editor).stripe_payouts_enabled = false; STRIPE.accounts.acct_1EditorAAAAAAAA.payouts_enabled = false; }]]) for (const part of [false, true]) await guard("Z2", async () => {
  const c = await order(plan, part, true); set(row(c)); try { await hourly(); const had = STEP.test(note(c)); await hourly(); const stays = STEP.test(note(c)); GO["the client sending the work back"](c, part); await hourly(); const t = note(c); vuln(!had || !stays || STEP.test(t), `Z2 plan ${plan}, ${part ? "a part" : "an Order"} of a freelancer ${why}: said ${had}, still said while it waits ${stays}, after the work was sent back ${STEP.test(t) ? "STILL THERE" : "gone"} (must: true, true, gone)`); }
  finally { DB.profiles.find(p => p.id === users.ed.id).banned = false; DB.payout_details.find(p => p.id === users.ed.id).stripe_payouts_enabled = true; STRIPE.accounts.acct_1EditorAAAAAAAA.payouts_enabled = true; }
});
for (const plan of [1, 2]) await guard("Z2", async () => {      // two parts stopped, one of them sent back: only its note goes; another note beside them stays
  const c = await order(plan, true, true), [a, b] = parts(c); Object.assign(b, { status: "submitted", submitted_at: past(400), auto_release_at: past(1) }); hooks.stripe = async (p, m) => m === "POST" && p === "/transfers" ? noPermission() : null; await hourly(); const both = [a, b].every(m => note(c).includes(`(milestone ${m.id})`)); row(c).money_error += " · Also: ledger line not saved: probe"; Object.assign(a, { status: "pending", submitted_at: null, auto_release_at: null }); await hourly(); const t = note(c);
  vuln(!both || t.includes(a.id) || !t.includes(b.id) || !t.includes("ledger line not saved: probe"), `Z2 plan ${plan}, two parts stopped (${both}), the first sent back -> its note ${t.includes(a.id) ? "STILL THERE" : "gone"}, the other's ${t.includes(b.id) ? "stays" : "GONE"}, another note ${t.includes("ledger line not saved: probe") ? "stays" : "GONE"} (must: gone, stays, stays)`);
});
for (const plan of [1, 2]) await guard("Z2", async () => {      // what a person decided still waits, also while a chargeback or an inquiry is open: its note stays
  const c = await order(plan, false); hooks.stripe = async (p, m) => m === "POST" && p === "/transfers" ? noPermission() : null; await approve(c); const had = /\(settlement\)/.test(note(c)); await evt("charge.dispute.created", chargeback(c.stripe_payment_intent, "needs_response")); later(c); await hourly(); const t = note(c);
  vuln(!had || !/\(settlement\)/.test(t), `Z2 plan ${plan}, an approval whose transfer Stripe refused, then a chargeback -> its note ${/\(settlement\)/.test(t) ? "stays" : "GONE"} (must: stays)`);
});
for (const plan of [1, 2]) await guard("Z2", async () => {      // your decision waits for Stripe's answer: said once, under its own heading, as long as it waits
  const c = await order(plan, false, true); refuse(c.stripe_payment_intent, WAYS["the key may not read payments"]); await hourly(); const auto = OLD(c); disputed(c); await decide(c, "release"); for (let h = 0; h < 2; h++) { later(c); await hourly(); } const t = note(c), k = t.split("could not find out whether this payment").length - 1; hooks.stripe = null; for (let h = 0; h < 2; h++) { later(c); await hourly(); }
  vuln(!auto || row(c).status !== "completed" || k !== 1 || !/\(settlement\)/.test(t) || note(c) || paidOut(c) !== net(plan, 10000), `Z2 plan ${plan}, an automatic payout refused, a dispute, your decision refused as well -> the note says it ${k} time${k === 1 ? "" : "s"}, under ${(/\((settlement|automatic payout)\)/.exec(t) || ["", "NO HEADING"])[1]}; once answered paid ${paidOut(c)}, the note ${note(c) ? "STILL THERE" : "gone"} (must: 1, settlement, paid, gone)`);
});
for (const plan of [1, 2]) for (const [what, change] of [["closed as refunded", (c) => Object.assign(row(c), { status: "refunded" })], ["in a dispute", (c) => Object.assign(row(c), { status: "disputed" })], ["with an open chargeback", (c) => Object.assign(row(c), { chargeback_id: "dp_1Dec25Now", chargeback_status: "open" })]]) await guard("Z2", async () => {      // not written in the first place (the clean-up after it can't read its list)
  const c = await order(plan, false, true); hooks.stripe = async (p, m) => { if (m === "GET" && p.startsWith("/checkout/sessions/")) { change(c); return noPermission(); } return null; }; let hit = 0; hooks.db = (m, t, q) => m === "GET" && t === "contracts" && /money_error=like\.\*Money/.test(String(q)) ? (hit++, new Response("{}", { status: 503 })) : null; const j = await hourly();
  vuln(!hit || !j.failed || STEP.test(note(c)), `Z2 plan ${plan}, a refused question, the Order ${what} by the end of the run, the clean-up not possible (${hit}) -> ${STEP.test(note(c)) ? "THE NOTE WRITTEN" : "no note"} (must: no note)`);
});
await guard("Z2", async () => {      // not a payout's note: it stays, however old (a paid Order's failed check needs a person)
  const c = await order(1, false), keep = `Stripe check failed: ${REFUSED} · Also: ledger line not saved: probe · Also: ${stop("settlement", REFUSED)}`; Object.assign(row(c), { status: "funded", auto_release_at: null, money_error: `${keep} · Also: ${stop("automatic payout", REFUSED)}`, money_error_at: past(100) }); await hourly();
  vuln(note(c) !== keep, `Z2 beside an old note of an automatic payout: a failed check, a missing line, a stopped settlement -> ${note(c) === keep ? "only the payout's note goes" : `LEFT: ${note(c).slice(0, 200)}`} (must: only the payout's)`);
});
// ---------- Z3 ----------
const NOID = { "{}": {}, "no id": { object: "transfer", amount: 1 }, "an empty id": { id: "", object: "transfer" }, "a number for an id": { id: 7 } };
const madeUp = (c, q, id) => STRIPE.transfers.push({ id, object: "transfer", amount: Number(q.get("amount")), currency: "eur", contract: c.id, metadata: Object.fromEntries([...q].filter(([k]) => k.startsWith("metadata[")).map(([k, v]) => [k.slice(9, -1), v])), created: Math.floor(Date.now() / 1000), amount_reversed: 0, reversed: false, destination: q.get("destination"), source_transaction: q.get("source_transaction"), transfer_group: q.get("transfer_group") });
for (const plan of [1, 2]) for (const part of [false, true]) for (const [what, ans] of Object.entries(NOID)) for (const made of [true, false]) await guard("Z3", async () => {
  const c = await order(plan, part, true), gets = net(plan, part ? 6000 : 10000); hooks.stripe = async (p, m, q) => { if (m !== "POST" || p !== "/transfers") return null; if (made && !paidOut(c)) madeUp(c, q, "tr_1Dec25" + String(++n).padStart(6, "0")); return [200, ans]; };
  await hourly(); const st = part ? parts(c)[0].status : row(c).status, early = part ? st === "released" : st === "completed", said = /Stripe's answer could not be read/.test(note(c)); if (made) hooks.stripe = null; const real = Date.now; let j = 0; for (let h = 1; h <= 2; h++) { Date.now = () => real() + h * 3600e3; try { await hourly(); } finally { Date.now = real; } j++; }
  const end = part ? parts(c)[0].status : row(c).status, closed = end === (part ? "released" : "completed"), ref = part ? parts(c)[0].transfer_ref : row(c).stripe_transfer_id;
  vuln(early || !said || paidOut(c) !== (made ? gets : 0) || closed !== made || (made && !/^tr_1Dec25/.test(String(ref))) || (made ? /Stripe's answer could not be read/.test(note(c)) : !/Stripe's answer could not be read/.test(note(c))), `Z3 plan ${plan}, ${part ? "a part" : "an Order"}, Stripe's answer to the transfer ${what}, ${made ? "the transfer made" : "none made"} -> ${early ? "RECORDED AS PAID" : "not recorded"}, ${said ? "said" : "NOT SAID"}; two hours later ${end}, paid ${paidOut(c)}, ${ref || "no number"} (must: not recorded, said, ${made ? `closed, ${gets}, its number` : "not closed, 0, still said"})`);
});
for (const plan of [1, 2]) for (const made of [true, false]) await guard("Z3", async () => {      // a refund, the same way
  const c = await order(plan, false); disputed(c); let k = 0; hooks.stripe = async (p, m, q) => { if (m !== "POST" || p !== "/refunds") return null; if (made && !k++) { const ch = chargeOf(c), a = Number(q.get("amount")); STRIPE.refunds.push({ id: "re_1Dec25" + String(++n).padStart(5, "0"), object: "refund", charge: ch.id, payment_intent: c.stripe_payment_intent, amount: a, status: "succeeded", metadata: Object.fromEntries([...q].filter(([x]) => x.startsWith("metadata[")).map(([x, v]) => [x.slice(9, -1), v])), created: Math.floor(Date.now() / 1000) }); ch.amount_refunded = (ch.amount_refunded || 0) + a; } return [200, { object: "refund" }]; };
  await decide(c, "refund"); const early = row(c).status === "refunded"; if (made) hooks.stripe = null; for (let h = 0; h < 2; h++) { later(c); await hourly(); } const back = STRIPE.refunds.filter(r => r.payment_intent === c.stripe_payment_intent && (r.metadata || {}).kind !== "fee_surplus").reduce((a, r) => a + r.amount, 0), t = row(c).status;
  vuln(early || (made ? t !== "refunded" || back !== 10000 : t === "refunded" || back), `Z3 plan ${plan}, you decide the money goes back, Stripe's answer to the refund without its number, ${made ? "the refund made" : "none made"} -> ${early ? "RECORDED AS REFUNDED" : "not recorded"}; two runs later ${t}, back ${back} (must: not recorded, ${made ? "refunded, 10000" : "not refunded, 0"})`);
});
// ---------- Z4 ----------
for (const plan of [1, 2]) for (const [what, part, hit] of [["its payment page", false, FAILS["the Order's payment page"]], ["its earlier transfers", false, FAILS["its earlier transfers"]], ["its earlier transfers", true, FAILS["its earlier transfers"]]]) await guard("Z4", async () => {
  const c = await order(plan, part, true); hooks.stripe = async (p, m) => hit(p, m) ? [409, { error: { type: "invalid_request_error", message: "x" } }] : null; await hourly(); const t = note(c); hooks.stripe = null; for (let h = 0; h < 2; h++) { later(c); await hourly(); }
  vuln(!/Money step stopped/.test(t) || note(c) || paidOut(c) !== net(plan, part ? 6000 : 10000), `Z4 plan ${plan}, ${part ? "a part" : "an Order"}, Stripe answering 409 about ${what} -> the note "${t.slice(0, 90) || "NONE"}", then paid ${paidOut(c)}, the note ${note(c) ? "STILL THERE" : "gone"} (must: said, then paid and gone)`);
});
// ---------- Z6 ----------
for (const plan of [1, 2]) for (const [who, person] of [["on its date", false], ["the client approved", true]]) for (const [why, on, off] of [
  ["the bank asks about the payment", (c) => { const d = chargeback(c.stripe_payment_intent, "warning_needs_response"); c.dp = d; return evt("charge.dispute.created", d); }, (c) => { c.dp.status = "warning_closed"; return evt("charge.dispute.closed", c.dp); }],
  ["Stripe's notices can't be asked about", () => { hooks.stripe = async (p, m) => m === "GET" && p === "/events" ? noPermission() : null; }, () => { hooks.stripe = null; }]]) await guard("Z6", async () => {
    const c = await order(plan, true, !person); hooks.stripe = async (p, m) => m === "POST" && p === "/transfers" ? noPermission() : null; if (person) await approve(c, true); else await hourly(); const st = parts(c)[0].status, p0 = paidOut(c); hooks.stripe = null; await on(c); for (let h = 0; h < 3; h++) await hourly(); const during = paidOut(c), gets = net(plan, 6000); await off(c); for (let h = 0; h < 2; h++) await hourly();
    vuln(st !== "approved" || p0 || during !== (person ? gets : 0) || paidOut(c) !== gets || parts(c)[0].status !== "released", `Z6 plan ${plan}, a part ${who}, its transfer refused once (${st}), then ${why} -> paid ${during} meanwhile, ${paidOut(c)} once it is over (must: ${person ? gets : 0}, ${gets})`);
  });
for (const plan of [1, 2]) await guard("Z6", async () => {      // an inquiry no notice told: found when Stripe is asked, right before the payout
  const c = await order(plan, true, true); hooks.stripe = async (p, m) => m === "POST" && p === "/transfers" ? noPermission() : null; await hourly(); const st = parts(c)[0].status; hooks.stripe = null; const d = chargeback(c.stripe_payment_intent, "warning_needs_response"); for (let h = 0; h < 2; h++) await hourly(); const during = paidOut(c); d.status = "warning_closed"; for (let h = 0; h < 2; h++) await hourly();
  vuln(st !== "approved" || during || paidOut(c) !== net(plan, 6000), `Z6 plan ${plan}, a part on its date, its transfer refused once, an inquiry nobody told Cuvori about -> paid ${during} meanwhile, ${paidOut(c)} once it is over (must: 0, ${net(plan, 6000)})`);
});
for (const plan of [1, 2]) await guard("Z6", async () => {      // held ones take no place from the others
  const all = []; for (let i = 0; i < 56; i++) { const c = await order(plan, true, true, i > 0); all.push(c); } H.DBQ.paging = true; const good = all[55]; Object.assign(parts(good)[0], { status: "approved", approved_at: past(2), auto_release_at: null }); all.forEach((c, i) => { if (c !== good) { Object.assign(parts(c)[0], { status: "approved", approved_at: past(900 - i), auto_release_at: past(900 - i) }); const d = chargeback(c.stripe_payment_intent, "warning_needs_response"); row(c).money_error = `the client's bank asked about payment ${c.stripe_payment_intent} (inquiry ${d.id}): answer it in Stripe's dashboard`; } });
  await hourly(); vuln(paidOut(good) !== net(plan, 6000) || all.some(c => c !== good && paidOut(c)), `Z6 plan ${plan}, 55 parts whose payout waits for the bank's inquiry, one the client approved -> paid ${paidOut(good)} in the first run, ${all.filter(c => c !== good && paidOut(c)).length} of the others (must: ${net(plan, 6000)}, 0)`);
});
// ---------- Z5 ----------
{
  const s = fs.readFileSync(root + "/SETUP.md", "utf8");
  const said = {
    "every note of a stopped payout goes": /The same goes for the note of any automatic payout, or a part's, that stopped/.test(s),
    "whose places they are": /half of these places go to payouts that wait for their card money to settle, the oldest first, the other half by lot/.test(s),
    "a part waits like an Order": /A part's payout on its date that has started waits in the same cases as a whole Order's/.test(s),
    "notices missing: what both sides read": /three hours after its date both sides read on the Order that the payment waits for Cuvori to check it/.test(s),
  };
  vuln(Object.values(said).some(v => !v), `Z5 SETUP.md -> ${Object.entries(said).map(([k, v]) => `${k}: ${v ? "said" : "NOT SAID"}`).join("; ")}`);
}

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
