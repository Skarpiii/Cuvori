// Check of 27 December 2026 (update 96 on GitHub): the hourly run never works through a list without looking at the clock, so it ends
// inside Netlify's 30 seconds and every part of it gets its turn, however many Orders wait.
// W1 the counts of failed tries of Orders that need nothing any more are forgotten many at a time (update 96: one request each: 300 of
//    them in a busy hour took the run to 31 seconds, and a client's late refund waited an hour).
// W2 the notes "ledger line not saved" of Orders whose line is there after all go after the missing lines, in the time left.
// W3 Stripe is asked about a waiting Order (its client's bank asked about the payment, a price increase not paid in) in that Order's own
//    turn, never while the lists are read (before: 60 such Orders took every run's payout time, so no automatic payout was made at all,
//    and with 200 the run took 41 seconds). Each still gets its turn, takes none from a payout that stopped, and what is found then is
//    handled as before.
// W4 a part worth more than its Order holds is not written down again every hour once its Order says so.
// W5 which of Cuvori's decisions were told already is read many at a time; W6 and the steps that tell a decision, mark a counted part or
//    end a watch look at the clock.
// W7 SETUP.md says it as it is.
// Run: node tests/attack-check-dec27.mjs   (TARGET=<folder> checks another copy)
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
const evt = (type, object) => call(fx.webhook, req("POST", "x", signed({ id: "evt_1Dec27" + String(++eid).padStart(5, "0"), type, data: { object: { ...object } } })));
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
function chargeback(c, status) { const ch = chargeOf(c), d = { id: "dp_1Dec27" + String(++n).padStart(5, "0"), object: "dispute", charge: ch.id, payment_intent: c.stripe_payment_intent, amount: ch.amount, currency: "eur", status, reason: "fraudulent" }; STRIPE.disputes[ch.id] = d; STRIPE.disputeObjs = STRIPE.disputeObjs || {}; STRIPE.disputeObjs[d.id] = d; ch.disputed = true; return d; }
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
const lib = await import(H.F.replace("/functions/", "/lib/") + "cuvori.mjs");
const uuid = () => globalThis.crypto.randomUUID(), counts = (re) => DB.money_keys.filter(k => re.test(k.scope)).length;
const count = (kind, id, tries = 5) => DB.money_keys.push({ scope: `retry:${kind}:${id}`, key: JSON.stringify({ tries, next: past(1) }), created_at: past(6) });
// one hourly run at slow answers (Stripe 0.2 s, the database 0.03 s): how long it took; each request is shown to `more` with its second
async function slowRun(more, answer, st = 200, dbt = 30) {
  let t = REAL.call(performance); const t0 = t; performance.now = () => t; let j = null;
  hooks.stripe = async (p, m, q) => { t += st; if (more) more("stripe", m, p, String(q || ""), (t - t0) / 1000); return answer ? answer(p, m, q) : null; };
  hooks.db = (m, table, s, body) => { t += dbt; if (more) more("db", m, table, decodeURIComponent(String(s || "")), (t - t0) / 1000, body); return null; };
  try { j = await hourly(); } finally { performance.now = REAL; hooks.stripe = null; hooks.db = null; }
  for (const k of DB.money_keys) { if (/^lock:/.test(k.scope)) k.created_at = past(1); if (/^retry:/.test(k.scope)) { const v = JSON.parse(k.key); if (v.next) k.key = JSON.stringify({ ...v, next: new Date(Date.parse(v.next) - 3600e3).toISOString() }); } }
  return { s: (t - t0) / 1000, j };
}
const noLines = (c, kind) => { for (let k; (k = DB.order_payments.findIndex(x => x.order_id === c.id && (!kind || x.kind === kind))) >= 0;) DB.order_payments.splice(k, 1); };
async function lateRefund() { const c = await order(1, false, false, true), pi = c.stripe_payment_intent; DB.money_keys.push({ scope: "late_refund:" + pi, key: JSON.stringify({ payment_intent: pi, client_reference_id: c.id, amount_total: chargeOf(c).amount, currency: "eur", why: "order is cancelled", state: "refund" }), created_at: past(2) }); Object.assign(row(c), { status: "cancelled", stripe_payment_intent: null }); noLines(c); return pi; }
const madeAt = (pi, box) => (who, m, p, q, s) => { if (who === "stripe" && m === "POST" && p === "/refunds" && q.includes(pi)) box.at = s; };
const busyHour = async (n = 30) => { let first = true; for (let i = 0; i < n; i++) { await order(2, false, true, !first); first = false; await order(2, true, true, true); } };
const say1 = (x) => (x === undefined || x === null ? "NOT MADE" : `made at ${x.toFixed(1)} s`);
// ---------- W1 ----------
for (const N of [100, 300, 1000]) await guard("W1", async () => {
  await busyHour(); for (let i = 0; i < N; i++) { count("plan2line", uuid()); if (i < 100) count("firstline0", uuid()); } const pi = await lateRefund(), box = {}; H.DBQ.paging = true; let del = 0; const see = madeAt(pi, box); const r = await slowRun((who, m, p, q, s) => { see(who, m, p, q, s); if (who === "db" && m === "DELETE" && p === "money_keys" && /retry:(plan2line|firstline0):/.test(q)) del++; }); const left = counts(/^retry:(plan2line|firstline0):/);
  vuln(r.s > 29 || box.at === undefined || box.at > 25 || left || del > Math.ceil(N / 50) + 2, `W1 a busy hour and ${N} Orders counted as failing that need nothing any more, slow answers -> the run took ${r.s.toFixed(1)} s, a client's late refund ${say1(box.at)}, ${left} left counted, ${del} requests to forget them (must: under 29, made by 25, 0, 50 at a time)`);
});
for (const [kind, fn] of [["firstline0", "repairFirstLines"], ["topupline0", "repairTopupLines"], ["msline0", "repairPayoutLines"], ["plan2line", "repairPlan2Lines"]]) await guard("W1", async () => {      // only those: one still lacking its line keeps its count, and so does every other list's
  const plan = kind === "plan2line" ? 2 : 1, c = await order(plan, kind === "msline0"); row(c).funded_at = past(5); if (kind === "msline0") { await approve(c, true); parts(c)[0].released_at = past(3); noLines(c, "release"); } else { Object.assign(row(c), { status: "disputed", auto_release_at: null }); if (kind === "topupline0") row(c).funded_cents = 12000; else noLines(c); }
  const gone = [404, { error: { type: "invalid_request_error", code: "resource_missing", message: "No such thing" } }], old = [], other = uuid(); for (let i = 0; i < 120; i++) { const id = uuid(); old.push(id); count(kind, id); } count(kind, c.id, 7); for (const k of ["firstline", "firstline0", "topupline", "msline", "plan2line", "late", "fee"].filter(k => k !== kind)) count(k, other); const was = counts(/^retry:/);
  hooks.stripe = async (p, m) => (p === "/transfers" || p === "/charges" ? [200, { object: "list", data: [], has_more: false }] : gone); await lib[fn](); hooks.stripe = null; const mine = DB.money_keys.find(k => k.scope === `retry:${kind}:${c.id}`), lost = old.filter(id => counts(new RegExp(`^retry:${kind}:${id}`))).length, others = DB.money_keys.filter(k => k.scope.endsWith(other)).map(k => k.scope.split(":")[1]);
  const swept = { repairFirstLines: ["firstline"], repairTopupLines: ["topupline"], repairPayoutLines: ["msline"], repairPlan2Lines: [] }[fn], want = ["firstline", "firstline0", "topupline", "msline", "plan2line", "late", "fee"].filter(k => k !== kind && !swept.includes(k));
  vuln(was !== (/^(firstline0|plan2line)$/.test(kind) ? 127 : 128) || lost || !mine || JSON.parse(mine.key).tries !== 8 || others.sort().join() !== want.sort().join(), `W1 ${fn}, 120 counts of Orders that need nothing, one of an Order that still does -> ${lost} of the 120 left; its own ${mine ? JSON.parse(mine.key).tries : "FORGOTTEN"}; the other lists' ${others.length} of ${want.length} (must: 0, 8, all)`);
});
for (const after of [false, true]) await guard("W1", async () => {      // the database fails while they are forgotten: that stops at once, the list goes on, the rest go the next hour
  const c = await order(2); Object.assign(row(c), { status: "disputed", auto_release_at: null, funded_at: past(5) }); noLines(c); for (let i = 0; i < 200; i++) count("plan2line", uuid()); let tried = 0; const real = globalThis.fetch; let j;
  globalThis.fetch = async (u, i) => { const U = decodeURIComponent(String(typeof u === "string" ? u : u.url)); if (i && i.method === "DELETE" && /money_keys/.test(U) && /retry:plan2line/.test(U)) { tried++; if (after) await real(u, i); throw new TypeError("fetch failed"); } return real(u, i); }; try { j = await lib.repairPlan2Lines(); } finally { globalThis.fetch = real; } const mid = counts(/^retry:plan2line:/); await lib.repairPlan2Lines(); const end = counts(/^retry:plan2line:/);
  vuln(tried !== 1 || !lines(c, "fund").length || j.failed.length || mid !== (after ? 150 : 200) || end, `W1 the database not answering while 200 counts are forgotten (${after ? "after" : "before"} it did it) -> tried ${tried} time, ${mid} left; the missing line ${lines(c, "fund").length ? "added all the same" : "NOT ADDED"}, ${j.failed.length} called failed; the next hour ${end} left (must: 1, ${after ? 150 : 200}, added, 0, 0)`);
});
// ---------- W2 ----------
for (const plan of [1, 2]) await guard("W2", async () => {
  const N = 300, l = []; await busyHour(10); for (let i = 0; i < N; i++) { const c = await order(plan, false, false, true); Object.assign(row(c), { status: "disputed", auto_release_at: null, funded_at: past(50), money_error: `${lib.FIRST_LINE_NOTE}${c.stripe_payment_intent} (x)` }); l.push(c); }
  const miss = await order(plan, false, false, true); Object.assign(row(miss), { status: "disputed", auto_release_at: null, funded_at: past(60), money_error: `${lib.FIRST_LINE_NOTE}${miss.stripe_payment_intent} (x)` }); noLines(miss); const pi = await lateRefund(), box = {}; H.DBQ.paging = true; const r = await slowRun(madeAt(pi, box)), first = lines(miss, "fund").length, had = l.filter(c => note(c)).length; let longest = r.s, runs = 1; for (; runs < 30 && l.some(c => note(c)); runs++) longest = Math.max(longest, (await slowRun()).s);
  vuln(longest > 29 || box.at === undefined || box.at > 25 || first !== 1 || note(miss) || had === N || l.some(c => note(c)), `W2 plan ${plan}, ${N} Orders whose note says a line is missing that is there, and one whose line is missing -> that line ${first ? "added in the first run" : "NOT ADDED in the first run"}, a client's late refund ${say1(box.at)}; the notes gone after ${runs} runs, the longest ${longest.toFixed(1)} s (must: added, made by 25, all gone, under 29)`);
});
await guard("W2", async () => {      // nothing missing at all: the notes still go, each only its own
  const c = await order(1), d = await order(1, false, false, true); for (const x of [c, d]) Object.assign(row(x), { status: "disputed", auto_release_at: null, funded_at: past(50) }); row(c).money_error = `${lib.FIRST_LINE_NOTE}${c.stripe_payment_intent} (x) · Also: something a person wrote`; row(d).money_error = `${lib.FIRST_LINE_NOTE}pi_1Dec27Other (x)`; const j = await lib.repairFirstLines();
  vuln(note(c) !== "something a person wrote" || !note(d).includes("pi_1Dec27Other") || j.failed.length, `W2 the line is there -> its note ${JSON.stringify(note(c))}; a note about another payment ${note(d) ? "stays" : "GONE"} (must: only the other words, stays)`);
});
await guard("W2", async () => {      // a line that can't be added: its note stays for the admin
  const c = await order(1); Object.assign(row(c), { status: "disputed", auto_release_at: null, funded_at: past(50), money_error: `${lib.FIRST_LINE_NOTE}${c.stripe_payment_intent} (x)` }); noLines(c); const n0 = note(c); hooks.stripe = async () => [404, { error: { type: "invalid_request_error", code: "resource_missing", message: "No such payment_intent" } }]; await lib.repairFirstLines(); hooks.stripe = null;
  vuln(note(c) !== n0, `W2 the line can't be added -> its note ${note(c) === n0 ? "stays" : "GONE"} (must: stays)`);
});
// ---------- W3 ----------
const asksAbout = { bank: (c) => (who, m, p, q) => who === "stripe" && m === "GET" && (p === "/disputes" || p.startsWith("/disputes/")) && (q.includes(c.pi) || p.includes(c.dp.id)), increase: (c) => (who, m, p) => who === "stripe" && m === "GET" && p === "/checkout/sessions/" + c.cs };
const increase = (c, i) => { c.cs = "cs_test_1Dec27" + String(i).padStart(16, "0"); Object.assign(row(c), { amount_cents: 12000, price: 120, stripe_checkout_id: c.cs }); };
const startIt = (c, i) => Object.assign(row(c), { status: "releasing", resolution: "release", split_editor_cents: 10000, refund_cents: 0, resolved_by: null, resolved_at: past(300 - i / 10), auto_release_at: null });
const WAITING = {      // what waits: how it is made, and which question tells that its turn came
  "whose client's bank asked": [false, "bank", async (c) => { await asking(c); }],
  "with a price increase not paid in": [false, "increase", async (c, i) => increase(c, i)],
  "whose started payout waits, the bank asking": [false, "bank", async (c, i) => { await asking(c); startIt(c, i); }],
  "with a part due, the bank asking": [true, "bank", async (c) => { await asking(c); Object.assign(parts(c)[0], { status: "submitted", submitted_at: past(400), auto_release_at: past(100) }); }],
  "with a part's payout started on its date, the bank asking": [true, "bank", async (c) => { await asking(c); Object.assign(parts(c)[0], { status: "approved", submitted_at: past(400), approved_at: past(100), auto_release_at: past(100) }); }],
};
async function crowd(plan, N, [part, , make], from = 0) { const l = []; for (let i = 0; i < N; i++) { const c = await order(plan, part, !part, from + i > 0); if (!part) row(c).auto_release_at = past(100); c.pi = c.stripe_payment_intent; await make(c, from + i); l.push(c); } return l; }
for (const plan of [1, 2]) for (const [what, way] of Object.entries(WAITING)) for (const N of plan === 1 ? [70] : [70, 200]) await guard("W3", async () => {
  const l = await crowd(plan, N, way), good = await order(plan, false, true, true), goodPart = await order(plan, true, true, true); for (const c of [good]) row(c).auto_release_at = past(1); const pi = await lateRefund(), box = {}, see = madeAt(pi, box), asked = new Set(); H.DBQ.paging = true;
  const more = (...x) => { see(...x); for (const c of l) if (asksAbout[way[1]](c)(...x)) asked.add(c.id); }; const r = await slowRun(more), paid1 = row(good).status, part1 = parts(goodPart)[0].status, late1 = box.at; let longest = r.s, runs = 1; for (; runs < 24 && asked.size < N; runs++) longest = Math.max(longest, (await slowRun(more)).s);
  const moved = l.filter(c => paidOut(c) > 0).length;
  vuln(longest > 29 || paid1 !== "completed" || part1 !== "released" || late1 === undefined || late1 > 25 || asked.size < N || moved, `W3 plan ${plan}, ${N} Orders ${what}, older than one Order and one part due now, slow answers -> in the first run the Order ${paid1}, the part ${part1}, a client's late refund ${say1(late1)}; each of the ${N} asked about: ${asked.size === N ? `within ${runs} runs` : `NO, ${asked.size} in ${runs}`}; the longest ${longest.toFixed(1)} s, ${moved} paid out (must: completed, released, made by 25, within 24, under 29, 0)`);
});
for (const plan of [1, 2]) for (const [what, way] of Object.entries(WAITING)) await guard("W3", async () => {      // among 70, one that need not wait any more: found in its turn and paid
  const l = await crowd(plan, 70, way), c = l[35], part = way[0]; H.DBQ.paging = true; if (way[1] === "bank") c.dp.status = "warning_closed"; else { row(c).amount_cents = 12000; row(c).stripe_checkout_id = null; const r0 = await call(fx.checkout, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } })); if (r0.status !== 200) throw new Error("the increase's page: " + JSON.stringify(r0.json)); STRIPE.pay ? STRIPE.pay(row(c).stripe_checkout_id) : H.pay(row(c).stripe_checkout_id); }
  let runs = 0, longest = 0; const paid = () => (part ? parts(c)[0].status === "released" : row(c).status === "completed"); while (!paid() && ++runs <= 30) longest = Math.max(longest, (await slowRun()).s); const want = net(plan, part ? 6000 : way[1] === "increase" ? 12000 : 10000), others = l.filter(x => x !== c && paidOut(x)).length;
  vuln(!paid() || runs > 24 || longest > 29 || paidOut(c) !== want || others, `W3 plan ${plan}, one of 70 Orders ${what}: ${way[1] === "bank" ? "the bank's question ended, its notice lost" : "the increase just paid, its notice lost"} -> ${paid() ? `paid in run ${runs}` : "NOT PAID in 30 runs"}, ${paidOut(c)}, the longest run ${longest.toFixed(1)} s, others paid ${others} (must: within 24, ${want}, under 29, 0)`);
});
for (const part of [false, true]) await guard("W3", async () => {      // a rush that never ends, payouts that stopped: those come round as soon with 60 waiting Orders as without, and the waiting ones come round too
  const res = []; for (const N of [0, 60]) {
    const way = WAITING[part ? "with a part due, the bank asking" : "with a price increase not paid in"], l = N ? await crowd(2, N, way) : [], stop = []; for (let i = 0; i < 12; i++) { const c = await order(2, part, false, N + i > 0); if (part) Object.assign(parts(c)[0], { status: "approved", submitted_at: past(400), approved_at: past(50), auto_release_at: null }); else Object.assign(startIt(c, i), { resolved_by: users.cl.id }); row(c).money_error = `Money step stopped (${part ? "milestone " + parts(c)[0].id : "settlement"}): something`; c.pi = c.stripe_payment_intent; stop.push(c); }
    const asked = new Set(), seen = new Set(), done = () => stop.every(c => (part ? parts(c)[0].status === "released" : row(c).status === "completed")); let runs = 0, all = null, askedBy = null, longest = 0;
    while (++runs <= 60 && (all === null || (N && askedBy === null))) { for (let i = 0; i < 8; i++) { const x = await order(2, part, true, true); if (part) parts(x)[0].auto_release_at = past(0.5); else row(x).auto_release_at = past(0.5); } H.DBQ.paging = true; const r = await slowRun((...x) => { for (const c of l) if (asksAbout[way[1]](c)(...x)) asked.add(c.id); }); longest = Math.max(longest, r.s); if (all === null && done()) all = runs; if (askedBy === null && asked.size === N) askedBy = runs; } res.push([all, askedBy, longest]); }
  const [[a0], [a1, b1, l1]] = res;
  vuln(a0 === null || a1 === null || a1 > a0 + 2 || b1 === null || b1 > 24 || l1 > 29, `W3 ${part ? "parts" : "Orders"}, eight more due every hour (more than a run can pay), 12 payouts that stopped -> all 12 had their turn by run ${a0}, with 60 waiting Orders by run ${a1}; each of the 60 asked about by run ${b1}, the longest ${l1.toFixed(1)} s (must: at most two later, within 24, under 29)`);
});
for (const part of [false, true]) await guard("W3", async () => {      // so slow that a run pays two or three: the waiting ones still come round, from where the last run stopped
  const N = 9, way = WAITING[part ? "with a part due, the bank asking" : "with a price increase not paid in"], l = await crowd(2, N, way), asked = new Set(), per = []; let runs = 0; while (++runs <= 12 && asked.size < N) { for (let i = 0; i < 8; i++) { const x = await order(2, part, true, true); if (part) parts(x)[0].auto_release_at = past(0.5); else row(x).auto_release_at = past(0.5); } H.DBQ.paging = true; const b = STRIPE.transfers.length; await slowRun((...x) => { if (part && x[4] > 17.5) return; for (const c of l) if (asksAbout[way[1]](c)(...x)) asked.add(c.id); }, null, 600, 100); per.push(STRIPE.transfers.length - b); }
  vuln(asked.size < N || runs > 5, `W3 very slow answers (${Math.min(...per)} to ${Math.max(...per)} ${part ? "parts" : "Orders"} paid a run), more due than a run can pay, ${N} waiting ${part ? "parts" : "Orders"} -> ${asked.size === N ? `all asked about by run ${runs}` : `only ${asked.size} asked about in ${runs - 1} runs`} (must: by run 5)`);
});
for (const part of [false, true]) await guard("W3", async () => {      // nothing else due, 24 payouts that stop again every time and 60 waiting: each stopped one has its turn, whichever the run ends on
  const way = WAITING[part ? "with a part due, the bank asking" : "with a price increase not paid in"], l = await crowd(2, 60, way), stop = []; for (let i = 0; i < 24; i++) { const c = await order(2, part, false, true); if (part) Object.assign(parts(c)[0], { status: "approved", submitted_at: past(400), approved_at: past(50), auto_release_at: null }); else Object.assign(startIt(c, i), { resolved_by: users.cl.id }); row(c).money_error = `Money step stopped (${part ? "milestone " + parts(c)[0].id : "settlement"}): something`; stop.push(c); }
  const tried = new Set(), asked = new Set(); let runs = 0, all = null; while (++runs <= 40 && (tried.size < 24 || asked.size < 60)) { H.DBQ.paging = true; await slowRun((...x) => { for (const c of l) if (asksAbout[way[1]](c)(...x)) asked.add(c.id); if (x[0] === "stripe" && x[1] === "POST" && x[2] === "/transfers") for (const c of stop) if (x[3].includes(c.id)) tried.add(c.id); }, async (p, m) => no(p, m)); if (all === null && tried.size === 24) all = runs; }
  vuln(tried.size < 24 || asked.size < 60 || runs > 16 || all > 12, `W3 nothing else due, 24 ${part ? "parts" : "Orders"} whose payout stops every time and 60 waiting -> ${tried.size} of 24 tried by run ${all}, ${asked.size} of 60 asked about by run ${runs - 1} (must: all, by run 12 and 16)`);
});
for (const part of [false, true]) for (const lost of [false, true]) await guard("W3", async () => {      // the run ends on a question: where the stopped ones stand is saved all the same; where the questions stand can't be saved: the run goes on
  const way = WAITING[part ? "with a part due, the bank asking" : "with a price increase not paid in"], l = await crowd(2, lost ? 120 : 8, way), stop = []; for (let i = 0; i < 2; i++) { const c = await order(2, part, false, true); if (part) Object.assign(parts(c)[0], { status: "approved", submitted_at: past(400), approved_at: past(50), auto_release_at: null }); else Object.assign(startIt(c, i), { resolved_by: users.cl.id }); row(c).money_error = `Money step stopped (${part ? "milestone " + parts(c)[0].id : "settlement"}): something`; stop.push(part ? parts(c)[0].id : c.id); }
  const kind = part ? "parts" : "orders", pi = await lateRefund(), box = {}; H.DBQ.paging = true; const real = globalThis.fetch; let tries = 0; if (lost) globalThis.fetch = async (u, i) => { if (i && i.method && i.method !== "GET" && (String(typeof u === "string" ? u : u.url) + String(i.body || "")).includes("_asks")) { tries++; throw new TypeError("fetch failed"); } return real(u, i); }; try { await slowRun(madeAt(pi, box)); } finally { globalThis.fetch = real; }
  const k = DB.money_keys.find(x => x.scope === "sweep:hourly_" + kind), at = k ? JSON.parse(k.key).at : "", a = DB.money_keys.filter(x => x.scope === `sweep:hourly_${kind}_asks`).length;
  vuln(!stop.includes(at) || box.at === undefined || (lost ? !tries || a : a), `W3 ${part ? "parts" : "Orders"}: two that stopped and ${l.length} waiting${lost ? ", where the questions stand can't be saved" : ", all of them asked about in this run"} -> where the stopped ones stand ${stop.includes(at) ? "saved" : "NOT SAVED"}, a client's late refund ${say1(box.at)}${lost ? "" : `, where the questions stand ${a ? "SAVED FOR NOTHING" : "not needed"}`} (must: saved, made)`);
});
for (const plan of [1, 2]) for (const [what, way] of Object.entries(WAITING)) await guard("W3", async () => {      // one alone: as before, the same hour
  const part = way[0], [c] = await crowd(plan, 1, way), n0 = note(c), j = await hourly(), told = JSON.stringify(j.skipped || []), id = part ? parts(c)[0].id : c.id, st = `${row(c).status}${part ? " " + parts(c)[0].status : ""}`, out1 = paidOut(c), n1 = note(c); await hourly(); const n2 = note(c);
  let end = ""; if (way[1] === "bank") { c.dp.status = "warning_closed"; await hourly(); end = part ? parts(c)[0].status : row(c).status; } else { Object.assign(row(c), { amount_cents: 10000 }); await hourly(); end = row(c).status; }
  const said = way[1] === "increase" ? /price increase both sides accepted is not paid in yet/.test(n1) : n1 === n0;
  vuln(out1 || !told.includes(id) || !said || n2 !== n1 || end !== (part ? "released" : "completed") || paidOut(c) !== net(plan, part ? 6000 : 10000) || note(c), `W3 plan ${plan}, one Order ${what} -> ${st}, paid ${out1}, ${told.includes(id) ? "named as waiting" : "NOT NAMED"}, its note ${said && n2 === n1 ? "as it must be" : "WRONG: " + n1.slice(0, 80)}; once it need not wait: ${end}, paid ${paidOut(c)}, note ${note(c) ? "STAYS" : "gone"} (must: nothing paid, named, right; the same hour paid once, gone)`);
});
for (const plan of [1, 2]) for (const part of [false, true]) await guard("W3", async () => {      // Stripe made the payout, its answer lost, then the bank asks: counted while it asks, never made again
  const c = await order(plan, part, true); if (part) row(c).status = "funded"; await losing(toStripe("/transfers"), true, hourly); c.pi = c.stripe_payment_intent; await asking(c); if (!part) later(c); for (const k of DB.money_keys) if (/^lock:/.test(k.scope)) k.created_at = past(1); const before = `${part ? parts(c)[0].status : row(c).status}`; await hourly(); const n = STRIPE.transfers.filter(t => t.contract === c.id).length;
  vuln(before !== (part ? "approved" : "releasing") || n !== 1 || (part ? parts(c)[0].status !== "released" : row(c).status !== "completed") || row(c).released_cents !== (part ? 6000 : 10000), `W3 plan ${plan}, a ${part ? "part's" : "whole Order's"} payout made at Stripe, its answer lost, the bank asking -> ${before}, then ${part ? parts(c)[0].status : row(c).status}, ${n} payout, in the books ${row(c).released_cents} (must: counted, 1, ${part ? 6000 : 10000})`);
});
for (const plan of [1, 2]) for (const part of [false, true]) await guard("W3", async () => {      // what the client approved goes on, whatever the bank asks
  const c = await order(plan, part); hooks.stripe = no; const r = await approve(c, part); hooks.stripe = null; c.pi = c.stripe_payment_intent; await asking(c); if (!part) later(c); const before = part ? parts(c)[0].status : row(c).status; await hourly();
  vuln(before !== (part ? "approved" : "releasing") || (part ? parts(c)[0].status !== "released" : row(c).status !== "completed") || paidOut(c) !== net(plan, part ? 6000 : 10000), `W3 plan ${plan}, ${part ? "a part" : "an Order"} the client approved, its payout stopped, then the bank asks -> ${before}, the next hour ${part ? parts(c)[0].status : row(c).status}, paid ${paidOut(c)} (must: paid all the same)`);
});
for (const plan of [1, 2]) await guard("W3", async () => {      // two reasons to wait, one after the other; and a suspended freelancer behind the bank's question
  const c = await order(plan, false, true); c.pi = c.stripe_payment_intent; await asking(c); increase(c, 1); const why = JSON.stringify(((await hourly()).skipped || []).filter(x => x.id === c.id)), n1 = note(c); c.dp.status = "warning_closed"; await hourly(); const n2 = note(c), s2 = row(c).status;
  const d = await order(plan, false, true); d.pi = d.stripe_payment_intent; await asking(d); DB.profiles.find(p => p.id === users.ed.id).banned = true; const n0 = note(d); let writes = 0; hooks.db = (m, t, q, b) => { if (m === "PATCH" && t === "contracts" && String(q).includes(d.id) && /money_error/.test(String(b))) writes++; return null; }; await hourly(); await hourly(); hooks.db = null; const m1 = note(d), w1 = writes; d.dp.status = "warning_closed"; await hourly(); const m2 = note(d), s3 = row(d).status; DB.profiles.find(p => p.id === users.ed.id).banned = false; await hourly();
  vuln(/increase/.test(n1) || !/bank asked/.test(why) || !/increase both sides accepted/.test(n2) || s2 !== "delivered" || paidOut(c) || m1 !== n0 || w1 || !/cannot receive payments/.test(m2) || s3 !== "delivered" || row(d).status !== "completed", `W3 plan ${plan}, the bank asks and an increase is not paid in -> first only the bank's note, once the bank is done ${/increase both/.test(n2) ? "the increase's" : "NOT the increase's"}, ${s2}; the bank asks and the freelancer is suspended -> its note ${m1 === n0 && !w1 ? "untouched" : `CHANGED (${w1} writes)`}, once the bank is done ${/cannot receive/.test(m2) ? "it says the freelancer can't be paid" : "NOTHING SAID"}, ${s3}, and once they can ${row(d).status} (must: so, delivered; untouched, said, delivered, completed)`);
});
for (const plan of [1, 2]) await guard("W3", async () => {      // a chargeback found at Stripe in the Order's own turn: nothing is paid out
  const c = await order(plan, false, true); c.pi = c.stripe_payment_intent; await asking(c); c.dp.status = "needs_response"; await hourly(); await hourly();
  vuln(paidOut(c) || row(c).status === "completed", `W3 plan ${plan}, the bank's question became a chargeback and no notice said so -> ${row(c).status}, paid ${paidOut(c)} (must: not completed, 0)`);
});
// ---------- W4 ----------
await guard("W4", async () => {
  const l = []; for (let i = 0; i < 40; i++) { const c = await order(2, true, false, i > 0); parts(c)[0].amount_cents = 20000; Object.assign(parts(c)[0], { status: "submitted", submitted_at: past(400), auto_release_at: past(1) }); l.push(c); } H.DBQ.paging = true; let tries = 0; const see = (who, m, p, q, s, b) => { if (who === "db" && m === "POST" && p === "money_keys" && /short_part:/.test(JSON.stringify(b) + String(b))) tries++; };
  await slowRun(see); const first = tries, said = l.filter(c => /worth more than this Order still holds/.test(note(c))).length; tries = 0; await slowRun(see); const again = tries, one = l[0]; row(one).money_error = null; await slowRun(see); const back = note(one);
  vuln(first !== 40 || said !== 40 || again || back, `W4 40 Orders with a part worth more than they hold -> said on ${said}; the next hour written down again ${again} times; marked as handled, it ${back ? "COMES BACK" : "stays away"} (must: 40, 0, stays away)`);
});
await guard("W4", async () => {      // two such parts in one Order: each is said, once
  const c = await order(2, true); const [a, b] = parts(c); for (const m of [a, b]) { m.amount_cents = 20000; Object.assign(m, { status: "submitted", submitted_at: past(400), auto_release_at: past(m === a ? 1 : -100) }); } await hourly(); b.auto_release_at = past(1); await hourly(); const n1 = notes(c).filter(x => /worth more than this Order still holds/.test(x)).length; await hourly(); const n2 = notes(c).length;
  vuln(n1 !== 2 || n2 !== 2, `W4 one Order with two such parts, due one after the other -> ${n1} notes, an hour later ${n2} (must: 2, 2)`);
});
// ---------- W5, W6 ----------
const decided = async (plan, N, from = 0) => { const l = []; for (let i = 0; i < N; i++) { const c = await order(plan, false, false, from + i > 0); row(c).conversation_id = uuid(); disputed(c); const r = await decide(c, "release"); if (r.status !== 200) throw new Error("decide " + r.status + JSON.stringify(r.json)); l.push(c); } return l; };
const toldKey = (c) => DB.money_keys.findIndex(k => k.scope.startsWith(`decision_told:${c.id}:`)), chat = (c) => DB.messages.filter(m => m.conversation_id === row(c).conversation_id).length;
await guard("W5", async () => {
  const l = await decided(1, 180), u = l[90], v = l[10]; for (const c of [u, v]) { const at = row(c).resolved_at; DB.money_keys.splice(toldKey(c), 1); DB.messages.splice(0, DB.messages.length, ...DB.messages.filter(m => m.conversation_id !== row(c).conversation_id)); if (!at) throw new Error("no time"); } H.DBQ.paging = true; let reads = 0; const r = await slowRun((who, m, p, q) => { if (who === "db" && m === "GET" && p === "money_keys" && /decision_told:/.test(q)) reads++; }); const t = [u, v].map(c => `${toldKey(c) >= 0 ? "told" : "NOT TOLD"} ${chat(c)}`); await hourly(); const t2 = [u, v].map(c => `${toldKey(c) >= 0 ? "told" : "NOT TOLD"} ${chat(c)}`);
  vuln(reads > 10 || t.some(x => x !== "told 1") || t2.some(x => x !== "told 1"), `W5 180 decisions of this week, 178 told -> read with ${reads} requests; the other two: ${t.join(", ")}; an hour later ${t2.join(", ")} (must: at most 10, told once)`);
});
await guard("W6", async () => {      // the chat did not answer for a while: 150 decisions not told yet
  const l = await decided(1, 150); for (const c of l) DB.money_keys.splice(toldKey(c), 1); DB.messages.length = 0; await busyHour2(); const pi = await lateRefund(), box = {}; H.DBQ.paging = true; const r = await slowRun(madeAt(pi, box)); let longest = r.s, runs = 1; for (; runs < 40 && l.some(c => toldKey(c) < 0); runs++) longest = Math.max(longest, (await slowRun()).s); const once = l.filter(c => toldKey(c) >= 0 && chat(c) === 1).length;
  vuln(longest > 29 || box.at === undefined || once !== 150, `W6 150 decisions not told yet, slow answers -> a client's late refund ${say1(box.at)}, the longest run ${longest.toFixed(1)} s; ${once} told once after ${runs} runs (must: made, under 29, 150)`);
});
async function busyHour2() { for (let i = 0; i < 12; i++) await order(2, false, true, true); }
await guard("W6", async () => {      // 150 parts paid and in the books, their mark not saved
  const l = []; for (let i = 0; i < 150; i++) { const c = await order(1, true, false, i > 0); await approve(c, true); const m = parts(c)[0]; if (m.status !== "released") throw new Error("part " + m.status); Object.assign(m, { status: "submitted", submitted_at: past(30), auto_release_at: past(-100), transfer_ref: null, released_at: null }); l.push(c); }
  await busyHour2(); const pi = await lateRefund(), box = {}; H.DBQ.paging = true; const r = await slowRun(madeAt(pi, box)); let longest = r.s, runs = 1; const left = () => l.filter(c => parts(c)[0].status !== "released").length; for (; runs < 40 && left(); runs++) longest = Math.max(longest, (await slowRun()).s); const twice = l.filter(c => STRIPE.transfers.filter(t => t.contract === c.id).length !== 1).length;
  vuln(longest > 29 || box.at === undefined || left() || twice, `W6 150 parts paid and in the books but not marked, slow answers -> a client's late refund ${say1(box.at)}, the longest run ${longest.toFixed(1)} s; ${left()} not marked after ${runs} runs, ${twice} paid again (must: made, under 29, 0, 0)`);
});
await guard("W6", async () => {      // 500 watches over a lost chargeback's late payment that end today
  await busyHour(); for (let i = 0; i < 450; i++) { const pi = "pi_1Dec27W" + String(i).padStart(6, "0"); DB.money_keys.push({ scope: "late_refund:" + pi, key: JSON.stringify({ payment_intent: pi, client_reference_id: uuid(), amount_total: 100, currency: "eur", state: "watch", watch_until: past(1), checked_at: past(30) }), created_at: past(4000) }); count("late", pi, 2); } const pi = await lateRefund(), box = {}; H.DBQ.paging = true; const r = await slowRun(madeAt(pi, box)); let longest = r.s, runs = 1; const left = () => counts(/^late_refund:pi_1Dec27W/); for (; runs < 20 && left(); runs++) longest = Math.max(longest, (await slowRun()).s);
  vuln(longest > 29 || box.at === undefined || left() || counts(/^retry:late:pi_1Dec27W/), `W6 450 watches that end today, slow answers -> a client's late refund ${say1(box.at)}, the longest run ${longest.toFixed(1)} s, ${left()} left after ${runs} runs (must: made, under 29, 0)`);
});
// ---------- W7 ----------
{
  const s = fs.readFileSync(root + "/SETUP.md", "utf8");
  const says = {
    "the questions' round": /An Order whose client's bank asked about the payment, or whose price increase is not paid in, takes no turn from these: Stripe is asked about up to three of them before the first payout and before every fifth one after it, going round them all, never about all of them first/.test(s),
  };
  vuln(Object.values(says).some(v => !v), `W7 SETUP.md -> ${Object.entries(says).map(([k, v]) => `${k}: ${v ? "said" : "NOT SAID"}`).join("; ")}`);
}

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
