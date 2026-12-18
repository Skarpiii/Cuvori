// Check of 17-18 December 2026: lines 423-805 of netlify/lib/cuvori.mjs (FS_PREVIEW_VERSION to contractByPi). Each of their
// rules and each of their lines was broken on purpose (277 breaks, each run against every test that reaches it); the breaks
// no test noticed were each played out against the code. One is a fault of the code itself (Q1, fixed in this update); the
// others are rules the code keeps but no check held, and each check below fails on its break and passes on the code:
// Q1 (noticesNotReceived) Stripe's list of the notices not delivered everywhere whose "data" is not a list (an object, text,
//    nothing) is an answer Cuvori cannot read: the payouts on a date wait, the admin page says so (in at most 400
//    characters), the next run that cannot ask Stripe keeps them waiting, and they go once the list reads normally again.
//    Before this update it was read as "nothing missed" and the Order due was paid out (10000) with no word: a chargeback
//    whose notice never arrived would have been paid out to the freelancer
// Q2 (the same list) a list that says there is more, but whose last entry has no event id (Stripe refuses to go on from
//    it: 400), or that has no entry at all: the payouts wait. Breaks: the next list asked from the bad id (Stripe's 400 was
//    taken as "Stripe not answering", nothing found before, and the Order was paid out), or the list taken as ended
// Q3 (the same list) 1,000 notices listed, one of them a chargeback that never arrived: the arrived ones are looked up in
//    the database 100 at a time. Supabase refuses a request whose address and headers pass 16 KB (its docs: a 520); at
//    1,000 a time the address was about 36,000 characters, the lookup was refused and the Order was paid out
// Q4 (contractByPi) a chargeback on a top-up recorded before 25 September 2026 (no claim key "apply:<payment>"), also with
//    Stripe not answering at that moment: the Order is found by the top-up's ledger line and frozen. Break (that lookup
//    gone): "a payment with no Order", nothing frozen, or the notice refused (500) while Stripe did not answer
// Q5 (verifyWebhook) the signature is compared in constant time (crypto.timingSafeEqual): a comparison that stops at the
//    first different character tells, by its time, how much of a forged signature is right
// Q6 (stripeCall) an answer from Stripe with nothing in it: never a success. A payout answered 200 with an empty body
//    (Stripe made it, or not: nobody knows) leaves the Order as it was with a note and its key kept, so the next try can
//    only get Stripe's own answer back; a 429 with an empty body keeps the key too. Break (an empty answer read as {}): the
//    Order said "completed, 10000 paid out" also when Stripe had made no transfer
// Q7 (csvRows) Stripe's Fees report whose file does not end with a line break, the payment's row last (its last column the
//    currency): its fee is found. Break (the last character dropped): "eur" read as "eu", the fee never found
// Q8 (stripeFileText) a Fees report of more than 100,000 characters (3,000 rows): the fee of the payment in its last row is
//    found. Break (the file cut at 100,000 characters): never found, so at today's prices the card fee above Stripe's fee
//    never went back to the client, and under the new prices Cuvori's cost was never recorded
// Other breaks of these lines that no check noticed change only words of an admin note (lines 512, 514, 693, 695, and the start
// time in the note of a list too long to read), or nothing at all, shown equal over the same inputs (lines 515,
// 549, 597, 651, 752, 761; X8, T34, T60, T98, T123, T136, A15), or need a list of more than 2,000 notices or a database answer
// that is not a list (lines 652, 781): see the report of the check.
// Run: node tests/attack-check-dec18.mjs   (TARGET=<folder> checks another copy)
import crypto from "node:crypto";

const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, users, hooks, req, call, mk, fns, pay, signed, reset, fund, past, onlyDue } = H;
const lib = await import(H.F + "../lib/cuvori.mjs");
const fx = await fns();
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(String).join(" ").slice(0, 300));
STRIPE.balance = 50_000_000_000;
// the network between Cuvori and Stripe or the database: an address the database refuses for its length (Supabase's 16 KB),
// and one payout whose answer comes back empty (made at Stripe, or not)
const NET = { dbLimit: 0, refused: 0, payout: null, hit: 0 };
const innerFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const s = String(url), u = new URL(s);
  if (NET.dbLimit && u.pathname.startsWith("/rest/v1/") && s.length > NET.dbLimit) { NET.refused++; return new Response("<html>520: Web server is returning an unknown error</html>", { status: 520, headers: { "content-type": "text/html" } }); }
  if (NET.payout && u.hostname === "api.stripe.com" && u.pathname === "/v1/transfers" && String(init.method || "GET") === "POST") {
    const how = NET.payout; NET.payout = null; NET.hit++;
    if (how.made) await innerFetch(url, init);
    return new Response("", { status: how.status });
  }
  return innerFetch(url, init);
};
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { reset(); V56.on = false; NET.dbLimit = 0; NET.refused = 0; NET.payout = null; NET.hit = 0; } };
const now = () => Math.floor(Date.now() / 1000);
const hourly = async () => (await call(fx.autoRelease, req("POST", "x", {}))).json || {};
const adminNotes = async () => ((await call(fx.status, req("GET", "x", { token: "tok_adm" }))).json || {}).settingsNotes || [];
const clearNotices = () => { DB.money_keys = DB.money_keys.filter(k => !String(k.scope).startsWith("notice-") && k.scope !== "hourly:notices_missed"); STRIPE.events = []; };
const arrived = (e) => DB.money_keys.push({ scope: "notice-" + e.id, key: e.type, created_at: new Date().toISOString() });
// an Order handed in 200 hours ago whose payout date has come, the only one due
async function dueOrder() {
  STRIPE.accounts.acct_1EditorAAAAAAAA.payouts_enabled = true; DB.payout_details.find(p => p.id === users.ed.id).stripe_payouts_enabled = true;
  const c = mk({ amount_cents: 10000 }); await fund(fx, c);
  const x = DB.contracts.find(r => r.id === c.id); Object.assign(x, { status: "delivered", delivered_at: past(200), auto_release_at: past(1) }); onlyDue(x);
  return x;
}
const listOf = (answer) => async (path, method) => (path === "/events" && method === "GET" ? [200, answer] : null);
const stripeDown = async (path, method) => (path === "/events" && method === "GET" ? [500, { error: { type: "api_error", message: "An error occurred with our connection to Stripe." } }] : null);

await guard("Q1", async () => {
  const UNREAD = /form Cuvori cannot read/;
  const cases = [["its data an object, no more listed", { object: "list", data: {}, has_more: false }], ["its data an object, more listed", { object: "list", data: {}, has_more: true }],
    ["its data a text", { object: "list", data: "evt_1AbCdEfGhIjK", has_more: false }], ["its data null", { object: "list", data: null, has_more: false }], ["no data at all", { object: "list", has_more: false }]];
  for (const [i, [what, answer]] of cases.entries()) {
    clearNotices();
    hooks.stripe = listOf(answer);
    const x = await dueOrder(); const j = await hourly(); const note = (await adminNotes())[0] || "";
    vuln(!j.held || x.released_cents !== 0 || x.status !== "delivered" || !UNREAD.test(note) || note.length > 400,
      `Q1.${i + 1} Stripe's list of notices not delivered everywhere, ${what} -> held ${j.held ? "yes" : "no"}; the Order due ${x.status}, paid out ${x.released_cents}; the admin page's first note (${note.length} characters): ${JSON.stringify(note.slice(0, 90))} (must: held, nothing paid out, a note saying the list could not be read, at most 400 characters)`);
    if (i > 0) continue;
    // the next hourly run can't ask Stripe: what the last one found holds the payouts still; then the list reads normally
    hooks.stripe = stripeDown;
    const j2 = await hourly(); const note2 = (await adminNotes())[0] || "", paid2 = x.released_cents;
    hooks.stripe = listOf({ object: "list", data: [], has_more: false });
    const j3 = await hourly(); const notes3 = await adminNotes();
    vuln(!j2.held || !UNREAD.test(note2) || paid2 !== 0 || j3.held || x.released_cents !== 10000 || notes3.some(n => UNREAD.test(n)),
      `Q1.6 after that, a run that can't ask Stripe -> held ${j2.held ? "yes" : "no"}, paid out ${paid2}, the note: ${JSON.stringify(note2.slice(0, 60))}; then a run whose list reads normally, nothing missing -> held ${j3.held ? "yes" : "no"}, paid out ${x.released_cents}, the note still there: ${notes3.some(n => UNREAD.test(n))} (must: held with the same note, then 10000 paid out and the note gone)`);
  }
});

await guard("Q2", async () => {
  for (const [n, what, last] of [["Q2a", "whose last entry's id is not an event id (Stripe refuses to go on from it: 400)", "evt_1Ab cd"], ["Q2b", "with no entry at all", null]]) {
    clearNotices(); let asked = 0;
    const data = last === null ? [] : [{ id: "evt_1AbCdEfGhIjKlMnO", object: "event", type: "charge.dispute.created", created: now() - 7200, pending_webhooks: 1 }, { id: last, object: "event", type: "charge.refunded", created: now() - 3600, pending_webhooks: 1 }];
    if (data.length) arrived(data[0]);
    hooks.stripe = async (path, method, p) => {
      if (path !== "/events" || method !== "GET") return null;
      asked++;
      if (p.get("starting_after") !== null) return [400, { error: { type: "invalid_request_error", message: `No such event: '${p.get("starting_after")}'`, code: "resource_missing" } }];
      return [200, { object: "list", data, has_more: true }];
    };
    const x = await dueOrder(); const j = await hourly();
    vuln(!j.held || x.released_cents !== 0, `${n} Stripe's list says there is more, ${what} -> lists asked ${asked}; held ${j.held ? "yes" : "no"}; the Order due ${x.status}, paid out ${x.released_cents} (must: held, nothing paid out: the rest of the list was never read)`);
  }
});

await guard("Q3", async () => {
  clearNotices();
  // (event ids as long as Stripe's: "evt_" and 24 letters and digits)
  for (let i = 0; i < 1000; i++) {
    const e = { id: "evt_1Dec18Q3x" + String(i).padStart(15, "0"), type: i === 500 ? "charge.dispute.created" : "charge.refunded", created: now() - 3600 - i, pending_webhooks: 1 };
    STRIPE.events.push(e); if (i !== 500) arrived(e);
  }
  NET.dbLimit = 16000;
  let m; try { m = await lib.noticesNotReceived(); } catch (e) { m = { thrown: e.message }; }
  const x = await dueOrder(); const j = await hourly();
  vuln(m.count !== 1 || !j.held || x.released_cents !== 0 || NET.refused !== 0,
    `Q3 1,000 notices listed, 999 arrived, a chargeback's never did; the database refuses addresses over 16,000 characters -> found ${JSON.stringify(m)}; refused ${NET.refused}; held ${j.held ? "yes" : "no"}; the Order due paid out ${x.released_cents} (must: 1 found, nothing refused, held, nothing paid out)`);
});

await guard("Q4", async () => {
  const checkout = (c) => call(fx.checkout, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
  const webhook = (ev) => call(fx.webhook, req("POST", "x", ev));
  const completed = (s) => signed({ type: "checkout.session.completed", data: { object: s } });
  const got = [];
  for (const [plan, extra] of [[1, { pricing_version: 1, commission_bps: 0, commission_cents: 0, auto_days: 7 }], [2, { pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14 }]])
    for (const how of ["its claim key gone", "its claim key gone, Stripe not answering"]) {
      V56.on = plan === 2;
      const c = mk({ amount_cents: 10000, ...extra });
      await checkout(c); await webhook(completed(pay(c.stripe_checkout_id)));
      Object.assign(c, { amount_cents: 15000, price: 150 }); await checkout(c); const s = pay(c.stripe_checkout_id, { fee: 120 }); await webhook(completed(s));
      const pi = s.payment_intent, line = DB.order_payments.some(p => p.order_id === c.id && p.provider_ref === pi && p.kind === "fund");
      DB.money_keys = DB.money_keys.filter(k => k.scope !== "apply:" + pi);           // recorded before 25 September 2026
      if (/not answering/.test(how)) hooks.stripe = async (path, method) => (method === "GET" && path === `/payment_intents/${pi}`) ? [503, { error: { type: "api_error", message: "down" } }] : null;
      const ch = STRIPE.charges[STRIPE.intents[pi].latest_charge]; STRIPE.disputes[ch.id] = { id: "dp_" + ch.id, status: "needs_response" };
      const d = await webhook(signed({ type: "charge.dispute.created", data: { object: { id: "dp_" + ch.id, object: "dispute", charge: ch.id, payment_intent: pi, amount: ch.amount, currency: "eur", status: "needs_response", reason: "fraudulent" } } }));
      hooks.stripe = null;
      const x = DB.contracts.find(r => r.id === c.id);
      got.push({ plan, how, line, status: d.status, cb: x.chargeback_status || "none" });
      reset();
    }
  vuln(got.some(g => !g.line || g.status !== 200 || g.cb !== "open"),
    `Q4 a chargeback on a top-up recorded before its claim key existed -> ${got.map(g => `[plan ${g.plan}, ${g.how}] notice ${g.status}, Order chargeback ${g.cb}`).join("; ")} (must: each notice 200, each Order frozen: chargeback open)`);
});

await guard("Q5", async () => {
  const real = crypto.timingSafeEqual; let n = 0;
  crypto.timingSafeEqual = (...a) => { n++; return real(...a); };
  const secret = "whsec_dec18q5secret", body = JSON.stringify({ id: "evt_1Dec18q5aaaa", type: "charge.refunded" }), t = now();
  const sig = (k = secret) => crypto.createHmac("sha256", k).update(`${t}.${body}`).digest("hex");
  const tryIt = (v1) => { try { lib.verifyWebhook(body, `t=${t},v1=${v1}`, secret); return "accepted"; } catch { return "refused"; } };
  const n0 = n; const good = tryIt(sig()); const nGood = n - n0;
  const n1 = n; const forged = tryIt(sig("whsec_dec18q5other")); const nForged = n - n1;
  const n2 = n; const short = tryIt(sig().slice(0, 40)); const nShort = n - n2;
  crypto.timingSafeEqual = real;
  vuln(good !== "accepted" || forged !== "refused" || short !== "refused" || nGood < 1 || nForged < 1,
    `Q5 Stripe's signature checked -> the right one ${good} (constant-time comparisons ${nGood}), a forged one of the same length ${forged} (${nForged}), a shorter one ${short} (${nShort}) (must: accepted, refused, refused; the first two compared in constant time)`);
});

await guard("Q6", async () => {
  // a payout whose answer comes back 200 and empty, the transfer made at Stripe; then one answered 429 and empty, not made
  const runs = [];
  for (const how of [{ status: 200, made: true }, { status: 200, made: false }, { status: 429, made: false }]) {
    clearNotices(); hooks.stripe = listOf({ object: "list", data: [], has_more: false });
    const x = await dueOrder(); const t0 = STRIPE.transfers.length;
    NET.payout = how; NET.hit = 0;
    await hourly();
    const key = DB.money_keys.some(k => String(k.scope).startsWith("transfer:" + x.id));
    runs.push({ code: how.status, made: how.made, hit: NET.hit, status: x.status, paid: x.released_cents, made: STRIPE.transfers.length - t0, note: /could not be read/.test(String(x.money_error || "")), key });
    hooks.stripe = null;
  }
  vuln(runs.some(r => r.hit !== 1 || r.status === "completed" || r.paid !== 0 || !r.note || !r.key),
    `Q6 a payout whose answer comes back empty -> ${runs.map(r => `[answer ${r.code}${r.hit ? " and empty" : " not reached"}, the transfer ${r.made ? "made" : "not made"} at Stripe] Order ${r.status}, paid out ${r.paid}, note "answer could not be read" ${r.note ? "yes" : "no"}, key kept ${r.key ? "yes" : "no"}`).join("; ")} (must: each Order as it was, nothing counted as paid out, the note, the key kept)`);
});

// Stripe's Fees report: report types and runs answered here, the file served by the test Stripe (STRIPE.files)
let feeN = 0;
async function feeFrom(makeText) {
  const ch = { id: "ch_1Dec18f" + (++feeN) + "aaaaaa", created: now() - 5 * 86400 }, fid = "file_dec18f" + feeN + "x";
  STRIPE.files[fid] = makeText(ch);
  const runs = [{ id: "frr_dec18r" + feeN, object: "reporting.report_run", report_type: lib.FEE_REPORT, status: "succeeded", parameters: { interval_start: ch.created - 86400, interval_end: ch.created + 86400 },
    result: { id: fid, object: "file", url: `https://files.stripe.com/v1/files/${fid}/contents` } }];
  hooks.stripe = (path, method) => {
    if (path === "/reporting/report_types" && method === "GET") return [200, { object: "list", data: [{ id: lib.FEE_REPORT, data_available_start: 1500000000, data_available_end: now() - 3600 }] }];
    if (path === "/reporting/report_runs" && method === "GET") return [200, { object: "list", data: runs }];
    if (path === "/reporting/report_runs" && method === "POST") return [200, { id: "frr_dec18p" + feeN, object: "reporting.report_run", report_type: lib.FEE_REPORT, status: "pending", result: null }];
    return null;
  };
  let fee; try { fee = await lib.reportedFee(ch, "eur"); } catch (e) { fee = "refused: " + e.message; }
  hooks.stripe = null;
  return { fee, size: STRIPE.files[fid].length };
}
const HEAD = "incurred_by,incurred_by_type,amount,tax,currency";                 // the columns Cuvori asks for, in its order
const others = (k) => Array.from({ length: k }, (_, i) => `ch_1Dec18o${String(i).padStart(6, "0")}aaaa,charge,0.90,0.10,eur`);
await guard("Q7", async () => {
  const lf = await feeFrom(ch => [HEAD, ...others(2), `${ch.id},charge,1.50,0.20,eur`].join("\n"));
  const crlf = await feeFrom(ch => [HEAD, ...others(2), `${ch.id},charge,1.50,0.20,eur`].join("\r\n"));
  vuln(lf.fee !== 170 || crlf.fee !== 170,
    `Q7 Stripe's Fees report with no line break at its end, the payment's row last -> fee ${lf.fee}; the same with Windows line breaks -> ${crlf.fee} (must: 170 both: 1.50 + 0.20 tax)`);
});
await guard("Q8", async () => {
  const big = await feeFrom(ch => [HEAD, ...others(3000), `${ch.id},charge,1.50,0.20,eur`].join("\n") + "\n");
  vuln(big.fee !== 170 || big.size <= 100000,
    `Q8 Stripe's Fees report of ${big.size} characters (3,000 other rows), the payment's row last -> fee ${big.fee} (must: 170: the whole file read)`);
});

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
