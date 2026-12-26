// Second check of 25 December 2026 (update 93 on GitHub): the payouts that stopped go round, and what was paid already is found.
// Q1 a payout whose card money has settled, behind older ones whose money settles later, slow answers: it is paid within a few runs
//    (update 93: never while ten of them waited, the oldest were tried first every hour).
// Q2 the round: of the places that are not for the healthy payouts every second one goes to the oldest that waits for its card money, the
//    other goes round all of them, each run going on where the last one stopped: each is tried once before any is tried again.
// Q3 every fifth place, counted on from run to run: also when a run has time for one payout only.
// Q4 where the round stands can't be read, can't be saved, or is nonsense: the run goes on, and each still gets its turn.
// Q5 a payout on its date that was made at Stripe, its answer lost, is found and counted within the hour also while the bank asks about
//    the payment or Stripe's notices are missing, a part's and a whole Order's (update 93: not until that was over); nothing is paid
//    anew meanwhile; many of them never take a run's time.
// Q6 SETUP.md says it as it is.
// Run: node tests/attack-check-dec25b.mjs   (TARGET=<folder> checks another copy)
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

let eid = 0; const evt = (type, object) => call(fx.webhook, req("POST", "x", signed({ id: "evt_1Dec25b" + String(++eid).padStart(5, "0"), type, data: { object: { ...object } } })));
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

const madeUp = (c, q, id) => STRIPE.transfers.push({ id, object: "transfer", amount: Number(q.get("amount")), currency: "eur", contract: c.id, metadata: Object.fromEntries([...q].filter(([k]) => k.startsWith("metadata[")).map(([k, v]) => [k.slice(9, -1), v])), created: Math.floor(Date.now() / 1000), amount_reversed: 0, reversed: false, destination: q.get("destination"), source_transaction: q.get("source_transaction"), transfer_group: q.get("transfer_group") });
const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0), SAVED = (k) => DB.money_keys.find(x => x.scope === "sweep:hourly_" + k);
// `count` payouts of one kind, oldest first: approvals of the whole Order, or parts the client approved
async function list(plan, kind, count) { const l = []; for (let i = 0; i < count; i++) { const c = await order(plan, kind === "parts", false, i > 0); l.push(c); if (kind === "parts") Object.assign(parts(c)[0], { status: "approved", approved_at: past(3000 - i), auto_release_at: null }); else approval(c, 3000 - i); } H.DBQ.paging = true; return l; }
const whatOf = (c, kind) => kind === "parts" ? `milestone ${parts(c)[0].id}` : "settlement", idOf = (c, kind) => kind === "parts" ? parts(c)[0].id : c.id;
const waitsMoney = (l, kind) => { for (const c of l) row(c).money_error = stop(whatOf(c, kind), SETTLE); }, stopped = (l, kind) => { for (const c of l) row(c).money_error = stop(whatOf(c, kind), REFUSED); };
const refusing = (l) => { const pis = new Set(l.map(c => c.stripe_payment_intent)); return (p, m) => m === "GET" && p.startsWith("/payment_intents/") && pis.has(p.split("/").pop()) ? noPermission() : null; };
// who is tried, in order, in one run (each asks Stripe about its payment first)
async function tried(l, more, slow = false) { const seen = [], by = new Map(l.map(c => [c.stripe_payment_intent, c])), look = (p, m, q) => { const c = m === "GET" && p.startsWith("/payment_intents/") && by.get(p.split("/").pop()); if (c && !seen.includes(c)) seen.push(c); return more ? more(p, m, q) : null; }; if (slow) await slowly(hourly, look); else { hooks.stripe = async (p, m, q) => look(p, m, q); await hourly(); hooks.stripe = null; } return seen; }

// ---------- Q1 ----------
// (the bound: everybody in the round once, half of a run's tries being the round's. How many a run has time for is counted)
for (const plan of [1, 2]) for (const kind of ["approvals", "parts"]) for (const N of [10, 40, 60]) await guard("Q1", async () => {
  const l = await list(plan, kind, N + 1), good = l[N], least = insufficient(new Set([good.id])); waitsMoney(l, kind); let run = 0, few = 1e9; while (!paidOut(good) && ++run <= 60) { const got = await tried(l, least, true); if (!paidOut(good)) few = Math.min(few, got.length); } const most = few > 1e8 ? 1 : Math.ceil((N + 1) / Math.max(1, Math.floor(few / 2))) + 1;
  vuln(!paidOut(good) || run > most || most > 32 || l.slice(0, N).some(c => paidOut(c)), `Q1 plan ${plan}, ${kind}: one whose card money has settled behind ${N} older ones still settling, slow answers (${few > 1e8 ? "all in one run" : `${few} tries a run`}) -> ${paidOut(good) ? `paid on run ${run}` : "NOT PAID in 60 runs"} (must: by run ${most}, everybody's turn once)`);
});
// ---------- Q2 ----------
for (const plan of [1, 2]) for (const kind of ["approvals", "parts"]) await guard("Q2", async () => {      // whose place is whose, worked out here from the rule
  const l = await list(plan, kind, 36), calm = l.slice(0, 8), dead = l.slice(8, 16), fresh = l.slice(16); waitsMoney(calm, kind); stopped(dead, kind); for (const c of dead.slice(0, 4)) row(c).money_error = `${stop("milestone 00000000-0000-4000-8000-000000000001", SETTLE)} · Also: ${stop(whatOf(c, kind), REFUSED)}`;      // (four wait for their card money and stopped as well: with the ones that stopped)
  const got = await tried(l);
  const F = fresh.slice(), C = calm.slice(), O = [...calm, ...dead].sort((a, b) => byId(idOf(a, kind), idOf(b, kind))), want = []; for (let k = 0; F.length + O.length; k++) { let c; if (F.length && !(O.length && k % 5 === 4)) c = F.shift(); else if (k % 2 === 0 && C.length) c = C.shift(); else c = O.find(x => true); const a = O.indexOf(c), b = C.indexOf(c); if (a >= 0) O.splice(a, 1); if (b >= 0) C.splice(b, 1); want.push(c); }
  const tag = (x) => x.map(c => fresh.includes(c) ? "." : calm.includes(c) ? "w" : "s").join(""); vuln(got.length !== 36 || got.some((c, i) => c !== want[i]), `Q2 plan ${plan}, ${kind}: 20 fresh (.), 8 waiting for their card money (w), 8 that stopped (s) -> tried as ${tag(got)} (must: ${tag(want)}, each the very one)`);
});
for (const plan of [1, 2]) for (const kind of ["approvals", "parts"]) await guard("Q2", async () => {      // runs that have time for a few only: nobody a second time before everybody had a turn
  const l = await list(plan, kind, 40), all = []; stopped(l, kind); const no = refusing(l); let runs = 0; while (all.length < 40 && ++runs <= 40) all.push(...await tried(l, no, true)); const first = all.slice(0, 40), sizes = Math.max(...l.map(c => first.filter(x => x === c).length));
  vuln(runs < 2 || new Set(first).size !== 40 || sizes !== 1, `Q2 plan ${plan}, 40 ${kind} refused every time, ${(all.length / runs).toFixed(1)} tried a run -> among the first 40 tries ${new Set(first).size} different ones (must: 40)`);
});
for (const plan of [1, 2]) await guard("Q2", async () => {      // new ones join, others leave: still nobody left out
  const l = await list(plan, "approvals", 30); stopped(l, "approvals"); let no = refusing(l), max = 0; const last = new Map(l.map(c => [c, 0])); for (let r = 1; r <= 24; r++) { if (r % 3 === 0) { const c = await order(plan, false, false, true); approval(c, 10); row(c).money_error = stop("settlement", REFUSED); l.push(c); last.set(c, r); no = refusing(l); Object.assign(row(l[r % 20]), { status: "refunded" }); } for (const c of await tried(l, no, true)) { max = Math.max(max, r - last.get(c)); last.set(c, r); } }
  const left = l.filter(c => row(c).status === "releasing"), wait = Math.max(...left.map(c => 24 - last.get(c))); vuln(max > 8 || wait > 8, `Q2 plan ${plan}, about 30 refused every time, one joins and one leaves every third run -> nobody waits longer than ${Math.max(max, wait)} runs for a turn (must: at most 8)`);
});
// ---------- Q3 ----------
for (const plan of [1, 2]) await guard("Q3", async () => {      // a run has time for one or two payouts, far more due
  const due = []; for (let i = 0; i < 40; i++) { const c = await order(plan, false, true, i > 0); due.push(c); row(c).auto_release_at = past(3000 - i); } const two = []; for (let i = 0; i < 2; i++) { const c = await order(plan, false, false, true); approval(c, 20 - i); two.push(c); } H.DBQ.paging = true; waitsMoney([two[0]], "approvals"); stopped([two[1]], "approvals");
  const seq = []; for (let r = 0; r < 60 && two.some(c => !paidOut(c)); r++) { const b = [...due, ...two].filter(c => paidOut(c)); let t = REAL.call(performance); performance.now = () => t; hooks.stripe = async () => { t += 1500; return null; }; hooks.db = () => { t += 150; return null; }; try { await hourly(); } finally { performance.now = REAL; hooks.stripe = null; hooks.db = null; } seq.push(...[...due, ...two].filter(c => paidOut(c) && !b.includes(c)).map(c => due.includes(c) ? "." : c === two[0] ? "w" : "s")); }
  const s = seq.join(""), per = seq.length; vuln(!/w/.test(s) || !/s/.test(s) || s.replace(/[^.]/g, "").length > 8, `Q3 plan ${plan}, 40 due, one whose money settled (w) and one that failed once (s), a run has time for one -> paid in this order: ${s || "nothing"} (must: both among the first ten)`);
});
// ---------- Q4 ----------
const TURN = (t, q, b) => t === "money_keys" && /sweep(%3A|:)hourly_/.test(String(q) + String(b || ""));
for (const [what, on] of [["can't be read", (m, t, q, b) => m === "GET" && TURN(t, q, b)], ["can't be saved", (m, t, q, b) => m !== "GET" && TURN(t, q, b)], ["can't be read or saved", (m, t, q, b) => TURN(t, q, b)]]) for (const kind of ["approvals", "parts"]) await guard("Q4", async () => {
  const l = await list(1, kind, 25); stopped(l, kind); const good = l[24], no = refusing(l.slice(0, 24)); let hit = 0, run = 0, ran = true; while (!paidOut(good) && ++run <= 200) { let t = REAL.call(performance); performance.now = () => t; hooks.stripe = async (p, m, q) => { t += 200; return no(p, m, q); }; hooks.db = (m, t2, q, b) => { t += 30; if (on(m, t2, q, b)) { hit++; return new Response("{}", { status: 503 }); } return null; }; try { ran = "released" in await hourly() && ran; } finally { performance.now = REAL; hooks.stripe = null; hooks.db = null; } if (what === "can't be saved" && run === 30) break; }
  vuln(!hit || !ran || (what !== "can't be saved" && !paidOut(good)), `Q4 24 ${kind} refused every time and a good one, where the round stands ${what} (${hit}) -> the runs ${ran ? "go on" : "STOP"}, the good one ${paidOut(good) ? `paid on run ${run}` : "not paid"} (must: go on${what === "can't be saved" ? "" : ", paid"})`);
});
for (const bad of ["", "null", "[]", "{}", "{\"at\":5,\"n\":2}", "{\"at\":\"x' or 1=1\",\"n\":99}", "{\"at\":\"\",\"n\":-1}", "{\"at\":\"\",\"n\":2.5}", "not json"]) await guard("Q4", async () => {
  const l = await list(1, "approvals", 12); stopped(l, "approvals"); for (const k of ["orders", "parts"]) DB.money_keys.push({ scope: "sweep:hourly_" + k, key: bad, created_at: past(5) }); const j = await hourly(), s = SAVED("orders"); let v = null; try { v = JSON.parse(s.key); } catch {}
  vuln(!("released" in j) || l.some(c => !paidOut(c)) || !v || !/^[0-9a-f-]{36}$/.test(v.at) || !Number.isInteger(v.n) || v.n < 0 || v.n > 9, `Q4 the round's saved place reads ${JSON.stringify(bad)} -> the run ${"released" in j ? "goes on" : "STOPS"}, ${l.filter(c => paidOut(c)).length} of 12 paid, then it reads ${s ? s.key : "NOTHING"} (must: goes on, 12, a place)`);
});
await guard("Q4", async () => {      // a place that is none is not carried along either, also when the round itself has no turn in this run
  const [c] = await list(1, "approvals", 1); waitsMoney([c], "approvals"); DB.money_keys.push({ scope: "sweep:hourly_orders", key: "{\"at\":\"x' or 1=1\",\"n\":4}", created_at: past(5) }); await hourly(); const k = (SAVED("orders") || {}).key; vuln(k !== "{\"at\":\"\",\"n\":1}" || !paidOut(c), `Q4 the round's saved place holds no id -> after a run it reads ${k} (must: {"at":"","n":1})`);
});
await guard("Q4", async () => {      // nothing that waits for a turn: nothing read for nothing, nothing written
  const c = await order(1, false, true); let w = 0; hooks.db = (m, t, q, b) => { if (m !== "GET" && TURN(t, q, b)) w++; return null; }; await hourly(); vuln(w || !paidOut(c), `Q4 one healthy payout, none that waits for a turn -> the round written ${w} times, paid ${paidOut(c)} (must: 0, 10000)`);
});
// ---------- Q5 ----------
const HOW = { "the bank asks about the payment": { on: (c) => { c.dp = chargeback(c.stripe_payment_intent, "warning_needs_response"); return evt("charge.dispute.created", c.dp); }, hook: () => null }, "Stripe's notices can't be asked about": { on: () => {}, hook: (p, m) => m === "GET" && p === "/events" ? noPermission() : null } };
for (const plan of [1, 2]) for (const part of [true, false]) for (const [why, h] of Object.entries(HOW)) for (const made of [true, false]) await guard("Q5", async () => {
  const c = await order(plan, part, true), gets = net(plan, part ? 6000 : 10000), books = part ? 6000 : 10000; let once = 0; hooks.stripe = async (p, m, q) => { if (m !== "POST" || p !== "/transfers" || once++) return null; if (made) madeUp(c, q, "tr_1Dec25b" + String(++n).padStart(5, "0")); return cut(); }; await hourly(); const st = part ? parts(c)[0].status : row(c).status; await h.on(c);
  let posts = 0; hooks.stripe = async (p, m) => { if (m === "POST" && p === "/transfers") posts++; return h.hook(p, m); }; const run = () => { if (!part) later(c); return hourly(); }; await run(); const now = part ? parts(c)[0].status : row(c).status, counted = row(c).released_cents || 0; for (let k = 0; k < 2; k++) await run(); const lines = DB.order_payments.filter(x => x.order_id === c.id && x.kind === "release").length;
  vuln(st !== (part ? "approved" : "releasing") || posts || paidOut(c) !== (made ? gets : 0) || now !== (made ? (part ? "released" : "completed") : st) || counted !== (made ? books : 0) || lines !== (made ? 1 : 0), `Q5 plan ${plan}, ${part ? "a part" : "an Order"} on its date, the answer to its transfer lost (${made ? "made" : "not made"}), then ${why} -> the next hour ${now}, in the books ${counted}, ${lines} line, ${posts} new payouts asked for (must: ${made ? `${part ? "released" : "completed"}, ${books}, 1` : `${st}, 0, 0`}, 0)`);
});
for (const plan of [1, 2]) for (const part of [true, false]) await guard("Q5", async () => {      // pulled back since, or the lookup refused: it waits, nothing is counted or paid
  for (const [what, set, hook] of [["pulled back in full since", (t) => { t.amount_reversed = t.amount; t.reversed = true; }, () => null], ["there, but Stripe refuses to say", () => {}, (p, m) => m === "GET" && p === "/transfers" ? noPermission() : null]]) {
    const c = await order(plan, part, true); let once = 0; hooks.stripe = async (p, m, q) => { if (m !== "POST" || p !== "/transfers" || once++) return null; madeUp(c, q, "tr_1Dec25b" + String(++n).padStart(5, "0")); return cut(); }; await hourly(); set(STRIPE.transfers.at(-1)); await HOW["the bank asks about the payment"].on(c); let posts = 0; hooks.stripe = async (p, m) => { if (m === "POST" && p === "/transfers") posts++; return hook(p, m); }; if (!part) later(c); const j = await hourly(), st = part ? parts(c)[0].status : row(c).status;
    vuln(posts || !("released" in j) || st !== (part ? "approved" : "releasing"), `Q5 plan ${plan}, ${part ? "a part" : "an Order"}, its transfer ${what}, the bank asking -> ${st}, ${posts} new payouts asked for (must: ${part ? "approved" : "releasing"}, 0)`);
  }
});
for (const plan of [1, 2]) for (const part of [true, false]) for (const [why, h] of Object.entries(HOW)) await guard("Q5", async () => {      // found at the first look, not in Stripe's list at the second: still nothing new is paid
  const c = await order(plan, part, true), gets = net(plan, part ? 6000 : 10000); let once = 0; hooks.stripe = async (p, m, q) => { if (m !== "POST" || p !== "/transfers" || once++) return null; madeUp(c, q, "tr_1Dec25b" + String(++n).padStart(5, "0")); return cut(); }; await hourly(); await h.on(c); if (!part) later(c);
  let looks = 0, posts = 0; hooks.stripe = async (p, m) => { if (m === "POST" && p === "/transfers") posts++; if (m === "GET" && p === "/transfers" && ++looks > 1) return [200, { object: "list", data: [], has_more: false }]; return h.hook(p, m); }; await hourly(); const t = note(c), mid = part ? parts(c)[0].status : row(c).status; hooks.stripe = async (p, m) => { if (m === "POST" && p === "/transfers") posts++; return h.hook(p, m); }; if (!part) later(c); await hourly();
  vuln(looks < 2 || posts || mid !== (part ? "approved" : "releasing") || paidOut(c) !== gets || (part ? parts(c)[0].status !== "released" : row(c).status !== "completed") || /could not find out/.test(t), `Q5 plan ${plan}, ${part ? "a part" : "an Order"}, its transfer in Stripe's list at the first look only, ${why} -> ${mid}, ${posts} new payouts asked for, "${t.split(" · Also: ").find(x => /Money step/.test(x)) || "no payout note"}"; the next hour counted, paid ${paidOut(c)} (must: ${part ? "approved" : "releasing"}, 0, ${gets})`);
});
for (const plan of [1, 2]) await guard("Q5", async () => {      // the first part paid, the second's payout never made: the first is not taken for it
  const c = await order(plan, true), [a, b] = parts(c); await approve(c, true); const p1 = paidOut(c); Object.assign(b, { status: "approved", approved_at: past(5), auto_release_at: past(1), submitted_at: past(400) }); await HOW["the bank asks about the payment"].on(c); let posts = 0; hooks.stripe = async (p, m) => { if (m === "POST" && p === "/transfers") posts++; return null; }; const j = await hourly();
  vuln(a.status !== "released" || b.status !== "approved" || posts || paidOut(c) !== p1 || j.failed || !(j.skipped || []).some(x => x.id === b.id && /inquiry/.test(x.why)), `Q5 plan ${plan}, the first part paid, the second started and never paid, the bank asking -> the second ${b.status}, ${posts} payouts asked for, failed ${j.failed}, set aside ${(j.skipped || []).some(x => x.id === b.id)} (must: approved, 0, 0, true)`);
});
for (const plan of [1, 2]) for (const [what, md, only] of [["another attempt's payout there", (at) => ({ attempt: "2026-01-01T00:00:00.000Z" })], ["a part of the payout there, the rest not", (at) => ({ attempt: at, part: "0", payout_total_cents: "10000", gross_cents: "4000", commission_cents: "200", payout_cents: "3800", pricing_version: "2" }), 2]]) await guard("Q5", async () => {      // not this payout, or not all of it: it waits, the step is not even begun
  if (only && plan !== only) return;
  const c = await order(plan, false, true); let once = 0; hooks.stripe = async (p, m, q) => m !== "POST" || p !== "/transfers" || once++ ? null : cut(); await hourly(); await HOW["the bank asks about the payment"].on(c); later(c);
  STRIPE.transfers.push({ id: "tr_1Dec25b" + String(++n).padStart(5, "0"), object: "transfer", amount: 3800, currency: "eur", contract: c.id, metadata: { contract_id: c.id, milestone_id: "", purpose: "release", ...md(row(c).resolved_at) }, created: 1, amount_reversed: 0, reversed: false, destination: "acct_1EditorAAAAAAAA", transfer_group: `contract_${c.id}` });
  let posts = 0; hooks.stripe = async (p, m) => { if (m === "POST" && p === "/transfers") posts++; return null; }; const j = await hourly(); vuln(posts || j.failed || row(c).status !== "releasing" || row(c).released_cents || !(j.skipped || []).some(x => x.id === c.id && /inquiry/.test(x.why)), `Q5 plan ${plan}, an Order whose payout waits for the bank, ${what} -> ${row(c).status}, ${posts} payouts asked for, failed ${j.failed}, in the books ${row(c).released_cents || 0} (must: releasing, 0, 0, 0: set aside)`);
});
for (const plan of [1, 2]) for (const [why, h] of Object.entries(HOW)) await guard("Q5", async () => {      // one that has not started: nothing to look up, no turn used
  const c = await order(plan, true, true); await h.on(c); let looks = 0, w = 0; hooks.stripe = async (p, m) => { if (m === "GET" && p === "/transfers") looks++; return h.hook(p, m); }; hooks.db = (m, t, q, b) => { if (m !== "GET" && TURN(t, q, b)) w++; return null; }; await hourly();
  vuln(looks || w || paidOut(c) || parts(c)[0].status !== "submitted", `Q5 plan ${plan}, a part on its date that has not started, ${why} -> ${parts(c)[0].status}, looked up ${looks} times, ${w} turns used (must: submitted, 0, 0)`);
});
for (const plan of [1, 2]) for (const kind of ["approvals", "parts"]) await guard("Q5", async () => {      // 60 that started and wait, slow answers: the run keeps its time, and a healthy one is paid
  const l = await list(plan, kind, 61), good = l[60]; for (const c of l.slice(0, 60)) { if (kind === "parts") parts(c)[0].auto_release_at = past(100); else row(c).resolved_by = null; const d = chargeback(c.stripe_payment_intent, "warning_needs_response"); row(c).money_error = `the client's bank asked about payment ${c.stripe_payment_intent} (inquiry ${d.id}): answer it in Stripe's dashboard`; } let t = REAL.call(performance); const t0 = t; performance.now = () => t; let posts = 0; hooks.stripe = async (p, m) => { t += p.startsWith("/disputes") ? 5 : 200; if (m === "POST" && p === "/transfers") posts++; return null; }; hooks.db = () => { t += 30; return null; }; try { await hourly(); } finally { performance.now = REAL; hooks.stripe = null; hooks.db = null; }
  vuln(paidOut(good) !== net(plan, kind === "parts" ? 6000 : 10000) || posts !== 1 || t - t0 > 29000, `Q5 plan ${plan}, 60 ${kind} that started and wait for the bank, one healthy -> the healthy one paid ${paidOut(good)}, ${posts} payouts asked for, the run took ${((t - t0) / 1000).toFixed(1)} s (must: paid, 1, under 29)`);
});
// ---------- Q6 ----------
{
  const s = fs.readFileSync(root + "/SETUP.md", "utf8");
  const said = {
    "the round": /every second of these places goes to the oldest payout that waits for its card money to settle, the others go round all of them, each run going on where the last one stopped, so each gets its turn/.test(s),
    "no lot any more": !/by lot/.test(s),
    "paid already": /One that Stripe had paid already, its answer lost, is still found and counted, normally by the next hourly run/.test(s),
  };
  vuln(Object.values(said).some(v => !v), `Q6 SETUP.md -> ${Object.entries(said).map(([k, v]) => `${k}: ${v ? "said" : "NOT SAID"}`).join("; ")}`);
}

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
