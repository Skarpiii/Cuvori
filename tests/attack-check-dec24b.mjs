// Second check of 24 December 2026 (update 90 on GitHub): the note "Cuvori could not find out whether this payment has a
// chargeback or a refund" is on an Order only while its payout really waits for that, and Orders whose question is refused
// never hold up the others.
// V1 a person's step waiting with that note, then the question answered with a chargeback: the note goes at once (update 90: it
//    stayed beside the chargeback it said it could not find, until the bank had decided).
// V2 the hourly run finds something (a chargeback, a lost one, a refund, the bank's inquiry) and one answer fails half-way: two
//    runs later the note is on no Order (update 90: 446 of 3,996 such cases, 334 of them on a closed Order, for good: the notes
//    are written at the end of the run, and the Order had closed in that same run).
// V3 55 older Orders whose question is refused every time and one good one: the good one is paid by the second run, an Order on its
//    date, a part, and a client's approval that had stopped, of an Order or a part (update 90: the 50 oldest were tried every hour, so never).
// V4 the refused ones are still tried, after the others, also the stopped approvals; once Stripe answers they are paid.
// V5 closed, disputed or no longer there by the end of the run: no note is written; and the note never comes back by itself.
// V6 only that note goes: a payout stopped for another reason (Stripe refused the transfer) keeps its own note once Stripe answers.
// W  SETUP.md says it as it is.
// Run: node tests/attack-check-dec24b.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, users, hooks, req, call, mk, fns, reset, fund, past, onlyDue } = H;
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const fx = await fns();
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
console.error = () => {};
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { reset(); V56.on = false; if (H.DBQ) H.DBQ.paging = false; } };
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

// ---------- V1 ----------
for (const plan of [1, 2]) for (const [name, part, pre, go] of [["the client approves the Order", false, null, (c) => approve(c)], ["the client approves a part", true, null, (c) => approve(c, true)], ["you decide for the freelancer", false, disputed, (c) => decide(c, "release")], ["you decide a 60/40 split", false, disputed, (c) => decide(c, "split", 60)]])
  for (const [what, on, seen] of [["a chargeback", (c) => chargeback(c.stripe_payment_intent, "needs_response"), (c) => row(c).chargeback_status === "open"], ["a lost chargeback", (c) => chargeback(c.stripe_payment_intent, "lost"), (c) => row(c).chargeback_status === "lost"], ["a refund of everything", (c) => refund(c.stripe_payment_intent), (c) => row(c).status === "refunded"]]) await guard("V1", async () => {
    const c = await order(plan, part); pre && pre(c); refuse(c.stripe_payment_intent, WAYS["no answer"]); await go(c); const had = OLD(c); hooks.stripe = null; on(c); later(c); await hourly();
    vuln(!had || OLD(c) || !seen(c) || paidOut(c) !== 0, `V1 plan ${plan}, ${name}, the question unanswered (${had ? "noted" : "NOT NOTED"}), then answered with ${what} -> ${state(c)}, the old note ${OLD(c) ? "STILL THERE" : "gone"}, paid ${paidOut(c)} (must: noted, handled, gone, 0)`);
  });
// ---------- V2 ----------
for (const plan of [1, 2]) for (const part of [false, true]) for (const [what, on] of [["a chargeback", (pi) => chargeback(pi, "needs_response")], ["a lost chargeback", (pi) => chargeback(pi, "lost")], ["a refund of everything", refund], ["the bank's inquiry", (pi) => chargeback(pi, "warning_needs_response")]]) await guard("V2", async () => {
  let tried = 0, paid = 0; const left = new Map();
  for (let i = 1; ; i++) {
    const c = await order(plan, part, true); on(c.stripe_payment_intent); let k = 0, at = "";
    hooks.db = (m, t) => { if (++k !== i) return null; at = `${m} ${t}`; return new Response("{}", { status: 503 }); }; hooks.stripe = async (p, m) => { if (++k !== i) return null; at = `Stripe ${m} ${p.replace(/_\w{6,}/g, "_…")}`; return [500, { error: { message: "x" } }]; };
    await hourly(); reset(); V56.on = plan === 2; if (k < i) break; tried++; for (let h = 0; h < 2; h++) { later(c); await hourly(); }
    if (OLD(c)) left.set(`${at} (${state(c)})`, 1); if (paidOut(c)) paid++;
  }
  vuln(tried < 40 || left.size || paid, `V2 plan ${plan}, ${part ? "a part" : "an Order"} due, ${what} nobody told Cuvori about, one answer failing: ${tried} tried, the note left two runs later in ${left.size} (${[...left.keys()].slice(0, 3).join("; ") || "-"}), paid in ${paid} (must: at least 40, 0, 0)`);
});
// ---------- V3, V4 ----------
const PART = (kind) => kind.startsWith("a part");
const many = async (plan, kind) => { H.DBQ.paging = true;     // (lists handed out page by page, as the real database does)
  // 55 older ones and a good one, all waiting for the same kind of payout
  const all = []; for (let i = 0; i < 56; i++) { const c = await order(plan, PART(kind), kind !== "a client's approval that stopped", i > 0); all.push(c); if (kind === "a part") parts(c)[0].auto_release_at = past(300 - i); else if (kind === "a part the client approved that stopped") Object.assign(parts(c)[0], { status: "approved", approved_at: past(300 - i), auto_release_at: null }); else if (kind === "an Order") row(c).auto_release_at = past(300 - i); else Object.assign(row(c), { status: "releasing", resolution: "release", split_editor_cents: 10000, refund_cents: 0, resolved_by: users.cl.id, resolved_at: past(300 - i), auto_release_at: null }); }
  return [all.slice(0, 55), all[55]];
};
for (const plan of [1, 2]) for (const kind of ["an Order", "a part", "a client's approval that stopped", "a part the client approved that stopped"]) await guard("V3", async () => {
  const [old, good] = await many(plan, kind), pis = new Set(old.map(c => c.stripe_payment_intent)), gets = net(plan, PART(kind) ? 6000 : 10000), askedLast = [];
  hooks.stripe = async (p, m) => { const pi = p.split("/").pop(); if (m === "GET" && p.startsWith("/payment_intents/")) askedLast.push(pi); return m === "GET" && pis.has(pi) ? noPermission() : null; };
  await hourly(); askedLast.length = 0; await hourly(); const run2 = paidOut(good), asked2 = new Set(askedLast.filter(x => pis.has(x))).size, noted = old.filter(OLD).length; hooks.stripe = null; const oldPaid0 = old.filter(c => paidOut(c)).length;
  for (let h = 0; h < 4; h++) await hourly(); const oldPaid = old.filter(c => paidOut(c) === gets).length, notes = old.filter(OLD).length;
  vuln(run2 !== gets || oldPaid0 || noted < 50, `V3 plan ${plan}, 55 older ones refused every time and one good one (${kind}) -> after two runs the good one paid ${run2}, the refused ones paid ${oldPaid0}, noted ${noted} of 55 (must: ${gets}, 0, at least 50)`);
  vuln(asked2 < 40 || oldPaid !== 55 || notes, `V4 the refused ones (${kind}, plan ${plan}) are still tried: ${asked2} asked about in the second run; once Stripe answers ${oldPaid} of 55 are paid, ${notes} still have the note (must: at least 40, 55, 0)`);
});
for (const plan of [1, 2]) await guard("V4", async () => {      // Orders on their date refused, and one client's approval that had stopped: the approval first
  const [old, good] = await many(plan, "an Order"); Object.assign(row(good), { status: "releasing", resolution: "release", split_editor_cents: 10000, refund_cents: 0, resolved_by: users.cl.id, resolved_at: past(2), auto_release_at: null }); const pis = new Set(old.map(c => c.stripe_payment_intent)), asked = [];
  hooks.stripe = async (p, m) => { const pi = p.split("/").pop(); if (m === "GET" && p.startsWith("/payment_intents/")) asked.push(pi); return m === "GET" && pis.has(pi) ? noPermission() : null; };
  Object.assign(row(good), { resolved_at: past(-1) }); await hourly(); const early = paidOut(good); Object.assign(row(good), { resolved_at: past(2) }); asked.length = 0; await hourly(); const before = asked.indexOf(good.stripe_payment_intent), refusedBefore = asked.slice(0, before).filter(x => pis.has(x)).length;
  vuln(early || paidOut(good) !== net(plan, 10000) || before < 0 || refusedBefore > 7, `V4 plan ${plan}, 55 Orders on their date refused, one client's approval that had stopped -> ${refusedBefore} refused ones tried before it, paid ${paidOut(good)} (must: at most the 5 without a note yet and every fifth place, 7, ${net(plan, 10000)})`);
});
// ---------- V5 ----------
for (const plan of [1, 2]) for (const [what, change, back] of [["closed as refunded", (c) => Object.assign(row(c), { status: "refunded" })], ["in a dispute", (c) => Object.assign(row(c), { status: "disputed" })], ["with an open chargeback", (c) => Object.assign(row(c), { chargeback_id: "dp_1Dec24bOpen", chargeback_status: "open" })], ["asked about by the bank", (c) => { const d = chargeback(c.stripe_payment_intent, "warning_needs_response"); row(c).money_error = `the client's bank asked about payment ${c.stripe_payment_intent} (inquiry ${d.id}): answer it in Stripe's dashboard`; }], ["no longer there", (c) => { DB.contracts.splice(DB.contracts.indexOf(row(c)), 1); }]]) await guard("V5", async () => {
  const c = await order(plan, false, true), pi = c.stripe_payment_intent; hooks.stripe = async (p, m) => { if (m === "GET" && p === "/payment_intents/" + pi) { change(c); return [500, { error: { message: "x" } }]; } return null; };
  const j = await hourly(); const t = row(c) ? note(c) : "";
  vuln(!j.failed || SAYS.test(t), `V5 plan ${plan}, the question unanswered, the Order ${what} by the end of the run -> ${SAYS.test(t) ? "THE NOTE WRITTEN" : "no note"} (must: no note)`);
});

// ---------- V6 ----------
for (const plan of [1, 2]) for (const [what, on, open] of [["a chargeback found", (c) => chargeback(c.stripe_payment_intent, "needs_response"), true], ["nothing found, the transfer refused again", () => {}, false]]) await guard("V6", async () => {
  const c = await order(plan, false), no = async (p, m) => m === "POST" && p === "/transfers" ? [400, { error: { type: "invalid_request_error", code: "balance_insufficient", message: "You have insufficient available funds in your Stripe account." } }] : null;
  hooks.stripe = no; await approve(c); const other = note(c); on(c); later(c); let gone = 0; hooks.db = (m, t, q, b) => { const x = m === "PATCH" && t === "contracts" && b && (typeof b === "string" ? JSON.parse(b) : b).money_error; if (typeof x === "string" && !x.includes(other)) gone++; return null; };
  await hourly(); const t = note(c);
  vuln(!other.startsWith("Money step stopped (") || SAYS.test(other) || !t.includes(other) || gone || (row(c).chargeback_status === "open") !== open || paidOut(c), `V6 plan ${plan}, an approval stopped because Stripe refused the transfer, then the question answered: ${what} -> its note ${t.includes(other) && other ? "stays" : "GONE"}, written without it ${gone} times, ${state(c)}, paid ${paidOut(c)} (must: stays, 0, ${open ? "open" : "none"}, 0)`);
});

// ---------- W ----------
{
  const s = fs.readFileSync(root + "/SETUP.md", "utf8");
  const said = {
    "the note goes once answered, whatever the answer": /The note goes once Stripe answers, whatever the answer is/.test(s),
    "refused Orders do not keep the others waiting": /none of them keeps another from being tried/.test(s),
  };
  vuln(Object.values(said).some(v => !v), `W SETUP.md -> ${Object.entries(said).map(([k, v]) => `${k}: ${v ? "said" : "NOT SAID"}`).join("; ")}`);
}

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
