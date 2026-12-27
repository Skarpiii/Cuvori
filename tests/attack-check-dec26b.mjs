// Second check of 26 December 2026 (update 95 on GitHub).
// U1 the client's approval of a whole Order whose automatic payout has started (it stopped, or the hourly run makes it at this very
//    moment) is written down: the payout goes on while the bank asks about the payment, the history says "released", never "released
//    automatically", one payout is made (update 95: a part's was, a whole Order's not). One nobody approved still waits.
// U2 a person's own words in an Order's note (a part's title) never break it: said once, gone when the part is paid (update 95: with the
//    notes' own separator in the title it was written again every hour and stayed).
// U3 ledger lines that can never be added never keep a client's late refund waiting, nor the lines that can be added; after a day they are
//    tried less often (update 95: 45 such Orders took every run's time).
// U4 SETUP.md says it as it is.
// Run: node tests/attack-check-dec26b.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, users, hooks, req, call, mk, fns, reset, fund, past, onlyDue, signed } = H;
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const fx = await fns();
const out = [], REAL = performance.now, FETCH = globalThis.fetch;
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
console.error = () => {};
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { performance.now = REAL; globalThis.fetch = FETCH; reset(); V56.on = false; if (H.DBQ) H.DBQ.paging = false; } };
let n = 0, eid = 0;
const row = (c) => DB.contracts.find(r => r.id === c.id), parts = (c) => DB.order_milestones.filter(m => m.order_id === c.id).sort((a, b) => a.position - b.position);
const lines = (c, kind) => DB.order_payments.filter(x => x.order_id === c.id && x.status === "succeeded" && x.kind === kind);
const paidOut = (c) => STRIPE.transfers.filter(t => t.contract === c.id).reduce((a, t) => a + t.amount - (t.amount_reversed || 0), 0);
const hourly = async () => (await call(fx.autoRelease, req("POST", "x", {}))).json || {};
const note = (c) => String(row(c).money_error || ""), notes = (c) => note(c).split(" · Also: ").filter(Boolean);
const events = (c) => DB.order_events.filter(e => e.order_id === c.id).map(e => e.event), cards = (c) => DB.messages.filter(m => m.payload && m.payload.contract_id === c.id).map(m => m.payload.event);
const PLAN2 = { pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14 }, net = (plan, cents) => (plan === 2 ? cents * 95 / 100 : cents);
const evt = (type, object) => call(fx.webhook, req("POST", "x", signed({ id: "evt_1Dec26b" + String(++eid).padStart(5, "0"), type, data: { object: { ...object } } })));
// a started step is older than ten minutes: the hourly run takes it up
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
const chargeOf = (c) => STRIPE.charges[STRIPE.intents[c.stripe_payment_intent].latest_charge];
function chargeback(c, status) { const ch = chargeOf(c), d = { id: "dp_1Dec26b" + String(++n).padStart(5, "0"), object: "dispute", charge: ch.id, payment_intent: c.stripe_payment_intent, amount: ch.amount, currency: "eur", status, reason: "fraudulent" }; STRIPE.disputes[ch.id] = d; STRIPE.disputeObjs = STRIPE.disputeObjs || {}; STRIPE.disputeObjs[d.id] = d; ch.disputed = true; return d; }
const asking = async (c) => { c.dp = chargeback(c, "warning_needs_response"); return evt("charge.dispute.created", c.dp); };
const decide = (c, d, pct) => call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: c.id, decision: d, ...(pct ? { editor_percent: pct } : {}), note: "the work was handed in" } }));
const disputed = (c) => Object.assign(row(c), { status: "disputed", dispute_reason: "x", disputed_at: past(5), dispute_by: users.cl.id, auto_release_at: null });
const approve = (c, part) => call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id, ...(part ? { milestone_id: parts(c)[0].id } : {}) } }));
// the first request that fits, of Stripe or the database: its answer is lost (after it took effect, or before)
const isStripe = (u) => String(typeof u === "string" ? u : u.url).startsWith("https://api.stripe.com");
async function losing(fits, after, fn, times = 1) {
  let left = times; const seen = [];
  globalThis.fetch = async (u, i) => { const U = new URL(typeof u === "string" ? u : u.url), m = (i && i.method) || "GET"; if (left > 0 && fits(m, U, i, isStripe(u))) { left--; seen.push(`${m} ${U.pathname}`); if (after) await FETCH(u, i); throw new TypeError("fetch failed"); } return FETCH(u, i); };
  try { await fn(); } finally { globalThis.fetch = FETCH; } return seen;
}
const toStripe = (path) => (m, U, i, st) => st && m === "POST" && U.pathname.endsWith(path);

const no = async (p, m) => m === "POST" && p === "/transfers" ? [400, { error: { type: "invalid_request_error", code: "balance_insufficient", message: "Insufficient funds" } }] : null;
const noNotices = async (p, m) => m === "GET" && p === "/events" ? [403, { error: { type: "invalid_request_error", message: "The provided key does not have the required permissions for this endpoint" } }] : null;
const history = (c) => events(c).filter(e => /released/.test(e)).join("+") || "nothing", card = (c) => cards(c).filter(e => /^(approve|auto_release)$/.test(e)).join("+") || "nothing";
const by = (c) => row(c).resolved_by === users.cl.id ? "the client" : row(c).resolved_by || "nobody";
// ---------- U1 ----------
const MEETS = {
  "stopped an hour ago (an old tab)": async (c) => { await approve(c); },
  "stopped while the bank asks": async (c) => { await asking(c); await approve(c); },
  "stopped while Stripe's notices can't be asked about": async (c) => { hooks.stripe = async (p, m) => (await no(p, m)) || noNotices(p, m); await approve(c); },
  "being made by the hourly run at this very moment": async (c) => { let did = false; hooks.stripe = async (p, m) => { if (m === "GET" && p.startsWith("/payment_intents/") && !did) { did = true; await approve(c); } return no(p, m); }; await hourly(); if (!did) throw new Error("the approval never came"); },
};
for (const plan of [1, 2]) for (const [when, meet] of Object.entries(MEETS)) await guard("U1", async () => {
  const c = await order(plan, false, true); hooks.stripe = no; await hourly(); later(c); const start = row(c).resolved_at, was = by(c); await meet(c); const now = by(c), same = row(c).resolved_at === start; hooks.stripe = when.includes("notices") ? noNotices : null; if (!when.includes("notices") && !c.dp) await asking(c); later(c); await hourly(); hooks.stripe = null;
  vuln(was !== "nobody" || now !== "the client" || !same || row(c).status !== "completed" || paidOut(c) !== net(plan, 10000) || history(c) !== "released" || card(c) !== "approve", `U1 plan ${plan}, an Order's automatic payout ${when}, the client approves -> approved by ${now}, its time ${same ? "kept" : "CHANGED"}; the next hour, still held for an automatic one: ${row(c).status}, paid ${paidOut(c)}, history ${history(c)}, chat ${card(c)} (must: the client, kept, completed, ${net(plan, 10000)}, released, approve)`);
});
for (const plan of [1, 2]) await guard("U1", async () => {      // approved between the hourly run's list and its payout, and that very run pays it
  const c = await order(plan, false, true); hooks.stripe = no; await hourly(); later(c); let did = false, stop = true; hooks.stripe = async (p, m) => { if (m === "GET" && p.startsWith("/payment_intents/") && !did) { did = true; await approve(c); stop = false; } return stop ? no(p, m) : null; }; await hourly(); hooks.stripe = null;
  vuln(!did || row(c).status !== "completed" || paidOut(c) !== net(plan, 10000) || history(c) !== "released" || card(c) !== "approve" || lines(c, "release").length !== 1, `U1 plan ${plan}, approved at the very moment the hourly run pays it -> ${row(c).status}, paid ${paidOut(c)}, history ${history(c)}, chat ${card(c)}, ${lines(c, "release").length} line (must: completed, once, released, approve, 1)`);
});
for (const plan of [1, 2]) await guard("U1", async () => {      // its payout made already, the answer lost: counted, never made again
  const c = await order(plan, false, true); await losing(toStripe("/transfers"), true, hourly); later(c); const n0 = STRIPE.transfers.filter(t => t.contract === c.id).length, r = await approve(c), n1 = STRIPE.transfers.filter(t => t.contract === c.id).length;
  vuln(n0 !== 1 || n1 !== 1 || r.status !== 200 || row(c).status !== "completed" || row(c).released_cents !== 10000 || lines(c, "release").length !== 1 || history(c) !== "released", `U1 plan ${plan}, its payout made and the answer lost, the client approves -> ${r.status}, ${row(c).status}, ${n1} payout, in the books ${row(c).released_cents}, ${lines(c, "release").length} line, ${history(c)} (must: 200, completed, 1, 10000, 1, released)`);
});
for (const plan of [1, 2]) await guard("U1", async () => {      // the approval can't be written down: nothing moves, and it can be pressed again; pressed twice: one payout
  const c = await order(plan, false, true); hooks.stripe = no; await hourly(); hooks.stripe = null; let r; const isIt = (m, U, i, st) => !st && m === "PATCH" && /contracts/.test(U.pathname) && /"resolved_by"/.test(String(i.body)); const seen = await losing(isIt, false, async () => { r = await approve(c); }); const mid = `${row(c).status}, ${paidOut(c)}`; const r2 = await approve(c), r3 = await approve(c);
  vuln(!seen.length || r.status < 500 || mid !== "releasing, 0" || r2.status !== 200 || r3.status !== 409 || paidOut(c) !== net(plan, 10000), `U1 plan ${plan}, the approval can't be saved -> ${r.status}, ${mid}; pressed again ${r2.status}, once more ${r3.status}, paid ${paidOut(c)} (must: 5xx, releasing, 0; 200, 409, once)`);
});
for (const plan of [1, 2]) await guard("U1", async () => {      // the Order closed at this very moment (the hourly run paid it)
  const c = await order(plan, false, true); hooks.stripe = no; await hourly(); hooks.stripe = null; let did = false; hooks.db = (m, t, q, b) => { if (m === "PATCH" && t === "contracts" && /^\{"resolved_by"/.test(String(b)) && !did) { did = true; row(c).status = "completed"; } return null; }; const r = await approve(c); hooks.db = null; const j = r.json || {};
  vuln(!did || r.status !== 409 || j.code !== "order_changed" || paidOut(c), `U1 plan ${plan}, the Order closed at the moment of the approval -> ${r.status} ${j.code}, paid ${paidOut(c)} (must: 409 order_changed, 0)`);
});
for (const plan of [1, 2]) await guard("U1", async () => {      // nobody approved it: it waits while the bank asks, and is then paid on its date
  const c = await order(plan, false, true); hooks.stripe = no; await hourly(); hooks.stripe = null; await asking(c); later(c); await hourly(); const mid = `${row(c).status}, ${paidOut(c)}`; c.dp.status = "warning_closed"; await evt("charge.dispute.closed", c.dp); await hourly();
  vuln(mid !== "releasing, 0" || row(c).status !== "completed" || history(c) !== "auto_released" || card(c) !== "auto_release" || by(c) !== "nobody", `U1 plan ${plan}, nobody approved it -> while the bank asks ${mid}; then ${row(c).status}, history ${history(c)}, chat ${card(c)} (must: releasing, 0; completed, auto_released, auto_release)`);
});
for (const plan of [1, 2]) await guard("U1", async () => {      // someone else's sign-in never approves; the client's first approval stays as it was
  const c = await order(plan, false, true); hooks.stripe = no; await hourly(); const r = await call(fx.release, req("POST", "x", { token: "tok_ed", body: { contract_id: c.id } })), w = by(c); const d = await order(plan); hooks.stripe = no; await approve(d); const t0 = row(d).resolved_at; let writes = 0; hooks.db = (m, t, q, b) => { if (m === "PATCH" && t === "contracts" && /resolved_by/.test(String(b))) writes++; return null; }; await approve(d); hooks.db = null; hooks.stripe = null;
  vuln(r.status !== 403 || w !== "nobody" || writes || row(d).resolved_at !== t0 || by(d) !== "the client", `U1 plan ${plan}, the freelancer presses approve -> ${r.status}, approved by ${w}; the client's second click on their own approval writes it ${writes} times (must: 403, nobody, 0)`);
});
// ---------- U2 ----------
const TITLES = ["a · Also: b", " · Also:  · Also: ", "a · Also: · Also: b", "x · Also: chargeback won: 100.00 EUR still to be paid again", "x · Also: Money step stopped (settlement): y", "x · Also: decision not on record: z", "· Also: · Also: " + "é".repeat(90), "Logo · draft 2", "plain"];
for (const title of TITLES) await guard("U2", async () => {
  const c = await order(1, true); parts(c)[0].title = title; Object.assign(row(c), { refunded_cents: 5000 }); Object.assign(parts(c)[0], { status: "approved", approved_at: past(30), auto_release_at: null }); await hourly(); const first = note(c); for (let k = 0; k < 6; k++) await hourly(); const again = note(c); Object.assign(row(c), { refunded_cents: 0 }); await hourly(); const word = title === "Logo · draft 2" ? "Logo - draft 2" : title === "plain" ? "plain" : "";
  vuln(!first || again !== first || notes(c).length || first.split(" · Also: ").length !== 1 || !first.startsWith('part "' + word) || parts(c)[0].status !== "released", `U2 a part called ${JSON.stringify(title.slice(0, 40))}, worth more than its Order holds -> its note ${first.length} long, six hours later ${again.length}, once the part is paid ${note(c).length} (must: the same twice, then 0)`);
});
// ---------- U3 ----------
const gone = [404, { error: { type: "invalid_request_error", code: "resource_missing", message: "No such payment_intent" } }];
async function slowRun(dead, more) { let t = REAL.call(performance); const t0 = t; performance.now = () => t; let asked = 0; hooks.stripe = async (p, m, q) => { t += 200; if (more) more(p, m, q, (t - t0) / 1000); if ([...dead].some(x => p.includes(x))) { asked++; return gone; } return null; }; hooks.db = () => { t += 30; return null; }; try { await hourly(); } finally { performance.now = REAL; hooks.stripe = null; hooks.db = null; } return { s: (t - t0) / 1000, asked }; }
async function without(plan, N, keep = false) { const l = []; for (let i = 0; i < N; i++) { const c = await order(plan, false, false, keep || i > 0); Object.assign(row(c), { status: "disputed", auto_release_at: null, funded_at: past(5 + i / 100) }); for (let k; (k = DB.order_payments.findIndex(x => x.order_id === c.id)) >= 0;) DB.order_payments.splice(k, 1); l.push(c); } return l; }
async function lateRefund() { const c = await order(1, false, false, true), pi = c.stripe_payment_intent; DB.money_keys.push({ scope: "late_refund:" + pi, key: JSON.stringify({ payment_intent: pi, client_reference_id: c.id, amount_total: chargeOf(c).amount, currency: "eur", why: "order is cancelled", state: "refund" }), created_at: past(2) }); Object.assign(row(c), { status: "cancelled", stripe_payment_intent: null }); for (let k; (k = DB.order_payments.findIndex(x => x.order_id === c.id)) >= 0;) DB.order_payments.splice(k, 1); return pi; }
const parted = async (plan, N, both) => { const l = []; for (let i = 0; i < N; i++) { const c = await order(plan, true, false, i > 0), [a, b] = parts(c); await approve(c, true); row(c).funded_at = past(5); if (both) { Object.assign(b, { status: "submitted", submitted_at: past(2) }); await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id, milestone_id: b.id } })); Object.assign(row(c), { status: "funded", completed_at: null, closed_at: null }); } else { a.released_at = past(3); DB.order_payments.splice(DB.order_payments.findIndex(x => x.order_id === c.id && x.kind === "release"), 1); } l.push(c); } return l; };
const CROWDS = {
  "without their first payment's line that can never be added": [90, (N) => without(1, N)], "without their lines (new prices) that can never be added": [90, (N) => without(2, N)],
  "without a top-up's line that can never be added": [90, async (N) => { const l = []; for (let i = 0; i < N; i++) { const c = await order(1, false, false, i > 0); Object.assign(row(c), { status: "disputed", auto_release_at: null, funded_at: past(5), funded_cents: 12000 }); l.push(c); } return l; }],
  "without a paid part's line that can never be added": [90, (N) => parted(1, N)], "in parts, all paid out, still to be closed": [150, (N) => parted(1, N, true)],
};
for (const [what, [N, make]] of Object.entries(CROWDS)) await guard("U3", async () => {
  const l = await make(N), dead = new Set(l.map(c => c.stripe_payment_intent)), pi = await lateRefund(), hide = /paid part/.test(what), kept = STRIPE.transfers.splice(0); if (!hide) STRIPE.transfers.push(...kept); H.DBQ.paging = true; let at = null; const r = await slowRun(/closed/.test(what) ? new Set() : dead, (p, m, q, s) => { if (m === "POST" && p === "/refunds" && String(q).includes(pi)) at = s; });
  vuln(at === null || at > 28 || at < 20 || r.s > 29, `U3 ${N} Orders ${what}, slow answers -> a client's late refund ${at === null ? "NOT MADE" : `made ${at.toFixed(1)} s into the first run`}, which took ${r.s.toFixed(1)} s (must: made after them, under 29)`);
});
await guard("U3", async () => {      // one whose lines can be added, older than 60 that can't: it gets them; after a day the others are asked about less
  const l = await without(2, 101), good = l[100], dead = new Set(l.slice(0, 100).map(c => c.stripe_payment_intent)); H.DBQ.paging = true; const asks = []; let when = null, longest = 0; const older = () => { for (const k of DB.money_keys) if (/^retry:plan2line:/.test(k.scope)) { const v = JSON.parse(k.key); if (v.next) k.key = JSON.stringify({ ...v, next: new Date(Date.parse(v.next) - 3600e3).toISOString() }); } };
  for (let h = 1; h <= 72; h++) { const r = await slowRun(dead); older(); asks.push(r.asked); longest = Math.max(longest, r.s); if (when === null && lines(good, "fund").length) when = h; } const sum = (a) => a.reduce((x, y) => x + y, 0), day1 = sum(asks.slice(0, 24)), day3 = sum(asks.slice(48));
  vuln(when === null || when > 48 || longest > 29 || !(day3 < day1) || !day3, `U3 one Order whose lines can be added behind 100 whose can't -> added in run ${when}; the others asked about ${day1} times on the first day, ${day3} on the third; the longest run ${longest.toFixed(1)} s (must: within 48, less often, still sometimes, under 29)`);
});
const LISTS = {      // each list's Orders without a note: how the line goes missing, and what Stripe is asked for it
  firstline0: [1, false, (c) => { for (let k; (k = DB.order_payments.findIndex(x => x.order_id === c.id)) >= 0;) DB.order_payments.splice(k, 1); }, (c) => lines(c, "fund").length === 1, (p, c) => p.includes(c.pi)],
  "firstline0 (Stripe's record doesn't fit)": [1, false, (c) => { for (let k; (k = DB.order_payments.findIndex(x => x.order_id === c.id)) >= 0;) DB.order_payments.splice(k, 1); }, (c) => lines(c, "fund").length === 1, (p, c) => p.includes(c.pi), [200, { id: "pi_other", object: "payment_intent", status: "canceled", metadata: {} }]],
  topupline0: [1, false, (c) => { row(c).funded_cents = 12000; }, null, (p, c) => p === "/charges"],
  msline0: [1, true, async (c) => { parts(c)[0].released_at = past(3); DB.order_payments.splice(DB.order_payments.findIndex(x => x.order_id === c.id && x.kind === "release"), 1); }, (c) => lines(c, "release").length === 1, (p, c) => p === "/transfers"],
  plan2line: [2, false, (c) => { for (let k; (k = DB.order_payments.findIndex(x => x.order_id === c.id)) >= 0;) DB.order_payments.splice(k, 1); }, (c) => lines(c, "fund").length === 1, (p, c) => p.includes(c.pi) || p === "/charges"],
};
for (const way of ["then it can be added", "then it is there by another way"]) for (const [name, [plan, part, take, there, asks, says]] of Object.entries(LISTS)) await guard("U3", async () => {
  const kind = name.split(" ")[0], lib = await import(H.F.replace("/functions/", "/lib/") + "cuvori.mjs"), fn = { firstline0: "repairFirstLines", topupline0: "repairTopupLines", msline0: "repairPayoutLines", plan2line: "repairPlan2Lines" }[kind], c = await order(plan, part); c.pi = c.stripe_payment_intent; row(c).funded_at = past(5); if (!part) Object.assign(row(c), { status: "disputed", auto_release_at: null }); if (part) await approve(c, true); const all = DB.order_payments.filter(x => x.order_id === c.id).map(x => ({ ...x })); await take(c);
  const key = () => DB.money_keys.find(k => k.scope === `retry:${kind}:${c.id}`), tries = () => (key() ? JSON.parse(key().key).tries : 0); let asked = 0; const stop = () => { hooks.stripe = async (p, m) => { if (asks(p, c)) { asked++; return p === "/transfers" || p === "/charges" ? [200, { object: "list", data: [], has_more: false }] : says || gone; } return null; }; };
  stop(); const left = []; for (let h = 1; h <= 60; h++) { const b = asked; await lib[fn](); left.push(asked > b); const k = key(); if (k) { const v = JSON.parse(k.key); k.key = JSON.stringify({ ...v, next: new Date(Date.parse(v.next) - 3600e3).toISOString() }); } } const day1 = left.slice(0, 24).filter(Boolean).length, rest = left.slice(24).filter(Boolean).length, n1 = tries(); hooks.stripe = null;
  let got = "", keyLeft = null; if (there && way.includes("another")) { for (let k; (k = DB.order_payments.findIndex(x => x.order_id === c.id)) >= 0;) DB.order_payments.splice(k, 1); DB.order_payments.push(...all); await lib[fn](); got = lines(c, "fund").length === 1; keyLeft = !!key(); } else if (there) { if (key()) key().key = JSON.stringify({ tries: 30, next: past(1) }); await lib[fn](); got = there(c); keyLeft = !!key(); } else { row(c).funded_cents = 10000; await lib[fn](); got = true; keyLeft = !!key(); }
  vuln(day1 !== 24 || rest < 2 || rest > 6 || !n1 || !got || keyLeft, `U3 ${fn}, a line that can't be added${says ? " (Stripe's record doesn't fit)" : ""} -> looked for in ${day1} of the first 24 hours, in ${rest} of the next 36; ${way}: ${got ? "there" : "NOT THERE"}, its count ${keyLeft ? "STAYS" : "gone"} (must: 24, 2 to 6, there, gone)`);
});
for (const kind of ["firstline", "topupline", "msline"]) await guard("U3", async () => {      // one with a note that has failed for a day already: its next try is later, never at once by the other way
  const lib = await import(H.F.replace("/functions/", "/lib/") + "cuvori.mjs"), [plan, part, take, , asks] = LISTS[kind + "0"], fn = { firstline: "repairFirstLines", topupline: "repairTopupLines", msline: "repairPayoutLines" }[kind], c = await order(plan, part); c.pi = c.stripe_payment_intent; row(c).funded_at = past(5); if (part) await approve(c, true); else Object.assign(row(c), { status: "disputed", auto_release_at: null }); await take(c);
  row(c).money_error = kind === "firstline" ? `${lib.FIRST_LINE_NOTE}${c.pi} (x)` : kind === "msline" ? `${lib.MS_LINE_NOTE}${parts(c)[0].id} (x)` : `top-up pi_1Dec26bTopup ${lib.TOPUP_LINE_FAILED} — check by hand`; const mark = { scope: `retry:${kind}:${c.id}`, key: JSON.stringify({ tries: 30, next: past(-5) }), created_at: past(30) }; DB.money_keys.push(mark); let asked = 0; hooks.stripe = async (p, m) => { asked++; return p === "/transfers" || p === "/charges" ? [200, { object: "list", data: [], has_more: false }] : gone; };
  await lib[fn](); const early = asked; mark.key = JSON.stringify({ tries: 30, next: past(1) }); await lib[fn](); const due = asked - early, others = DB.money_keys.filter(k => k.scope.startsWith(`retry:${kind}0:`)).length, v = DB.money_keys.find(k => k.scope === mark.scope);
  vuln(early || !due || others || !v || JSON.parse(v.key).tries !== 31, `U3 ${fn}, an Order with a note that failed for a day -> before its next try Stripe asked ${early} times, when it is due ${due}; its tries ${v ? JSON.parse(v.key).tries : "NONE"}, counted another way ${others} (must: 0, asked, 31, 0)`);
});
for (const [fn, plan, kind] of [["repairFirstLines", 1, "fund"], ["repairTopupLines", 1, "topup"], ["repairPayoutLines", 1, "release"], ["repairPlan2Lines", 2, "fund"]]) await guard("U3", async () => {      // 30 that can be added: all in one run, as before
  const lib = await import(H.F.replace("/functions/", "/lib/") + "cuvori.mjs"), l = kind === "release" ? await parted(plan, 30) : kind === "fund" ? await without(plan, 30) : []; if (kind === "topup") for (let i = 0; i < 30; i++) { const c = await order(1, false, false, i > 0); c.amount_cents += 2000; await fund(fx, c); row(c).funded_at = past(5); for (const x of Object.values(STRIPE.charges)) x.created = Math.floor(Date.now() / 1000) - 7200; for (const x of DB.money_keys) if (/^apply:/.test(x.scope)) x.created_at = past(2); const k = DB.order_payments.findIndex(x => x.order_id === c.id && x.kind === "fund" && x.provider_ref !== c.stripe_payment_intent); if (k < 0) throw new Error("no top-up"); DB.order_payments.splice(k, 1); l.push(c); }
  const want = kind === "topup" ? 2 : 1, name = kind === "topup" ? "fund" : kind, before = l.filter(c => lines(c, name).length === want).length; await lib[fn](); const after = l.filter(c => lines(c, name).length === want).length, left = DB.money_keys.filter(k => /^retry:/.test(k.scope)).length;
  vuln(before || after !== 30 || left, `U3 ${fn}, 30 Orders whose line can be added -> ${after} of 30 have it after one run, ${left} counted as failing (must: 30, 0)`);
});
for (const plan of [1, 2]) await guard("U1", async () => {      // two clicks at once: one payout, nobody told that the Order changed
  const c = await order(plan, false, true); hooks.stripe = no; await hourly(); hooks.stripe = null; let second = null; hooks.db = (m, t, q, b) => { if (m === "PATCH" && t === "contracts" && /^\{"resolved_by"/.test(String(b)) && !second) { row(c).resolved_by = users.cl.id; second = true; } return null; }; const r = await approve(c); hooks.db = null;
  vuln(!second || r.status !== 200 || row(c).status !== "completed" || paidOut(c) !== net(plan, 10000) || by(c) !== "the client", `U1 plan ${plan}, the client's other click wrote the approval a moment before -> ${r.status}, ${row(c).status}, paid ${paidOut(c)} (must: 200, completed, once)`);
});
await guard("U3", async () => {      // added after some failures: forgotten, and one that lacks nothing is never counted
  const [c] = await without(2, 1), pi = c.stripe_payment_intent, keys = () => DB.money_keys.filter(k => /^retry:plan2line:/.test(k.scope)).length; await slowRun(new Set([pi])); const one = keys(); await slowRun(new Set([pi])); const v = JSON.parse((DB.money_keys.find(k => /^retry:plan2line:/.test(k.scope)) || { key: "{}" }).key); await hourly(); const got = lines(c, "fund").length, left = keys(); await hourly();
  vuln(one !== 1 || v.tries !== 2 || got !== 1 || left || keys(), `U3 lines that failed twice, then added -> counted ${one}, ${v.tries} tries, then ${got} line, ${left} left counted (must: 1, 2, 1, 0)`);
});
await guard("U3", async () => {      // given up by another way meanwhile: its count goes too; an Order in parts that holds nothing still closes
  const [c] = await without(2, 1), pi = c.stripe_payment_intent; await slowRun(new Set([pi])); row(c).funded_cents = 0; await hourly(); const left = DB.money_keys.filter(k => /^retry:plan2line:/.test(k.scope)).length;
  const d = await order(2, true); await approve(d, true); Object.assign(parts(d)[1], { status: "submitted", submitted_at: past(2) }); await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: d.id, milestone_id: parts(d)[1].id } })); Object.assign(row(d), { status: "funded", completed_at: null, closed_at: null }); const lib = await import(H.F.replace("/functions/", "/lib/") + "cuvori.mjs"); await lib.repairPlan2Lines();
  vuln(left || row(d).status !== "completed", `U3 an Order that lacks nothing any more -> ${left} left counted; one in parts, all paid out, still open -> ${row(d).status} (must: 0, completed)`);
});
// ---------- U4 ----------
{
  const s = fs.readFileSync(root + "/SETUP.md", "utf8");
  const says = {
    "an approval that meets a started payout": /An approval that meets an automatic payout already started \(pressed in an old tab, or at the very moment of the hourly run\) is the client's: that payout goes on, a part's and a whole Order's/.test(s),
    "the missing lines' own end": /lines missing in the books after about 22, the rest by about 25, so lines that can never be added never keep a client's late refund waiting; an Order whose lines could not be added for a day is tried less often, then once a day/.test(s),
  };
  vuln(Object.values(says).some(v => !v), `U4 SETUP.md -> ${Object.entries(says).map(([k, v]) => `${k}: ${v ? "said" : "NOT SAID"}`).join("; ")}`);
}

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
