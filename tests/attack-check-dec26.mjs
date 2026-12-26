// Check of 26 December 2026 (update 94 on GitHub): two failures in a row leave no wrong record.
// R1 Stripe's answer to a payout or a refund is lost, and then the hourly run that counts it fails once at any one of its writes: the
//    next run ends exactly as without the second failure: the money, the books, the parts and the notes, both price plans, a part's and a
//    whole Order's, on its date, approved, decided or cancelled, also while the bank asks about the payment (update 94: a part that was
//    paid stayed "approved" for good, and its Order said that money had gone back to the client).
// R2 a part worth more than its Order holds is still said once, with its currency, also one whose payout had started; Stripe is asked
//    first whether it was paid; many of them never hold back a healthy payout.
// R3 that note goes once the part is paid, and only then.
// R4 an Order that is over keeps no note of a stopped step, of a decision not on record or of such a part; every other note stays, and so
//    do the notes of Orders that go on.
// R5 the history and the chat say "released automatically" for a part paid on its date, also when its payout stopped first or another step
//    counted it, and "approved" only for one the client approved.
// R6 today's prices: a line the database does not take stops the step, which is tried again; the Order never closes without it. A part's
//    line never stops its step: the part is paid, nothing else is said, and the hourly run adds the line.
// R7 the repairs of the hourly run look at the clock before every Order: many missing lines at slow answers never keep it past Netlify's 30
//    seconds, what comes after them is still done, and the lines are all there a few runs later (update 94: only their start was looked at).
// R8 SETUP.md says it as it is.
// Run: node tests/attack-check-dec26.mjs   (TARGET=<folder> checks another copy)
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
const evt = (type, object) => call(fx.webhook, req("POST", "x", signed({ id: "evt_1Dec26" + String(++eid).padStart(5, "0"), type, data: { object: { ...object } } })));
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
function chargeback(c, status) { const ch = chargeOf(c), d = { id: "dp_1Dec26" + String(++n).padStart(5, "0"), object: "dispute", charge: ch.id, payment_intent: c.stripe_payment_intent, amount: ch.amount, currency: "eur", status, reason: "fraudulent" }; STRIPE.disputes[ch.id] = d; STRIPE.disputeObjs = STRIPE.disputeObjs || {}; STRIPE.disputeObjs[d.id] = d; ch.disputed = true; return d; }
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

// ---------- R1 ----------
const STEPS = {
  "a part on its date": { part: true, go: () => hourly() }, "an Order on its date": { go: () => hourly() },
  "a part the client approved": { part: true, wait: true, go: (c) => approve(c, true) }, "an Order the client approved": { wait: true, go: (c) => approve(c) },
  "a decision for the freelancer": { wait: true, go: (c) => (disputed(c), decide(c, "release")) }, "a divided decision": { wait: true, go: (c) => (disputed(c), decide(c, "split", 60)) },
  "a divided decision, its refund's answer lost": { wait: true, path: "/refunds", go: (c) => (disputed(c), decide(c, "split", 60)) }, "the freelancer's cancel": { wait: true, path: "/refunds", go: (c) => call(fx.cancel, req("POST", "x", { token: "tok_ed", body: { contract_id: c.id } })) },
};
const lost = async (plan, s, bank) => { const c = await order(plan, !!s.part, !s.wait); await losing(toStripe(s.path || "/transfers"), true, () => s.go(c)); if (row(c).resolved_at) later(c); if (bank) await asking(c); return c; };
const age = (c) => { for (const m of parts(c)) if (m.released_at) m.released_at = past(3); if (["releasing", "resolving"].includes(row(c).status)) later(c); for (const x of DB.money_keys) if (/^lock:/.test(x.scope)) x.created_at = past(1); };
const plain = (s) => String(s || "").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "ID").replace(/\b(dp|du|pi|tr|re)_\w+/g, "$1").replace(/ref [0-9a-f]{8}/g, "ref");
const state = (c) => { const L = (k) => lines(c, k).map(x => x.amount_cents).sort().join("+") || 0; return `${row(c).status}, parts ${parts(c).map(m => m.status).join("/") || "none"}, paid out ${row(c).released_cents || 0}, given back ${row(c).refunded_cents || 0}, lines ${L("release")} and ${L("refund")}, at Stripe ${STRIPE.transfers.filter(t => t.contract === c.id).map(t => t.amount).join("+") || 0} and ${STRIPE.refunds.filter(r => r.payment_intent === c.stripe_payment_intent && !(r.metadata || {}).kind).map(r => r.amount).join("+") || 0}, note "${plain(note(c)).slice(0, 200)}"`; };
// the writes, and the look-ups right before a line is written
const COUNTS = (m, U, i, st) => !st && U.pathname.startsWith("/rest/v1/") && (/contracts|order_payments|order_milestones/.test(U.pathname)) && (m !== "GET" || /entry_key=|provider_ref=/.test(U.search));
for (const plan of [1, 2]) for (const [name, s] of Object.entries(STEPS)) for (const bank of s.wait ? [false] : [false, true]) await guard("R1", async () => {
  const c0 = await lost(plan, s, bank); await hourly(); age(c0); await hourly(); const want = state(c0); let tried = 0; const other = [];
  for (const after of [false, true]) for (let at = 1; at < 200; at++) {
    const c = await lost(plan, s, bank); let k = 0; const hit = await losing((m, U, i, st) => COUNTS(m, U, i, st) && ++k === at, after, hourly); if (!hit.length) break;
    tried++; for (let r = 0; r < 2; r++) { age(c); await hourly(); } const got = state(c); if (got !== want) other.push(`${hit[0]} ${after ? "saved, its answer lost" : "not saved"}: ${got}`);
  }
  vuln(tried < 8 || other.length, `R1 plan ${plan}, ${name}${bank ? ", the bank asking" : ""}: Stripe's answer lost, then one failure at each of ${tried} writes of the run that counts it -> ${other.length} end differently${other.length ? `, such as ${other[0]}` : ""} (must: 0, all ${want})`);
});
// ---------- R2 ----------
const SHORT = (c, i = 0) => notes(c).filter(x => x.startsWith('part "') && x.endsWith(`(part ${parts(c)[i].id})`));
const shortened = async (plan, status, keep = false) => { const c = await order(plan, true, status === "submitted", keep); Object.assign(row(c), { refunded_cents: 5000 }); if (status !== "submitted") Object.assign(parts(c)[0], { status: "approved", approved_at: past(30), auto_release_at: status === "started" ? past(20) : null }); return c; };
for (const plan of [1, 2]) for (const status of ["submitted", "started", "approved"]) await guard("R2", async () => {
  const c = await shortened(plan, status); let looks = 0; hooks.stripe = async (p, m) => { if (m === "GET" && p === "/transfers") looks++; return null; }; const j = await hourly(), first = SHORT(c); for (let k = 0; k < 3; k++) await hourly();
  vuln(first.length !== 1 || SHORT(c).length !== 1 || !first[0].includes("(60.00 EUR) is worth more than this Order still holds (50.00 EUR)") || paidOut(c) || parts(c)[0].status === "released" || !(j.skipped || []).some(x => x.id === parts(c)[0].id && /not enough money/.test(x.why)) || (status === "submitted" ? looks : !looks), `R2 plan ${plan}, a part (${status}) worth more than its Order holds -> said ${SHORT(c).length} time(s): "${(first[0] || "NOTHING").slice(0, 90)}", paid ${paidOut(c)}, Stripe asked for its payout ${looks} times (must: once, 60.00 EUR and 50.00 EUR, 0, ${status === "submitted" ? "0" : "asked"})`);
});
for (const plan of [1, 2]) await guard("R2", async () => {      // Stripe can't be asked: nothing is said that may not be so
  const c = await shortened(plan, "started"); hooks.stripe = async (p, m) => m === "GET" && p === "/transfers" ? [500, { error: { message: "x" } }] : null; const j = await hourly(), said = SHORT(c).length; hooks.stripe = null; await hourly();
  vuln(said || SHORT(c).length !== 1 || !(j.failed || 0), `R2 plan ${plan}, a started part worth more than its Order holds, Stripe does not say what was paid -> the note written ${said} times, once it answers ${SHORT(c).length} (must: 0, 1)`);
});
for (const plan of [1, 2]) await guard("R2", async () => {      // slow answers, 40 of them, every hour: a healthy payout is not held back, the run keeps its time
  const l = []; for (let i = 0; i < 40; i++) l.push(await shortened(plan, i % 2 ? "started" : "approved", i > 0)); const good = await order(plan, true, true, true); H.DBQ.paging = true; await hourly(); const early = paidOut(good); const next = await order(plan, true, true, true); let t = REAL.call(performance); const t0 = t; performance.now = () => t; hooks.stripe = async () => { t += 200; return null; }; hooks.db = () => { t += 30; return null; }; await hourly(); performance.now = REAL; hooks.stripe = null; hooks.db = null;
  vuln(early !== net(plan, 6000) || paidOut(next) !== net(plan, 6000) || t - t0 > 29000 || l.some(c => paidOut(c)), `R2 plan ${plan}, 40 parts worth more than their Orders hold, one healthy part an hour -> paid ${early} and ${paidOut(next)}, the slow run took ${((t - t0) / 1000).toFixed(1)} s (must: ${net(plan, 6000)} twice, under 29)`);
});
// ---------- R3 ----------
for (const plan of [1, 2]) for (const how of ["the hourly run", "the client", "Stripe's record"]) await guard("R3", async () => {      // the Order holds enough again (a chargeback won, a price increase paid in)
  const c = await shortened(plan, "approved"); await hourly(); const said = SHORT(c).length, b = parts(c)[1]; row(c).money_error = note(c) + ` · Also: part "p2" (40.00 EUR) is worth more than this Order still holds (10.00 EUR): money went back to the client (a refund or a chargeback), so it can't be paid out as it is. Decide the Order in the admin panel (part ${b.id}) · Also: Refund of 1.00 EUR made outside Cuvori on payment pi_x`;
  Object.assign(row(c), { refunded_cents: 0 }); if (how === "the client") await approve(c, true); else if (how === "Stripe's record") { await losing(toStripe("/transfers"), true, hourly); await hourly(); } else await hourly();
  vuln(said !== 1 || parts(c)[0].status !== "released" || SHORT(c).length || SHORT(c, 1).length !== 1 || !/Refund of 1\.00 EUR made outside/.test(note(c)), `R3 plan ${plan}, the Order holds enough again, its part paid by ${how} -> the part ${parts(c)[0].status}, its note ${SHORT(c).length ? "STAYS" : "gone"}, the other part's ${SHORT(c, 1).length ? "stays" : "GONE"}, another note ${/Refund of 1/.test(note(c)) ? "stays" : "GONE"} (must: released, gone, stays, stays)`);
});
for (const plan of [1, 2]) await guard("R3", async () => {      // the write that takes it away failed: the next hourly run does it
  const c = await shortened(plan, "approved"); await hourly(); Object.assign(row(c), { refunded_cents: 0 }); await losing((m, U, i, st) => !st && m === "PATCH" && /contracts/.test(U.pathname) && /money_error/.test(String(i.body)) && !/is worth more/.test(String(i.body)), false, hourly, 99); const stayed = SHORT(c).length, paid = parts(c)[0].status; await hourly();
  vuln(paid !== "released" || !stayed || SHORT(c).length, `R3 plan ${plan}, the part paid, its note's removal failed -> ${stayed} left, after the next run ${SHORT(c).length} (must: 1, 0)`);
});
// ---------- R4 ----------
const STEP = (what) => `Money step stopped (${what}): The payment provider did not answer. Nothing was lost — please try again in a minute.`, PID = "00000000-0000-4000-8000-000000000001";
const OVER = [STEP("settlement"), STEP("automatic payout"), STEP(`milestone ${PID}`), "decision not on record: Cuvori's 'release' decision could not be saved in the Order's history, so nothing of it has moved and it is not carried out. Decide this Order again in the admin panel", `part "x" (60.00 EUR) is worth more than this Order still holds (50.00 EUR): money went back to the client (a refund or a chargeback), so it can't be paid out as it is. Decide the Order in the admin panel (part ${PID})`];
const KEEP = ["the client's bank asked about payment pi_x (100.00 EUR, inquiry dp_x): answer it in Stripe's dashboard", "payouts not in the books: Stripe made payouts for this Order that its books don't show and can't take", "Refund of 30.00 EUR made outside Cuvori on payment pi_x; money went out twice", "chargeback won: 10.00 EUR still to be paid again", "ledger line of a milestone payout not saved: x", "Stripe check failed: x (Netlify log ref ab12cd34)"];
const put = async (status, text, keep) => { const c = await order(1, false, false, keep); Object.assign(row(c), { status, money_error: text, resolved_at: past(1), resolved_by: users.cl.id, resolution: "release", released_cents: status === "completed" ? 10000 : 0, split_editor_cents: 10000, chargeback_status: null }); return c; };
for (const status of ["completed", "refunded"]) await guard("R4", async () => {
  const gone = [], left = []; for (const [i, t] of OVER.entries()) gone.push(await put(status, t, i > 0)); for (const t of KEEP) left.push([await put(status, t, true), t]); const both = await put(status, [KEEP[1], OVER[4], OVER[0]].join(" · Also: "), true); hooks.stripe = async (p, m) => m === "GET" ? null : [500, { error: { message: "x" } }]; await hourly();
  const stay = gone.filter(c => note(c)), lostOnes = left.filter(([c, t]) => !note(c).includes(t.slice(0, 20)) && !/^(chargeback won|ledger line)/.test(t));
  vuln(stay.length || lostOnes.length || note(both) !== KEEP[1], `R4 an Order that is ${status}: of ${OVER.length} notes of steps that are over ${stay.length} stay${stay.length ? ` ("${note(stay[0]).slice(0, 60)}")` : ""}, of the other notes ${lostOnes.length} went${lostOnes.length ? ` ("${lostOnes[0][1].slice(0, 40)}")` : ""}, three at once -> "${note(both).slice(0, 60)}" (must: 0, 0, only the one that is not over)`);
});
await guard("R4", async () => {      // Orders that go on keep theirs
  const c = await put("disputed", [OVER[3], OVER[4]].join(" · Also: ")); row(c).resolved_at = null; const d = await put("resolving", OVER[0], true); row(d).resolved_at = new Date().toISOString(); const e = await order(1, true, false, true); row(e).money_error = OVER[4].replace(PID, parts(e)[0].id); parts(e)[0].status = "changes_requested"; await hourly();
  vuln(notes(c).length !== 2 || note(d) !== OVER[0] || !SHORT(e).length, `R4 Orders that go on: in a dispute ${notes(c).length} of 2 notes, a decision under way "${note(d).slice(0, 34)}", a part sent back and worth more than its Order holds ${SHORT(e).length} (must: 2, its note, 1)`);
});
await guard("R4", async () => {      // more than one page of them, and the time up
  const l = []; for (let i = 0; i < 130; i++) l.push(await put(i % 2 ? "completed" : "refunded", OVER[i % 5], i > 0)); H.DBQ.paging = true; await hourly(); const rest = l.filter(c => note(c)).length; let reads = 0; for (const c of l) row(c).money_error = OVER[4]; let t = REAL.call(performance); performance.now = () => t; hooks.db = (m, tb, q) => { if (m === "GET" && /money_error=like/.test(q)) { t += 30000; reads++; } return null; }; await hourly();
  vuln(rest || reads > 5, `R4 130 Orders that are over, each with a note -> ${rest} still have it after one run; the time up: ${reads} lists read (must: 0, at most 5)`);
});
// ---------- R5 ----------
const said = (c) => `${events(c).filter(e => /^milestone_/.test(e)).join("+") || "nothing"} / ${cards(c).filter(e => /milestone|auto_release/.test(e)).join("+") || "nothing"}`;
const AUTO = "milestone_auto_released / auto_release", ASKED = "milestone_released / milestone_approved";
const no = async (p, m) => m === "POST" && p === "/transfers" ? [400, { error: { type: "invalid_request_error", code: "balance_insufficient", message: "Insufficient funds" } }] : null;
for (const plan of [1, 2]) for (const [name, run, want] of [
  ["paid on its date at once", async (c) => { await hourly(); }, AUTO],
  ["its payout stopped, paid an hour later", async (c) => { hooks.stripe = no; await hourly(); hooks.stripe = null; await hourly(); }, AUTO],
  ["its payout made, the answer lost, counted an hour later", async (c) => { await losing(toStripe("/transfers"), true, hourly); await hourly(); }, AUTO],
  ["the same while the bank asks", async (c) => { await losing(toStripe("/transfers"), true, hourly); await asking(c); await hourly(); }, AUTO],
  ["the same, then a decision for the client counts it", async (c) => { await losing(toStripe("/transfers"), true, hourly); disputed(c); await decide(c, "refund"); }, AUTO],
  ["the client approves", async (c) => { parts(c)[0].auto_release_at = past(-200); await approve(c, true); }, ASKED],
  ["the client approves, the payout stopped, paid by the hourly run", async (c) => { parts(c)[0].auto_release_at = past(-200); hooks.stripe = no; await approve(c, true); hooks.stripe = null; await hourly(); }, ASKED],
  ["the client approves, the answer lost, counted by the hourly run", async (c) => { parts(c)[0].auto_release_at = past(-200); await losing(toStripe("/transfers"), true, () => approve(c, true)); await hourly(); }, ASKED],
  ["its payout stopped on its date, then the client approves", async (c) => { hooks.stripe = no; await hourly(); hooks.stripe = null; await approve(c, true); }, ASKED],
]) await guard("R5", async () => {
  const c = await order(plan, true, true); await run(c); const m = DB.messages.find(x => x.payload && x.payload.contract_id === c.id && /milestone|auto_release/.test(x.payload.event));
  vuln(said(c) !== want || parts(c)[0].status !== "released" || paidOut(c) !== net(plan, 6000) || !m || m.payload.amount_cents !== 6000 || m.sender !== users.cl.id, `R5 plan ${plan}, a part, ${name} -> ${parts(c)[0].status}, history / chat: ${said(c)}, ${m ? m.payload.amount_cents : "no"} on the card (must: released, ${want}, 6000)`);
});
for (const plan of [1, 2]) await guard("R5", async () => {      // the client approves a part whose automatic payout stopped, that stops too, while the hourly run works from its older list: it is the client's now, and goes on while the bank asks
  const c = await order(plan, true, true); hooks.stripe = no; await hourly(); let did = false; hooks.stripe = async (p, m, q) => { if (m === "GET" && p.startsWith("/payment_intents/") && !did) { did = true; await approve(c, true); } return no(p, m, q); }; await hourly(); const date = parts(c)[0].auto_release_at; hooks.stripe = null; await asking(c); await hourly();
  vuln(!did || date || parts(c)[0].status !== "released" || said(c) !== ASKED, `R5 plan ${plan}, the client's approval between the hourly run's list and its payout -> its date ${date ? "BACK" : "gone"}, then ${parts(c)[0].status}, ${said(c)} (must: gone, released, ${ASKED})`);
});
for (const plan of [1, 2]) await guard("R5", async () => {      // the same, and the hourly run then pays it: the client approved it
  const c = await order(plan, true, true); hooks.stripe = no; await hourly(); let did = false, stop = true; hooks.stripe = async (p, m, q) => { if (m === "GET" && p.startsWith("/payment_intents/") && !did) { did = true; await approve(c, true); stop = false; } return stop ? no(p, m, q) : null; }; await hourly(); hooks.stripe = null;
  vuln(!did || parts(c)[0].status !== "released" || said(c) !== ASKED, `R5 plan ${plan}, approved by the client between the hourly run's list and its payout, then paid by that run -> ${parts(c)[0].status}, ${said(c)} (must: released, ${ASKED})`);
});
for (const plan of [1, 2]) await guard("R5", async () => {      // sent back and handed in again since the hourly run read its list: a new review period, nothing is paid
  const c = await order(plan, true, true); let did = false; hooks.stripe = async (p, m) => { if (m === "GET" && p.startsWith("/payment_intents/") && !did) { did = true; parts(c)[0].auto_release_at = past(-300); } return null; }; await hourly(); hooks.stripe = null;
  vuln(!did || parts(c)[0].status !== "submitted" || paidOut(c) || said(c) !== "nothing / nothing", `R5 plan ${plan}, handed in again between the hourly run's list and its payout -> ${parts(c)[0].status}, paid ${paidOut(c)}, ${said(c)} (must: submitted, 0, nothing)`);
});
// ---------- R6 ----------
const LINE = (kind) => (m, U, i, st) => !st && m === "POST" && /order_payments/.test(U.pathname) && new RegExp(`"kind":"${kind}"`).test(String(i.body));
const refusedLine = async (kind, fn) => { let hit = 0; globalThis.fetch = async (u, i) => { const U = new URL(typeof u === "string" ? u : u.url); if (LINE(kind)((i && i.method) || "GET", U, i, isStripe(u))) { hit++; return new Response(JSON.stringify({ code: "57014", message: "canceling statement due to statement timeout" }), { status: 500 }); } return FETCH(u, i); }; try { await fn(); } finally { globalThis.fetch = FETCH; } return hit; };
for (const plan of [1, 2]) for (const [name, s] of Object.entries(STEPS)) await guard("R6", async () => {
  const kind = s.path === "/refunds" ? "refund" : "release", c0 = await lost(plan, s); await hourly(); const want = state(c0); const c = await lost(plan, s), hit = await refusedLine(kind, hourly), mid = { st: s.part ? parts(c)[0].status : row(c).status, note: note(c) }; age(c); await hourly();
  const marked = s.part && plan === 1; vuln(!hit || (marked ? mid.st !== "released" || mid.note : /completed|refunded|released/.test(mid.st) || !/Money step stopped/.test(mid.note)) || state(c) !== want, `R6 plan ${plan}, ${name}: the payout's or refund's line refused all through the run that counts it (${hit}) -> ${mid.st}, "${mid.note.slice(0, 60)}"; an hour later ${state(c)} (must: ${marked ? "released, nothing said" : "still open with its note"}, then ${want})`);
});
for (const [name, set] of [["the total saved, the line not, then refused once more", "release"], ["the same for a refund", "refund"]]) await guard("R6", async () => {      // the id and the total on the Order, no line: written, or the step stops again
  const s = set === "release" ? STEPS["an Order the client approved"] : STEPS["the freelancer's cancel"], c = await lost(1, s); await refusedLine(set, hourly); age(c); const again = await refusedLine(set, hourly), mid = row(c).status; age(c); await hourly(); const L = lines(c, set);
  vuln(!again || /completed|refunded/.test(mid) || !/completed|refunded/.test(row(c).status) || L.length !== 1 || L[0].amount_cents !== 10000, `R6 today's prices, ${name} -> ${mid}, then ${row(c).status} with ${L.length} line of ${L[0] ? L[0].amount_cents : 0} (must: still open, closed, 1 of 10000)`);
});
await guard("R6", async () => {      // an earlier decision's payout, its answer lost, then another decision: its line is never left out
  const c = await order(1); disputed(c); await losing(toStripe("/transfers"), true, () => decide(c, "split", 30)); const at = row(c).resolved_at; disputed(c); row(c).resolved_at = null; Object.assign(row(c), { stripe_transfer_id: null }); let j; const hit = await refusedLine("release", async () => { j = await decide(c, "refund"); }); const mid = row(c).status; const j2 = ["disputed"].includes(row(c).status) ? await decide(c, "refund") : (age(c), await hourly());
  vuln(!hit || /completed|refunded/.test(mid) || lines(c, "release").length !== 1 || lines(c, "release")[0].amount_cents !== 3000 || row(c).released_cents !== 3000 || row(c).refunded_cents !== 7000 || row(c).status !== "completed" && row(c).status !== "refunded", `R6 today's prices, an earlier decision's payout (30.00) counted by the next decision, its line refused -> ${mid}, then ${row(c).status}, paid out ${row(c).released_cents}, given back ${row(c).refunded_cents}, lines ${lines(c, "release").map(x => x.amount_cents).join("+") || "NONE"} (must: still open, then 3000, 7000, 3000)`);
});
for (const plan of [1, 2]) await guard("R6", async () => {      // a line of its own for each payout, also when another one is there
  const c = await order(plan, true); await approve(c, true); disputed(c); await losing(toStripe("/transfers"), true, () => decide(c, "release")); later(c); await hourly(); const L = lines(c, "release").map(x => x.amount_cents);
  vuln(row(c).status !== "completed" || L.join("+") !== "6000+4000" || row(c).released_cents !== 10000 || paidOut(c) !== net(plan, 10000), `R6 plan ${plan}, a part paid, then the rest decided for the freelancer, its answer lost -> ${row(c).status}, lines ${L.join("+")}, paid out ${row(c).released_cents} (must: completed, 6000+4000, 10000)`);
});
await guard("R6", async () => {      // the client's own click: told it is paid, never that it changed; and a decision goes on
  const c = await lost(1, STEPS["a part the client approved"]); let r; const hit = await refusedLine("release", async () => { r = await approve(c, true); }), said = note(c); age(c); await hourly(); const L = lines(c, "release").length;
  const d = await lost(1, STEPS["a part the client approved"]); disputed(d); let r2; const hit2 = await refusedLine("release", async () => { r2 = await decide(d, "refund"); }); age(d); await hourly();
  vuln(!hit || r.status !== 200 || said || L !== 1 || !hit2 || r2.status !== 200 || lines(d, "release").length !== 1 || row(d).released_cents !== 6000 || row(d).refunded_cents !== 4000, `R6 today's prices, a paid part's line refused -> the client's click ${r.status}, "${said.slice(0, 40)}", then ${L} line; the owner's decision ${r2.status}, ${row(d).status}, paid out ${row(d).released_cents}, given back ${row(d).refunded_cents}, ${lines(d, "release").length} line (must: 200, nothing, 1; 200, 6000, 4000, 1)`);
});
for (const s of ["an Order the client approved", "a part the client approved"]) await guard("R6", async () => {      // counted when the bank's chargeback comes: the notice fails and is sent again
  const c = await lost(1, STEPS[s]), d = chargeback(c, "needs_response"); let r; const hit = await refusedLine("release", async () => { r = await evt("charge.dispute.created", d); }); const r2 = await evt("charge.dispute.created", d), L = lines(c, "release"), cents = STEPS[s].part ? 6000 : 10000;
  vuln(!hit || r.status < 500 || r2.status !== 200 || L.length !== 1 || L[0].amount_cents !== cents || row(c).chargeback_status !== "open", `R6 today's prices, ${s}, counted at the bank's chargeback, its line refused -> the notice ${r.status}, sent again ${r2.status}, ${L.length} line of ${L[0] ? L[0].amount_cents : 0}, chargeback ${row(c).chargeback_status} (must: 5xx, 200, 1 of ${cents}, open)`);
});
// ---------- R7 ----------
async function slowRun(ms = 200) { let t = REAL.call(performance); const t0 = t; performance.now = () => t; hooks.stripe = async () => { t += ms; return null; }; hooks.db = () => { t += 30; return null; }; let j; try { j = await hourly(); } finally { performance.now = REAL; hooks.stripe = null; hooks.db = null; } return { j, s: (t - t0) / 1000 }; }
const lacking = {
  "the first payment's line (today's prices)": [1, (c) => { DB.order_payments.splice(DB.order_payments.findIndex(x => x.order_id === c.id && x.kind === "fund"), 1); }, (c) => lines(c, "fund").length === 1],
  "every line (the new prices)": [2, (c) => { for (let i; (i = DB.order_payments.findIndex(x => x.order_id === c.id)) >= 0;) DB.order_payments.splice(i, 1); }, (c) => lines(c, "fund").length === 1],
  "a paid part's line (today's prices)": [1, async (c) => { await approve(c, true); parts(c)[0].released_at = past(3); DB.order_payments.splice(DB.order_payments.findIndex(x => x.order_id === c.id && x.kind === "release"), 1); }, (c) => lines(c, "release").length === 1, true],
};
for (const [what, [plan, take, there, part]] of Object.entries(lacking)) await guard("R7", async () => {
  const l = []; for (let i = 0; i < 80; i++) { const c = await order(plan, !!part, false, i > 0); if (!part) Object.assign(row(c), { status: "disputed", auto_release_at: null }); row(c).funded_at = past(5); await take(c); l.push(c); } H.DBQ.paging = true; const times = [], left = []; let runs = 0, said1 = null; while (l.some(c => !there(c)) && ++runs <= 12) { const r = await slowRun(); if (said1 === null) said1 = r.j.waiting; times.push(r.s); left.push(l.filter(c => !there(c)).length); }
  vuln(times.some(t => t > 29) || l.some(c => !there(c)) || times.length < 2 || !(said1 >= left[0]), `R7 80 Orders without ${what}, slow answers -> the runs took ${times.map(t => t.toFixed(1)).join(", ")} s, left after each ${left.join(", ")}, the first run says ${said1} left (must: under 29 each, all there in the end, said)`);
});
await guard("R7", async () => {      // Orders in parts that hold nothing any more
  const l = []; for (let i = 0; i < 90; i++) { const c = await order(1, true, false, i > 0); await approve(c, true); Object.assign(parts(c)[1], { status: "submitted", submitted_at: past(2) }); await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id, milestone_id: parts(c)[1].id } })); Object.assign(row(c), { status: "funded", completed_at: null, closed_at: null }); l.push(c); } H.DBQ.paging = true; const times = []; for (let k = 0; k < 8 && l.some(c => row(c).status !== "completed"); k++) times.push((await slowRun(300)).s);
  vuln(times.some(t => t > 29) || l.some(c => row(c).status !== "completed"), `R7 90 Orders whose parts are all paid out, still open, slow answers -> the runs took ${times.map(t => t.toFixed(1)).join(", ")} s, ${l.filter(c => row(c).status !== "completed").length} still open (must: under 29 each, 0)`);
});
await guard("R7", async () => {      // each list on its own: its time up, nothing is asked at Stripe or written, and what is left is said; with time, it is done
  const lib = await import(H.F.replace("/functions/", "/lib/") + "cuvori.mjs"), res = [];
  const start = async (what) => {
    const part = /part|nothing/.test(what), c = await order(what === "repairPlan2Lines" ? 2 : 1, part); row(c).funded_at = past(5);
    if (what === "repairFirstLines") lacking["the first payment's line (today's prices)"][1](c); if (what === "repairPlan2Lines") lacking["every line (the new prices)"][1](c); if (what === "repairTopupLines") row(c).funded_cents = 12000;
    if (what === "repairPayoutLines, a part") await lacking["a paid part's line (today's prices)"][1](c); if (what === "repairPayoutLines, a re-payment") row(c).money_error = "ledger line of the re-payment not saved: tr_x";
    if (what === "closeEmptyOrders, nothing held") { Object.assign(row(c), { released_cents: 10000 }); for (const m of parts(c)) m.status = "released"; lines(c, "fund"); DB.order_payments.push({ id: globalThis.crypto.randomUUID(), order_id: c.id, provider: "stripe", status: "succeeded", kind: "release", amount_cents: 10000, provider_ref: "tr_1Dec26x", created_at: past(3) }); }
    if (what === "retryLateRefunds") { const pi = c.stripe_payment_intent; DB.money_keys.push({ scope: "late_refund:" + pi, key: JSON.stringify({ payment_intent: pi, client_reference_id: c.id, amount_total: chargeOf(c).amount, currency: "eur", why: "order is cancelled", state: "refund" }), created_at: past(2) }); Object.assign(row(c), { status: "cancelled", stripe_payment_intent: null }); }
    return c;
  };
  for (const what of ["repairFirstLines", "repairTopupLines", "repairPayoutLines, a part", "repairPayoutLines, a re-payment", "repairPlan2Lines", "closeEmptyOrders, nothing held", "retryLateRefunds"]) {
    await start(what); let did = 0; hooks.stripe = async () => { did++; return null; }; hooks.db = (m, tb, q, b) => { if (m !== "GET" && !/"key":"\{/.test(String(b)) && !/retry/.test(String(q) + String(b))) did++; return null; }; const fn = lib[what.split(",")[0]]; const r = await fn(() => true), none = did; did = 0; const r2 = await fn(); hooks.stripe = null; hooks.db = null; res.push([what, r.waiting === 1 && !none && !r2.waiting && did > 0, `${r.waiting} left, ${none} done; with time ${r2.waiting} left, ${did} done`]);
  }
  vuln(res.some(r => !r[1]), `R7 the time up in each of the ${res.length} lists -> ${res.map(r => `${r[0]}: ${r[2]}`).join("; ")} (must: 1 left, 0 done; with time 0 left, done)`);
});
await guard("R7", async () => {      // Stripe's Fees report is asked for once a run, whatever waits for a fee
  clean(); for (let i = 0; i < 12; i++) { const c = mk({ amount_cents: 10000 }); await fund(fx, c, { standalone: true, fee: 175 }); const x = row(c), pi = x.stripe_payment_intent; DB.money_keys.push({ scope: "late_refund:" + pi, key: JSON.stringify({ payment_intent: pi, client_reference_id: x.id, amount_total: chargeOf(x).amount, currency: "eur", why: "order is cancelled", state: "refund" }), created_at: past(2) }); chargeOf(x).created = Math.floor(Date.now() / 1000) - 2 * 86400; Object.assign(x, { status: "cancelled", stripe_payment_intent: null }); for (let k; (k = DB.order_payments.findIndex(p => p.order_id === c.id)) >= 0;) DB.order_payments.splice(k, 1); }
  const rows = STRIPE.feeRows; STRIPE.feeRows = []; let asked = 0, looked = 0; hooks.stripe = async (p, m) => { if (p === "/reporting/report_types") asked++; if (m === "GET" && p.startsWith("/payment_intents/")) looked++; return null; }; await hourly(); STRIPE.feeRows = rows;
  vuln(looked < 12 || asked !== 1, `R7 12 late payments waiting for Stripe's fee -> the Fees report asked for ${asked} times in a run, ${looked} payments looked at (must: once, 12)`);
});
// ---------- R8 ----------
{
  const s = fs.readFileSync(root + "/SETUP.md", "utf8");
  const says = {
    "paid already": /One that Stripe had paid already, its answer lost, is still found and counted, normally by the next hourly run; with many payouts stopped at once, when its turn comes/.test(s) && !/found and counted within the hour/.test(s),
    "how many a run pays": /about five payouts a run/.test(s) && !/an hour or two later than their day/.test(s),
    "an Order that is over": /An Order that is over keeps no such note/.test(s),
    "automatically": /"released automatically" in its history and its chat/.test(s),
    "a part worth more": /Stripe is asked first whether it was paid already/.test(s),
  };
  vuln(Object.values(says).some(v => !v), `R8 SETUP.md -> ${Object.entries(says).map(([k, v]) => `${k}: ${v ? "said" : "NOT SAID"}`).join("; ")}`);
}

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
