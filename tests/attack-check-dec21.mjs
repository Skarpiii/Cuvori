// Check of 21 December 2026: lines 423-809 of netlify/lib/cuvori.mjs (FS_PREVIEW_VERSION to databaseKeyRefused) as they are
// after updates 85 and 86. Each rule, each part of a joined condition, list and pattern piece and text was broken on purpose
// (292 breaks, each run against the library's 81 tests until one noticed it): 258 were noticed. Of the 34 that were not,
// ten change what the code does and only the check's own simulations noticed them; each check below fails on its break.
// (An eleventh the simulations noticed, a Fees report row of something that is not a payment kept in the list read from
// the report, changes nothing any caller sees: a payment's fee is looked up by the payment's own id, ch_ or py_.)
// H1 the cards Stripe holds apart: Visa, Mastercard, American Express (written "amex" or "american_express") and Discover,
//    whatever the capital letters; no other network.
// H2 Stripe not reachable (refused, no connection, no answer within 8 seconds, a request that could not be sent): said as
//    "Could not reach the payment provider (...)", marked as Stripe not answering, and never with the key in it.
// H3 an answer that can't be read keeps its status (500: Stripe's side; 200: a success Cuvori cannot read, at its path).
// H4 an error answer without Stripe's error object (400 with {}): still Stripe's error (an object, its status), so it is
//    never taken for Cuvori's own sentence.
// H5 a cell of the Fees report with a doubled quote inside keeps the quote: an amount written "1""5" can't be read (the
//    payment's fee stays unknown), never 15.00; a quoted description with quotes and commas inside changes nothing.
// H6 the Fees report's lines may end with a carriage return alone, or with CR LF: the fee is read either way, also when
//    the amount is the last column.
// H7 the Fees report Cuvori asks for carries the five columns, incurred_by_type among them (without it, rows of other
//    kinds would be counted as the payment's fee).
// H8 a notice whose id is not a Stripe event id is never written down as received.
// H9 the notices found missing are looked up in the database 100 at a time (250 -> 3 questions, not 25).
// H10 a list that goes on beyond 2,000: counted from 15 days back, and the admin's note names that date.
// J0 SETUP.md Part 5: "still being recorded" also while Stripe is still processing the card payment; and a payment Cuvori
//    has to send back is one its Order can no longer take (cancelled, already paid, changed so the amount no longer
//    matches, or no longer there), not only "cancelled or changed" (check of 20 December 2026, second round).
// J1 each of those four: answered 500 while Stripe's fee on it is not known, its refund on the hourly run's list, the
//    notice counted as received; another Order due is paid out on its date.
// Run: node tests/attack-check-dec21.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, users, hooks, req, call, mk, fns, signed, reset, fund, pay, past, onlyDue } = H;
const lib = await import(H.F + "../lib/cuvori.mjs");
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const fx = await fns();
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(String).join(" ").slice(0, 300));
STRIPE.balance = 50_000_000_000;
const KEY = process.env.STRIPE_SECRET_KEY;
// Stripe's answers for one made-up path only, so the checks of test or live and of the Stripe account still go through
const PATH = "/dec_twentyone";
const NET = { fail: null, page: null };
const innerFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.hostname === "api.stripe.com" && u.pathname === "/v1" + PATH) {
    if (NET.fail) throw NET.fail();
    if (NET.page) return new Response(NET.page.body, { status: NET.page.status, headers: { "content-type": "text/html" } });
  }
  return innerFetch(url, init);
};
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { reset(); V56.on = false; NET.fail = null; NET.page = null; STRIPE.events = []; } };
const now = () => Math.floor(Date.now() / 1000);
const DAY = 86400;
const ask = async () => { try { await lib.stripe("GET", PATH, {}); return { answered: true }; } catch (e) { return e; } };
const hourly = async () => (await call(fx.autoRelease, req("POST", "x", {}))).json || {};
const clearNotices = () => { DB.money_keys = DB.money_keys.filter(k => !String(k.scope).startsWith("notice-") && k.scope !== "hourly:notices_missed"); STRIPE.events = []; };
const written = (id) => DB.money_keys.some(k => k.scope === "notice-" + id);
const paidOut = (c) => STRIPE.transfers.filter(t => t.contract === c.id).reduce((a, t) => a + t.amount - (t.amount_reversed || 0), 0);

// ---------- H1: the cards Stripe holds apart ----------
{
  const yes = ["visa", "mastercard", "amex", "american_express", "discover", "Visa", "MASTERCARD", "American_Express", "AMEX", "Discover"];
  const no = ["jcb", "diners", "unionpay", "cartes_bancaires", "eftpos_au", "interac", "link", "unknown", "", null, undefined, "visa ", "americanexpress"];
  const wrongYes = yes.filter(b => !lib.fsBrandOk(b)), wrongNo = no.filter(b => lib.fsBrandOk(b));
  vuln(wrongYes.length || wrongNo.length, `H1 the cards Stripe holds apart -> not taken: ${JSON.stringify(wrongYes)}; taken although not one: ${JSON.stringify(wrongNo)} (must: Visa, Mastercard, American Express (amex or american_express) and Discover in any capitals, nothing else)`);
}

// ---------- H2: Stripe not reachable ----------
await guard("H2", async () => {
  const cases = [
    ["refused", () => new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }), /\(ECONNREFUSED\)$/],
    ["no connection", () => new TypeError("fetch failed"), /\(no connection\)$/],
    ["no answer within 8 seconds", () => new DOMException("The operation was aborted due to timeout", "TimeoutError"), /\(no answer within 8 seconds\)$/],
    ["could not be sent (Node's text holds the key)", () => new TypeError(`Headers.append: "Bearer ${KEY}" is an invalid header value.`), /\(the request could not be sent\)$/],
  ];
  const wrong = [];
  for (const [name, make, tail] of cases) {
    NET.fail = make; const e = await ask(); NET.fail = null;
    const m = String(e && e.message);
    if (!(e instanceof Error) || !/^Could not reach the payment provider \(/.test(m) || !tail.test(m) || e.network !== true || m.includes(KEY) || (e.stack || "").includes(KEY)) wrong.push(`${name}: ${JSON.stringify(m)} network ${e && e.network}`);
  }
  vuln(wrong.length, `H2 Stripe not reachable -> ${wrong.length ? wrong.join("; ") : "all said as Stripe not answering"} (must: "Could not reach the payment provider (...)", marked as Stripe not answering, never the key)`);
});

// ---------- H3: an answer that can't be read keeps its status ----------
await guard("H3", async () => {
  NET.page = { status: 500, body: "<html><body>Bad gateway</body></html>" }; const a = await ask();
  NET.page = { status: 200, body: "<html><body>Sign in to the network</body></html>" }; const b = await ask(); NET.page = null;
  const show = (e) => ({ message: e && e.message, status: e && e.status, unknown: e && e.outcomeUnknown, at: e && e.unreadableAt });
  vuln(!(a.status === 500 && a.outcomeUnknown === true && a.unreadableAt === undefined && b.status === 200 && b.outcomeUnknown === true && b.unreadableAt === PATH),
    `H3 an answer that can't be read -> 500 page: ${JSON.stringify(show(a))}; 200 page: ${JSON.stringify(show(b))} (must: each keeps its status, outcome not known; only the 200 is a success Cuvori cannot read)`);
});

// ---------- H4: an error answer without Stripe's error object ----------
await guard("H4", async () => {
  hooks.stripe = async (path) => path === PATH ? [400, {}] : null;
  const e = await ask(); hooks.stripe = null;
  const ok = e instanceof Error && e.stripe && typeof e.stripe === "object" && !Array.isArray(e.stripe) && Object.keys(e.stripe).length === 0 && e.status === 400 && e.message === "Stripe error" && e.shouldRetry === false && !lib.idemBusy(e) && !lib.idemMismatch(e);
  vuln(!ok, `H4 Stripe answers 400 with no error object -> ${JSON.stringify({ message: e && e.message, stripe: e && e.stripe, status: e && e.status })} (must: Stripe's error, an empty error object, status 400, not about the key)`);
});

// ---------- H5-H7: Stripe's Fees report ----------
let runN = 0;
const feeOf = async (chargeId, csv) => {
  const created = now() - 3 * DAY, rid = "frr_1Dec21Run" + (++runN), file = "file_1Dec21File" + runN;
  STRIPE.reports.end = now() - DAY; STRIPE.reports.runs = [];
  if (csv != null) {
    STRIPE.files[file] = csv;
    STRIPE.reports.runs.push({ id: rid, object: "reporting.report_run", report_type: lib.FEE_REPORT, status: "succeeded", created: now() - 2 * DAY, parameters: { interval_start: created - DAY, interval_end: STRIPE.reports.end }, result: { id: file, object: "file", url: `https://files.stripe.com/v1/files/${file}/contents` } });
  }
  const before = STRIPE.reports.runs.length;
  try { const f = await lib.reportedFee({ id: chargeId, created, balance_transaction: { id: "txn_1Dec21Bt" + runN, created, fee: 0 } }, "EUR", {}); return { fee: f, asked: STRIPE.reports.runs.slice(before) }; }
  catch (e) { return { thrown: e.message }; }
};
await guard("H5", async () => {
  const a = await feeOf("ch_1Dec21Quote001", 'incurred_by,incurred_by_type,amount,tax,currency\nch_1Dec21Quote001,charge,"1""5",0.00,eur\n');
  const b = await feeOf("ch_1Dec21Quote002", 'incurred_by,description,incurred_by_type,amount,tax,currency\nch_1Dec21Quote002,"Fee for ""Order, part 1"", card",charge,1.75,0.33,eur\n');
  vuln(a.fee !== null || a.thrown || b.fee !== 208, `H5 a report cell with a doubled quote inside -> amount "1""5": ${JSON.stringify({ fee: a.fee, thrown: a.thrown })}; a quoted description with quotes and a comma: ${JSON.stringify({ fee: b.fee, thrown: b.thrown })} (must: fee unknown (null), never 1500; 208)`);
});
await guard("H6", async () => {
  const a = await feeOf("ch_1Dec21CrOnly01", "incurred_by,incurred_by_type,amount,tax,currency\rch_1Dec21CrOnly01,charge,1.75,0.33,eur\r");
  const b = await feeOf("ch_1Dec21CrLf0001", "incurred_by,incurred_by_type,tax,currency,amount\r\nch_1Dec21CrLf0001,charge,0.33,eur,1.75\r\n");
  vuln(a.fee !== 208 || b.fee !== 208, `H6 the report's lines end with CR alone -> ${JSON.stringify({ fee: a.fee, thrown: a.thrown })}; with CR LF, the amount last -> ${JSON.stringify({ fee: b.fee, thrown: b.thrown })} (must: 208 both)`);
});
await guard("H7", async () => {
  const r = await feeOf("ch_1Dec21Cols0001", null);
  const cols = r.asked && r.asked[0] && r.asked[0].parameters && r.asked[0].parameters.columns;
  vuln(!(r.fee === null && r.asked && r.asked.length === 1 && JSON.stringify(cols) === JSON.stringify(["incurred_by", "incurred_by_type", "amount", "tax", "currency"])),
    `H7 the Fees report asked for -> ${r.thrown ? "failed: " + r.thrown : `${r.asked.length} asked, columns ${JSON.stringify(cols)}`} (must: one asked, with incurred_by, incurred_by_type, amount, tax, currency)`);
});

// ---------- H8: only a Stripe event id is written down ----------
await guard("H8", async () => {
  clearNotices();
  const bad = ["not an id", "evt_1 Dec21", "evt_1Dec21<b>x</b>", "evt_" + "a".repeat(300), "EVT_1Dec21Upper", "evt_", "1Dec21NoPrefix", 12345, ["evt_1Dec21List01"], { id: "evt_1Dec21Obj001" }];
  for (const id of bad) await lib.noticeArrived({ id, type: "charge.refunded" });
  await lib.noticeArrived({ id: "evt_1Dec21Good0001", type: "charge.refunded" });
  const notes = DB.money_keys.filter(k => String(k.scope).startsWith("notice-")).map(k => k.scope);
  vuln(notes.length !== 1 || notes[0] !== "notice-evt_1Dec21Good0001", `H8 notices whose id is not a Stripe event id -> written down: ${JSON.stringify(notes.map(n => n.slice(0, 40)))} (must: only notice-evt_1Dec21Good0001)`);
});

// ---------- H9, H10: Stripe's list of notices not delivered everywhere ----------
const listOf = (n, s) => Array.from({ length: n }, (_, i) => ({ id: "evt_1Dec21L" + String(i).padStart(5, "0"), object: "event", type: "charge.refunded", created: s - 3600 - i }));
const serve = (evs) => async (path, method, p) => {
  if (path !== "/events" || method !== "GET") return null;
  const after = p.get("starting_after"), from = after ? evs.findIndex(e => e.id === after) + 1 : 0, lim = Math.min(+p.get("limit") || 10, 100);
  return [200, { object: "list", data: evs.slice(from, from + lim), has_more: from + lim < evs.length }];
};
await guard("H9", async () => {
  clearNotices(); const at = Date.now(), s = Math.floor(at / 1000);
  const evs = listOf(250, s); let reads = 0;
  hooks.stripe = serve(evs);
  hooks.db = async (method, table, search) => { if (method === "GET" && table === "money_keys" && /scope=in\./.test(search || "")) reads++; return null; };
  const m = await lib.noticesNotReceived(at); hooks.stripe = null; hooks.db = null;
  vuln(!(m && m.count === 250 && reads === 3), `H9 250 notices missing -> ${JSON.stringify(m)}, the database asked ${reads} times (must: 250 missing, asked 3 times, 100 at a time)`);
});
await guard("H10", async () => {
  clearNotices(); const at = Date.parse("2026-12-21T12:00:00Z"), s = Math.floor(at / 1000);
  hooks.stripe = serve(listOf(2100, s));
  const m = await lib.noticesNotReceived(at); hooks.stripe = null;
  const note = m ? lib.missedText(m) : "";
  vuln(!(m && m.more === true && m.count === 2000 && m.oldest === s - 15 * DAY && /since 6 December 2026, 12:00 UTC/.test(note)),
    `H10 a list that goes on beyond 2,000 -> ${JSON.stringify(m)}; the note: "${note.slice(0, 120)}" (must: more, 2000, counted from 15 days back: 6 December 2026, 12:00 UTC)`);
});

// ---------- J0: SETUP.md Part 5 ----------
{
  let S = ""; try { S = fs.readFileSync(root + "/SETUP.md", "utf8"); } catch {}
  const p5 = S.slice(S.indexOf("## Part 5"), S.indexOf("## Part 6"));
  const said = {
    "still being recorded: also while Stripe is still processing the card payment": /"Still being recorded by another request", while another delivery records the same payment or Stripe is still processing the card payment\)/.test(p5),
    "a payment sent back: one its Order can no longer take": /A payment Cuvori has to send back \(one its Order can no longer take: the Order was cancelled, already paid, changed so the amount no longer matches, or is no longer there\) whose refund cannot be made yet/.test(p5),
    "no longer only 'cancelled or changed'": !/it came after its Order was cancelled or changed/.test(p5),
  };
  vuln(Object.values(said).some(v => !v), `J0 SETUP.md Part 5 -> ${Object.entries(said).map(([k, v]) => `${k}: ${v ? "said" : "NOT SAID"}`).join("; ")}`);
}

// ---------- J1: a payment its Order can no longer take, its refund waiting for Stripe's fee ----------
async function dueOrder() {
  STRIPE.accounts.acct_1EditorAAAAAAAA.payouts_enabled = true; DB.payout_details.find(p => p.id === users.ed.id).stripe_payouts_enabled = true;
  const c = mk({ amount_cents: 10000 }); await fund(fx, c);
  const x = DB.contracts.find(r => r.id === c.id); Object.assign(x, { status: "delivered", delivered_at: past(200), auto_release_at: past(1) }); onlyDue(x);
  return x;
}
let evN = 0;
for (const [name, change] of [
  ["the Order cancelled", (c) => { c.status = "cancelled"; }],
  ["the Order already paid", (c) => { c.status = "funded"; }],
  ["the Order changed: the amount no longer matches", (c) => { c.amount_cents = 12000; }],
  ["the Order no longer there", (c) => { DB.contracts = DB.contracts.filter(r => r.id !== c.id); }],
]) {
  await guard("J1", async () => {
    clearNotices(); const id = "evt_1Dec21J" + (++evN) + "aaaaaa";
    const c = mk({ amount_cents: 10000 }); await call(fx.checkout, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
    const s = pay(c.stripe_checkout_id, { feeLater: true });
    hooks.stripe = async (p, m) => { if (m === "POST" && /\/capture$/.test(p)) { hooks.stripe = null; change(c); } return null; };
    const w = await call(fx.webhook, req("POST", "x", signed({ id, type: "checkout.session.completed", data: { object: s } }))); hooks.stripe = null;
    STRIPE.events.push({ id, type: "checkout.session.completed", created: now() - 3600, pending_webhooks: 1 });
    const listed = DB.money_keys.some(k => k.scope === "late_refund:" + s.payment_intent), wrote = written(id);
    const x = await dueOrder(); const j = await hourly();
    vuln(w.status !== 500 || !listed || !wrote || j.held || paidOut(x) !== 10000,
      `J1 a payment sent back (${name}), Stripe's fee on it not known yet -> answered ${w.status}, on the hourly run's list: ${listed ? "yes" : "NO"}, counted as received: ${wrote ? "yes" : "NO"}; held ${j.held ? "YES" : "no"}, another Order due paid ${paidOut(x)} (must: 500, listed, received, not held, 10000)`);
  });
}

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
