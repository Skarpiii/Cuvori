// Check of 17-18 December 2026: lines 423-805 of netlify/lib/cuvori.mjs (FS_PREVIEW_VERSION to contractByPi). Each of their
// rules, and each of their lines that can be broken on its own, was broken on purpose (277 breaks, each run against the
// tests that reach it until one noticed it, and against all of them when none did); the breaks no test noticed were each
// played out against the code. One is a fault of the code itself (Q1, fixed in update 81 and, for an answer that is not
// JSON at all, in update 82); the others are rules the code keeps but no check held, and each check below fails on its
// break and passes on the code:
// Q1 (noticesNotReceived, stripeCall) Stripe answers its list of the notices not delivered everywhere with success (2xx), but
//    in a form Cuvori cannot read: its "data" not a list (an object, text, nothing), or the whole answer not a JSON object
//    (null, a list, a number, a web page, nothing at all, a list cut short: Q1.14). The payouts on a date wait, the admin
//    page says so (in at most 400
//    characters), the next run that cannot ask Stripe keeps them waiting, and they go once the list reads normally again.
//    Before update 81 the first kind was read as "nothing missed", and before update 82 the second as "Stripe not
//    answering" with nothing found before: either way the Order due was paid out (10000) with no word, and a chargeback
//    whose notice never arrived would have been paid out to the freelancer. Stripe not answering at all (no answer, an
//    error status such as 502 with a web page, or an answer that breaks off or stalls past the 8-second limit while it is
//    being read) is not an answer: what the last run found stands (Q1.12, Q1.15, Q1.16; update 82 held the payouts on the
//    last two and said the list could not be read, against SETUP.md, until update 83); so is an answer that can't be read to
//    another question, the one about Cuvori's own Stripe account asked at a cold start (Q1.13). With nothing found before,
//    Cuvori can't be sure, so the payouts wait too and the admin page says it could not find out (update 88, check of 22-23
//    December 2026: until then these checks demanded that the Order due was paid out)
// Q2 (the same list) a list that says there is more, but whose last entry has no event id (Stripe refuses to go on from
//    it: 400), or that has no entry at all: the payouts wait. Breaks: the next list asked from the bad id (Stripe's 400 was
//    taken as "Stripe not answering", nothing found before, and the Order was paid out), or the list taken as ended
// Q3 (the same list) 1,000 notices listed, one of them a chargeback that never arrived: the arrived ones are looked up in
//    the database 100 at a time. Supabase refuses a request whose address and headers pass 16 KB (its docs: a 520); at
//    1,000 a time the address was 36,083 characters, the lookup was refused and the Order was paid out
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
//    never went back to the client (0 of 1.95 in the check of update 81), and under the new prices Cuvori's cost was never
//    recorded
// Q9 (noticesNotReceived) the first page of Stripe's list shows a chargeback's notice that never reached Cuvori and says
//    there is more; the next page fails (Stripe's error 500, the connection cut half-way, a stall past the 8-second limit).
//    The payouts on a date wait, and the admin page says "at least 1" and that Stripe stopped answering before the rest of
//    its list was read (at most 400 characters); the next run that cannot ask Stripe keeps them waiting. With nothing missed
//    on the pages read, the last run's finding stands, or, with none, the payouts wait because Cuvori can't be sure (as when
//    Stripe does not answer at all; update 88). Before update 84 the run set
//    aside what the first page showed and, with nothing found before, the Order due was paid out (10000) in all three cases
//    (the same in update 80's code for the error and the cut connection)
// The other breaks no check noticed:
// - change only words of an admin note: lines 512, 514, 693, 695, and A12 (the start time in the note of a list too long
//   to read);
// - give the same results as the code over the same inputs: lines 515, 549, 597, 651, 761, and X8, T28, T49, T50 (0 of
//   80,000 Fees reports read differently), T60, T123, T136, A15;
// - differ only where Cuvori never is: T34 (a "decline code" Stripe does not have, equal to one of Cuvori's error codes:
//   409 instead of 500, the same end), T98 (the process stopped for 5 seconds between two of its lines), line 752 (every
//   database answer cut at 1,000 rows: one more question to Stripe, nothing written twice), lines 652 and 781 (more than
//   2,000 notices, or a database answer that is not a list);
// - A6 (an empty database answer read as unreadable: the first payment page after a switch between test and live mode
//   failed once, the next press worked) has no check yet.
// In the check of update 81, four breaks of its own lines gave the same results as the code on every answer Stripe can give
// (two of them differ only for a finding written into the database by hand, the other two not even then), and one, the note's words "so automatic payouts
// wait", is held by Q1 since update 82.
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
// one payout whose answer comes back empty (made at Stripe, or not), and Stripe's whole answer to its list of notices
const NET = { dbLimit: 0, refused: 0, payout: null, hit: 0, events: null, account: 0 };
const innerFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const s = String(url), u = new URL(s);
  if (NET.dbLimit && u.pathname.startsWith("/rest/v1/") && s.length > NET.dbLimit) { NET.refused++; return new Response("<html>520: Web server is returning an unknown error</html>", { status: 520, headers: { "content-type": "text/html" } }); }
  if (NET.account > 0 && u.hostname === "api.stripe.com" && u.pathname === "/v1/account") { NET.account--; return new Response("<html><body>Service temporarily unavailable</body></html>", { status: 200, headers: { "content-type": "text/html" } }); }
  if (NET.events && u.hostname === "api.stripe.com" && u.pathname === "/v1/events" && NET.events.make) return NET.events.make(init, u);
  if (NET.events && u.hostname === "api.stripe.com" && u.pathname === "/v1/events") return new Response(NET.events.body, { status: NET.events.status, headers: { "content-type": NET.events.type || "application/json" } });
  if (NET.payout && u.hostname === "api.stripe.com" && u.pathname === "/v1/transfers" && String(init.method || "GET") === "POST") {
    const how = NET.payout; NET.payout = null; NET.hit++;
    if (how.made) await innerFetch(url, init);
    return new Response("", { status: how.status });
  }
  return innerFetch(url, init);
};
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { reset(); V56.on = false; NET.dbLimit = 0; NET.refused = 0; NET.payout = null; NET.hit = 0; NET.events = null; NET.account = 0; } };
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
  const UNREAD = /form Cuvori cannot read, so automatic payouts wait\./;
  const cases = [["its data an object, no more listed", { object: "list", data: {}, has_more: false }], ["its data an object, more listed", { object: "list", data: {}, has_more: true }],
    ["its data a text", { object: "list", data: "evt_1AbCdEfGhIjK", has_more: false }], ["its data null", { object: "list", data: null, has_more: false }], ["no data at all", { object: "list", has_more: false }]];
  // the whole answer not a JSON object, with success (200)
  for (const [what, body, type] of [["null", "null"], ["a list", "[]"], ["a number", "5"], ["a web page", "<html><body>Service temporarily unavailable</body></html>", "text/html"], ["nothing at all", ""]])
    cases.push([`the whole answer ${what}, status 200`, { body, type }]);
  for (const [i, [what, answer]] of cases.entries()) {
    clearNotices();
    if (answer.body !== undefined) { hooks.stripe = null; NET.events = { status: 200, body: answer.body, type: answer.type }; } else { NET.events = null; hooks.stripe = listOf(answer); }
    const x = await dueOrder(); const j = await hourly(); NET.events = null; const note = (await adminNotes())[0] || "";
    vuln(!j.held || x.released_cents !== 0 || x.status !== "delivered" || !UNREAD.test(note) || note.length > 400,
      `Q1.${i < 5 ? i + 1 : i + 2} Stripe's list of notices not delivered everywhere, ${what} -> held ${j.held ? "yes" : "no"}; the Order due ${x.status}, paid out ${x.released_cents}; the admin page's first note (${note.length} characters): ${JSON.stringify(note.slice(0, 90))} (must: held, nothing paid out, a note saying the list could not be read and payouts wait, at most 400 characters)`);
    if (i > 0) continue;
    // the next hourly run can't ask Stripe: what the last one found holds the payouts still; then the list reads normally
    hooks.stripe = stripeDown;
    const j2 = await hourly(); const note2 = (await adminNotes())[0] || "", paid2 = x.released_cents;
    hooks.stripe = listOf({ object: "list", data: [], has_more: false });
    const j3 = await hourly(); const notes3 = await adminNotes();
    vuln(!j2.held || !UNREAD.test(note2) || paid2 !== 0 || j3.held || x.released_cents !== 10000 || notes3.some(n => UNREAD.test(n)),
      `Q1.6 after that, a run that can't ask Stripe -> held ${j2.held ? "yes" : "no"}, paid out ${paid2}, the note: ${JSON.stringify(note2.slice(0, 60))}; then a run whose list reads normally, nothing missing -> held ${j3.held ? "yes" : "no"}, paid out ${x.released_cents}, the note still there: ${notes3.some(n => UNREAD.test(n))} (must: held with the same note, then 10000 paid out and the note gone)`);
  }
  // the boundary: Stripe not answering (an error status, its page not JSON) is not an answer: what the last run found stands, and with nothing found Cuvori can't be sure: the payouts wait
  const UNSURE = (notes) => notes.filter(n => /could not find out which of Stripe's notices/.test(n)).length === 1 && !notes.some(n => UNREAD.test(n));
  const gateway = { status: 502, body: "<html><body>502 Bad Gateway</body></html>", type: "text/html" };
  clearNotices(); hooks.stripe = null; NET.events = gateway;
  const y = await dueOrder(); const jy = await hourly(); NET.events = null; const sureY = UNSURE(await adminNotes());
  clearNotices(); NET.events = { status: 200, body: "null" };
  const z = await dueOrder(); const jz1 = await hourly(); NET.events = gateway; const jz2 = await hourly(); NET.events = null;
  const noteZ = (await adminNotes())[0] || "";
  vuln(!jy.held || y.released_cents !== 0 || !sureY || !jz1.held || !jz2.held || z.released_cents !== 0 || !UNREAD.test(noteZ),
    `Q1.12 Stripe not answering (502 with a web page) -> with nothing found before: held ${jy.held ? "yes" : "no"}, the Order due paid out ${y.released_cents}, a note that Cuvori could not find out: ${sureY ? "yes" : "NO"}; after a run whose answer could not be read: held ${jz2.held ? "yes" : "no"}, paid out ${z.released_cents}, the note: ${JSON.stringify(noteZ.slice(0, 60))} (must: held, nothing paid out and that note the first time; held, nothing paid out and the last run's note kept the second)`);
  // the answer that can't be read is Stripe's answer about Cuvori's own account (asked once, at a cold start, before the list)
  clearNotices(); hooks.stripe = null;
  const w = await dueOrder(); lib.forgetStripeMode(); NET.account = 1;
  const jw = await hourly(); const notesW = await adminNotes(); const left = NET.account; NET.account = 0;
  vuln(left !== 0 || !jw.held || w.released_cents !== 0 || !UNSURE(notesW),
    `Q1.13 Stripe's answer about Cuvori's own account unreadable once (200, a web page) at a cold start, nothing found before -> asked ${1 - left}x; held ${jw.held ? "yes" : "no"}; the Order due paid out ${w.released_cents}; only the note that Cuvori could not find out: ${UNSURE(notesW) ? "yes" : "NO"} (must: not the list's answer: held, nothing paid out, that note)`);
  // a whole answer cut short (it ends cleanly, half a list): one that can't be read
  clearNotices(); NET.events = { status: 200, body: '{"object":"list","data":[{"id":"evt_1Dec18Q14aaaa","object":"event",' };
  const v = await dueOrder(); const jv = await hourly(); NET.events = null; const noteV = (await adminNotes())[0] || "";
  vuln(!jv.held || v.released_cents !== 0 || !UNREAD.test(noteV),
    `Q1.14 Stripe's list of notices not delivered everywhere, a list cut short (it ends cleanly), status 200 -> held ${jv.held ? "yes" : "no"}; the Order due paid out ${v.released_cents}; the admin page's first note: ${JSON.stringify(noteV.slice(0, 60))} (must: held, nothing paid out, the note)`);
  // an answer that breaks off (the connection cut half-way through the list) or stalls past the 8-second limit while it is
  // being read: Stripe not answering, the last run's finding stands, and with none the payouts wait
  const enc = new TextEncoder(), json = { "content-type": "application/json" };
  const cut = (init) => new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode('{"object":"list","data":[{"id":"evt_1Ab')); c.error(new TypeError("terminated")); } }), { status: 200, headers: json });
  const stall = (init) => new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode('{"object":"list",')); if (init.signal) init.signal.addEventListener("abort", () => c.error(init.signal.reason)); } }), { status: 200, headers: json });
  const awake = setInterval(() => {}, 1000);                 // (a real connection keeps the process waiting; this one does not)
  for (const [n, what, make] of [["Q1.15", "the connection cut half-way through the list", cut], ["Q1.16", "the list stalls past the 8-second limit", stall]]) {
    clearNotices(); NET.events = { make };
    const a = await dueOrder(); const t0 = Date.now(); const ja = await hourly(); const secs = (Date.now() - t0) / 1000; NET.events = null; const notesA = await adminNotes();
    clearNotices(); NET.events = { status: 200, body: "null" };
    const b = await dueOrder(); const jb1 = await hourly(); NET.events = { make }; const jb2 = await hourly(); NET.events = null;
    vuln(!ja.held || a.released_cents !== 0 || !UNSURE(notesA) || !jb1.held || !jb2.held || b.released_cents !== 0,
      `${n} Stripe answers 200, then ${what} -> with nothing found before (${secs.toFixed(1)} s): held ${ja.held ? "yes" : "no"}, the Order due paid out ${a.released_cents}, only the note that Cuvori could not find out: ${UNSURE(notesA) ? "yes" : "NO"}; after a run whose answer could not be read: held ${jb2.held ? "yes" : "no"}, paid out ${b.released_cents} (must: Stripe not answering: held, nothing paid out, that note, the first time; held, nothing paid out, the second)`);
  }
  clearInterval(awake);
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
    runs.push({ code: how.status, hit: NET.hit, status: x.status, paid: x.released_cents, made: STRIPE.transfers.length - t0, note: /could not be read/.test(String(x.money_error || "")), key });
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

await guard("Q9", async () => {
  const enc = new TextEncoder(), json = { "content-type": "application/json" };
  const PART = /at least 1 since .*Stripe stopped answering before the rest of its list was read, so automatic payouts wait\./;
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const when = (secs) => { const d = new Date(secs * 1000); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`; };
  let page1 = [];
  const firstPage = () => new Response(JSON.stringify({ object: "list", data: page1, has_more: true }), { status: 200, headers: json });
  const fails = [["Stripe's error 500", () => new Response(JSON.stringify({ error: { type: "api_error", message: "An unknown error occurred" } }), { status: 500, headers: json })],
    ["the connection cut half-way", () => new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode('{"object":"list","data":[')); c.error(new TypeError("terminated")); } }), { status: 200, headers: json })],
    ["a stall past the 8-second limit", (init) => new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode('{"object":"list",')); if (init.signal) init.signal.addEventListener("abort", () => c.error(init.signal.reason)); } }), { status: 200, headers: json })]];
  const setPage1 = (missedOne) => {
    clearNotices();
    page1 = Array.from({ length: 100 }, (_, i) => ({ id: "evt_1Dec18Q9p1x" + String(i).padStart(14, "0"), object: "event", type: i === 0 ? "charge.dispute.created" : "charge.refunded", created: now() - 3600 - i, pending_webhooks: 1 }));
    page1.forEach((e, i) => { if (!(missedOne && i === 0)) arrived(e); });
  };
  const awake = setInterval(() => {}, 1000);                 // (a real connection keeps the process waiting; this one does not)
  for (const [i, [what, fail]] of fails.entries()) {
    setPage1(true); NET.events = { make: (init, u) => (u.searchParams.get("starting_after") ? fail(init) : firstPage()) };
    const x = await dueOrder(); const j = await hourly(); NET.events = null; const note = (await adminNotes())[0] || "";
    const since = `at least 1 since ${when(page1[0].created)} `;
    vuln(!j.held || x.released_cents !== 0 || !PART.test(note) || !note.includes(since) || note.length > 400,
      `Q9.${i + 1} the first page shows a chargeback's notice that never reached Cuvori, then ${what} on the next page -> held ${j.held ? "yes" : "no"}; the Order due ${x.status}, paid out ${x.released_cents}; the admin page's first note (${note.length} characters): ${JSON.stringify(note.slice(0, 100))} (must: held, nothing paid out, a note saying "${since.trim()}" (the missed notice's time) and that Stripe stopped answering, at most 400 characters)`);
    if (i > 0) continue;
    // the next run can't ask Stripe at all: what this one found holds the payouts still; then the list reads normally
    NET.events = { make: () => fails[0][1]() };
    const j2 = await hourly(); const note2 = (await adminNotes())[0] || "", paid2 = x.released_cents;
    NET.events = { status: 200, body: JSON.stringify({ object: "list", data: [], has_more: false }) };
    const j3 = await hourly(); NET.events = null; const notes3 = await adminNotes();
    vuln(!j2.held || paid2 !== 0 || !PART.test(note2) || j3.held || x.released_cents !== 10000 || notes3.some(n => PART.test(n)),
      `Q9.4 after that, a run that can't ask Stripe -> held ${j2.held ? "yes" : "no"}, paid out ${paid2}, the note: ${JSON.stringify(note2.slice(0, 60))}; then a run whose list reads normally, nothing missing -> held ${j3.held ? "yes" : "no"}, paid out ${x.released_cents}, the note still there: ${notes3.some(n => PART.test(n))} (must: held with the same note, then 10000 paid out and the note gone)`);
  }
  // nothing missed on the first page, the next one fails: Stripe not answering and nothing found before, so Cuvori can't be sure: the payouts wait
  setPage1(false); NET.events = { make: (init, u) => (u.searchParams.get("starting_after") ? fails[0][1]() : firstPage()) };
  const y = await dueOrder(); const jy = await hourly(); NET.events = null; const unsureY = (await adminNotes()).some(n => /could not find out which of Stripe's notices/.test(n));
  // and when the last run had found notices missing, they still count
  setPage1(false); DB.money_keys.push({ scope: "hourly:notices_missed", key: JSON.stringify({ count: 2, oldest: now() - 7200 }), created_at: new Date().toISOString() });
  NET.events = { make: (init, u) => (u.searchParams.get("starting_after") ? fails[0][1]() : firstPage()) };
  const z = await dueOrder(); const jz = await hourly(); NET.events = null; const kept = DB.money_keys.find(k => k.scope === "hourly:notices_missed");
  vuln(!jy.held || y.released_cents !== 0 || !unsureY || !jz.held || z.released_cents !== 0 || !kept || !/"count":2/.test(kept.key),
    `Q9.5 the first page shows nothing missed, then Stripe's error 500 on the next page -> nothing found before: held ${jy.held ? "yes" : "no"}, the Order due paid out ${y.released_cents}, a note that Cuvori could not find out: ${unsureY ? "yes" : "NO"}; the last run had found 2 missing: held ${jz.held ? "yes" : "no"}, paid out ${z.released_cents}, its finding kept: ${kept ? kept.key : "none"} (must: held, nothing paid out and that note the first time; held, nothing paid out and the finding kept the second)`);
  clearInterval(awake);
  // the longest such note: 1,999 notices, the longest date
  const longest = lib.missedText({ count: 1999, oldest: Date.UTC(2026, 8, 30, 23, 59) / 1000, part: true });
  vuln(longest.length > 400 || !/at least 1999 since 30 September 2026, 23:59 UTC/.test(longest),
    `Q9.6 the longest note of a list Stripe stopped answering part-way (1,999 notices, 30 September 2026, 23:59 UTC) -> ${longest.length} characters: ${JSON.stringify(longest.slice(0, 70))} (must: at most 400, the count and time in it)`);
});

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
