// Check of 4 December 2026: the whole of netlify/lib/cuvori.mjs. Every line of it was run by the tests, as a recorder of
// which code runs showed, except 34 lines in 18 places, and one comment said the opposite of the code. These checks run
// each of those places (TARGET=<folder> checks another copy).
// C1 the comments of the retry keys (moneyPost) said two things: the code had dropped the key after a Stripe 500 since 12
//    October, and the comment above it said to keep it. Stripe's guide says a 500 may have gone through: keep the key, and use
//    a new one only once it is known what the first try did. The owner chose Stripe's way:
// K1 the key is kept after a server error, a plain refusal still drops it, and a key 24 hours old goes after a server error.
// K2 a payout whose request got a 500: nothing is paid twice, and it is paid once it is known Stripe has nothing.
// N1 a step tried again after its counting failed, an earlier refund of it failed at Stripe and its note says to give it back
//    by hand: the retry never refunds that part to the card again (following the note paid the client twice).
// Money paths no test ran:
// U1 Stripe's answer can't be read (an HTML page from something in between, a cut-off answer): the retry key is kept.
// R1 a refund whose key Stripe says was used for another request, after an earlier refund of the step failed at Stripe: the
//    failed one is recorded as given back, and only the rest is refunded, once.
// H1 a card hold that can't be released: what Stripe shows then decides (charged, released, or the step stops).
// D1 a chargeback on a charge that is not the Order's payment: nothing is counted or pulled back.
// D2 a chargeback's saved plan that is broken: the chargeback's close stops, nothing is counted.
// F1 a failed refund's line written a moment ago by another delivery of the same notice: counted back once.
// The new prices' repairs from Stripe's record (the hourly run), not live until v56:
// P1 the first payment's line, P2 payout lines (one transfer without the new prices' marks), P3 refund lines, P4 a part's
//    payout made in pieces whose counter is behind.
// Error paths (one broken Order never stops the others; nothing is lost):
// E1 Stripe's Fees report can't be reached; E2 a claim left by a writer that died; E3 the hourly run's re-payment line,
// E4 its new-price lines and E5 its closing of empty Orders failing for one Order; E6 a money step stopped by an error of an
// unknown kind; E7 a re-payment's line that can't be saved; E8 a lost chargeback's line that can't be written.
// Run: node tests/attack-check-dec4.mjs
import fs from "node:fs";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, users, hooks, mk, fns, fund, past, call, req, pay, signed } = H;
V56.on = true;
const lib = await import(H.F + "../lib/cuvori.mjs");
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const fx = await fns();
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(String).join(" "));
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { hooks.db = null; hooks.stripe = null; hooks.rpc = null; } };
const chargeOf = (pi) => STRIPE.charges[STRIPE.intents[pi].latest_charge];
const notes = (c) => String(c.money_error || "").split(" · Also: ").filter(Boolean);
const err = (status, message, extra = {}) => [status, { error: { type: "invalid_request_error", message, ...extra } }];
const funded = async (o = {}) => { const c = mk({ amount_cents: 10000, ...o }); const f = await fund(fx, c); if (c.status !== "funded") throw new Error("funding failed: " + JSON.stringify(f.checkout || f.webhook)); return c; };
const P2 = (o = {}) => ({ pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14, ...o });
const older = (secs = 600) => Math.floor(Date.now() / 1000) - secs;

// ---------- C1: the comments of the retry keys say what the code does ----------
{
  const src = fs.readFileSync(root + "/netlify/lib/cuvori.mjs", "utf8").split("\n");
  const a = src.findIndex(l => l.startsWith("// ---- idempotency keys that survive retries")), b0 = src.findIndex(l => l.startsWith("export async function moneyPost"));
  let b = b0; while (b > 0 && b < src.length && !/^}/.test(src[b])) b++;
  const text = a >= 0 && b0 > a ? src.slice(a, b + 1).join("\n") : "";
  const old = text.match(/including a 500, which Stripe saves|final for this key|stop for reconciliation|Only known rejections permit/gi) || [];
  vuln(!text || old.length || !/\b500\b/.test(text) || !/24 hours/.test(text),
    `C1 the comments of the retry keys (moneyKey to moneyPost) -> ${text ? "found" : "NOT FOUND"}; old words: ${old.length ? JSON.stringify(old) : "none"}; say what a 500 does: ${/\b500\b/.test(text) ? "yes" : "NO"}; say the 24 hours: ${/24 hours/.test(text) ? "yes" : "NO"} (must say what the code does: the key kept after a server error, a new one only after 24 hours and a look at Stripe)`);
}

// ---------- K1: what happens to the key after each answer ----------
await guard("K1", async () => {
  const c = await funded(); c.status = "funded";
  const f0 = globalThis.fetch; let n = 0; const got = [];
  const json = (status, error, headers = {}) => () => new Response(JSON.stringify({ error }), { status, headers: { "content-type": "application/json", ...headers } });
  const E500 = json(500, { type: "api_error", message: "An unknown error occurred" });
  for (const [what, make, want, ageH] of [
    ["a 500, no \"retry\" header", E500, "kept", 0],
    ["a 502 from Stripe", json(502, { type: "api_error", message: "Bad gateway" }), "kept", 0],
    ["a 503 from Stripe", json(503, { type: "api_error", message: "Service unavailable" }), "kept", 0],
    ["a 500 again for a key 23 hours old", E500, "kept", 23],
    ["a try with a key 25 hours old", E500, "new key", 25],
    ["a plain refusal (400)", json(400, { type: "invalid_request_error", message: "Amount must be at least 50 cents" }), "dropped", 0],
    ["too many requests (429)", json(429, { type: "invalid_request_error", code: "rate_limit", message: "Too many requests" }), "dropped", 0]]) {
    const scope = `probe-k1:${c.id}:${++n}`, key = await lib.moneyKey(scope);
    if (ageH) DB.money_keys.find(k => k.scope === scope).created_at = new Date(Date.now() - ageH * 3600e3).toISOString();
    let once = true, sent = null;
    globalThis.fetch = async (u, init = {}) => { if (once && /api\.stripe\.com\/v1\/refunds$/.test(String(u)) && init.method === "POST") { once = false; sent = (init.headers || {})["Idempotency-Key"]; return make(); } return f0(u, init); };
    let e = null; try { await lib.moneyPost(scope, "/refunds", { payment_intent: c.stripe_payment_intent, amount: 100, metadata: { contract_id: c.id } }); } catch (x) { e = x; }
    globalThis.fetch = f0;
    const now = DB.money_keys.filter(k => k.scope === scope).map(k => k.key);
    const result = sent !== key ? (now.length === 1 && now[0] === sent ? "new key" : "new key, NOT kept") : now.includes(key) ? "kept" : "dropped";
    got.push([what, !!e, result, want]);
  }
  vuln(got.some(([, e, r, want]) => !e || r !== want),
    `K1 the retry key after Stripe's answer -> ${got.map(([w, e, r, want]) => `${w}: ${r}${r !== want ? " WRONG, must be " + want : ""}`).join("; ")} (Stripe's guide: a server error may have gone through, keep the key; a refusal is final; a key 24 hours old is never sent again)`);
});

// ---------- K2: a payout whose request got a 500 ----------
await guard("K2", async () => {
  const got = [];
  for (const [what, created] of [["nothing made at Stripe", false], ["made at Stripe all the same", true]]) {
    const c = await funded(); c.status = "delivered";
    let fails = 1;
    hooks.stripe = async (path, method, p, h) => {
      if (!fails || path !== "/transfers" || method !== "POST" || p.get("metadata[contract_id]") !== c.id) return null;
      fails = 0; if (created) H.stripeHandle(path, method, p, h);
      return [500, { error: { type: "api_error", message: "An unknown error occurred" } }];
    };
    const r1 = await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
    hooks.stripe = null;
    const paid = () => STRIPE.transfers.filter(t => t.contract === c.id).length;
    const row = () => DB.contracts.find(x => x.id === c.id);
    const again = async () => { try { await lib.settle(row(), null, "approve"); } catch {} };
    await again(); await again();                                       // tried again within 24 hours (the hourly job)
    const within = { paid: paid(), status: row().status };
    for (const k of DB.money_keys.filter(k => k.scope.startsWith(`transfer:${c.id}:`))) k.created_at = new Date(Date.now() - 25 * 3600e3).toISOString();
    await again(); await again();                                       // a day later: the key goes, then a new one pays
    got.push([what, r1.status, within, { paid: paid(), status: row().status, released: row().released_cents }]);
  }
  const [a, b] = got;
  vuln(a[2].paid !== 0 || a[3].paid !== 1 || a[3].status !== "completed" || a[3].released !== 10000 || b[2].paid !== 1 || b[2].status !== "completed" || b[3].paid !== 1,
    `K2 a payout of 100.00 whose request got a 500 -> ${got.map(([w, st, wi, af]) => `${w}: answered ${st}; tried again within 24 hours: payouts ${wi.paid}, Order ${wi.status}; after 24 hours: payouts ${af.paid}, Order ${af.status}`).join("; ")} (must: made all the same = found and recorded at once, never twice; nothing made = no new key for 24 hours, then paid once)`);
});

// ---------- U1: Stripe's answer can't be read: the retry key is kept ----------
await guard("U1", async () => {
  const c = await funded(); c.status = "funded";
  const cases = [
    ["an HTML page, status 200", () => [200, "<html><body>Bad gateway</body></html>"], true],
    ["an HTML page, status 502", () => [502, "<html>502</html>"], true],
    ["an answer cut off in the middle", () => [200, '{"id":"re_123","amou'], true],
    ["JSON that is a list", () => [200, "[]"], true],
    ["control: a readable plain refusal (400)", () => [400, JSON.stringify({ error: { type: "invalid_request_error", message: "Amount must be at least 50 cents" } })], false]];
  const f0 = globalThis.fetch; let n = 0; const got = [];
  for (const [what, make, keep] of cases) {
    const scope = `probe-unreadable:${c.id}:${++n}`, key = await lib.moneyKey(scope);
    let once = true;
    globalThis.fetch = async (u, init = {}) => { if (once && /api\.stripe\.com\/v1\/refunds$/.test(String(u)) && init.method === "POST") { once = false; const [s, body] = make(); return new Response(body, { status: s, headers: { "content-type": "text/html" } }); } return f0(u, init); };
    let e = null; try { await lib.moneyPost(scope, "/refunds", { payment_intent: c.stripe_payment_intent, amount: 100, metadata: { contract_id: c.id } }); } catch (x) { e = x; }
    globalThis.fetch = f0;
    const kept = DB.money_keys.some(k => k.scope === scope && k.key === key);
    got.push([what, !!e, kept, keep]);
  }
  const refunds = STRIPE.refunds.filter(r => r.payment_intent === c.stripe_payment_intent && !(r.metadata && r.metadata.kind === "fee_surplus")).length;   // (the card fee's surplus went back at the payment)
  vuln(got.some(([, e, kept, keep]) => !e || kept !== keep) || refunds !== 0,
    `U1 Stripe's answer to a refund can't be read -> ${got.map(([w, e, kept, keep]) => `${w}: ${e ? "refused" : "NOT refused"}, key ${kept ? "kept" : "dropped"}${kept !== keep ? " WRONG" : ""}`).join("; ")}; refunds made ${refunds} (each unreadable answer keeps the key, so a second try asks with it; a readable refusal drops it)`);
});

// ---------- R1: a refund whose key was used for another request, after an earlier refund of the step failed ----------
await guard("R1", async () => {
  const c = await funded(); c.status = "resolving"; c.resolution = "refund"; c.resolved_at = new Date().toISOString(); c.refund_cents = 6000; c.split_editor_cents = 0;
  const pi = c.stripe_payment_intent;
  // the step's first refund: 2,500 sent with a key whose answer was lost, failed at Stripe since; the step is tried again for 6,000
  STRIPE.refunds.push({ id: "re_failedR1" + c.id.slice(0, 6), object: "refund", created: older(3600), amount: 2500, contract: c.id, metadata: { contract_id: c.id, reason: "" }, payment_intent: pi, status: "failed", failure_reason: "expired_or_canceled_card", currency: "eur" });
  const scope = `refund:${c.id}:${pi}:0`, key = await lib.moneyKey(scope);
  STRIPE.idem.set(key, { body: `payment_intent=${pi}&amount=2500&metadata%5Bcontract_id%5D=${c.id}`, status: 200, data: { id: "re_failedR1" + c.id.slice(0, 6), object: "refund", amount: 2500, status: "pending" } });
  const before = STRIPE.refunds.filter(r => r.payment_intent === pi && r.status !== "failed").length;
  const outR = {};
  const ids = await lib.refundToClient(c, 6000, { out: outR });
  const made = STRIPE.refunds.filter(r => r.payment_intent === pi && r.status !== "failed");
  const failedLine = DB.order_payments.filter(p => p.order_id === c.id && p.kind === "refund_failed");
  const now = DB.contracts.find(x => x.id === c.id);
  vuln(!String(ids).split(",").includes("re_failedR1" + c.id.slice(0, 6)) || made.length - before !== 1 || made[made.length - 1].amount !== 3500 || failedLine.length !== 1 || failedLine[0].amount_cents !== 2500
      || !notes(now).some(n => n.startsWith(`refund re_failedR1${c.id.slice(0, 6)} `)),
    `R1 refund of 60.00, Stripe says its key was used for another request, the step's earlier refund of 25.00 failed -> refunds named ${ids}; new refunds at Stripe ${made.length - before}${made.length - before ? " of " + made[made.length - 1].amount : ""}; refund_failed lines ${failedLine.length}; note ${notes(now).some(n => n.startsWith("refund re_failedR1")) ? "yes" : "NO"} (must: the failed one named, one new refund of 35.00, its "failed" line and note)`);
});

// ---------- H1: a card hold that can't be released ----------
await guard("H1", async () => {
  const got = [];
  for (const [what, after, status, want] of [
    ["charged a moment ago (Stripe refuses: unexpected state)", "succeeded", 400, "charged"],
    ["released a moment ago by another request (Stripe answers 500)", "canceled", 500, "none"],
    ["still a hold, Stripe answers 500", null, 500, "stopped"]]) {
    const c = mk({ amount_cents: 4000 });
    const r0 = await call(fx.checkout, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
    if (r0.status !== 200) throw new Error("no payment page: " + JSON.stringify(r0.json));
    const s = pay(c.stripe_checkout_id), pi = s.payment_intent;
    if (STRIPE.intents[pi].status !== "requires_capture") throw new Error("not a hold");
    hooks.stripe = async (path, method) => {
      if (path !== `/payment_intents/${pi}/cancel` || method !== "POST") return null;
      if (after) STRIPE.intents[pi].status = after;
      return status === 400 ? err(400, `You cannot cancel this PaymentIntent because it has a status of ${after}.`, { code: "payment_intent_unexpected_state" }) : [500, { error: { type: "api_error", message: "An unknown error occurred" } }];
    };
    let r = null, e = null; try { r = await lib.dropHold(s); } catch (x) { e = x; }
    hooks.stripe = null;
    const result = e ? "stopped" : r;
    got.push([what, result, want, STRIPE.intents[pi].status]);
  }
  vuln(got.some(([, r, want]) => r !== want),
    `H1 releasing a card hold, Stripe refuses -> ${got.map(([w, r, want, st]) => `${w}: ${r} (hold now ${st})${r !== want ? " WRONG, must be " + want : ""}`).join("; ")} (Stripe's state decides: charged stays charged, released is released, anything else stops so the next try asks again)`);
});

// ---------- D1: a chargeback on a charge that is not the Order's payment ----------
await guard("D1", async () => {
  const got = [];
  for (const what of ["another Order's charge", "a charge of this payment in another currency"]) {
    const c = await funded(); c.status = "delivered";
    const r1 = await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
    if (r1.status !== 200) throw new Error("approve failed: " + JSON.stringify(r1.json));
    const pi = c.stripe_payment_intent;
    let wrongCh;
    if (what.startsWith("another")) { const o = await funded(); wrongCh = chargeOf(o.stripe_payment_intent).id; }
    else { wrongCh = "ch_usd" + c.id.slice(0, 8); STRIPE.charges[wrongCh] = { ...chargeOf(pi), id: wrongCh, currency: "usd" }; }
    const before = { reversals: STRIPE.reversals.length, refunded: c.refunded_cents, released: c.released_cents };
    const d = { id: "dp_d1" + c.id.slice(0, 8), object: "dispute", charge: wrongCh, payment_intent: pi, amount: 10000, currency: "eur", status: "needs_response", reason: "fraudulent" };
    const w = await call(fx.webhook, req("POST", "x", signed({ type: "charge.dispute.created", data: { object: d } })));
    const u = DB.contracts.find(x => x.id === c.id);
    got.push([what, w.status, STRIPE.reversals.length - before.reversals, u.refunded_cents === before.refunded && u.released_cents === before.released, u.chargeback_status,
      DB.order_payments.filter(l => l.order_id === c.id && ["reversal", "chargeback"].includes(l.kind)).length, logs.some(l => l.includes("disputed charge does not match"))]);
  }
  vuln(got.some(([, st, rev, same, , lines, said]) => st === 200 || rev !== 0 || !same || lines !== 0 || !said),
    `D1 a chargeback whose charge is not the Order's payment -> ${got.map(([w, st, rev, same, cb, lines, said]) => `${w}: notice answered ${st}, pulled back ${rev}, counters ${same ? "unchanged" : "CHANGED"}, ledger lines ${lines}, chargeback ${cb}, logged ${said}`).join("; ")} (must: answered as failed so Stripe sends it again, nothing pulled back or counted; the Order stays frozen)`);
});

// ---------- D2: a chargeback whose saved plan is broken ----------
await guard("D2", async () => {
  // two Orders alike, both paid out in full and charged back for 60.00: the first closes normally and shows the plan; the
  // second gets the same plan saved with "after" one cent short, so it fits the books in every other way (one cent more would
  // be refused by the database's own check that never more goes out than came in)
  const pair = [];
  for (let i = 0; i < 2; i++) {
    const c = await funded(); c.status = "delivered";
    const r1 = await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
    if (r1.status !== 200) throw new Error("approve failed: " + JSON.stringify(r1.json));
    const ch = chargeOf(c.stripe_payment_intent), id = "dp_d2" + c.id.slice(0, 8);
    const ev = (type, status) => signed({ type, data: { object: { id, object: "dispute", charge: ch.id, payment_intent: c.stripe_payment_intent, amount: 6000, currency: "eur", status, reason: "fraudulent" } } });
    const w0 = await call(fx.webhook, req("POST", "x", ev("charge.dispute.created", "needs_response")));
    if (w0.status !== 200) throw new Error("chargeback not recorded: " + JSON.stringify(w0.json));
    pair.push({ c, id, ev });
  }
  const [A, B] = pair;
  const wa = await call(fx.webhook, req("POST", "x", A.ev("charge.dispute.closed", "lost")));
  const planA = DB.money_keys.find(k => k.scope === `chargeback_result:${A.c.id}:${A.id}`);
  if (wa.status !== 200 || !planA) throw new Error("the plain chargeback did not close: " + JSON.stringify(wa.json));
  const p = JSON.parse(planA.key);
  DB.money_keys.push({ scope: `chargeback_result:${B.c.id}:${B.id}`, key: JSON.stringify({ ...p, after: p.after - 1 }), created_at: new Date().toISOString() });
  const b0 = { refunded: B.c.refunded_cents, status: B.c.status, cb: B.c.chargeback_status };
  const wb = await call(fx.webhook, req("POST", "x", B.ev("charge.dispute.closed", "lost")));
  const u = DB.contracts.find(x => x.id === B.c.id);
  const line = DB.order_payments.filter(l => l.order_id === B.c.id && l.kind === "chargeback").length;
  vuln(wb.status === 200 || u.refunded_cents !== b0.refunded || u.chargeback_status !== "open" || line !== 0,
    `D2 a lost chargeback whose saved plan is broken ("after" ${p.after - 1}, not ${p.before} + ${p.amount}) -> notice answered ${wb.status}; refunded ${b0.refunded} -> ${u.refunded_cents}; chargeback ${u.chargeback_status}; chargeback lines ${line} (must: stops, answered as failed, nothing counted, still open); the same chargeback with a sound plan closed: ${A.c.chargeback_status}`);
});

// ---------- F1: a failed refund's line written a moment ago by another delivery of the same notice ----------
await guard("F1", async () => {
  const c = await funded(); c.status = "funded";
  const pi = c.stripe_payment_intent;
  const id = await lib.refundToClient(c, 3000);
  DB.order_payments.push({ id: H.uuid(), created_at: new Date().toISOString(), order_id: c.id, provider: "stripe", status: "succeeded", kind: "refund", amount_cents: 3000, provider_ref: id, note: "cancel_refund" });
  c.refunded_cents = 3000; c.stripe_refund_id = id;
  const st = STRIPE.refunds.find(r => r.id === id); st.status = "failed"; st.failure_reason = "expired_or_canceled_card";
  const r = { ...st, object: "refund" };
  let raced = 0;
  hooks.db = async (method, table, search, body) => {
    if (raced || method !== "POST" || table !== "order_payments" || !String(body).includes('"refund_failed"')) return null;
    raced++; DB.order_payments.push({ id: H.uuid(), created_at: new Date().toISOString(), ...JSON.parse(body) });     // the other delivery's line
    return new Response(JSON.stringify({ code: "23505", message: 'duplicate key value violates unique constraint "order_payments_refund_failed_uq"' }), { status: 409, headers: { "content-type": "application/json" } });
  };
  let e = null, res1 = null; try { res1 = await lib.recordFailedRefund(r); } catch (x) { e = x; }
  hooks.db = null;
  const u1 = { ...DB.contracts.find(x => x.id === c.id) };
  const res2 = await lib.recordFailedRefund(r);
  const u2 = DB.contracts.find(x => x.id === c.id);
  const lines = DB.order_payments.filter(l => l.order_id === c.id && l.kind === "refund_failed").length;
  vuln(!raced || e || res1 !== "recorded" || u1.refunded_cents !== 0 || !notes(u1).some(n => n.startsWith(`refund ${id} `)) || res2 !== "already" || u2.refunded_cents !== 0 || lines !== 1,
    `F1 a refund of 30.00 failed at Stripe, its line written a moment ago by another delivery -> ${e ? "STOPPED: " + e.message : res1}; refunded 3000 -> ${u1.refunded_cents}; note ${notes(u1).some(n => n.startsWith("refund " + id)) ? "yes" : "NO"}; the notice again -> ${res2}, refunded ${u2.refunded_cents}; refund_failed lines ${lines} (must: counted back once, one line, one note)`);
});

// ---------- N1: a refund step tried again after its counting failed ----------
await guard("N1", async () => {
  const got = [];
  for (const what of ["its earlier refund of 25.00 failed (Stripe: key used for another request)", "its refund of 60.00 failed at Stripe after the counting failed, tried again a day later"]) {
    const c = await funded();
    Object.assign(c, { status: "resolving", resolution: "refund", resolved_at: new Date().toISOString(), refund_cents: 6000, split_editor_cents: 4000 });
    const pi = c.stripe_payment_intent, first = what.startsWith("its earlier");
    let fid = null;
    if (first) {
      fid = "re_failedN1" + c.id.slice(0, 6);
      STRIPE.refunds.push({ id: fid, object: "refund", created: older(3600), amount: 2500, contract: c.id, metadata: { contract_id: c.id, reason: "" }, payment_intent: pi, status: "failed", failure_reason: "expired_or_canceled_card", currency: "eur" });
      const key = await lib.moneyKey(`refund:${c.id}:${pi}:0`);
      STRIPE.idem.set(key, { body: `payment_intent=${pi}&amount=2500&metadata%5Bcontract_id%5D=${c.id}`, status: 200, data: { id: fid, object: "refund", amount: 2500, status: "pending" } });
    }
    let failed = 0;
    hooks.db = async (method, table, search, body) => (!failed && method === "PATCH" && table === "contracts" && String(body).includes("stripe_refund_id")) ? (failed++, new Response(JSON.stringify({ message: "canceling statement due to statement timeout" }), { status: 500, headers: { "content-type": "application/json" } })) : null;
    try { await lib.settle(c, null, "resolved_refund"); } catch {}
    hooks.db = null;
    if (!first) {                                                       // the step's refund fails at Stripe; its notice is handled
      const r = STRIPE.refunds.filter(x => x.payment_intent === pi && !(x.metadata && x.metadata.kind)).pop();
      r.status = "failed"; r.failure_reason = "expired_or_canceled_card"; fid = r.id; chargeOf(pi).amount_refunded -= r.amount;   // like Stripe: the money is back on the charge
      await lib.recordFailedRefund({ ...r, object: "refund" });
      // a day later: Stripe has forgotten the step's key (it keeps one for at least 24 hours), so only the look at Stripe can tell
      for (const k of DB.money_keys.filter(k => k.scope.startsWith(`refund:${c.id}:`))) STRIPE.idem.delete(k.key);
    }
    const cardBefore = STRIPE.refunds.filter(x => x.payment_intent === pi && x.status !== "failed" && !(x.metadata && x.metadata.kind)).reduce((a, x) => a + x.amount, 0);
    const row = DB.contracts.find(x => x.id === c.id);
    if (row.status === "resolving") { try { await lib.settle(row, null, "resolved_refund"); } catch (e) { got.push([what, "second try stopped: " + e.message]); continue; } }
    const u = DB.contracts.find(x => x.id === c.id);
    const card = STRIPE.refunds.filter(x => x.payment_intent === pi && x.status !== "failed" && !(x.metadata && x.metadata.kind)).reduce((a, x) => a + x.amount, 0);
    const byHand = first ? 2500 : 6000;
    const note = notes(u).some(n => n.startsWith(`refund ${fid} `) && /refund it again in the Stripe dashboard/.test(n));
    got.push([what, { failedCount: failed, cardBefore, card, refunded: u.refunded_cents, status: u.status, note, want: 6000 - byHand }]);
  }
  vuln(got.some(([, g]) => typeof g === "string" || !g.failedCount || g.card !== g.want || g.refunded !== g.want || !g.note || g.status !== "completed"),
    `N1 a refund decision of 60.00 tried again after its counting failed -> ${got.map(([w, g]) => typeof g === "string" ? `${w}: ${g}` : `${w}: to the card ${g.cardBefore} after the first try, ${g.card} after the second; counted ${g.refunded}; Order ${g.status}; note to give it back by hand ${g.note ? "yes" : "NO"}`).join("; ")} (must: the card gets only what did not fail, ${got.map(([, g]) => g.want).join(" and ")}, and the note stays true: the failed part is given back once, by hand)`);
});

// ---------- P1–P4: the new prices' repairs from Stripe's record (the hourly run) ----------
const tr = (c, o) => { const t = { id: H.uuid().replace(/-/g, "").slice(0, 14).replace(/^/, "tr_"), object: "transfer", currency: "eur", destination: "acct_1EditorAAAAAAAA", reversed: false, amount_reversed: 0, contract: c.id, transfer_group: `contract_${c.id}`, ...o, metadata: { contract_id: c.id, milestone_id: "", purpose: "release", attempt: "", ...(o.metadata || {}) } }; STRIPE.transfers.push(t); return t; };
const lineOf = (c, kind, ref) => DB.order_payments.filter(l => l.order_id === c.id && l.kind === kind && (!ref || l.provider_ref === ref));
await guard("P1", async () => {
  const c = await funded(P2()); const pi = c.stripe_payment_intent;
  DB.order_payments = DB.order_payments.filter(l => !(l.order_id === c.id && l.kind === "fund"));
  c.funded_at = new Date(Date.now() - 10 * 60e3).toISOString();
  const r = await lib.repairPlan2Lines();
  const l = lineOf(c, "fund", pi);
  vuln(l.length !== 1 || l[0].amount_cents !== 10000 || l[0].entry_key !== `fund:${pi}` || (r.failed || []).some(f => f.id === c.id),
    `P1 new prices: a paid Order whose first payment's line is missing -> fund lines for its payment ${l.length}${l[0] ? " of " + l[0].amount_cents + " (" + l[0].entry_key + ")" : ""}; failed ${JSON.stringify((r.failed || []).filter(f => f.id === c.id))} (must: one line of 100.00 from Stripe's record)`);
});
await guard("P2", async () => {
  const c = await funded(P2());
  const t1 = tr(c, { amount: 5700, created: older(900), metadata: { pricing_version: "2", gross_cents: "6000", commission_cents: "300", payout_cents: "5700" } });
  const t2 = tr(c, { amount: 1000, created: older(800) });                 // made without the new prices' marks
  c.released_cents = 7000;
  const r = await lib.repairPlan2Lines(); await lib.repairPlan2Lines();   // twice: the second adds nothing
  const a = lineOf(c, "release", t1.id), b = lineOf(c, "release", t2.id);
  vuln(a.length !== 1 || a[0].amount_cents !== 6000 || a[0].commission_cents !== 300 || a[0].payout_cents !== 5700 || b.length !== 1 || b[0].amount_cents !== 1000 || b[0].commission_cents !== 0 || b[0].payout_cents !== 1000 || (r.failed || []).some(f => f.id === c.id),
    `P2 new prices: two payouts at Stripe counted on the Order without their lines (one of 57.00 = 60.00 less 5%, one of 10.00 without the new prices' marks) -> lines ${JSON.stringify([...a, ...b].map(l => [l.amount_cents, l.commission_cents, l.payout_cents]))} (must: [6000,300,5700] and [1000,0,1000], once each)`);
});
await guard("P3", async () => {
  const c = await funded(P2());
  const id = await lib.refundToClient(c, 2500);
  STRIPE.refunds.find(x => x.id === id).created = older(900);
  c.refunded_cents = 2500;
  const r = await lib.repairPlan2Lines(); await lib.repairPlan2Lines();
  const l = lineOf(c, "refund", id);
  vuln(l.length !== 1 || l[0].amount_cents !== 2500 || (r.failed || []).some(f => f.id === c.id),
    `P3 new prices: a refund of 25.00 at Stripe counted on the Order without its line -> refund lines ${l.length}${l[0] ? " of " + l[0].amount_cents : ""} (must: one of 25.00)`);
});
await guard("P4", async () => {
  const c = await funded(P2({ has_milestones: true }));
  const m = { id: H.uuid(), order_id: c.id, title: "Part one", amount_cents: 6000, status: "released", released_at: new Date(Date.now() - 10 * 60e3).toISOString(), position: 1 };
  const base = { milestone_id: m.id, pricing_version: "2", payout_total_cents: "6000", source_charge: "" };
  const p0 = tr(c, { amount: 3800, created: older(900), metadata: { ...base, gross_cents: "4000", commission_cents: "200", payout_cents: "3800", part: "0" } });
  const p1 = tr(c, { amount: 1900, created: older(890), metadata: { ...base, gross_cents: "2000", commission_cents: "100", payout_cents: "1900", part: "1" } });
  m.transfer_ref = p0.id; DB.order_milestones.push(m);
  c.released_cents = 0;
  await lib.repairPayoutLines();
  const once = { released: c.released_cents, lines: lineOf(c, "release").filter(l => l.milestone_id === m.id).map(l => l.amount_cents).sort() };
  await lib.repairPayoutLines();
  const twice = { released: c.released_cents, lines: lineOf(c, "release").filter(l => l.milestone_id === m.id).length };
  vuln(once.released !== 6000 || JSON.stringify(once.lines) !== JSON.stringify([2000, 4000]) || twice.released !== 6000 || twice.lines !== 2,
    `P4 new prices: a part of 60.00 paid out in two pieces at Stripe, the Order's paid-out total and lines behind -> paid out ${once.released}, lines ${JSON.stringify(once.lines)}; the next hour: ${twice.released}, ${twice.lines} lines (must: 6000 counted once, lines of 40.00 and 20.00)`);
});

// ---------- E1–E8: error paths ----------
await guard("E1", async () => {
  // a payment two days old whose fee is only in Stripe's Fees report, the finished report's file unreachable
  const c = await funded(); const ch = chargeOf(c.stripe_payment_intent);
  const created = older(2 * 86400), at = { ...ch, created, balance_transaction: null };
  const savedReports = STRIPE.reports;
  STRIPE.reports = { end: older(60), runs: [], instant: false };
  const run = { id: "frr_e1" + c.id.slice(0, 6), object: "reporting.report_run", report_type: lib.FEE_REPORT, status: "pending", result: null, created: older(3600), parameters: { interval_start: created - 3600, interval_end: older(60), columns: [] } };
  H.finishReport(run); STRIPE.reports.runs.push(run);
  const f0 = globalThis.fetch;
  globalThis.fetch = async (u, init) => { if (/files\.stripe\.com/.test(String(u))) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }); return f0(u, init); };
  let e = null, r = null; try { r = await lib.reportedFee(at, "EUR"); } catch (x) { e = x; }
  globalThis.fetch = f0; STRIPE.reports = savedReports;
  const secret = String(process.env.STRIPE_SECRET_KEY || "sk_test");
  vuln(!e || !e.network || !/its Fees report/.test(e.message) || String(e.message).includes(secret) || r !== null,
    `E1 Stripe's Fees report can't be reached -> ${e ? `stopped: "${e.message}", marked as no connection: ${!!e.network}` : "NOT stopped, fee " + r}; the key in the message: ${e && String(e.message).includes(secret) ? "YES" : "no"} (must: stop as "no connection", so the payment's fee is asked again later; never the key)`);
});
await guard("E2", async () => {
  const got = [];
  for (const [what, ageMs, want] of [["left 5 minutes ago by a writer that died", 5 * 60e3, 1], ["taken a moment ago by another writer", 0, 0]]) {
    const c = await funded(); const pi = c.stripe_payment_intent;
    DB.order_payments = DB.order_payments.filter(l => !(l.order_id === c.id && l.kind === "fund"));
    c.funded_at = new Date(Date.now() - 10 * 60e3).toISOString();
    DB.money_keys.push({ scope: `ledger:${pi}`, key: "claim:deadwriter01", created_at: new Date(Date.now() - ageMs).toISOString() });
    await lib.repairFirstLines();
    got.push([what, lineOf(c, "fund", pi).length, want, DB.money_keys.filter(k => k.scope === `ledger:${pi}`).length]);
  }
  vuln(got.some(([, n, want]) => n !== want),
    `E2 a first payment's line missing, its claim ${got.map(([w, n, want, k]) => `${w}: lines added ${n}${n !== want ? " WRONG, must be " + want : ""} (claims left ${k})`).join("; ")} (a dead writer's claim is taken over after 90 seconds; a fresh one is left alone, so the line is never written twice)`);
});
await guard("E7+E3", async () => {
  // E7 a re-payment after a won chargeback, at Stripe but not in the books, its line can't be saved: the Order says so
  const c = await funded(); c.status = "delivered";
  const d = "dp_e7" + c.id.slice(0, 8);
  Object.assign(c, { chargeback_id: d, chargeback_status: "won", released_cents: 3000 });
  const t = tr(c, { amount: 3000, created: older(900), metadata: { purpose: `retransfer_${d}` } });
  hooks.db = async (method, table, search, body) => (method === "POST" && table === "order_payments" && String(body).includes("chargeback_won")) ? new Response(JSON.stringify({ message: "canceling statement due to statement timeout" }), { status: 500, headers: { "content-type": "application/json" } }) : null;
  await lib.countFirst(c);
  hooks.db = null;
  const noted = notes(DB.contracts.find(x => x.id === c.id)).some(n => n.startsWith(lib.REPAY_LINE_NOTE + t.id));
  const r1 = await lib.repairPayoutLines();
  const after = DB.contracts.find(x => x.id === c.id);
  const lined = lineOf(c, "release", t.id).length, gone = !notes(after).some(n => n.startsWith(lib.REPAY_LINE_NOTE));
  vuln(!noted || lined !== 1 || !gone || after.released_cents !== 3000,
    `E7 a re-payment of 30.00 at Stripe not in the books, its line refused by the database -> note on the Order ${noted ? "yes" : "NO"}; the hourly run then: lines ${lined}, note ${gone ? "gone" : "STILL THERE"}, paid out ${after.released_cents} (must: the note, then one line from Stripe's record, the note gone, counted once)`);
  // E3 the same repair failing for one Order (Stripe does not answer for it): the run goes on and tries it again later
  const b = await funded(); b.status = "delivered";
  const d2 = "dp_e3" + b.id.slice(0, 8);
  Object.assign(b, { chargeback_id: d2, chargeback_status: "won", released_cents: 2000, money_error: `${lib.REPAY_LINE_NOTE}tr_e3missing (2000 paid again after chargeback ${d2}; the hourly run adds it from Stripe's record; if this note stays, check by hand)` });
  hooks.stripe = async (path, method, p) => (path === "/transfers" && method === "GET" && p.get("transfer_group") === `contract_${b.id}`) ? [500, { error: { type: "api_error", message: "An unknown error occurred" } }] : null;
  const r = await lib.repairPayoutLines();
  hooks.stripe = null;
  const f = (r.failed || []).find(x => x.id === b.id), retry = DB.money_keys.find(k => k.scope === `retry:repayline:${b.id}`);
  vuln(!f || !retry, `E3 the hourly run's re-payment line, Stripe not answering for one Order -> in its failed list: ${f ? JSON.stringify(f.why).slice(0, 80) : "NO"}; its next try remembered: ${retry ? "yes" : "NO"} (must: listed as failed and tried again later; the run goes on)`);
});
await guard("E4", async () => {
  const bad = await funded(P2()), good = await funded(P2());
  for (const c of [bad, good]) { DB.order_payments = DB.order_payments.filter(l => !(l.order_id === c.id && l.kind === "fund")); c.funded_at = new Date(Date.now() - 10 * 60e3).toISOString(); }
  hooks.stripe = async (path, method) => (path === `/payment_intents/${bad.stripe_payment_intent}` && method === "GET") ? [500, { error: { type: "api_error", message: "An unknown error occurred" } }] : null;
  const r = await lib.repairPlan2Lines();
  hooks.stripe = null;
  const f = (r.failed || []).find(x => x.id === bad.id);
  vuln(!f || lineOf(good, "fund", good.stripe_payment_intent).length !== 1 || lineOf(bad, "fund").length !== 0,
    `E4 new prices: the hourly run adds two Orders' missing first lines, Stripe not answering for one -> that one in the failed list: ${f ? "yes" : "NO"}, its lines ${lineOf(bad, "fund").length}; the other's lines ${lineOf(good, "fund", good.stripe_payment_intent).length} (must: the other one repaired in the same run)`);
});
await guard("E5", async () => {
  const empty = () => { const c = mk({ amount_cents: 10000, status: "funded", funded_cents: 10000, released_cents: 6000, refunded_cents: 4000, has_milestones: true, stripe_payment_intent: "pi_e5" + H.uuid().slice(0, 8) });
    const m1 = { id: H.uuid(), order_id: c.id, title: "A", amount_cents: 6000, status: "released", position: 1 }, m2 = { id: H.uuid(), order_id: c.id, title: "B", amount_cents: 4000, status: "pending", position: 2 };
    DB.order_milestones.push(m1, m2);
    DB.order_payments.push({ id: H.uuid(), created_at: new Date().toISOString(), order_id: c.id, provider: "stripe", status: "succeeded", kind: "release", milestone_id: m1.id, amount_cents: 6000, provider_ref: "tr_e5" + c.id.slice(0, 8), note: "approve" });
    return c; };
  const bad = empty(), good = empty();
  hooks.db = async (method, table, search) => (method === "GET" && table === "order_milestones" && String(search).includes(bad.id) && String(search).includes("status=neq.released")) ? new Response(JSON.stringify({ message: "canceling statement due to statement timeout" }), { status: 500, headers: { "content-type": "application/json" } }) : null;
  const r = await lib.closeEmptyOrders();
  hooks.db = null;
  const f = (r.failed || []).find(x => x.id === bad.id);
  vuln(!f || bad.status !== "funded" || good.status !== "completed",
    `E5 two Orders in parts holding nothing any more, the database not answering for one -> that one in the failed list: ${f ? "yes" : "NO"}, left ${bad.status}; the other ${good.status} (must: the other closed in the same run, the first tried again next hour)`);
});
await guard("E6", async () => {
  // Stripe's list of payouts comes back with a broken item while the payout is being made: an error of no known kind
  const c = await funded(); c.status = "delivered";
  let n = 0;
  hooks.stripe = async (path, method, p) => (path === "/transfers" && method === "GET" && p.get("transfer_group") === `contract_${c.id}` && ++n >= 2) ? [200, { object: "list", data: [null] }] : null;
  const r = await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
  hooks.stripe = null;
  const u = DB.contracts.find(x => x.id === c.id);
  const note = notes(u).find(x => x.startsWith("Money step stopped (settlement): ")) || "";
  const ref = (/\(Netlify log ref ([0-9a-f]{8})\)/.exec(note) || [])[1];
  const paid = STRIPE.transfers.filter(t => t.contract === c.id).length;
  vuln(!/something unexpected went wrong \(Netlify log ref [0-9a-f]{8}\)$/.test(note) || r.status !== 500 || !r.json || r.json.ref !== ref || paid !== 0 || /TypeError|null|metadata/.test(JSON.stringify(r.json)),
    `E6 a payout stopped by an error of no known kind -> answer ${r.status} ${JSON.stringify(r.json)}; the Order's note ${JSON.stringify(note)}; payouts made ${paid} (must: "something unexpected went wrong" with the same ref in both, no inner detail shown, nothing paid)`);
});
await guard("E8", async () => {
  // a lost chargeback of 30.00 whose line the database refused for a moment, then a refund of 20.00 made in the Stripe dashboard
  const c = await funded(); c.status = "funded";
  const pi = c.stripe_payment_intent, ch = chargeOf(pi), d = "dp_e8" + c.id.slice(0, 8);
  Object.assign(c, { chargeback_id: d, chargeback_status: "lost", refunded_cents: 3000 });
  DB.money_keys.push({ scope: `chargeback_result:${c.id}:${d}`, key: JSON.stringify({ v: 1, amount: 3000, before: 0, after: 3000, remaining: 7000 }), created_at: new Date().toISOString() });
  STRIPE.refunds.push({ id: "re_dash" + c.id.slice(0, 8), object: "refund", created: older(60), amount: 2000, metadata: {}, payment_intent: pi, status: "succeeded", currency: "eur" });
  ch.amount_refunded += 2000;
  let refusedOnce = 0;
  hooks.db = async (method, table, search, body) => (!refusedOnce && method === "POST" && table === "order_payments" && String(body).includes('"kind":"chargeback"')) ? (refusedOnce++, new Response(JSON.stringify({ message: "canceling statement due to statement timeout" }), { status: 500, headers: { "content-type": "application/json" } })) : null;
  let e = null; try { await lib.mirrorOutsideRefund(c, { ...ch, object: "charge", refunded: false }); } catch (x) { e = x; }
  hooks.db = null;
  const u1 = { ...DB.contracts.find(x => x.id === c.id) };
  const logged = logs.some(l => l.includes("a lost chargeback's line could not be written") && l.includes(c.id));
  // the next comparison (before any payout or decision: outsideRefundsCounted) writes the line and counts the refund
  await lib.outsideRefundsCounted(DB.contracts.find(x => x.id === c.id));
  const u2 = DB.contracts.find(x => x.id === c.id);
  const cbLines = lineOf(c, "chargeback", d).length;
  vuln(!!e || !refusedOnce || !logged || u1.status !== "disputed" || u1.refunded_cents !== 3000 || cbLines !== 1 || u2.refunded_cents !== 5000,
    `E8 a lost chargeback of 30.00 whose line the database refused for a moment, then a refund of 20.00 made in the Stripe dashboard -> ${e ? "STOPPED: " + e.message : "went on"}; logged ${logged}; the Order ${u1.status} (refunded ${u1.refunded_cents}); at the next comparison: chargeback lines ${cbLines}, refunded ${u2.refunded_cents} (must: the Order goes to a person, nothing counted twice, and once the line is written the 20.00 is counted: 5000)`);
});

console.log(out.join("\n"));
const badN = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${badN} vulnerable, ${out.filter(l => l.startsWith("safe")).length} safe`);
process.exitCode = badN ? 1 : 0;
