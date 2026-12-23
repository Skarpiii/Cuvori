// Second check of 23 December 2026 (update 88 on GitHub): every try that pays the freelancer asks Stripe about the Order's own
// payments, inside the payout step (settle, releaseMilestone). Update 88 asked before the first try only, and a person's step went
// on when Stripe did not answer that question: an approval or a decision whose payout Stripe refused at the time was paid by the
// next try with a chargeback, or a refund made in the Stripe dashboard, Cuvori had not been told about, and one unanswered
// question was enough to pay at once (636 of 2,208 single failures).
// P1 the payout stopped at Stripe, then the chargeback or refund, then the hourly run tries again: the client's approval of the
//    Order and of a part, Cuvori's decision for the freelancer and a 60/40 split.
// P2 the same, tried again by the person (Release or the decision pressed again).
// P3 Stripe not answering the question at every try: nothing is paid, the approval or decision stays recorded with a note on
//    the Order, the person is told the provider did not answer, and the next hour, all answering, it is paid once.
// P4 an unknown chargeback or refund and every single answer of a person's step failing in turn: the freelancer is never paid.
// P5 a payout Stripe already made (its answer lost) is counted whatever the question gets; it is never made again.
// P6 Stripe's list of the payment's chargebacks is asked for also when the payment is not marked "disputed" (Stripe's docs do
//    not say whether the bank's inquiry marks it).
// P7 nothing wrong: each of the four is paid in full by the next try, no note.
// P8 the hourly run asks once per payout, not twice.
// P9 won afterwards: the approved payout goes out, once.
// P10 a chargeback counted already that is appealed (Stripe's "appeal" states) is not said as found.
// R  money going back to the client: R1 the freelancer cancels an Order with a chargeback or a dashboard refund nobody told Cuvori
//    about: refused with the reason, never stuck half-way; R2 a refund Stripe refused, then made in the dashboard: counted, the
//    rest given back, the Order closed; R3 Stripe not answering the question never stops money going back.
// Q  SETUP.md says it as it is.
// Run: node tests/attack-check-dec23b.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, users, hooks, req, call, mk, fns, signed, reset, fund, past, onlyDue } = H;
const lib = await import(H.F + "../lib/cuvori.mjs");
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const fx = await fns();
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
console.error = () => {};
STRIPE.balance = 50_000_000_000;
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { reset(); V56.on = false; } };
let n = 0;
const row = (c) => DB.contracts.find(r => r.id === c.id), parts = (c) => DB.order_milestones.filter(m => m.order_id === c.id);
const paidOut = (c) => STRIPE.transfers.filter(t => t.contract === c.id).reduce((a, t) => a + t.amount - (t.amount_reversed || 0), 0);
const chargeOf = (pi) => STRIPE.charges[STRIPE.intents[pi].latest_charge];
const hourly = async () => (await call(fx.autoRelease, req("POST", "x", {}))).json || {};
const state = (c) => `Order ${row(c).status}${row(c).chargeback_status ? "/" + row(c).chargeback_status : ""}`;
// two hours later: every claim, note and retry of before is that much older, wherever its time is written
const later = (c) => {
  const was = row(c).resolved_at, to = past(2);
  if (was) { row(c).resolved_at = to; for (const e of DB.order_events) if (e.order_id === c.id && e.data) e.data = JSON.parse(JSON.stringify(e.data).split(JSON.stringify(was)).join(JSON.stringify(to))); }
  // (a payout of the whole Order carries that time as its try's name)
  if (was) for (const t of STRIPE.transfers) if (t.metadata && t.metadata.attempt === was) t.metadata.attempt = to;
  for (const k of DB.money_keys) { if (was && String(k.scope).includes(was)) k.scope = String(k.scope).split(was).join(to); k.created_at = past(2); if (/"next"/.test(String(k.key))) k.key = JSON.stringify({ ...JSON.parse(k.key), next: past(1) }); }
};
const PLAN2 = { pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14 };
const net = (plan, cents) => (plan === 2 ? cents * 95 / 100 : cents);
function clean() { for (const t of ["contracts", "order_payments", "order_events", "order_milestones", "messages", "user_flags", "money_keys"]) if (Array.isArray(DB[t])) DB[t].length = 0; STRIPE.transfers.length = 0; STRIPE.refunds.length = 0; STRIPE.reversals.length = 0; STRIPE.events = []; }
async function order(plan, part = false) {
  clean(); reset(); V56.on = plan === 2; STRIPE.accounts.acct_1EditorAAAAAAAA.payouts_enabled = true; DB.payout_details.find(p => p.id === users.ed.id).stripe_payouts_enabled = true;
  const c = mk({ amount_cents: 10000, ...(plan === 2 ? PLAN2 : {}), ...(part ? { has_milestones: true } : {}) }); await fund(fx, c); const x = row(c);
  if (part) for (const [i, a] of [[1, 6000], [2, 4000]]) DB.order_milestones.push({ order_id: x.id, currency: "EUR", transfer_ref: null, approved_at: null, released_at: null, created_at: past(500), id: globalThis.crypto.randomUUID(), position: i, title: "p" + i, amount_cents: a, status: i === 1 ? "submitted" : "pending", submitted_at: i === 1 ? past(5) : null, auto_release_at: i === 1 ? past(-200) : null });
  else Object.assign(x, { status: "delivered", delivered_at: past(5), auto_release_at: past(-200) });
  onlyDue(x); return x;
}
function chargeback(pi, status = "needs_response", marked = true) {
  const ch = chargeOf(pi), d = { id: "dp_1Dec23b" + String(++n).padStart(5, "0"), object: "dispute", charge: ch.id, payment_intent: pi, amount: ch.amount, currency: "eur", status, reason: "fraudulent" };
  STRIPE.disputes[ch.id] = d; STRIPE.disputeObjs = STRIPE.disputeObjs || {}; STRIPE.disputeObjs[d.id] = d; ch.disputed = marked; return d;
}
function dashboardRefund(pi) { const ch = chargeOf(pi), amount = ch.amount - (ch.amount_refunded || 0); STRIPE.refunds.push({ id: "re_1Dec23b" + String(++n).padStart(5, "0"), object: "refund", charge: ch.id, payment_intent: pi, amount, status: "succeeded", metadata: {}, created: 1 }); ch.amount_refunded = ch.amount; ch.refunded = true; }
const happen = (c, what) => (what === "a refund of everything" ? dashboardRefund(c.stripe_payment_intent) : chargeback(c.stripe_payment_intent, what === "a lost chargeback" ? "lost" : "needs_response"));
const recorded = (c, what) => (what === "a refund of everything" ? row(c).refunded_cents === 10000 || row(c).status === "refunded" : row(c).chargeback_status === (what === "a lost chargeback" ? "lost" : "open"));
const decide = (c, decision, pct) => call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: c.id, decision, ...(pct ? { editor_percent: pct } : {}), note: "the work was handed in" } }));
const disputed = (c) => Object.assign(row(c), { status: "disputed", dispute_reason: "x", disputed_at: past(5), dispute_by: users.cl.id, auto_release_at: null });
const STEPS = {
  "the client approves the Order": { gets: 10000, ready: () => {}, go: (c) => call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } })), holds: (c) => row(c).status === "releasing" && row(c).resolved_by === users.cl.id },
  "the client approves a part": { gets: 6000, part: true, ready: () => {}, go: (c) => call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id, milestone_id: parts(c)[0].id } })), holds: (c) => parts(c)[0].status === "approved" },
  "you decide for the freelancer": { gets: 10000, ready: disputed, go: (c) => decide(c, "release"), holds: (c) => row(c).status === "resolving" && row(c).resolution === "release" },
  "you decide a 60/40 split": { gets: 6000, ready: disputed, go: (c) => decide(c, "split", 60), holds: (c) => row(c).status === "resolving" && row(c).resolution === "split" },
};
const refuse = () => { hooks.stripe = async (p, m) => (p === "/transfers" && m === "POST" ? [400, { error: { type: "invalid_request_error", code: "balance_insufficient", message: "You have insufficient funds" } }] : null); };
const WHATS = ["a chargeback", "a lost chargeback", "a refund of everything"];

for (const plan of [1, 2]) for (const [name, s] of Object.entries(STEPS)) {
  for (const what of WHATS) for (const again of ["the hourly run", "the same person"]) await guard("P1", async () => {
    const c = await order(plan, s.part); s.ready(c); refuse(); await s.go(c); hooks.stripe = null; const held = s.holds(c), first = paidOut(c);
    happen(c, what); later(c); let r = null; if (again === "the hourly run") await hourly(); else r = await s.go(c); later(c); await hourly();
    vuln(!held || first !== 0 || paidOut(c) !== 0 || !recorded(c, what), `${again === "the hourly run" ? "P1" : "P2"} plan ${plan}, ${name}, Stripe refuses the payout (${held ? "recorded" : "NOT RECORDED"}), then ${what} without a notice; ${again} tries again${r ? " (answered " + r.status + ")" : ""} -> paid out ${paidOut(c)}, ${state(c)} (must: 0, recorded)`);
  });
  await guard("P7", async () => {
    const c = await order(plan, s.part); s.ready(c); refuse(); await s.go(c); hooks.stripe = null; later(c); await hourly(); later(c); await hourly();
    vuln(paidOut(c) !== net(plan, s.gets) || row(c).money_error, `P7 plan ${plan}, ${name}, Stripe refuses the payout once, nothing wrong -> the next try paid ${paidOut(c)}, ${state(c)}, note ${row(c).money_error || "none"} (must: ${net(plan, s.gets)}, none)`);
  });
  const cut = () => { throw new TypeError("fetch failed"); };
  for (const [fails, a] of Object.entries({ "500": () => [500, { error: { message: "x" } }], "429": () => [429, { error: { message: "x" } }], "no answer": cut, "a payment without its charge": () => [200, { id: "pi_x", latest_charge: null }] })) await guard("P3", async () => {
    const c = await order(plan, s.part), pi = c.stripe_payment_intent; s.ready(c); hooks.stripe = async (p, m) => (m === "GET" && p === "/payment_intents/" + pi ? a() : null);
    const r = await s.go(c), held = s.holds(c), note = String(row(c).money_error || ""), first = paidOut(c); later(c); await hourly(); const second = paidOut(c), still = s.holds(c); hooks.stripe = null; later(c); await hourly(); later(c); await hourly();
    vuln(r.status === 200 || (r.json || {}).code !== "provider_down" || !held || !still || first || second || !/Money step stopped/.test(note) || paidOut(c) !== net(plan, s.gets) || row(c).money_error,
      `P3 plan ${plan}, ${name}, Stripe does not answer about the payment (${fails}) -> answered ${r.status} ${(r.json || {}).code || ""}, ${held && still ? "recorded" : "NOT RECORDED"}, paid ${first} and ${second}, note ${note ? "yes" : "NONE"}; once it answers ${paidOut(c)}, note ${row(c).money_error || "gone"} (must: provider_down, recorded, 0, 0, yes; ${net(plan, s.gets)}, gone)`);
  });
}

// ---------- P4: every answer failing in turn ----------
for (const plan of [1, 2]) for (const [name, s] of Object.entries(STEPS)) for (const what of ["a chargeback", "a refund of everything"]) await guard("P4", async () => {
  const count = async (i, kind) => { const c = await order(plan, s.part); s.ready(c); happen(c, what); let k = 0, at = "";
    hooks.db = (m, t) => { if (++k !== i) return null; at = `${m} ${t}`; return new Response(kind ? "" : "{}", { status: kind ? 200 : 503 }); };
    hooks.stripe = async (p, m) => { if (++k !== i) return null; at = `Stripe ${m} ${p.replace(/_\w{6,}/g, "_…")}`; return [500, { error: { message: "x" } }]; };
    await s.go(c); reset(); V56.on = plan === 2; return { k, at, paid: paidOut(c) }; };
  let tried = 0; const bad = [], all = (await count(0)).k;
  for (let i = 1; i <= all + 25; i++) for (const kind of [0, 1]) { const r = await count(i, kind); if (!r.at) continue; tried++; if (r.paid) bad.push(r.at); }
  vuln(tried < 20 || bad.length, `P4 plan ${plan}, ${what} nobody told Cuvori about, ${name}, one answer failing: ${tried} tried, the freelancer paid in ${bad.length} (${[...new Set(bad)].slice(0, 4).join("; ") || "-"}) (must: at least 20 tried, 0)`);
});

// ---------- P5: made already, its answer lost ----------
for (const plan of [1, 2]) for (const [name, s] of Object.entries(STEPS)) await guard("P5", async () => {
  const c = await order(plan, s.part), pi = c.stripe_payment_intent; s.ready(c); let lost = false; const real = H.F && globalThis.fetch;
  globalThis.fetch = async (u, i = {}) => { const r = await real(u, i); if (!lost && /\/v1\/transfers$/.test(String(u)) && (i.method || "GET") === "POST") { lost = true; throw new TypeError("terminated"); } return r; };
  try { await s.go(c); } finally { globalThis.fetch = real; } const made = paidOut(c);
  hooks.stripe = async (p, m) => (m === "GET" && p === "/payment_intents/" + pi ? [500, { error: { message: "x" } }] : null); later(c); const r = await s.go(c), at = `${paidOut(c)}/${s.part ? parts(c)[0].status : row(c).status}`; hooks.stripe = null; later(c); await hourly();
  const booked = DB.order_payments.filter(p => p.order_id === c.id && p.kind === "release").reduce((a, p) => a + p.amount_cents, 0);
  vuln(!lost || made !== net(plan, s.gets) || paidOut(c) !== made || booked !== s.gets || r.status !== 200 || at !== `${made}/${s.part ? "released" : "completed"}`, `P5 plan ${plan}, ${name}, the payout made at Stripe (${made}) and its answer lost; tried again while Stripe does not answer about the payment (${r.status}, ${at}) -> paid ${paidOut(c)} in all, in the books ${booked} (must: 200, counted at once, ${net(plan, s.gets)} once, ${s.gets})`);
});

// ---------- P6: not marked "disputed" ----------
for (const plan of [1, 2]) for (const status of ["warning_needs_response", "needs_response"]) await guard("P6", async () => {
  const c = await order(plan); row(c).auto_release_at = past(1); chargeback(c.stripe_payment_intent, status, false); await hourly(); const ok = status === "needs_response" ? row(c).chargeback_status === "open" : /bank asked about payment/.test(row(c).money_error || "");
  vuln(paidOut(c) !== 0 || !ok, `P6 plan ${plan}, a payment with ${status === "needs_response" ? "a chargeback" : "the bank's inquiry"} that Stripe does not mark as disputed, due on its date -> paid out ${paidOut(c)}, ${ok ? "seen" : "NOT SEEN"} (must: 0, seen)`);
});

// ---------- P8: asked once by the hourly run ----------
for (const plan of [1, 2]) for (const part of [false, true]) await guard("P8", async () => {
  const c = await order(plan, part), pi = c.stripe_payment_intent; if (part) parts(c)[0].auto_release_at = past(1); else row(c).auto_release_at = past(1); let asked = 0;
  hooks.stripe = async (p, m) => { if (m === "GET" && p === "/payment_intents/" + pi) asked++; return null; }; await hourly(); hooks.stripe = null;
  vuln(asked !== 1 || paidOut(c) !== net(plan, part ? 6000 : 10000), `P8 plan ${plan}, ${part ? "a part" : "an Order"} due on its date -> Stripe asked about the payment ${asked} time(s), paid out ${paidOut(c)} (must: 1, ${net(plan, part ? 6000 : 10000)})`);
});

for (const plan of [1, 2]) await guard("P8", async () => {
  const c = await order(plan), pi = c.stripe_payment_intent; row(c).auto_release_at = past(1); refuse(); await hourly(); hooks.stripe = null; const was = row(c).status; later(c); let asked = 0;
  hooks.stripe = async (p, m) => { if (m === "GET" && p === "/payment_intents/" + pi) asked++; return null; }; await hourly(); hooks.stripe = null;
  vuln(was !== "releasing" || asked !== 1 || paidOut(c) !== net(plan, 10000), `P8 plan ${plan}, a payout on its date that stopped (${was}), tried again -> Stripe asked about the payment ${asked} time(s), paid out ${paidOut(c)} (must: 1, ${net(plan, 10000)})`);
});

// ---------- R: money going back to the client ----------
const cancel = (c) => call(fx.cancel, req("POST", "x", { token: "tok_ed", body: { contract_id: c.id } }));
const partRefund = (pi) => { const ch = chargeOf(pi); STRIPE.refunds.push({ id: "re_1Dec23b" + String(++n).padStart(5, "0"), object: "refund", charge: ch.id, payment_intent: pi, amount: 4000, status: "succeeded", metadata: {}, created: 1 }); ch.amount_refunded = (ch.amount_refunded || 0) + 4000; };
const backTo = (c) => STRIPE.refunds.filter(r => r.payment_intent === c.stripe_payment_intent && r.status === "succeeded" && (r.metadata || {}).kind !== "fee_surplus").reduce((a, r) => a + r.amount, 0);
for (const plan of [1, 2]) for (const [what, on, want, code] of [["a chargeback", (c) => chargeback(c.stripe_payment_intent), "delivered/open", "chargeback_open"], ["a refund of everything", (c) => dashboardRefund(c.stripe_payment_intent), "refunded", "cannot_cancel"], ["a refund of 40.00", (c) => partRefund(c.stripe_payment_intent), "disputed", "cannot_cancel"]]) await guard("R1", async () => {
  const c = await order(plan); on(c); const r = await cancel(c); later(c); await hourly();
  vuln(r.status !== 409 || (r.json || {}).code !== code || state(c) !== "Order " + want || paidOut(c) || /Money step stopped/.test(row(c).money_error || ""), `R1 plan ${plan}, ${what} without a notice, then the freelancer cancels -> answered ${r.status} ${(r.json || {}).code || ""}, ${state(c)}${/Money step stopped/.test(row(c).money_error || "") ? ", STUCK" : ""} (must: 409 ${code}, Order ${want}, not stuck)`);
});
for (const plan of [1, 2]) for (const [who, go, ready] of [["the freelancer cancels", cancel, () => {}], ["you decide money back", (c) => decide(c, "refund"), disputed]]) for (const [what, on] of [["everything", (c) => dashboardRefund(c.stripe_payment_intent)], ["40.00", (c) => partRefund(c.stripe_payment_intent)]]) await guard("R2", async () => {
  const c = await order(plan); ready(c); hooks.stripe = async (p, m) => (p === "/refunds" && m === "POST" ? [400, { error: { type: "invalid_request_error", code: "balance_insufficient", message: "Insufficient funds" } }] : null);
  await go(c); hooks.stripe = null; const was = row(c).status, fee = chargeOf(c.stripe_payment_intent).amount - 10000; on(c); later(c); await hourly(); later(c); await hourly(); const back = backTo(c);
  vuln(was !== "resolving" || row(c).status !== "refunded" || row(c).refunded_cents !== 10000 || back < 10000 || back > 10000 + fee || /Money step stopped/.test(row(c).money_error || ""), `R2 plan ${plan}, ${who}, Stripe refuses the refund (Order ${was}), you refund ${what} in the dashboard without a notice -> ${state(c)}, back on the card ${back}, the Order counts ${row(c).refunded_cents}${/Money step stopped/.test(row(c).money_error || "") ? ", STUCK" : ""} (must: refunded, 10000, not stuck)`);
});
for (const plan of [1, 2]) await guard("R3", async () => {
  const c = await order(plan), pi = c.stripe_payment_intent; hooks.stripe = async (p, m) => (m === "GET" && p === "/payment_intents/" + pi ? [500, { error: { message: "x" } }] : null);
  const r = await cancel(c); hooks.stripe = null;
  vuln(r.status !== 200 || row(c).status !== "refunded" || paidOut(c) !== 0, `R3 plan ${plan}, the freelancer cancels while Stripe does not answer that question -> answered ${r.status}, ${state(c)} (must: 200, refunded: money going back never waits for it)`);
});

// ---------- P9: decided for Cuvori afterwards ----------
for (const plan of [1, 2]) await guard("P9", async () => {
  const s = STEPS["the client approves the Order"], c = await order(plan); refuse(); await s.go(c); hooks.stripe = null; const d = chargeback(c.stripe_payment_intent); later(c); await hourly(); const first = paidOut(c), cb = row(c).chargeback_status;
  d.status = "won"; for (let i = 0; i < 3; i++) { later(c); await hourly(); }
  vuln(first !== 0 || cb !== "open" || paidOut(c) !== net(plan, 10000) || row(c).status !== "completed", `P9 plan ${plan}, the client's approval waiting, a chargeback found by the next try (${cb}), then won -> paid ${first}, then ${paidOut(c)}, ${state(c)} (must: 0, open, ${net(plan, 10000)}, completed)`);
});

// ---------- P10: counted already, now appealed ----------
for (const plan of [1, 2]) for (const status of ["appeal_needs_response", "appeal_under_review"]) await guard("P10", async () => {
  const c = await order(plan), d = chargeback(c.stripe_payment_intent), tell = (type) => call(fx.webhook, req("POST", "x", signed({ id: "evt_1Dec23b" + String(++n).padStart(6, "0"), type, data: { object: { ...d } } })));
  await tell("charge.dispute.created"); d.status = "lost"; await tell("charge.dispute.closed"); d.status = status; STRIPE.disputeObjs[d.id] = d; row(c).chargeback_id = "dp_1AnotherOne"; row(c).chargeback_status = "won";   // (another one is the Order's since)
  const was = JSON.stringify(row(c)); await lib.unheardCounted({ ...row(c) });
  vuln(JSON.stringify(row(c)) !== was, `P10 plan ${plan}, a lost chargeback counted already, now "${status}" -> the Order ${JSON.stringify(row(c)) === was ? "as it was" : "CHANGED: " + String(row(c).money_error).slice(0, 120)} (must: as it was)`);
});

// ---------- Q: SETUP.md ----------
{
  const s = fs.readFileSync(root + "/SETUP.md", "utf8"), p5 = s.slice(s.indexOf("## Part 5"), s.indexOf("## Part 6"));
  const said = {
    "every try asks": /right before every payout to the freelancer, also when a payout that stopped is tried again/.test(p5),
    "Stripe not answering: the approval stays, the payout waits": /When Stripe does not answer that question, the client's approval or your decision stays recorded and the payout waits for the next hour/.test(p5),
    "what Stripe's docs don't say is not said as a fact": !/and does not list it as failed either/.test(p5) && /Stripe's docs do not say that its list of failed notices shows them/.test(p5),
  };
  vuln(Object.values(said).some(v => !v), `Q SETUP.md Part 5 -> ${Object.entries(said).map(([k, v]) => `${k}: ${v ? "said" : "NOT SAID"}`).join("; ")}`);
}

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
