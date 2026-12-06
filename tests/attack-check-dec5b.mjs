// Second check of 5 December 2026: two places at today's prices where the books could say something other than what happened.
// 1. Carrying out a cancel or a decision, an earlier try may have counted the refund on the Order and then lost its ledger line
//    (the database did not answer). The next try writes only the line when the Order's refund total is already ahead of the
//    lines by that refund (settleLocked). That check left out refunds that failed at Stripe, which every other count of the
//    lines takes off (failedBackOf): a refund of 60.00 whose earlier 25.00 had failed was counted as 35.00, so the check never
//    matched, the step shrank the decision to the 25.00 still held and wrote a line of 25.00 (the history said "refunded
//    25.00"; once the admin gave the 25.00 back by hand, the Order showed 25.00 held that was not there); and after a refund
//    in the Stripe dashboard that had failed, a decision's refund of 60.00 lost its line for good (the decision said 0.00
//    refunded). The new prices were right (one line per refund, saved again at once).
// 2. A refund made in the Stripe dashboard after Cuvori's own refund of the same payment (a 'split', say): the part of it that
//    had already been paid to the freelancer was worked out from the whole payment, so the card fee Cuvori had kept was
//    counted as money that went out twice (the Order's note and line said 54.19 where 50.00 went out twice), and refunding
//    that card fee alone after a full refund said "money went out twice" for it. The new prices' copy takes Cuvori's own
//    refunds off first (room); today's copy now does the same.
// S0 the comments say so, and no comment sends the reader to stripe-webhook.mjs for today's copy (it is in cuvori.mjs).
// B1 a refund decision of 60.00, its earlier 25.00 failed at Stripe; the line can't be saved once: 60.00 on its line, the
//    decision and its history; then the admin's 25.00 by hand: 60.00 counted back to the client, nothing held.
// B2 a refund made in the dashboard that failed, then Cuvori's 'split' (40.00 / 60.00); the line can't be saved once (both
//    price plans).
// B3 no refund failed; the line can't be saved once: 60.00, as before.
// B4 the same on an Order with a line it never counted (a refund in the dashboard already paid out): left out, as in every
//    other count of the lines (countOwnRefunds, outsideRefundsFirst, failedRefundIn).
// A1 a 'split' 50/50, then the rest of the payment refunded in the dashboard: 50.00 went out twice (both price plans).
// A2 'release' (all to the freelancer), then the payment refunded in the dashboard: 100.00 went out twice, as before.
// A3 'refund' (all to the client), then the card fee Cuvori kept refunded in the dashboard: nothing went out twice.
// Run: node tests/attack-check-dec5b.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, hooks, req, call, mk, fns, fund, signed, reset } = H;
V56.on = true;
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const lib = await import(H.F + "../lib/cuvori.mjs");
const fx = await fns();
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(String).join(" "));
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { reset(); } };
const P2 = { pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14 };
const older = (s) => Math.floor(Date.now() / 1000) - s;
const timeout = () => new Response(JSON.stringify({ message: "canceling statement due to statement timeout" }), { status: 500, headers: { "content-type": "application/json" } });
const chargeOf = (pi) => STRIPE.charges[STRIPE.intents[pi].latest_charge];
const row = (c) => DB.contracts.find(x => x.id === c.id);
const lines = (c, kinds) => DB.order_payments.filter(p => p.order_id === c.id && kinds.includes(p.kind)).map(p => `${p.kind} ${p.amount_cents}`).sort();
const told = (c) => DB.order_events.filter(e => e.order_id === c.id && e.event === "resolved").map(e => e.data && e.data.refund_cents);
const heldOf = (u) => (u.funded_cents || 0) - (u.released_cents || 0) - (u.refunded_cents || 0);
// a refund made in the Stripe dashboard, and its notice
const dashboard = (pi, cents, id = "re_dash" + Math.random().toString(36).slice(2, 10)) => {
  const ch = chargeOf(pi); const r = { id, object: "refund", amount: cents, metadata: {}, payment_intent: pi, charge: ch.id, status: "succeeded", created: older(60), currency: "eur" };
  STRIPE.refunds.push(r); ch.amount_refunded += cents; return r;
};
const notice = (pi) => { const ch = chargeOf(pi); return call(fx.webhook, req("POST", "x", signed({ type: "charge.refunded", data: { object: { id: ch.id, object: "charge", amount: ch.amount, amount_refunded: ch.amount_refunded, refunded: ch.amount_refunded >= ch.amount, currency: "eur", payment_intent: pi } } }))); };
// the amount the Order's note says had already been paid out (went out twice), or null
const twiceSaid = (u) => { const m = /(\d+\.\d\d) (?:of it )?had already been paid (?:out|to the freelancer)/.exec(String(u.money_error || "")); return m ? m[1] : null; };

// ---------- S0: the comments ----------
{
  const src = fs.readFileSync(root + "/netlify/lib/cuvori.mjs", "utf8");
  const flat = (s) => s.replace(/\n\s*\/\/\s*/g, " ");                 // a comment's lines read as one
  const a = src.indexOf("  // a move is counted when its ledger line exists"), seg = a >= 0 ? flat(src.slice(a, src.indexOf("let doneT", a))) : "";
  const failedSaid = /fail/i.test(seg) && /second check of 5 December 2026/.test(seg);
  const m = src.indexOf("export async function mirrorOutsideRefund(c, o)"), mseg = m >= 0 ? flat(src.slice(m, src.indexOf("const DASH_NOTES", m))) : "";
  const ownSaid = /Cuvori's own/i.test(mseg) && /second check of 5 December 2026/.test(mseg);
  const stale = ["keep their own copy (stripe-webhook.mjs)", "copies do first (stripe-webhook.mjs,"].filter(s => src.includes(s));
  vuln(!seg || !failedSaid || !mseg || !ownSaid || stale.length > 0,
    `S0 the comments -> the settlement's "counted already" check ${seg ? "found" : "NOT FOUND"}, says refunds that failed come off (and names this check): ${failedSaid ? "yes" : "NO"}; mirrorOutsideRefund ${mseg ? "found" : "NOT FOUND"}, says Cuvori's own refunds of the payment come off first: ${ownSaid ? "yes" : "NO"}; comments sending the reader to stripe-webhook.mjs for today's copy: ${stale.length} (must: yes, yes, 0)`);
}

// ---------- B1: a refund decision of 60.00 whose earlier 25.00 failed; the line can't be saved once ----------
await guard("B1", async () => {
  const got = [];
  for (const lineFails of [false, true]) {
    const c = mk({ amount_cents: 10000 }); await fund(fx, c);
    Object.assign(c, { status: "resolving", resolution: "refund", resolved_at: new Date().toISOString(), refund_cents: 6000, split_editor_cents: 4000 });
    const pi = c.stripe_payment_intent, fid = "re_failedB1" + c.id.slice(0, 6);
    STRIPE.refunds.push({ id: fid, object: "refund", created: older(3600), amount: 2500, contract: c.id, metadata: { contract_id: c.id, reason: "" }, payment_intent: pi, status: "failed", failure_reason: "expired_or_canceled_card", currency: "eur" });
    const key = await lib.moneyKey(`refund:${c.id}:${pi}:0`);
    STRIPE.idem.set(key, { body: `payment_intent=${pi}&amount=2500&metadata%5Bcontract_id%5D=${c.id}`, status: 200, data: { id: fid, object: "refund", amount: 2500, status: "pending" } });
    let n = 0;                                                           // first try: the count fails (as in N1, check of 4 December)
    hooks.db = async (method, table, search, body) => (!n && method === "PATCH" && table === "contracts" && String(body).includes("stripe_refund_id")) ? (n++, timeout()) : null;
    try { await lib.settle(c, null, "resolved_refund"); } catch {}
    let m = 0;                                                           // second try: the count lands, the line can't be saved once
    hooks.db = lineFails ? async (method, table, search, body) => (!m && method === "POST" && table === "order_payments" && /"kind":"refund"/.test(String(body))) ? (m++, timeout()) : null : null;
    try { await lib.settle(row(c), null, "resolved_refund"); } catch {}
    hooks.db = null;
    if (row(c).status === "resolving") await lib.settle(row(c), null, "resolved_refund");
    const u = row(c);
    const before = { status: u.status, refunded: u.refunded_cents, decided: u.refund_cents, lines: lines(c, ["refund", "refund_failed"]).join(", "), told: JSON.stringify(told(c)) };
    dashboard(pi, 2500); const w = await notice(pi);                    // the admin gives the 25.00 back by hand, as the note says
    const v = row(c);
    got.push({ lineFails, failedOnce: n === 1 && (!lineFails || m === 1), ...before, w: w.status, after: v.refunded_cents, held: heldOf(v) });
  }
  vuln(got.some(g => !g.failedOnce || g.status !== "completed" || g.refunded !== 3500 || g.decided !== 6000 || g.lines !== "refund 6000, refund_failed 2500" || g.told !== "[6000]" || g.w !== 200 || g.after !== 6000 || g.held !== 0),
    `B1 a refund decision of 60.00, its earlier 25.00 failed at Stripe -> ${got.map(g => `${g.lineFails ? "its line not saved once" : "control"}: Order ${g.status}, counted ${g.refunded}, decision's refund ${g.decided}, lines [${g.lines}], history ${g.told}; the admin's 25.00 by hand -> ${g.w}: counted ${g.after}, held ${g.held}`).join("; ")} (must: both the same: counted 3500, decision 6000, lines refund 6000 and refund_failed 2500, history 6000; then 6000 counted and nothing held)`);
});

// ---------- B2: a dashboard refund that failed, then Cuvori's 'split'; the line can't be saved once ----------
for (const [plan, o] of [["today's prices", {}], ["the new prices", P2]]) await guard(`B2 ${plan}`, async () => {
  const c = mk({ amount_cents: 10000, ...o }); const f = await fund(fx, c); const pi = f.session.payment_intent;
  const d = dashboard(pi, 1000); const w = await notice(pi);
  d.status = "failed"; d.failure_reason = "expired_or_canceled_card"; chargeOf(pi).amount_refunded -= 1000;   // like Stripe: the money is back
  const fr = await lib.recordFailedRefund({ ...d });
  let m = 0;
  hooks.db = async (method, table, search, body) => (!m && method === "POST" && table === "order_payments" && /"kind":"refund"/.test(String(body))) ? (m++, timeout()) : null;
  const r1 = await call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: c.id, decision: "split", editor_percent: 40 } }));
  hooks.db = null;
  if (row(c).status === "resolving") await lib.settle(row(c), null, "resolved_split");
  const u = row(c);
  const card = STRIPE.refunds.filter(x => x.payment_intent === pi && x.status !== "failed" && x.metadata && x.metadata.contract_id && !x.metadata.kind).reduce((a, x) => a + x.amount, 0);
  const ls = lines(c, ["refund", "refund_failed", "release"]).join(", ");
  vuln(w.status !== 200 || fr !== "recorded" || m !== 1 || u.status !== "completed" || card !== 6000 || u.refunded_cents !== 6000 || u.released_cents !== 4000 || u.refund_cents !== 6000 || ls !== "refund 1000, refund 6000, refund_failed 1000, release 4000" || JSON.stringify(told(c)) !== "[6000]",
    `B2 ${plan}: a dashboard refund of 10.00 that failed, then 'split' 40.00 / 60.00, the refund's line not saved once -> decision ${r1.status}, then Order ${u.status}: to the client's card ${card}, counted refunded ${u.refunded_cents}, paid out ${u.released_cents}, decision's refund ${u.refund_cents}, lines [${ls}], history ${JSON.stringify(told(c))} (must: 6000 to the card, counted and on its line, the decision and history 6000)`);
});

// ---------- B3: no refund failed; the line can't be saved once ----------
await guard("B3", async () => {
  const c = mk({ amount_cents: 10000 }); await fund(fx, c);
  Object.assign(c, { status: "resolving", resolution: "refund", resolved_at: new Date().toISOString(), refund_cents: 6000, split_editor_cents: 4000 });
  let m = 0;
  hooks.db = async (method, table, search, body) => (!m && method === "POST" && table === "order_payments" && /"kind":"refund"/.test(String(body))) ? (m++, timeout()) : null;
  try { await lib.settle(c, null, "resolved_refund"); } catch {}
  hooks.db = null;
  if (row(c).status === "resolving") await lib.settle(row(c), null, "resolved_refund");
  const u = row(c), pi = c.stripe_payment_intent;
  const card = STRIPE.refunds.filter(x => x.payment_intent === pi && x.status !== "failed" && x.metadata && x.metadata.contract_id && !x.metadata.kind).reduce((a, x) => a + x.amount, 0);
  const ls = lines(c, ["refund", "refund_failed"]).join(", ");
  vuln(m !== 1 || u.status !== "completed" || card !== 6000 || u.refunded_cents !== 6000 || u.refund_cents !== 6000 || ls !== "refund 6000" || JSON.stringify(told(c)) !== "[6000]",
    `B3 a refund decision of 60.00, no refund failed, its line not saved once -> Order ${u.status}: to the card ${card}, counted ${u.refunded_cents}, decision's refund ${u.refund_cents}, lines [${ls}], history ${JSON.stringify(told(c))} (must: 6000 everywhere, one line)`);
});

// ---------- B4: a line the Order never counted (a dashboard refund already paid out) left out, as in every other count ----------
await guard("B4", async () => {
  const c = mk({ amount_cents: 10000 }); await fund(fx, c);
  Object.assign(c, { status: "resolving", resolution: "refund", resolved_at: new Date().toISOString(), refund_cents: 6000, split_editor_cents: 4000 });
  DB.order_payments.push({ id: H.uuid(), order_id: c.id, provider: "stripe", status: "succeeded", kind: "refund", amount_cents: 1000, provider_ref: "re_paidOutB4" + c.id.slice(0, 6), note: "dashboard_refund_paid_out", created_at: new Date().toISOString() });
  let m = 0;
  hooks.db = async (method, table, search, body) => (!m && method === "POST" && table === "order_payments" && /"kind":"refund"/.test(String(body))) ? (m++, timeout()) : null;
  try { await lib.settle(c, null, "resolved_refund"); } catch {}
  hooks.db = null;
  if (row(c).status === "resolving") await lib.settle(row(c), null, "resolved_refund");
  const u = row(c), ls = DB.order_payments.filter(p => p.order_id === c.id && p.kind === "refund" && p.note !== "dashboard_refund_paid_out").map(p => p.amount_cents).join(", ");
  vuln(m !== 1 || u.status !== "completed" || u.refunded_cents !== 6000 || u.refund_cents !== 6000 || ls !== "6000" || JSON.stringify(told(c)) !== "[6000]",
    `B4 a refund decision of 60.00, its line not saved once, on an Order with a line of 10.00 it never counted ("dashboard_refund_paid_out") -> Order ${u.status}, counted ${u.refunded_cents}, decision's refund ${u.refund_cents}, its refund lines [${ls}], history ${JSON.stringify(told(c))} (must: 6000 everywhere: a line the Order never counted is left out, as in every other count of the lines)`);
});

// ---------- A1 to A3: a refund made in the dashboard after Cuvori's own decision ----------
const afterDecision = async (o, decision, body, rest) => {
  const c = mk({ amount_cents: 10000, ...o }); const f = await fund(fx, c); const pi = f.session.payment_intent, ch = chargeOf(pi);
  c.status = "disputed";
  const d = await call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: c.id, decision, ...body } }));
  const left = ch.amount - ch.amount_refunded;
  dashboard(pi, rest == null ? left : rest);
  const w = await notice(pi);
  return { c, d, w, left, u: row(c), paidOutLine: DB.order_payments.filter(p => p.order_id === c.id && p.kind === "refund" && /^dashboard_refund/.test(String(p.note || ""))).map(p => `${p.amount_cents} ${p.note}`).join(" | ") };
};
for (const [plan, o] of [["today's prices", {}], ["the new prices", P2]]) await guard(`A1 ${plan}`, async () => {
  const r = await afterDecision(o, "split", { editor_percent: 50 });
  vuln(r.d.status !== 200 || r.w.status !== 200 || twiceSaid(r.u) !== "50.00",
    `A1 ${plan}: 'split' 50/50, then the rest of the payment, ${(r.left / 100).toFixed(2)}, refunded in the dashboard -> decision ${r.d.status}, notice ${r.w.status}; the note says ${twiceSaid(r.u) ?? "nothing"} went out twice; lines [${r.paidOutLine}] (must: 50.00, the freelancer's half: the rest is the card fee, never paid out)`);
});
await guard("A2", async () => {
  const r = await afterDecision({}, "release", {});
  vuln(r.d.status !== 200 || r.w.status !== 200 || twiceSaid(r.u) !== "100.00" || r.paidOutLine !== "10000 dashboard_refund_paid_out",
    `A2 'release' (all to the freelancer), then the payment, ${(r.left / 100).toFixed(2)}, refunded in the dashboard -> decision ${r.d.status}, notice ${r.w.status}; the note says ${twiceSaid(r.u) ?? "nothing"} went out twice; lines [${r.paidOutLine}] (must: 100.00, one line of 10000)`);
});
await guard("A3", async () => {
  const r = await afterDecision({}, "refund", {});
  vuln(r.d.status !== 200 || r.w.status !== 200 || !(r.left > 0) || twiceSaid(r.u) !== null || r.paidOutLine !== "" || r.u.refunded_cents !== 10000 || r.u.status !== "refunded",
    `A3 'refund' (all to the client), then the card fee Cuvori kept, ${(r.left / 100).toFixed(2)}, refunded in the dashboard -> decision ${r.d.status}, notice ${r.w.status}; the note says ${twiceSaid(r.u) ?? "nothing"} went out twice; dashboard lines [${r.paidOutLine}]; Order ${r.u.status}, counted ${r.u.refunded_cents} (must: nothing said or written: no Order money was in it; the Order stays refunded with 10000)`);
});

console.log(out.join("\n"));
const badN = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${badN} vulnerable, ${out.filter(l => l.startsWith("safe")).length} safe`);
process.exitCode = badN ? 1 : 0;
