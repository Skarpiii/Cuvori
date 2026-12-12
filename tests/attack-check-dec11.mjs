// Check of 11 December 2026 (lines 401-595 of netlify/lib/cuvori.mjs, broken on purpose one rule at a time).
// 1. Refunds of a payment Stripe holds apart (funds segregation, switched off today) were sent with the normal API version,
//    while Stripe's guide asks for the preview version on "any API request relevant to the allocated funds" and says refunds
//    draw from that money first. Should Stripe refuse such a refund without it, the client was never refunded: the Order
//    stayed "resolving", the client read "Something went wrong", and the hourly runs did not help. Now a refund of a payment
//    held apart carries the preview version, like the payouts linked to it; every other refund keeps the normal version.
//    R1 the freelancer gives the Order back, R2 a 50/50 decision, R3 today's prices (never held apart), R4 a card Stripe
//    can't hold apart, R5 a top-up not held apart next to a payment held apart, R6 a late payment, R7 the setting turned off
//    after the payment, R8 a refund made again after an earlier try of it failed at Stripe.
// 2. Rules that were right but that no test would notice if they broke (each now has a check that fails on its break):
//    G1 a webhook notice when the webhook secret is missing, G2 reading Stripe's Fees report (signs, one decimal, quotes,
//    currencies, unreadable or zero fees, a file Stripe can't give), G3 lines added from Stripe's record keep Stripe's fee
//    empty under standalone fees, G4 which cards are held apart, G5 Stripe addresses, G6 Stripe's "retry" header, G7 the
//    answers to a payout of money held apart, G8 Stripe's refusal codes whatever their wording.
// Run: node tests/attack-check-dec11.mjs   (TARGET=<folder> checks another copy)
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DB, STRIPE, V56, hooks, req, call, mk, reset, fns, pay, signed, fsReset, FS_HEADER, users, F } from "./fn-harness.mjs";
const lib = await import(F + "../lib/cuvori.mjs");
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(x => (x && x.message) || String(x)).join(" "));
const OFF = () => { delete process.env.STRIPE_FUNDS_SEGREGATION; delete process.env.STRIPE_FS_WHERE; STRIPE.fs = null; };
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${e && e.stack ? e.stack.split("\n").slice(0, 2).join(" ") : e}`); } finally { reset(); OFF(); } };
const fx = await fns();
V56.on = true;
STRIPE.balance = 50_000_000_000;
const RealDate = Date; let skew = 0;
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length === 0) super(RealDate.now() + skew); else super(...a); } static now() { return RealDate.now() + skew; } };
const later = (min) => { skew += min * 60e3; };
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(() => { if (Number(ms) > 0) skew += Number(ms); fn(...args); }, 0);
const NORMAL = "2024-06-20";
const DAY_S = 86400, nowS = () => Math.floor(Date.now() / 1000);
const ON = (opts) => { process.env.STRIPE_FUNDS_SEGREGATION = "on"; fsReset(opts); };
const mk1 = (o = {}) => mk({ pricing_version: 1, commission_bps: 0, commission_cents: 0, auto_days: 7, ...o });
const mk2 = (o = {}) => mk({ pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14, ...o });
const row = (c) => DB.contracts.find(x => x.id === c.id) || c;
const chargeOf = (pi) => STRIPE.charges[STRIPE.intents[pi].latest_charge];
const isHeld = (pi) => { const ch = chargeOf(pi); return !!(ch && ch.allocated_funds && ch.allocated_funds.enabled); };
const heldLeft = (pi) => { const ch = chargeOf(pi); return ch && ch.allocated_funds && ch.allocated_funds.enabled ? ch.allocated_funds.balance.available + ch.allocated_funds.balance.pending : 0; };
const back = (c) => STRIPE.refunds.filter(r => r.contract === c.id && !(r.metadata && ["fee_surplus", "late_payment"].includes(r.metadata.kind))).reduce((a, r) => a + r.amount, 0);
const sent = (c) => STRIPE.transfers.filter(t => t.metadata && t.metadata.contract_id === c.id).reduce((a, t) => a + t.amount - (t.amount_reversed || 0), 0);
const checkout = (c) => call(fx.checkout, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
const webhook = (s) => call(fx.webhook, req("POST", "x", signed({ type: "checkout.session.completed", data: { object: s } })));
const approve = (c) => call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
const giveBack = (c) => call(fx.cancel, req("POST", "x", { token: "tok_ed", body: { contract_id: c.id } }));
const resolve = (c, decision, extra = {}) => call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: c.id, decision, note: "Cuvori looked at the chat and the files.", ...extra } }));
const hourly = () => call(fx.autoRelease, req("POST", "x", {}));
const ready = (yes) => { STRIPE.accounts.acct_1EditorAAAAAAAA.payouts_enabled = yes; DB.payout_details.find(p => p.id === users.ed.id).stripe_payouts_enabled = yes; };
async function payFor(c, opts = {}) {
  const r = await checkout(c); if (r.status !== 200) throw new Error("payment page " + r.status + " " + JSON.stringify(r.json));
  const s = pay(c.stripe_checkout_id, opts); const w = await webhook(s);
  return { s, pi: s.payment_intent, w };
}
// the refund requests since a point, by API version
const refundVersions = (from) => STRIPE.versions.slice(from).filter(v => v.method === "POST" && v.path === "/refunds").map(v => v.version);
const previewAsked = (from) => STRIPE.versions.slice(from).filter(v => v.version === FS_HEADER).length;
// What Stripe could do with a refund of money held apart sent without the preview version (its guide does not say): refuse it
const REFUSE_WITHOUT_PREVIEW = (path, method, p, hd) => {
  if (!(method === "POST" && path === "/refunds")) return null;
  const pi = STRIPE.intents[p.get("payment_intent")], ch = pi && STRIPE.charges[pi.latest_charge];
  if (ch && ch.allocated_funds && ch.allocated_funds.enabled && !(hd && hd.version === FS_HEADER))
    return [400, { error: { type: "invalid_request_error", message: "Refunds of allocated funds must be sent with the allocated_funds_preview header" } }];
  return null;
};

// ---------- R1 the freelancer gives back an Order whose payment is held apart ----------
await guard("R1", async () => {
  ON(); ready(true);
  const c = mk2({ amount_cents: 10000 }); const { pi } = await payFor(c);
  const held0 = isHeld(pi);
  hooks.stripe = REFUSE_WITHOUT_PREVIEW; const from = STRIPE.versions.length;
  const r = await giveBack(c);
  await hourly(); await hourly();
  const v = refundVersions(from);
  vuln(!held0 || r.status !== 200 || row(c).status !== "refunded" || back(c) !== 10000 || heldLeft(pi) !== 0 || !v.length || v.some(x => x !== FS_HEADER),
    `R1 [held apart] the freelancer gives the Order back, Stripe refusing such refunds without the preview version -> ${r.status} ${JSON.stringify(r.json).slice(0, 90)}; Order ${row(c).status}, the client got back ${back(c)}, still held apart ${heldLeft(pi)}; refunds sent with ${JSON.stringify(v)} (must be 200, refunded, 10000, 0, the preview version "${FS_HEADER}")`);
});
// ---------- R2 a 50/50 decision on an Order whose payment is held apart ----------
await guard("R2", async () => {
  ON(); ready(true);
  const c = mk2({ amount_cents: 10000 }); const { pi } = await payFor(c);
  const x = row(c); x.status = "disputed"; x.dispute_by = users.cl.id; x.disputed_at = new Date().toISOString();
  hooks.stripe = REFUSE_WITHOUT_PREVIEW; const from = STRIPE.versions.length;
  const r = await resolve(c, "split", { editor_percent: 50 });
  await hourly(); await hourly();
  const v = refundVersions(from);
  vuln(r.status !== 200 || row(c).status !== "completed" || back(c) !== 5000 || sent(c) !== 4750 || heldLeft(pi) !== 0 || !v.length || v.some(y => y !== FS_HEADER),
    `R2 [held apart] Cuvori's 50/50 decision, the same refusal -> ${r.status}; Order ${row(c).status}, the client got back ${back(c)}, the freelancer ${sent(c)}, still held apart ${heldLeft(pi)}; refunds sent with ${JSON.stringify(v)} (must be 200, completed, 5000, 4750, 0, the preview version)`);
});
// ---------- R3 today's prices: never held apart, so the refund keeps the normal version and nothing asks for the preview ----------
await guard("R3", async () => {
  ON();
  const c = mk1({ amount_cents: 10000 }); const { pi } = await payFor(c);
  const from = STRIPE.versions.length;
  const r = await giveBack(c);
  const v = refundVersions(from);
  vuln(isHeld(pi) || r.status !== 200 || back(c) !== 10000 || v.length !== 1 || v[0] !== NORMAL || previewAsked(from) !== 0,
    `R3 [today's prices, setting on] the freelancer gives the Order back -> ${r.status}, the client got back ${back(c)}; refunds sent with ${JSON.stringify(v)}, requests with the preview version ${previewAsked(from)} (must be 200, 10000, one refund with "${NORMAL}", none with the preview)`);
});
// ---------- R4 the new prices, a card Stripe can't hold apart: the refund keeps the normal version ----------
await guard("R4", async () => {
  ON();
  const c = mk2({ amount_cents: 10000 }); const { pi } = await payFor(c, { brand: "cartes_bancaires" });
  const from = STRIPE.versions.length;
  const r = await giveBack(c);
  const v = refundVersions(from);
  vuln(isHeld(pi) || r.status !== 200 || back(c) !== 10000 || v.length !== 1 || v[0] !== NORMAL,
    `R4 [new prices, a card Stripe can't hold apart] the freelancer gives the Order back -> ${r.status}, the client got back ${back(c)}; refunds sent with ${JSON.stringify(v)} (must be 200, 10000, one refund with "${NORMAL}")`);
});
// ---------- R5 a payment held apart and a top-up that is not: each refund with its own payment's version ----------
await guard("R5", async () => {
  ON(); ready(true);
  const c = mk2({ amount_cents: 10000 }); const a = await payFor(c);
  c.amount_cents += 5000; const b = await payFor(c, { brand: "cartes_bancaires" });
  hooks.stripe = REFUSE_WITHOUT_PREVIEW; const from = STRIPE.versions.length;
  const r = await giveBack(c);
  const by = STRIPE.versions.slice(from).filter(x => x.method === "POST" && x.path === "/refunds").length;
  const refunds = STRIPE.refunds.filter(x => x.contract === c.id);
  const of = (pi) => refunds.filter(x => x.payment_intent === pi).reduce((s, x) => s + x.amount, 0);
  const vOf = (pi) => { const i = STRIPE.versions.slice(from).filter(x => x.method === "POST" && x.path === "/refunds"); return i.map(x => x.version); };
  vuln(!isHeld(a.pi) || isHeld(b.pi) || r.status !== 200 || of(a.pi) !== 10000 || of(b.pi) !== 5000 || by !== 2 || !vOf().includes(FS_HEADER) || !vOf().includes(NORMAL),
    `R5 [a payment held apart and a top-up that is not] the freelancer gives the Order back -> ${r.status}; back from the payment held apart ${of(a.pi)}, from the top-up ${of(b.pi)}; refund requests ${by} with ${JSON.stringify(vOf())} (must be 200, 10000 and 5000, one with the preview version and one with "${NORMAL}")`);
});
// ---------- R6 a late payment held apart (the Order changed in the instant before the charge): it goes back in full ----------
await guard("R6", async () => {
  ON();
  const c = mk2({ amount_cents: 10000 }); await checkout(c); const s = pay(c.stripe_checkout_id);
  hooks.stripe = async (p, m, q, hd) => { if (m === "POST" && /\/capture$/.test(p)) { c.status = "cancelled"; return null; } return REFUSE_WITHOUT_PREVIEW(p, m, q, hd); };
  const from = STRIPE.versions.length;
  const w = await webhook(s); await hourly();
  const pi = s.payment_intent, v = refundVersions(from);
  const backLate = STRIPE.refunds.filter(r => r.payment_intent === pi).reduce((a, r) => a + r.amount, 0);
  vuln(!isHeld(pi) || backLate !== s.amount_total || !v.length || v.some(x => x !== FS_HEADER),
    `R6 [held apart] a late payment, the same refusal -> webhook ${w.status}; sent back ${backLate} of ${s.amount_total}; refunds sent with ${JSON.stringify(v)} (must be all of it, with the preview version)`);
});
// ---------- R7 the setting turned off after the payment: the payment is still held apart, its refund still needs the preview ----------
await guard("R7", async () => {
  ON(); ready(true);
  const c = mk2({ amount_cents: 10000 }); const { pi } = await payFor(c);
  delete process.env.STRIPE_FUNDS_SEGREGATION;
  hooks.stripe = REFUSE_WITHOUT_PREVIEW; const from = STRIPE.versions.length;
  const r = await giveBack(c);
  const v = refundVersions(from);
  vuln(!isHeld(pi) || r.status !== 200 || back(c) !== 10000 || !v.length || v.some(x => x !== FS_HEADER),
    `R7 [held apart, the setting turned off since] the freelancer gives the Order back -> ${r.status}, the client got back ${back(c)}; refunds sent with ${JSON.stringify(v)} (must be 200, 10000, the preview version)`);
});

// ---------- R8 a refund made again after an earlier try of it failed at Stripe (its key was used for another amount) ----------
await guard("R8", async () => {
  ON();
  const c = mk2({ amount_cents: 10000 }); const { pi } = await payFor(c);
  Object.assign(row(c), { status: "resolving", resolution: "refund", resolved_at: new Date().toISOString(), refund_cents: 6000, split_editor_cents: 4000 });
  // the step's first refund (25.00) failed at Stripe after its answer was lost, so its key was kept; its amount changed since
  const fid = "re_1Dec11Failed" + c.id.slice(0, 6);
  STRIPE.refunds.push({ id: fid, object: "refund", created: nowS() - 3600, amount: 2500, contract: c.id, metadata: { contract_id: c.id, reason: "" }, payment_intent: pi, status: "failed", failure_reason: "expired_or_canceled_card", currency: "eur" });
  const key = await lib.moneyKey(`refund:${c.id}:${pi}:0`);
  STRIPE.idem.set(key, { body: `payment_intent=${pi}&amount=2500&metadata%5Bcontract_id%5D=${c.id}`, status: 200, data: { id: fid, object: "refund", amount: 2500, status: "pending" } });
  hooks.stripe = REFUSE_WITHOUT_PREVIEW; const from = STRIPE.versions.length;
  let err = null; try { await lib.settle(row(c), null, "resolved_refund"); } catch (e) { err = e.message; }
  const made = STRIPE.refunds.filter(r => r.payment_intent === pi && r.status === "succeeded").reduce((a, r) => a + r.amount, 0);
  const v = refundVersions(from);
  vuln(!isHeld(pi) || err || made !== 3500 || !v.length || v.some(x => x !== FS_HEADER),
    `R8 [held apart] a refund decision of 60.00 whose first 25.00 failed at Stripe (its key kept, used for another amount), the same refusal -> ${err ? "stopped: " + err.slice(0, 80) : "carried out"}; refunded now ${made}; refunds sent with ${JSON.stringify(v)} (must be carried out, the other 35.00 refunded, with the preview version)`);
});

// ---------- G1 a webhook notice signed with an empty secret, when the webhook secret is missing in Netlify ----------
await guard("G1", async () => {
  const raw = JSON.stringify({ id: "evt_forged", type: "charge.dispute.created", data: { object: { id: "dp_forged", object: "dispute", charge: "ch_forged", amount: 10000, status: "needs_response" } } });
  const t = nowS(), sig = crypto.createHmac("sha256", "").update(`${t}.${raw}`).digest("hex");
  let direct; try { lib.verifyWebhook(raw, `t=${t},v1=${sig}`, ""); direct = "accepted"; } catch (e) { direct = "refused: " + e.message; }
  // the webhook itself, in a copy of Cuvori started without STRIPE_WEBHOOK_SECRET
  const here = path.dirname(fileURLToPath(import.meta.url));
  const CHILD = `
    const H = await import(${JSON.stringify(path.join(here, "fn-harness.mjs"))});
    delete process.env.STRIPE_WEBHOOK_SECRET; delete process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
    console.error = () => {};
    const fx = await H.fns();
    const raw = ${JSON.stringify(raw)}, sig = ${JSON.stringify(`t=${t},v1=${sig}`)};
    const r = await H.call(fx.webhook, H.req("POST", "x", { raw, headers: { "stripe-signature": sig } }));
    process.stdout.write(JSON.stringify({ status: r.status }));`;
  const p = spawnSync(process.execPath, ["--input-type=module", "-e", CHILD], { env: { ...process.env }, encoding: "utf8", timeout: 120000 });
  let child = null; try { child = JSON.parse(p.stdout); } catch {}
  vuln(direct !== "refused: webhook not configured" || !child || child.status !== 400,
    `G1 the webhook secret missing in Netlify, a notice signed with an empty secret (anyone can make that signature) -> the signature check: ${direct}; the webhook answers ${child ? child.status : "nothing (" + String(p.stderr).slice(0, 120) + ")"} (must be refused: "webhook not configured", 400)`);
});

// ---------- G2 Stripe's Fees report, read exactly ----------
const REPORT = "all_fees.incurred_at.itemized.2", HEAD = "incurred_by,incurred_by_type,amount,tax,currency\n";
let nfee = 0;
async function feeFrom(csv, currency = "EUR") {
  nfee++;
  const id = `ch_1Dec11Fee${nfee}AAAA`, created = nowS() - 5 * DAY_S, run = `frr_1Dec11Run${nfee}AAAA`, file = `file_1Dec11File${nfee}AAAA`;
  STRIPE.reports.end = nowS() - 3600; STRIPE.reports.instant = false;
  STRIPE.reports.runs.length = 0;
  STRIPE.reports.runs.push({ id: run, object: "reporting.report_run", report_type: REPORT, status: "succeeded", parameters: { interval_start: created - 30 * DAY_S, interval_end: nowS() - 7200 },
    result: { id: file, object: "file", url: `https://files.stripe.com/v1/files/${file}/contents` } });
  if (csv != null) STRIPE.files[file] = csv.replaceAll("CH", id);
  try { return await lib.reportedFee({ id, created, balance_transaction: { id: "txn_1Dec11AAAA", created, fee: 0 } }, currency); }
  catch (e) { return "THREW: " + e.message; }
}
await guard("G2", async () => {
  const cases = [
    ["a fee written with one decimal (1.4 and 0.1 tax)", HEAD + "CH,charge,1.4,0.1,eur\n", 150],
    ["a fee credit written with a minus (0.25, then -0.10)", HEAD + "CH,charge,0.25,0.00,eur\nCH,charge,-0.10,0.00,eur\n", 15],
    ["a fee credit that makes it 0 (0.25, then -0.25)", HEAD + "CH,charge,0.25,0.00,eur\nCH,charge,-0.25,0.00,eur\n", null],
    ["cells in quotes with commas and a line break, another column order", 'fee_description,currency,amount,"incurred_by",tax,incurred_by_type\r\n"Card, ""domestic""\r\nfee",eur,0.25,CH,0.05,charge\r\n"x",eur,1.40,CH,0.00,charge\r\n', 170],
    ["two currencies on the same payment", HEAD + "CH,charge,0.25,0.00,eur\nCH,charge,0.25,0.00,usd\n", null],
    ["the fee in USD, the Order in EUR", HEAD + "CH,charge,0.25,0.00,usd\n", null],
    ["an amount Cuvori can't read (1,40)", HEAD + 'CH,charge,"1,40",0.00,eur\n', null],
    ["a row shorter than the header (no tax, no currency)", HEAD + "CH,charge,0.25\n", null],
    ["a fee of 0.00", HEAD + "CH,charge,0.00,0.00,eur\n", null],
    ["a file Stripe can't give (404)", null, "THREW: Stripe's Fees report could not be read (HTTP 404)"],
  ];
  for (const [label, csv, want] of cases) {
    const got = await feeFrom(csv);
    vuln(got !== want, `G2 Stripe's Fees report: ${label} -> ${JSON.stringify(got)} (must be ${JSON.stringify(want)}${want === null ? ": not known, never taken as Stripe's fee" : ""})`);
  }
});

// ---------- G3 a payment's line added from Stripe's record under standalone fees: Stripe's fee empty, never 0 ----------
for (const [label, make] of [["today's prices", mk1], ["the new prices", mk2]]) {
  await guard(`G3 ${label}`, async () => {
    STRIPE.reports.runs.length = 0; STRIPE.reports.instant = false; STRIPE.reports.end = 0;
    const c = make({ amount_cents: 10000 }); await payFor(c, { standalone: true, fee: 175 });
    c.amount_cents += 5000; if (make === mk1) Object.assign(c, { price: 150 });
    const b = await payFor(c, { standalone: true, fee: 100 });
    const pi = b.pi, had = DB.order_payments.find(p => p.provider_ref === pi && p.kind === "fund");
    // the top-up's line is lost (a database error after it was counted): the hourly run adds it from Stripe's record
    DB.order_payments.splice(DB.order_payments.indexOf(had), 1);
    chargeOf(pi).created -= 600; for (const k of DB.money_keys) if (k.scope === "apply:" + pi) k.created_at = new Date(Date.now() - 600e3).toISOString();
    await hourly();
    const line = DB.order_payments.find(p => p.provider_ref === pi && p.kind === "fund");
    vuln(!had || !line || line.provider_fee_cents != null,
      `G3 [${label}, standalone fees] a top-up's line added again from Stripe's record -> line ${!!line}, Stripe's fee on it ${line ? JSON.stringify(line.provider_fee_cents) : "-"} (must be empty: not known yet, never 0)`);
  });
}

// ---------- G4 which cards are held apart ----------
await guard("G4", async () => {
  // (the page takes only Visa, Mastercard and American Express: it blocks Discover's network, and Diners, JCB, UnionPay and
  // Elo with it)
  for (const where of ["checkout", "capture"]) for (const brand of ["visa", "mastercard", "amex"]) {
    ON(); if (where === "capture") process.env.STRIPE_FS_WHERE = "capture";
    const c = mk2({ amount_cents: 10000 }); const { pi } = await payFor(c, { brand });
    vuln(!isHeld(pi) || row(c).status !== "funded", `G4 [setting on, asked ${where === "capture" ? "before the charge" : "on the payment page"}] ${brand === "amex" ? "an American Express" : "a " + brand} payment -> held apart ${isHeld(pi)}, Order ${row(c).status} (must be held apart, funded)`);
    OFF();
  }
  // a card Stripe can't hold apart (one the page could not block), Stripe refusing to charge it while it is asked to hold it apart
  ON({ unsupported: "refuse" });
  const c = mk2({ amount_cents: 10000 }); const from = STRIPE.versions.length; const { pi } = await payFor(c, { brand: "cartes_bancaires" });
  const dropped = STRIPE.versions.slice(from).filter(v => v.method === "POST" && v.path === `/payment_intents/${pi}`).length;
  vuln(isHeld(pi) || row(c).status !== "funded" || STRIPE.intents[pi].status !== "succeeded" || dropped !== 1,
    `G4 [setting on] a cartes_bancaires payment (Stripe holds apart only Visa, Mastercard, American Express, Discover) -> held apart ${isHeld(pi)}, Order ${row(c).status}, payment ${STRIPE.intents[pi].status}, requests asking Stripe not to hold it apart ${dropped} (must be not held apart, funded, charged, 1)`);
});

// ---------- G5 only Stripe's own addresses are asked ----------
await guard("G5", async () => {
  const bad = ["/charges/ch_1Dec11AAAA?expand=x", "/../account", "/charges/ch-1Dec11", "charges", "/Charges", "/charges/", "/charges/ch_1Dec11AAAA/", "/charges/ch_1Dec11AAAA#x", "/charges/ch_1Dec11AAAA/../../account"];
  for (const p of bad) {
    const n = STRIPE.versions.length; let said;
    try { await lib.stripe("GET", p); said = "asked"; } catch (e) { said = e.message; }
    vuln(said !== "bad Stripe path" || STRIPE.versions.length !== n, `G5 a request to ${JSON.stringify(p)} -> ${JSON.stringify(said)}, requests that reached Stripe ${STRIPE.versions.length - n} (must be "bad Stripe path", none)`);
  }
});

// ---------- G6 Stripe's "retry" header on an answer that is not a server error: the retry key is kept ----------
await guard("G6", async () => {
  const c = mk2({ amount_cents: 10000 }); const { pi } = await payFor(c);
  const keys = []; const f0 = globalThis.fetch; let first = true;
  globalThis.fetch = async (u, init = {}) => {
    if (/api\.stripe\.com\/v1\/refunds$/.test(String(u)) && (init.method || "GET") === "POST" && new URLSearchParams(String(init.body || "")).get("payment_intent") === pi) {
      keys.push((init.headers || {})["Idempotency-Key"]);
      if (first) { first = false; return new Response(JSON.stringify({ error: { type: "invalid_request_error", code: "lock_timeout", message: "This object cannot be accessed right now because another API request or Stripe process is currently accessing it." } }), { status: 429, headers: { "content-type": "application/json", "Stripe-Should-Retry": "true" } }); }
    }
    return f0(u, init);
  };
  try {
    const r = await giveBack(c); later(70); await hourly(); later(70); await hourly();
    vuln(keys.length < 2 || !keys[0] || keys[1] !== keys[0] || back(c) !== 10000,
      `G6 a refund answered 429 with Stripe's "retry" header (Stripe-Should-Retry: true), then tried again -> first answer ${r.status}; retry keys ${JSON.stringify(keys.map(k => k ? k.slice(-10) : k))}; the client got back ${back(c)} (must be the same key both times, 10000 back once)`);
  } finally { globalThis.fetch = f0; }
});

// ---------- G7 a payout of money held apart: Stripe's answers about its key, and a balance too low ----------
for (const [label, answer, wantStatus, wantText] of [
  ["Stripe says the key was used for another request (400 idempotency_error)", [400, { error: { type: "idempotency_error", message: "Keys for idempotent requests can only be used with the same parameters they were first used with." } }], 409, /has not confirmed an earlier try/],
  ["Stripe says another request with the key is still running (409)", [409, { error: { type: "invalid_request_error", code: "idempotency_key_in_use", message: "There is currently another in-progress request using this idempotent key. Please try again later." } }], 503, /did not answer/],
  ["Stripe's code balance_insufficient, in other words", [400, { error: { type: "invalid_request_error", code: "balance_insufficient", message: "The balance is too low for this transfer." } }], 409, /still settling/],
]) {
  await guard(`G7 ${label}`, async () => {
    ON(); ready(true);
    const c = mk2({ amount_cents: 10000 }); const { pi } = await payFor(c); row(c).status = "delivered";
    hooks.stripe = (p, m) => (m === "POST" && p === "/transfers" ? answer : null);
    const r = await approve(c);
    const msg = String((r.json && (r.json.error || r.json.message)) || "");
    vuln(!isHeld(pi) || r.status !== wantStatus || !wantText.test(msg) || sent(c) !== 0,
      `G7 [held apart] the client approves; ${label} -> ${r.status} ${JSON.stringify(msg.slice(0, 90))}; paid out ${sent(c)} (must be ${wantStatus}, ${wantText}, nothing paid out)`);
  });
}

// ---------- G8 Stripe's refusal codes, whatever the wording of its message ----------
await guard("G8 too old", async () => {
  const c = mk2({ amount_cents: 10000 }); await payFor(c);
  hooks.stripe = (p, m) => (m === "POST" && p === "/refunds" ? [400, { error: { type: "invalid_request_error", code: "charge_expired_for_refund", message: "This charge can no longer be refunded." } }] : null);
  const r = await giveBack(c);
  vuln(r.status !== 409 || (r.json && r.json.code) !== "refund_impossible",
    `G8 a refund refused with Stripe's code charge_expired_for_refund, in other words -> ${r.status} ${JSON.stringify(r.json && r.json.code)} (must be 409 refund_impossible: the client is owed it, to be paid another way)`);
});
await guard("G8 chargeback", async () => {
  // a late payment (the Order changed in the instant before the charge) whose client opens a chargeback as Cuvori refunds it
  const c = mk1({ amount_cents: 10000 }); await checkout(c); const s = pay(c.stripe_checkout_id);
  hooks.stripe = async (p, m) => {
    if (m === "POST" && /\/capture$/.test(p)) { c.status = "cancelled"; return null; }
    if (m === "POST" && p === "/refunds") { const ch = chargeOf(s.payment_intent); STRIPE.disputes[ch.id] = { id: "dp_1Dec11AAAA", status: "needs_response", amount: ch.amount, charge: ch.id, payment_intent: s.payment_intent }; return [400, { error: { type: "invalid_request_error", code: "charge_disputed", message: "This payment cannot be refunded right now." } }]; }
    return null;
  };
  const w = await webhook(s);
  const n = String(row(c).money_error || "");
  vuln(w.status !== 200 || !/opened a chargeback/.test(n) || /by hand/.test(n),
    `G8 a late payment's refund refused with Stripe's code charge_disputed, in other words, the chargeback just opened -> webhook ${w.status}; the Order's note ${JSON.stringify(n.slice(0, 140))} (must be 200, and the note: Cuvori waits for the bank's decision)`);
});

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`${bad} vulnerable, ${out.length - bad} safe`);
process.exitCode = bad ? 1 : 0;
