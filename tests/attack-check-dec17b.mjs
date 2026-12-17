// Second check of 17 December 2026: lines 1-413 of netlify/lib/cuvori.mjs. Each of their rules was broken on purpose (130
// breaks, each run against every test that reaches it): 14 breaks no test noticed. Nine of them change what Cuvori does, and
// each check below fails on its break (and on other breaks of the same rule) and passes on the code as it is:
// R1 (line 208, HOLDING) an Order whose payout or decision is under way is not an Order holding money: when its whole payment
//    is refunded in the Stripe dashboard meanwhile, the Order is never closed as "refunded" in the middle of that step.
//    Break (HOLDING with "releasing" or "resolving" in it): when the payout had gone through with its answer lost, the Order
//    said "refunded" (and its history "refunded") while the freelancer had been paid and nothing was counted as given back;
//    when it had not gone through, the Order closed with no note that the refund was made outside Cuvori
// R2 (line 206, FEE_SANITY_FIXED_CENTS) a fee table that asks more than 10% + €1.00 of a payment pauses payments: a fee row
//    slipped to €2.50 fixed instead of €0.25 never reaches a card. Break (+€10.00): the client of a €10.00 Order was asked
//    €12.92 on Stripe's page, and €2.48 went back to the card afterwards
// R3 (line 129, KEY_PREFIX) a Stripe organisation key (sk_org_live_…, sk_org_test_…) in STRIPE_SECRET_KEY: payments pause
//    saying it is not a secret key. Break: they paused saying the key had a space or a line break in it, so the same key
//    would be pasted again
// R4 (lines 336-347, encode) a value left empty (null) is never sent to Stripe, also inside an object: a client account
//    with no email address opens the payment page with no email sent (breaking only line 339 changes nothing, see below;
//    a break that sends an empty value inside an object as "null" is caught here)
// R5 (line 280, eqOrNull) a money counter with no value is matched as "no value", never as 0
// R6 (line 244, nz) a negative counter is counted as 0, never as money held
// R7 (line 243, centsOf) a price that is not a whole number of cents is no price
// R8 (lines 234 and 240, isAcct, isPi) a Stripe account id is at most 64 letters and digits after acct_; a PaymentIntent id
//    is only letters, digits and "_" (",", "(" and ")" mean something in a database filter)
// R9 (line 289, readJson) a request whose body is a list, not an object, is read as an empty request
// R5 to R9 guard against what no step of Cuvori's can reach today: the database never holds such counters or prices (schema
// v18: the counters are never empty or below 0; a price is a whole number), the ids come only from Stripe, and the five
// functions that read a request body read only named fields, which a list does not have.
// The other five breaks change nothing at all, so no check can tell them apart from the code: line 46 (an address with
// nothing after "https://": the address reader refuses it anyway), line 95 (production's address check failing: Cuvori's
// own address check never fails), line 270 (the last piece of a shortened text: the length limits already stop before it),
// line 339 (an empty value: the next line leaves it out the same way, as an object with nothing in it) and line 408 (no
// Stripe key: the next step refuses with the same words). In the second check of 17 December 2026 they gave the same answers
// as the code for 231,544, 229,527, 400,000 and 300,000 inputs, and for each of four kinds of key.
// Run: node tests/attack-check-dec17b.mjs   (TARGET=<folder> checks another copy)
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// ---------- a child: a key read when the code starts, so in a process of its own ----------
if (process.env.DEC17B_CHILD === "key") {
  const logs = []; console.error = (...a) => logs.push(a.map(String).join(" ").slice(0, 300));
  for (const k of ["warn", "log", "info"]) console[k] = () => {};
  const lib = await import(process.env.DEC17B_LIB);
  let r; try { await lib.stripe("GET", "/account"); r = { went: true }; } catch (e) { r = { status: e.status, code: e.code, message: e.message }; }
  process.stdout.write("@@RESULT@@" + JSON.stringify({ mode: lib.STRIPE_MODE, ...r, log: logs.filter(l => /Payments paused/.test(l)) }));
  process.exit(0);
}

const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, users, hooks, req, call, mk, fns, pay, signed, reset } = H;
const LIB = H.F + "../lib/cuvori.mjs";
const lib = await import(LIB);
const fx = await fns();
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
console.error = () => {};
STRIPE.balance = 50_000_000_000;
const RealDate = Date; let skew = 0;
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length === 0) super(RealDate.now() + skew); else super(...a); } static now() { return RealDate.now() + skew; } };
const later = (min) => { skew += min * 60e3; };
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(() => { if (Number(ms) > 0) skew += Number(ms); fn(...args); }, 0);
// one request whose answer is lost (it went through, the connection dropped) or that Stripe refuses with a server error;
// and every request to Stripe, with what was sent
const FAULT = { pred: null, how: null, hit: 0 }, SENT = [];
const innerFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes("api.stripe.com")) SENT.push({ url: u, method: String(init.method || "GET"), body: typeof init.body === "string" ? init.body : "" });
  if (FAULT.pred && FAULT.pred(u, init)) {
    FAULT.pred = null; FAULT.hit++;
    if (FAULT.how === "refused") return new Response(JSON.stringify({ error: { type: "api_error", message: "An unknown error occurred" } }), { status: 500, headers: { "content-type": "application/json" } });
    await innerFetch(url, init);
    const e = new TypeError("fetch failed"); e.cause = { code: "UND_ERR_SOCKET" }; throw e;
  }
  return innerFetch(url, init);
};
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { reset(); FAULT.pred = null; FAULT.hit = 0; V56.on = false; SENT.length = 0; } };
const transferPost = (u, init) => u.includes("api.stripe.com/v1/transfers") && init.method === "POST" && !u.includes("reversals");
const chargeOf = (pi) => STRIPE.charges[STRIPE.intents[pi].latest_charge];
const webhook = (ev) => call(fx.webhook, req("POST", "x", ev));
const hourly = () => call(fx.autoRelease, req("POST", "x", {}));
const checkout = (c) => call(fx.checkout, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
const approve = (c) => call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
const resolve = (c) => call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: c.id, decision: "release", note: "Cuvori looked at the chat and the files." } }));
const completed = (s) => signed({ type: "checkout.session.completed", data: { object: s } });
const mk2 = (o = {}) => mk({ pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14, ...o });
const mk1 = (o = {}) => mk({ pricing_version: 1, commission_bps: 0, commission_cents: 0, auto_days: 7, ...o });
const PLANS = [["plan 1", mk1, 1], ["plan 2", mk2, 2]];
const row = (c) => DB.contracts.find(x => x.id === c.id) || c;
const atFreelancer = (c) => STRIPE.transfers.filter(t => t.metadata.contract_id === c.id).reduce((a, t) => a + t.amount - t.amount_reversed, 0);
async function fund2(c) { const r = await checkout(c); if (r.status !== 200) throw new Error("checkout " + r.status); const s = pay(c.stripe_checkout_id); const w = await webhook(completed(s)); if (w.status !== 200) throw new Error("payment notice " + w.status); return s; }
const ready = () => { STRIPE.accounts.acct_1EditorAAAAAAAA.payouts_enabled = true; DB.payout_details.find(p => p.id === users.ed.id).stripe_payouts_enabled = true; };
const disputed = (c) => { const x = row(c); x.status = "disputed"; x.dispute_by = users.cl.id; x.disputed_at = new Date().toISOString(); };
const dashRefund = (pi, amount) => { const ch = chargeOf(pi); ch.amount_refunded += amount; STRIPE.balance -= amount;
  STRIPE.refunds.push({ id: "re_dash" + Math.random().toString(36).slice(2, 10), created: Date.now() / 1000, amount, contract: null, metadata: {}, payment_intent: pi, charge: ch.id, status: "succeeded" }); };
const refundedEvent = (pi) => { const ch = chargeOf(pi); return signed({ type: "charge.refunded", data: { object: { id: ch.id, object: "charge", payment_intent: pi, amount: ch.amount, amount_refunded: ch.amount_refunded, refunded: ch.amount_refunded >= ch.amount, currency: "eur" } } }); };
const sends = async (ev) => { const got = []; for (let i = 0; i < 4; i++) { const r = await webhook(ev()); got.push(r.status); if (r.status === 200) break; later(60); } return got; };
const hours = async (n) => { for (let i = 0; i < n; i++) { later(60); await hourly(); } };
const show = (c) => { const x = row(c); return `${x.status}, paid in ${x.funded_cents}, paid out ${x.released_cents}, back ${x.refunded_cents}; at the freelancer ${atFreelancer(c)}`; };
const told = (c) => DB.order_events.filter(e => e.order_id === c.id).map(e => e.event);

// ---------- R1: a payout or decision under way, then the whole payment refunded in the Stripe dashboard ----------
for (const [name, mkX, plan] of PLANS) for (const step of ["the client approves", "Cuvori decides: release"]) for (const how of ["lost", "refused"]) {
  await guard(`R1 [${name}] ${step}, ${how}`, async () => {
    V56.on = plan === 2; ready();
    const c = mkX({ amount_cents: 10000, price: 100 }); const s = await fund2(c); const pi = s.payment_intent;
    let a;
    FAULT.how = how;
    if (step === "the client approves") { row(c).status = "delivered"; FAULT.pred = transferPost; a = await approve(c); }
    else { row(c).status = "funded"; disputed(c); FAULT.pred = transferPost; a = await resolve(c); }
    FAULT.pred = null;
    const under = row(c).status;
    later(15);
    const ch = chargeOf(pi); dashRefund(pi, ch.amount - ch.amount_refunded);
    const w = await sends(() => refundedEvent(pi));
    const right = row(c).status;
    await hours(4);
    const x = row(c), notes = String(x.money_error || ""), paid = atFreelancer(c);
    if (how === "lost") {
      // the payout went through: the Order is finished as paid out, and says the money went out twice; never "refunded"
      vuln(!["releasing", "resolving"].includes(under) || w[w.length - 1] !== 200 || right === "refunded" || told(c).includes("refunded") || x.status !== "completed" || x.released_cents !== 10000 || paid <= 0 || !/had already been paid/.test(notes),
        `R1 [${name}] ${step}, the payout made with its answer lost (${a.status}, the Order ${under}); the whole payment refunded in the Stripe dashboard (${w.join("/")}): right after -> ${right}; after the hourly runs: ${show(c)}; told: ${told(c).filter(e => ["refunded", "released", "completed", "disputed"].includes(e)).join(", ") || "nothing"}; money went out twice said: ${/had already been paid/.test(notes) ? "yes" : "NO"} (must: completed, paid out 100.00, never "refunded", money out twice said)`);
    } else {
      // the payout never went through: the Order ends refunded, nothing at the freelancer, and its note says the refund was made outside Cuvori
      vuln(!["releasing", "resolving"].includes(under) || w[w.length - 1] !== 200 || x.status !== "refunded" || paid !== 0 || x.refunded_cents !== 10000 || !notes.includes(`made outside Cuvori on payment ${pi}`),
        `R1 [${name}] ${step}, Stripe refused the payout with a server error (${a.status}, the Order ${under}); the whole payment refunded in the Stripe dashboard (${w.join("/")}): after the hourly runs: ${show(c)}; the note names the refund made outside Cuvori: ${notes.includes(`made outside Cuvori on payment ${pi}`) ? "yes" : "NO"} (must: refunded, nothing at the freelancer, the refund made outside Cuvori said)`);
    }
  });
}

// ---------- R2: the ceiling on the card fee (10% + €1.00) ----------
await guard("R2", async () => {
  const quote = (processing) => (p) => ({ price_cents: p, processing_cents: processing(p), cuvori_cents: 0, total_cents: p + processing(p), currency: "EUR", payer: "client", percent: 10, fixed_cents: 100, schedule_id: 3, region: "ANY" });
  const slip = (pct, fixed) => (p) => Math.ceil((p + fixed) / (1 - pct / 100)) - p;
  const got = [];
  for (const [what, proc, price, allowed] of [["exactly 10% + €1.00", (p) => Math.ceil(p / 10) + 100, 1000, true], ["10% + €1.01", (p) => Math.ceil(p / 10) + 101, 1000, false],
    ["a fee row slipped to 3.25% + €2.50 (instead of €0.25), €10.00 Order", slip(3.25, 250), 1000, false], ["the same slip on a €100.00 Order", slip(3.25, 250), 10000, true], ["10% + €9.99, €10.00 Order", (p) => Math.ceil(p / 10) + 999, 1000, false]]) {
    hooks.rpc = async (fn, args) => fn === "order_quote" ? [200, quote(proc)(args.p_price_cents)] : null;
    const c = mk({ amount_cents: price }); const before = Object.keys(STRIPE.sessions).length;
    const r = await checkout(c);
    const made = Object.keys(STRIPE.sessions).length !== before;
    const ok = allowed ? r.status === 200 && made : r.status === 503 && (r.json && r.json.code) === "payments_paused" && /far above any card rate/.test(r.json && r.json.error || "") && !made;
    got.push({ what, fee: proc(price), status: r.status, made, ok });
    reset();
  }
  vuln(got.some(g => !g.ok), `R2 the card fee asked: ${got.map(g => `${g.what} (fee ${(g.fee / 100).toFixed(2)}) -> ${g.status}${g.made ? ", Stripe page made" : ""}`).join("; ")} (must: up to 10% + €1.00 taken, anything above paused, no Stripe page made)`);
});

// ---------- R3: a Stripe organisation key in STRIPE_SECRET_KEY ----------
await guard("R3", async () => {
  const child = (key) => { const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, DEC17B_CHILD: "key", DEC17B_LIB: LIB, STRIPE_SECRET_KEY: key }, encoding: "utf8", timeout: 60000 });
    const m = /@@RESULT@@(.*)$/s.exec(r.stdout || ""); return m ? JSON.parse(m[1]) : { failed: (r.stderr || "").slice(0, 200) }; };
  const res = ["sk_org_live_51AbCdEf0123456789", "sk_org_test_51AbCdEf0123456789", "rk_org_live_51AbCdEf0123456789"].map(k => ({ k: k.slice(0, 12), ...child(k) }));
  const right = (x) => x.mode === null && x.status === 503 && x.code === "payments_paused" && /is not a secret key/.test(x.message || "") && !/space, a line break/.test(x.message || "") && x.log.some(l => /is not a Stripe secret key/.test(l));
  // and the key it is about: a real one with a space in it still says so
  const spaced = child("sk_live_51AbCdEf 0123456789");
  vuln(!res.every(right) || !/space, a line break/.test(spaced.message || ""),
    `R3 STRIPE_SECRET_KEY an organisation key -> ${res.map(x => `${x.k}…: ${x.status} ${x.failed || String(x.message || "").replace(/^Payments are paused: the Stripe key in Netlify \(STRIPE_SECRET_KEY\) /, "").slice(0, 70)}`).join("; ")}; a secret key with a space in it -> ${String(spaced.message || spaced.failed || "").replace(/^Payments are paused: the Stripe key in Netlify \(STRIPE_SECRET_KEY\) /, "").slice(0, 60)} (must: "is not a secret key" for each organisation key, in the answer and the log)`);
});

// ---------- R4: nothing empty is sent to Stripe ----------
await guard("R4", async () => {
  const email = users.cl.email;
  users.cl.email = null;
  let pageBody = "";
  try {
    const c = mk({ amount_cents: 10000 }); SENT.length = 0;
    const r = await checkout(c);
    pageBody = (SENT.find(s => s.method === "POST" && /\/v1\/checkout\/sessions$/.test(s.url)) || {}).body || "";
    var pageStatus = r.status;
  } finally { users.cl.email = email; }
  SENT.length = 0;
  await lib.stripe("POST", "/checkout/sessions/cs_test_dec17b/expire", { gone: null, metadata: { order: "x", left: null } }).catch(() => null);
  const own = (SENT.find(s => /cs_test_dec17b/.test(s.url)) || {}).body || "";
  const pairs = decodeURIComponent(own).split("&");
  vuln(pageStatus !== 200 || !pageBody || /customer_email=/.test(pageBody) || /=null(&|$)/.test(decodeURIComponent(pageBody)) || pairs.some(p => /^gone=|^metadata\[left\]=/.test(p)) || !pairs.includes("metadata[order]=x"),
    `R4 a client account with no email address opens the payment page -> ${pageStatus}; Stripe was sent ${/customer_email=/.test(pageBody) ? JSON.stringify(/customer_email=[^&]*/.exec(pageBody)[0]) : "no customer_email"}; a request with empty values sent as ${JSON.stringify(decodeURIComponent(own).slice(0, 120))} (must: empty values left out, never the text "null")`);
});

// ---------- R5 to R9: the small rules, on their own ----------
await guard("R5", async () => {
  const a = lib.moneyUnchanged({ funded_cents: null, amount_cents: 5000 }), b = lib.moneyUnchanged({ funded_cents: 0, amount_cents: null }), c = lib.moneyUnchanged({ funded_cents: 2500, amount_cents: 5000 });
  vuln(a !== "funded_cents=is.null&amount_cents=eq.5000" || b !== "funded_cents=eq.0&amount_cents=is.null" || c !== "funded_cents=eq.2500&amount_cents=eq.5000",
    `R5 the filter that finds an Order only while its money is unchanged -> no value paid in: ${a}; no price: ${b}; both: ${c} (must: is.null for no value, never eq.0)`);
});
await guard("R6", async () => {
  const held = lib.heldCents({ status: "funded", amount_cents: 10000, funded_cents: 10000, released_cents: -500, refunded_cents: -300 });
  const owed = lib.owedCents({ status: "funded", amount_cents: 10000, funded_cents: -2000 });
  const fine = lib.heldCents({ status: "funded", amount_cents: 10000, funded_cents: 10000, released_cents: 2500, refunded_cents: 1500 });
  vuln(held !== 10000 || owed !== 0 || fine !== 6000,
    `R6 counters below 0 -> held ${held}, still owed ${owed}; the usual counters -> held ${fine} (must: 10000, 0 and 6000: a negative counter counts as 0, never as money held or owed)`);
});
await guard("R7", async () => {
  const cases = [[10000, 10000], [100.5, null], ["10000", null], [0, null], [-5, null], [null, null], [Infinity, null]];
  const got = cases.map(([v]) => lib.centsOf({ amount_cents: v }));
  vuln(cases.some(([, want], i) => got[i] !== want),
    `R7 the price an Order is read as -> ${cases.map(([v], i) => `${typeof v === "string" ? JSON.stringify(v) : String(v)}: ${JSON.stringify(got[i])}`).join(", ")} (must: only a whole number of cents above 0)`);
});
await guard("R8", async () => {
  const acct = [["acct_" + "A".repeat(64), true], ["acct_" + "A".repeat(65), false], ["acct_" + "A".repeat(8), true], ["acct_" + "A".repeat(7), false], ["acct_1Ab_cdEFgh", false]];
  const pis = [["pi_3AbCdEf0123", true], ["pi_" + "a".repeat(237), true], ["pi_" + "a".repeat(238), false], ["pi_abc.def1", false], ["pi_abc,def1", false], ["pi_ab(cd)ef", false], ["pi_ab-cdef", false]];
  const bad = [...acct.filter(([s, w]) => lib.isAcct(s) !== w).map(([s]) => s), ...pis.filter(([s, w]) => lib.isPi(s) !== w).map(([s]) => s)];
  vuln(bad.length > 0, `R8 Stripe ids taken or refused wrongly: ${bad.length ? bad.map(s => s.length > 24 ? s.slice(0, 10) + `…(${s.length})` : s).join(", ") : "none"} (must: an account id of 8 to 64 letters and digits; a PaymentIntent id of letters, digits and "_" only, up to 240)`);
});
await guard("R9", async () => {
  const read = (raw) => lib.readJson(new Request("https://cuvori.test/x", { method: "POST", body: raw, headers: { "content-type": "application/json" } }));
  const got = { list: await read(`[{"contract_id":"x"}]`), nul: await read("null"), num: await read("5"), obj: await read(`{"contract_id":"x"}`) };
  vuln(Array.isArray(got.list) || JSON.stringify(got.list) !== "{}" || JSON.stringify(got.nul) !== "{}" || JSON.stringify(got.num) !== "{}" || got.obj.contract_id !== "x",
    `R9 request bodies read -> a list: ${JSON.stringify(got.list)}; null: ${JSON.stringify(got.nul)}; a number: ${JSON.stringify(got.num)}; an object: ${JSON.stringify(got.obj)} (must: only an object is read; anything else is an empty request)`);
});

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
