// Check of 10 December 2026: Stripe's fee on a payment at today's prices, when Stripe bills its fees separately ("standalone":
// the payment's balance entry shows 0, the real fee is only in Stripe's Fees report). When the report had no row for the
// payment, the Order got a note after 4 days. When the report could not be read at all (Stripe refusing Cuvori's key access
// to its reports, a report written in a way Cuvori can't read), the hourly run failed every hour and said so only in the
// Netlify log: 5 days on, the client's card-fee surplus (1.95 of a 3.70 card fee) had not gone back, and the Order had no
// note. Now the Order gets the same one note after 4 days, saying why, and it goes once the fee is settled after all.
// R1 Stripe refuses Cuvori's key access to its reports, 5 days: one note, naming the payment and why; nothing refunded.
// R2 the report is written in a way Cuvori can't read (another column name), 5 days: one note, saying so.
// R3 within the 4 days the same failure leaves no note (the hourly run keeps trying).
// R4 Stripe answers again: the fee is settled, the surplus goes back, the note goes.
// R5 the note marked as handled while the failure goes on: not written again.
// R6 an Order at the new prices (no card fee for the client): no note, as before.
// R7 the report that simply has no row for the payment: one note, as before.
// R8 SETUP.md says it.
// Run: node tests/attack-check-dec10.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
import { DB, STRIPE, V56, hooks, req, call, mk, reset, fns, fund, F } from "./fn-harness.mjs";
const root = F.replace(/\/netlify\/functions\/$/, "");
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(x => (x && x.message) || String(x)).join(" "));
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${e && e.stack ? e.stack.split("\n").slice(0, 2).join(" ") : e}`); } finally { reset(); } };
const fx = await fns();
V56.on = true;
STRIPE.balance = 50_000_000_000;
const RealDate = Date; let skew = 0;
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length === 0) super(RealDate.now() + skew); else super(...a); } static now() { return RealDate.now() + skew; } };
const later = (min) => { skew += min * 60e3; };
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(() => { if (Number(ms) > 0) skew += Number(ms); fn(...args); }, 0);
const DAY = 1440, nowS = () => Math.floor(Date.now() / 1000);
const hourly = () => call(fx.autoRelease, req("POST", "x", {}));
const mk1 = (o = {}) => mk({ pricing_version: 1, commission_bps: 0, commission_cents: 0, auto_days: 7, ...o });
const mk2 = (o = {}) => mk({ pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14, ...o });
const row = (c) => DB.contracts.find(x => x.id === c.id) || c;
const chargeOf = (pi) => STRIPE.charges[STRIPE.intents[pi].latest_charge];
const back = (pi) => STRIPE.refunds.filter(r => r.payment_intent === pi && r.metadata && r.metadata.kind === "fee_surplus").reduce((a, r) => a + r.amount, 0);
const feeNotes = (c, pi) => String(row(c).money_error || "").split(" · Also: ").filter(n => n.startsWith(`card fee of payment ${pi} `));
// Stripe refuses Cuvori's key access to its reports (a restricted key without that permission)
const NO_ACCESS = (path) => (path.startsWith("/reporting/") ? [403, { error: { type: "invalid_request_error", message: "The provided key 'rk_live_…' does not have the required permissions for this endpoint" } }] : null);
// a payment at today's prices (or the new ones), paid with standalone fees: its balance entry shows 0
async function standalonePayment(make = mk1) {
  STRIPE.reports.runs.length = 0; STRIPE.reports.instant = true;
  const c = make({ amount_cents: 10000 });
  const f = await fund(fx, c, { standalone: true, fee: 175 });
  const pi = f.session.payment_intent;
  const line = DB.order_payments.find(p => p.provider_ref === pi && p.kind === "fund");
  return { c, pi, ch: chargeOf(pi), line };
}
const runs = async (n) => { let failed = 0; for (let i = 0; i < n; i++) { later(60); const r = await hourly(); failed += (r.json && r.json.failed) || 0; } return failed; };
const saysHelp = (n) => /ask for help/.test(n) && !/by hand|dashboard/i.test(n);

await guard("R1", async () => {
  const { c, pi, line } = await standalonePayment();
  hooks.stripe = NO_ACCESS;
  later(5 * DAY); STRIPE.reports.end = nowS() - 3600;
  const failed = await runs(3);
  const n = feeNotes(c, pi);
  vuln(n.length !== 1 || !/permission/.test(n[0]) || !saysHelp(n[0]) || back(pi) !== 0 || failed < 3,
    `R1 Stripe refuses Cuvori's key access to its reports, 5 days on (card fee ${line.fee_cents}, Stripe's fee 175) -> notes about it ${n.length}: ${JSON.stringify((n[0] || "none").slice(0, 200))}; sent back ${back(pi)}; hourly runs counting it as failed ${failed} of 3 (must: one note naming the payment and the missing permission, saying to ask for help; nothing sent back; still counted as failed)`);
});
await guard("R2", async () => {
  const { c, pi, ch } = await standalonePayment();
  later(5 * DAY); STRIPE.reports.end = nowS() - 3600;
  // a finished report for the payment's days, its first column named differently
  STRIPE.reports.runs.push({ id: "frr_dec10renamed", object: "reporting.report_run", report_type: "all_fees.incurred_at.itemized.2", status: "succeeded",
    parameters: { interval_start: ch.created - 10 * 86400, interval_end: STRIPE.reports.end }, result: { url: "https://files.stripe.com/v1/files/file_dec10renamed/contents" } });
  STRIPE.files.file_dec10renamed = `incurred_by_id,incurred_by_type,amount,tax,currency\n${ch.id},charge,1.75,0.00,eur\n`;
  await runs(3);
  const n = feeNotes(c, pi);
  vuln(n.length !== 1 || !/Fees report/.test(n[0]) || !saysHelp(n[0]) || back(pi) !== 0,
    `R2 Stripe's Fees report written in a way Cuvori can't read, 5 days on -> notes ${n.length}: ${JSON.stringify((n[0] || "none").slice(0, 200))}; sent back ${back(pi)} (must: one note saying the report could not be read, nothing sent back)`);
});
await guard("R3", async () => {
  const { c, pi } = await standalonePayment();
  hooks.stripe = NO_ACCESS;
  later(2 * DAY); STRIPE.reports.end = nowS() - 3600;
  await runs(3);
  vuln(feeNotes(c, pi).length !== 0, `R3 the same refusal 2 days after the payment -> notes ${feeNotes(c, pi).length} (must be 0: the hourly run keeps trying until the 4 days are over)`);
});
await guard("R4", async () => {
  const { c, pi } = await standalonePayment();
  hooks.stripe = NO_ACCESS;
  later(5 * DAY); STRIPE.reports.end = nowS() - 3600;
  await runs(1);
  const before = feeNotes(c, pi).length;
  hooks.stripe = null;
  later(DAY); STRIPE.reports.end = nowS() - 3600;
  await runs(3);
  vuln(before !== 1 || feeNotes(c, pi).length !== 0 || back(pi) !== 195,
    `R4 Stripe answers again after the note -> notes before ${before}, after ${feeNotes(c, pi).length}; sent back ${back(pi)} (must be 1, then 0, and 195 sent back: 370 card fee less Stripe's 175)`);
});
await guard("R5", async () => {
  const { c, pi } = await standalonePayment();
  hooks.stripe = NO_ACCESS;
  later(5 * DAY); STRIPE.reports.end = nowS() - 3600;
  await runs(1);
  const first = feeNotes(c, pi).length;
  row(c).money_error = null;                                              // the admin marks it as handled
  await runs(3);
  vuln(first !== 1 || feeNotes(c, pi).length !== 0, `R5 the note marked as handled while the refusal goes on -> first ${first}, after 3 more hourly runs ${feeNotes(c, pi).length} (must be 1, then 0: one note, once)`);
});
await guard("R6", async () => {
  const { c, pi, line } = await standalonePayment(mk2);
  hooks.stripe = NO_ACCESS;
  later(5 * DAY); STRIPE.reports.end = nowS() - 3600;
  await runs(3);
  vuln(feeNotes(c, pi).length !== 0 || back(pi) !== 0 || DB.order_payments.find(p => p.id === line.id).provider_fee_cents != null,
    `R6 an Order at the new prices, the same refusal, 5 days on -> notes ${feeNotes(c, pi).length}, sent back ${back(pi)} (must be 0 and 0: the client paid no card fee; only Cuvori's own record of Stripe's fee waits)`);
});
await guard("R7", async () => {
  const { c, pi, ch } = await standalonePayment();
  STRIPE.feeRows = STRIPE.feeRows.filter(r => r.incurred_by !== ch.id);  // the report never lists the payment's fee
  later(5 * DAY); STRIPE.reports.end = nowS() - 3600;
  await runs(3);
  const n = feeNotes(c, pi);
  vuln(n.length !== 1 || !/still not known after 4 days/.test(n[0]) || !saysHelp(n[0]), `R7 the report has no row for the payment, 5 days on -> notes ${n.length}: ${JSON.stringify((n[0] || "none").slice(0, 160))} (must: one note, as before)`);
});
{
  const setup = fs.readFileSync(root + "/SETUP.md", "utf8");
  const line = setup.split("\n").find(l => l.includes("Stripe's fee on a payment still not known after 4 days")) || "";
  vuln(!/could not be read/.test(line) || !/permission/.test(line), `R8 SETUP.md -> ${line ? JSON.stringify(line.slice(0, 160)) : "the line is gone"} (must also say what a note about a report that could not be read, or a missing permission, means)`);
}

console.log(out.join("\n"));
const badN = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${badN} vulnerable, ${out.filter(l => l.startsWith("safe")).length} safe`);
process.exitCode = badN ? 1 : 0;
