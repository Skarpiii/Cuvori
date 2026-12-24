// Check of 24 December 2026 (update 89 on GitHub): an automatic payout that waits because Cuvori can't find out at Stripe
// whether the Order's payment has a chargeback or a refund says so. Since update 88 the hourly run asks before it pays; when that
// question was refused every time (a restricted Stripe key without the permission, say), the payout waited for good with nothing
// on the Order and nothing on the admin page, only a line in the Netlify log (72 hourly runs in the check).
// T1 an Order and a part on their date, the question refused in five ways: nothing paid, the Order's note names the payout, what
//    a restricted key needs and the log, whole; once Stripe answers: paid in full, the note gone.
// T2 the same for a payout on its date that had started and stopped.
// T3 the note is written once, not every hour; another Order due in the same run is paid.
// T4 the question answered later with a chargeback or the bank's inquiry: that is handled, and the note about the question goes.
// T5 a person's own step (the client's approval, a part's, Cuvori's decision): the Order's note says the same instead of "did not
//    answer"; the person reads the plain sentence, never a word about the key.
// T6 Stripe not answering at all: nothing is recorded and nothing paid, the person is told it failed; done again, it goes through.
// T7 marked as handled while the payout still waits: the note comes back the next hour.
// U  SETUP.md says it as it is.
// Run: node tests/attack-check-dec24.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, users, hooks, req, call, mk, fns, reset, fund, past, onlyDue } = H;
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const fx = await fns();
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
console.error = () => {};
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { reset(); V56.on = false; } };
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
const good = (t, head) => { const p = String(t).split(" · Also: ").find(x => x.startsWith(head)); return !!p && SAYS.test(p) && NEEDS.test(p) && WHOLE.test(p) && p.length <= 300; };

// ---------- T1 ----------
for (const plan of [1, 2]) for (const part of [false, true]) for (const [name, how] of Object.entries(WAYS)) await guard("T1", async () => {
  const c = await order(plan, part, true), head = part ? `Money step stopped (milestone ${parts(c)[0].id}): ` : "Money step stopped (automatic payout): "; refuse(c.stripe_payment_intent, how);
  const j = await hourly(); const first = note(c); later(c); await hourly(); const second = note(c), p0 = paidOut(c), was = part ? parts(c)[0].status : row(c).status; hooks.stripe = null; later(c); await hourly();
  vuln(p0 !== 0 || !j.failed || !good(first, head) || second !== first || was !== (part ? "submitted" : "delivered") || paidOut(c) !== net(plan, part ? 6000 : 10000) || note(c),
    `T1 plan ${plan}, ${part ? "a part" : "an Order"} due on its date, ${name} -> paid ${p0}, the Order's note: ${good(first, head) ? "says why, whole" : first ? "\"" + first.slice(0, 120) + "\"" : "NONE"}; once Stripe answers: paid ${paidOut(c)}, note ${note(c) ? "STILL THERE" : "gone"} (must: 0, says why, ${net(plan, part ? 6000 : 10000)}, gone)`);
});
// ---------- T2 ----------
for (const plan of [1, 2]) await guard("T2", async () => {
  const c = await order(plan, false, true); hooks.stripe = async (p, m) => (p === "/transfers" && m === "POST" ? [400, { error: { type: "invalid_request_error", code: "balance_insufficient", message: "You have insufficient funds" } }] : null);
  await hourly(); const was = row(c).status; refuse(c.stripe_payment_intent, WAYS["the key may not read chargebacks"]); later(c); await hourly(); const t = note(c); hooks.stripe = null; later(c); await hourly();
  vuln(was !== "releasing" || !good(t, "Money step stopped (automatic payout): ") || paidOut(c) !== net(plan, 10000) || note(c), `T2 plan ${plan}, a payout on its date that stopped (${was}), then the question refused -> note ${good(t, "Money step stopped (automatic payout): ") ? "says why" : "NOT SAID: " + t.slice(0, 100)}; then paid ${paidOut(c)}, note ${note(c) || "gone"} (must: says why, ${net(plan, 10000)}, gone)`);
});
// ---------- T3 ----------
for (const plan of [1, 2]) await guard("T3", async () => {
  const c = await order(plan, false, true), other = await order(plan, false, true, true); refuse(c.stripe_payment_intent, WAYS["the key may not read payments"]); let writes = 0;
  hooks.db = (m, t, s, b) => { if (m === "PATCH" && t === "contracts" && /could not find out/.test(typeof b === "string" ? b : JSON.stringify(b || ""))) writes++; return null; };
  for (let h = 0; h < 4; h++) { await hourly(); later(c); }
  vuln(writes !== 1 || paidOut(c) !== 0 || paidOut(other) !== net(plan, 10000) || note(other), `T3 plan ${plan}, four hourly runs, one Order's question refused, another Order due -> its note written ${writes} time(s), paid ${paidOut(c)}; the other paid ${paidOut(other)} (must: 1, 0, ${net(plan, 10000)})`);
});
// ---------- T4 ----------
for (const plan of [1, 2]) for (const [name, status] of [["a chargeback", "needs_response"], ["the bank's inquiry", "warning_needs_response"]]) for (const part of [false, true]) await guard("T4", async () => {
  const c = await order(plan, part, true); refuse(c.stripe_payment_intent, WAYS["no answer"]); await hourly(); const t = SAYS.test(note(c)); hooks.stripe = null; chargeback(c.stripe_payment_intent, status); later(c); await hourly();
  const seen = status === "needs_response" ? row(c).chargeback_status === "open" : /bank asked about payment/.test(note(c));
  vuln(!t || !seen || SAYS.test(note(c)) || paidOut(c) !== 0, `T4 plan ${plan}, ${part ? "a part" : "an Order"}, the question unanswered (${t ? "noted" : "NOT NOTED"}), then answered with ${name} -> ${seen ? "handled" : "NOT HANDLED"}, the note about the question ${SAYS.test(note(c)) ? "STILL THERE" : "gone"}, paid ${paidOut(c)} (must: noted, handled, gone, 0)`);
});
// ---------- T5 ----------
const decide = (c) => call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: c.id, decision: "release", note: "the work was handed in" } }));
const STEPS = { "the client approves the Order": { gets: 10000, go: (c) => call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } })), head: () => "Money step stopped (settlement): " },
  "the client approves a part": { gets: 6000, part: true, go: (c) => call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id, milestone_id: parts(c)[0].id } })), head: (c) => `Money step stopped (milestone ${parts(c)[0].id}): ` },
  "you decide for the freelancer": { gets: 10000, pre: (c) => Object.assign(row(c), { status: "disputed", dispute_reason: "x", disputed_at: past(5), dispute_by: users.cl.id, auto_release_at: null }), go: decide, head: () => "Money step stopped (settlement): " } };
for (const plan of [1, 2]) for (const [name, s] of Object.entries(STEPS)) await guard("T5", async () => {
  const c = await order(plan, s.part); s.pre && s.pre(c); refuse(c.stripe_payment_intent, WAYS["the key may not read chargebacks"]); const r = await s.go(c), t = note(c), said = String((r.json || {}).error || ""); hooks.stripe = null; later(c); await hourly();
  vuln((r.json || {}).code !== "provider_down" || /key|rk_|Netlify/.test(said) || !/provider did not answer/.test(said) || !good(t, s.head(c)) || paidOut(c) !== net(plan, s.gets) || note(c), `T5 plan ${plan}, ${name}, the question refused -> told "${said.slice(0, 60)}" (${(r.json || {}).code}); the Order's note ${good(t, s.head(c)) ? "says why" : "says: " + t.slice(0, 110)}; then paid ${paidOut(c)}, note ${note(c) || "gone"} (must: the plain sentence, says why, ${net(plan, s.gets)}, gone)`);
});
// ---------- T6 ----------
for (const plan of [1, 2]) for (const [name, s] of Object.entries(STEPS)) await guard("T6", async () => {
  const c = await order(plan, s.part); s.pre && s.pre(c); const st = () => row(c).status + (s.part ? "/" + parts(c)[0].status : ""), was = st(); hooks.stripe = async () => cut(); const r = await s.go(c), after = st(), p0 = paidOut(c); hooks.stripe = null; const r2 = await s.go(c);
  vuln(r.status < 500 || after !== was || p0 !== 0 || r2.status !== 200 || paidOut(c) !== net(plan, s.gets), `T6 plan ${plan}, ${name}, Stripe not answering at all -> told ${r.status}, the Order "${was}" -> "${after}", paid ${p0}; done again: ${r2.status}, paid ${paidOut(c)} (must: an error, unchanged, 0; 200, ${net(plan, s.gets)})`);
});
// ---------- T7 ----------
await guard("T7", async () => {
  const c = await order(1, false, true); refuse(c.stripe_payment_intent, WAYS["the key may not read chargebacks"]); await hourly(); const a = SAYS.test(note(c)); row(c).money_error = null; later(c); await hourly();
  vuln(!a || !SAYS.test(note(c)), `T7 marked as handled while the payout still waits -> ${SAYS.test(note(c)) ? "back the next hour" : "NOT BACK"} (must: back)`);
});
// ---------- U ----------
{
  const s = fs.readFileSync(root + "/SETUP.md", "utf8"), p5 = s.slice(s.indexOf("## Part 5"), s.indexOf("## Part 6"));
  const said = {
    "only that question unanswered: the approval stays": /When only that question goes unanswered, the client's approval or your decision stays recorded and the payout waits for the next hour/.test(p5),
    "Stripe not answering at all: nothing is recorded": /When Stripe does not answer at all, nothing is recorded and nothing moves: the person is told it failed and does it again once Stripe is back/.test(p5),
    "what a restricted key needs": /a restricted key \(`rk_…`\) needs read access to \*\*Payment Intents\*\*, \*\*Charges\*\* and \*\*Disputes\*\*/.test(p5),
    "what the Order's note means": /\*\*Cuvori can't find out at Stripe whether a payment has a chargeback or a refund\*\*/.test(s),
  };
  vuln(Object.values(said).some(v => !v), `U SETUP.md -> ${Object.entries(said).map(([k, v]) => `${k}: ${v ? "said" : "NOT SAID"}`).join("; ")}`);
}

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
