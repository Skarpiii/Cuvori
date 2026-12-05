// Check of 5 December 2026: card holds after a Stripe server error. Update 64 (check of 4 December 2026) kept the retry key of
// every money request for 24 hours after a Stripe 500, as Stripe's guide says for a request that may have gone through. Charging
// a client's card hold (capture) and letting it go (cancel) got the same wait, but Stripe charges a hold only while it waits to
// be charged and lets it go only once (its API reference: capture works on a PaymentIntent in requires_capture; cancel answers
// an error for one already cancelled or not cancellable), and Cuvori asks Stripe what the hold is before either. So a fresh try
// can never charge or let go a hold twice, and the wait only cost a day: the client's payment was not recorded (their own check
// of it said "Something went wrong"), and a cancel or Cuvori's decision failed while the client's money stayed held on their card.
// H0 the comments of the retry keys say that a card hold gets a fresh try at once after a server error.
// H1 charging the hold got a 500 and nothing was charged: the next try charges it and records it (both price plans).
// H2 the charge went through but Stripe's answer was a 500: charged once, recorded once.
// H3 letting a waiting hold go got a 500 during Cuvori's decision: decided again right away, the hold goes (both price plans).
// H4 the hold went but Stripe's answer was a 500: decided again, the decision goes through and the hold went once.
// H5 the same during the freelancer's cancel: cancelled again right away, the hold goes.
// (A payout, a refund or a pull-back still waits for its key after a 500: tests/attack-check-dec4.mjs, K1 and K2.)
// Run: node tests/attack-check-dec5.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, hooks, req, call, mk, fns, pay, signed, stripeHandle, reset } = H;
V56.on = true;
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const fx = await fns();
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(String).join(" "));
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { hooks.db = null; hooks.stripe = null; hooks.rpc = null; reset(); } };
const P2 = (o = {}) => ({ pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14, ...o });
const err500 = [500, { error: { message: "An error occurred with our connection to Stripe.", type: "api_error" } }];
const checkout = (c) => call(fx.checkout, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
const webhook = (s) => call(fx.webhook, req("POST", "x", signed({ type: "checkout.session.completed", data: { object: s } })));
const confirm = (c) => call(fx.confirm, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
const posts = (pi, re) => STRIPE.versions.filter(v => v.method === "POST" && v.path.includes(pi) && re.test(v.path)).length;
const fundLines = (c) => DB.order_payments.filter(r => r.order_id === c.id && r.kind === "fund").length;
const st = (s) => STRIPE.intents[s.payment_intent].status;
const ans = (r) => `${r.status}${r.json && (r.json.code || r.json.result || r.json.status) ? " " + (r.json.code || r.json.result || r.json.status) : ""}`;
const plans = [["today's prices", {}], ["the new prices", P2()]];

// ---------- H0: the comments of the retry keys ----------
{
  const src = fs.readFileSync(root + "/netlify/lib/cuvori.mjs", "utf8").split("\n");
  const a = src.findIndex(l => l.startsWith("// ---- idempotency keys that survive retries")), b0 = src.findIndex(l => l.startsWith("export async function moneyPost"));
  let b = b0; while (b > 0 && b < src.length && !/^}/.test(src[b])) b++;
  const text = a >= 0 && b0 > a ? src.slice(a, b + 1).join("\n") : "";
  const once = /lets? it go only once/i.test(text) && /never charge it or let it go twice/i.test(text);
  vuln(!text || !/card hold/i.test(text) || !once,
    `H0 the comments of the retry keys -> ${text ? "found" : "NOT FOUND"}; name the card hold: ${/card hold/i.test(text) ? "yes" : "NO"}; say a hold is charged or let go only once, so a fresh try never does it twice: ${once ? "yes" : "NO"} (must: so it never waits a day)`);
}

// ---------- H1: charging the hold got a 500, nothing was charged ----------
for (const [plan, o] of plans) await guard(`H1 ${plan}`, async () => {
  const c = mk({ amount_cents: 10000, ...o }); const r0 = await checkout(c); if (r0.status !== 200) throw new Error("no page: " + JSON.stringify(r0.json));
  const s = pay(c.stripe_checkout_id);
  hooks.stripe = async (path, method) => (method === "POST" && /\/capture$/.test(path) ? err500 : null);
  const w1 = await webhook(s); hooks.stripe = null;
  const mid = { payment: st(s), order: c.status };
  const k = await confirm(c);                         // the client's own page checks the payment a moment later
  const w2 = await webhook(s);                        // Stripe sends its notice again
  vuln(mid.payment !== "requires_capture" || mid.order !== "accepted" || k.status !== 200 || st(s) !== "succeeded" || c.status !== "funded" || c.funded_cents !== 10000 || fundLines(c) !== 1 || w2.status !== 200 || posts(s.payment_intent, /\/capture$/) !== 2,
    `H1 ${plan}: charging the card hold got a 500 -> first try ${w1.status} (${mid.payment}, Order ${mid.order}); the client's check a moment later ${ans(k)}; Stripe's notice again ${w2.status}: payment ${st(s)}, Order ${c.status} with ${c.funded_cents}, payment lines ${fundLines(c)}, charge requests ${posts(s.payment_intent, /\/capture$/)} (must: charged and recorded on the next try, once)`);
});

// ---------- H2: the charge went through, the answer was a 500 ----------
await guard("H2", async () => {
  const c = mk({ amount_cents: 10000 }); await checkout(c); const s = pay(c.stripe_checkout_id);
  const before = STRIPE.balance;
  hooks.stripe = async (path, method, p, hd) => { if (method === "POST" && /\/capture$/.test(path)) { hooks.stripe = null; stripeHandle(path, method, p, hd); return err500; } return null; };
  const w1 = await webhook(s); const k = await confirm(c); const w2 = await webhook(s);
  const ch = STRIPE.charges[STRIPE.intents[s.payment_intent].latest_charge];
  vuln(st(s) !== "succeeded" || c.status !== "funded" || c.funded_cents !== 10000 || fundLines(c) !== 1 || !ch.captured || DB.order_events.filter(e => e.order_id === c.id && e.event === "funded").length !== 1,
    `H2 the charge went through, its answer a 500 -> first try ${w1.status}, the client's check ${ans(k)}, notice again ${w2.status}: payment ${st(s)}, Order ${c.status} with ${c.funded_cents}, payment lines ${fundLines(c)}, "funded" history lines ${DB.order_events.filter(e => e.order_id === c.id && e.event === "funded").length}, Cuvori's balance +${STRIPE.balance - before} (must: charged once, recorded once)`);
});

// an Order paid 100.00 whose price went up to 150.00, the client's 50.00 page paid as a hold that waits
const raisedWithHold = async (o) => {
  const c = mk({ amount_cents: 10000, ...o }); await checkout(c); const s0 = pay(c.stripe_checkout_id); await webhook(s0);
  if (c.status !== "funded") throw new Error("funding failed");
  Object.assign(c, { amount_cents: 15000, price: 150, status: "delivered" });
  const r = await checkout(c); if (r.status !== 200) throw new Error("no page for the increase: " + JSON.stringify(r.json));
  const s = pay(c.stripe_checkout_id);
  if (st(s) !== "requires_capture") throw new Error("the increase is not a hold: " + st(s));
  return { c, s };
};
const refundedOut = (c) => STRIPE.refunds.filter(r => r.contract === c.id && !(r.metadata && r.metadata.kind)).reduce((a, r) => a + r.amount, 0);

// ---------- H3: letting the hold go got a 500 during Cuvori's decision ----------
for (const [plan, o] of plans) await guard(`H3 ${plan}`, async () => {
  const { c, s } = await raisedWithHold(o); c.status = "disputed";
  const decide = () => call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: c.id, decision: "refund" } }));
  hooks.stripe = async (path, method) => (method === "POST" && /\/cancel$/.test(path) ? err500 : null);
  const r1 = await decide(); hooks.stripe = null;
  const mid = { hold: st(s), order: c.status };
  const r2 = await decide();
  vuln(r2.status !== 200 || st(s) !== "canceled" || c.status !== "refunded" || refundedOut(c) !== 10000 || STRIPE.charges[STRIPE.intents[s.payment_intent].latest_charge].captured,
    `H3 ${plan}: letting a waiting 50.00 hold go got a 500 during Cuvori's decision -> first try ${ans(r1)} (hold ${mid.hold}, Order ${mid.order}); decided again right away ${ans(r2)}: hold ${st(s)}, Order ${c.status}, refunded to the card ${refundedOut(c)} (must: the hold goes, never charged, and the 100.00 held goes back)`);
});

// ---------- H4: the hold went, the answer was a 500 ----------
await guard("H4", async () => {
  const { c, s } = await raisedWithHold({}); c.status = "disputed";
  const decide = () => call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: c.id, decision: "refund" } }));
  hooks.stripe = async (path, method, p, hd) => { if (method === "POST" && /\/cancel$/.test(path)) { hooks.stripe = null; stripeHandle(path, method, p, hd); return err500; } return null; };
  const r1 = await decide(); const r2 = c.status === "refunded" ? r1 : await decide();
  vuln(st(s) !== "canceled" || c.status !== "refunded" || refundedOut(c) !== 10000 || posts(s.payment_intent, /\/cancel$/) > 2,
    `H4 the hold went, its answer a 500 -> first try ${ans(r1)}, then ${ans(r2)}: hold ${st(s)}, Order ${c.status}, refunded to the card ${refundedOut(c)}, release requests ${posts(s.payment_intent, /\/cancel$/)} (must: the decision goes through, the hold went once)`);
});

// ---------- H5: the same during the freelancer's cancel ----------
await guard("H5", async () => {
  const { c, s } = await raisedWithHold({});
  const cancel = () => call(fx.cancel, req("POST", "x", { token: "tok_ed", body: { contract_id: c.id } }));
  hooks.stripe = async (path, method) => (method === "POST" && /\/cancel$/.test(path) ? err500 : null);
  const r1 = await cancel(); hooks.stripe = null;
  const mid = { hold: st(s), order: c.status };
  const r2 = await cancel();
  vuln(r2.status !== 200 || st(s) !== "canceled" || c.status !== "refunded" || refundedOut(c) !== 10000,
    `H5 letting a waiting 50.00 hold go got a 500 during the freelancer's cancel -> first try ${ans(r1)} (hold ${mid.hold}, Order ${mid.order}); cancelled again right away ${ans(r2)}: hold ${st(s)}, Order ${c.status}, refunded to the card ${refundedOut(c)} (must: the hold goes and the 100.00 held goes back)`);
});

console.log(out.join("\n"));
const badN = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${badN} vulnerable, ${out.filter(l => l.startsWith("safe")).length} safe`);
process.exitCode = badN ? 1 : 0;
