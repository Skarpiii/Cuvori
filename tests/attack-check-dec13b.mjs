// Check of 13 December 2026 (lines 620-998 of netlify/lib/cuvori.mjs: Stripe's notices that never reached Cuvori, the
// database key, the database helpers, the sign-in check, the limit on tries, the quote, the ledger and the first payment's
// ledger line; each rule broken on purpose, 26 of 106 breaks went unnoticed), and the check of update 74 the same day.
// Each check below fails on the code that was on GitHub before this update (pricing-v2 bcaea1d), or on a break no test
// noticed:
// N1-N5 Stripe's list of notices not delivered to every destination is read to its end (it gives 100 at a time): a notice
//    Cuvori missed behind 100 that did reach it was not seen, and an Order was paid out on its date (lines 636-644); more
//    than Cuvori can read holds the payouts too, and the admin page says so; the hourly run's last finding is replaced in
//    one step, never removed first (lines 651-654); N6 the admin's note gives the exact count (never "or more")
// A1-A3 a missing ledger line (the first payment's, a part's payout, a re-payment) is found by its note wherever the note
//    stands in the Order's note: behind another one it was never found (lines 977, 1140, 1159), and the client's card-fee
//    surplus never went back
// L1-L4 a ledger line whose save got no answer is never saved a second time while that save may still land; a line that is
//    there already is never written again (lines 872-886); a note that the first payment's line is missing goes once the
//    line is there
// V1-V4 the test database before schema v56 refuses v56's columns, as Supabase does (tests/fn-harness.mjs, PRE56); before
//    v56 the hourly run's two steps for the new prices have nothing to do and are no longer listed as failing every hour
//    (check of update 74); at v56 they run
// U1-U13 rules no test noticed broken: the admin page's refused database key (line 725), the order of an Order's payments
//    (899, 904), and the first payment's line from Stripe's record (936, 944, 954-956, 959, 963, 974, 975, 991)
// Run: node tests/attack-check-dec13b.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, PRE56, DBQ, hooks, req, call, mk, fund, reset, fns, signed, users, uuid, onlyDue, moneyOut, F } = H;
const root = F.replace(/\/netlify\/functions\/$/, "");
const lib = await import(F + "../lib/cuvori.mjs");
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(x => (x && x.message) || String(x)).join(" "));
// the clock, moved on where a check needs a minute to pass (the database key is asked at most once a minute)
const RealDate = Date; let skew = 0;
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length === 0) super(RealDate.now() + skew); else super(...a); } static now() { return RealDate.now() + skew; } };
const later = (min) => { skew += min * 60e3; };
const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${e && e.stack ? e.stack.split("\n").slice(0, 2).join(" ") : e}`); } finally { reset(); PRE56.on = false; V56.on = false; DBQ.paging = false; STRIPE.events = []; } };
const fx = await fns();
STRIPE.balance = 50_000_000_000;
const jsonRes = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const hourly = async () => { const r = await call(fx.autoRelease, req("POST", "x", {})); return r.json || {}; };
const status = (token) => call(fx.status, req("GET", "x", token ? { token } : {}));
const chargeOf = (pi) => STRIPE.charges[STRIPE.intents[pi].latest_charge];
const fundLines = (c, pi) => DB.order_payments.filter(p => p.order_id === c.id && p.kind === "fund" && (!pi || p.provider_ref === pi));
const dropLines = (c, pi) => { for (let i = DB.order_payments.length - 1; i >= 0; i--) { const p = DB.order_payments[i]; if (p.order_id === c.id && p.kind === "fund" && (!pi || p.provider_ref === pi)) DB.order_payments.splice(i, 1); } };
const firstNote = (pi) => `${lib.FIRST_LINE_NOTE}${pi} (the hourly run adds it from Stripe's record; if this note stays, check by hand)`;
const PULLBACK = "chargeback: the pull-back of 100.00 EUR from the freelancer did not go through (Stripe said no); the hourly run tries again";
const isFundSave = (method, table, body) => method === "POST" && table === "order_payments" && /"kind":"fund"/.test(String(body || ""));
// only this Order counts as paid in the last 30 days, so the hourly run's lists hold nothing else
const alone = (c) => { for (const x of DB.contracts) if (x !== c && x.funded_at && Date.parse(x.funded_at) > Date.now() - 31 * 86400e3) x.funded_at = ago(60 * 24 * 60); };
// a paid €100 Order at today's prices whose first payment's line could not be saved (the database refused every try)
async function unlined(o = {}) {
  const c = mk({ amount_cents: 10000, ...o });
  hooks.db = async (method, table, search, body) => { if (isFundSave(method, table, body)) return jsonRes(503, { message: "connection reset" }); return null; };
  await fund(fx, c); hooks.db = null;
  if (c.status !== "funded" || fundLines(c).length) throw new Error(`the Order was not set up: ${c.status}, ${fundLines(c).length} line(s)`);
  return c;
}

// ---------- U1 the database key refused: only Supabase's 401 or 403 says so (line 725) ----------
await guard("U1", async () => {
  const seen = [];
  for (const [st, msg] of [[500, "Internal server error"], [404, "relation \"site_settings\" does not exist"], [401, "Invalid API key"]]) {
    later(2); hooks.db = async (method, table) => (table === "site_settings" ? jsonRes(st, { message: msg }) : null);
    const r = await status(); hooks.db = null; seen.push([st, r.json && r.json.databaseKeyRefused === true, r.json && r.json.databaseKeyOk]);
  }
  later(2);
  vuln(seen[0][1] || seen[1][1] || !seen[2][1] || seen[0][2] !== true,
    `U1 the database answers the status question with 500, 404, then 401 -> said refused: ${seen.map(([s, x]) => `${s} ${x ? "yes" : "no"}`).join(", ")} (must: no, no, yes: an error other than a refused key is not a refused key)`);
});

// ---------- N1-N5 Stripe's notices that never reached Cuvori (lines 636-662) ----------
const evId = (() => { let n = 0; return (tag = "x") => `evt_${tag}${String(++n).padStart(8, "0")}`; })();
const now = () => Math.floor(Date.now() / 1000);
const arrived = (e) => DB.money_keys.push({ scope: "notice-" + e.id, key: e.type, created_at: new Date().toISOString() });
async function dueOrder() {
  const c = mk({ amount_cents: 10000 }); await fund(fx, c);
  Object.assign(c, { status: "delivered", delivered_at: ago(60 * 24 * 15), auto_release_at: ago(60) }); onlyDue(c);
  return c;
}
const paidOut = (c) => STRIPE.transfers.filter(t => t.contract === c.id).reduce((a, t) => a + t.amount, 0);
await guard("N1", async () => {
  for (const newer of [99, 100]) {
    STRIPE.events = []; DB.money_keys = DB.money_keys.filter(k => !String(k.scope).startsWith("notice-") && k.scope !== "hourly:notices_missed");
    STRIPE.events.push({ id: evId("miss"), type: "charge.dispute.created", created: now() - 5 * 86400, pending_webhooks: 1 });   // the chargeback Cuvori never got
    // newer notices that did reach Cuvori, listed as undelivered because another destination fails them all
    for (let i = 0; i < newer; i++) { const e = { id: evId("got"), type: "charge.refunded", created: now() - 3600 - i * 60, pending_webhooks: 1 }; STRIPE.events.push(e); arrived(e); }
    const m = await lib.noticesNotReceived();
    const c = await dueOrder(); const j = await hourly();
    vuln(!(m.count >= 1) || !j.held || paidOut(c) !== 0,
      `${newer === 99 ? "N2" : "N1"} a chargeback's notice that never reached Cuvori, behind ${newer} newer ones that did (another destination fails them all) -> found missing: ${m.count}; the hourly run held the payouts: ${j.held ? "yes" : "no"}; the Order due today paid out ${paidOut(c)} cents (must: 1 missing, held, nothing paid out)`);
  }
});
await guard("N6", async () => {
  // 150 notices that never reached Cuvori: Stripe's whole list read, the admin's note says how many, exactly (check of update 75:
  // it still said "150 or more", as when only 100 could be read)
  STRIPE.events = []; DB.money_keys = DB.money_keys.filter(k => !String(k.scope).startsWith("notice-") && k.scope !== "hourly:notices_missed");
  for (let i = 0; i < 150; i++) STRIPE.events.push({ id: evId("cnt"), type: "charge.refunded", created: now() - 3600 - i * 60, pending_webhooks: 1 });
  const m = await lib.noticesNotReceived();
  const txt = lib.missedText(m), most = lib.missedText({ count: 2000, oldest: m.oldest });
  vuln(m.count !== 150 || m.more || !/: 150 since /.test(txt) || /or more/.test(txt + most),
    `N6 150 notices that never reached Cuvori, Stripe's whole list read -> found ${m.count}${m.more ? " and more" : ""}; the admin's note: ${JSON.stringify(txt.slice(0, 70))}; for 2000 (the most one run reads): ${JSON.stringify(most.slice(42, 60))} (must: 150, said as "150 since", never "or more")`);
});
await guard("N1c", async () => {
  // 150 undelivered notices that all reached Cuvori (another destination fails them all): none is missing
  STRIPE.events = []; DB.money_keys = DB.money_keys.filter(k => !String(k.scope).startsWith("notice-") && k.scope !== "hourly:notices_missed");
  for (let i = 0; i < 150; i++) { const e = { id: evId("all"), type: "charge.refunded", created: now() - 3600 - i * 60, pending_webhooks: 1 }; STRIPE.events.push(e); arrived(e); }
  const m = await lib.noticesNotReceived();
  const c = await dueOrder(); const j = await hourly();
  vuln(m.count !== 0 || m.more || j.held || paidOut(c) !== 10000,
    `N1c 150 undelivered notices that all reached Cuvori -> found missing: ${m.count}${m.more ? " and more" : ""}; held ${j.held ? "yes" : "no"}; the Order due today paid out ${paidOut(c)} cents (must: none missing, not held, 10000 paid out: each one of them looked up)`);
});
await guard("N3", async () => {
  // Stripe lists more undelivered notices than Cuvori reads in one run, every one of them a notice Cuvori did get
  let asked = 0;
  hooks.stripe = async (path, method) => {
    if (path !== "/events" || method !== "GET") return null;
    asked++; const data = [];
    for (let i = 0; i < 100; i++) { const e = { id: evId("lot"), object: "event", type: "charge.refunded", created: now() - 3600 - asked * 100 - i, pending_webhooks: 1 }; arrived(e); data.push(e); }
    return [200, { object: "list", data, has_more: true }];
  };
  const m = await lib.noticesNotReceived();
  const c = await dueOrder(); const j = await hourly(); hooks.stripe = null;
  const notes = (await status("tok_adm")).json.settingsNotes || [];
  vuln(!j.held || paidOut(c) !== 0 || asked > 2 * 20 + 2 || !(notes[0] && /more than/i.test(notes[0])) || notes[0].length > 400,
    `N3 Stripe lists more undelivered notices than one run reads (has_more on every page) -> asked Stripe ${asked} times; held ${j.held ? "yes" : "no"}; paid out ${paidOut(c)} cents; the admin page's first note (${(notes[0] || "").length} characters): ${JSON.stringify((notes[0] || "none").slice(0, 120))} (must: held, nothing paid out, Stripe asked a bounded number of times, the note says there are more than Cuvori could check, at most 400 characters)`);
  // the hourly run that can't ask Stripe after that keeps the payouts held
  DB.money_keys = DB.money_keys.filter(k => !String(k.scope).startsWith("notice-"));
  hooks.stripe = async (path, method) => (path === "/events" && method === "GET" ? [500, { error: { type: "api_error", message: "An error occurred with our connection to Stripe." } }] : null);
  const c2 = await dueOrder(); const j2 = await hourly(); hooks.stripe = null;
  vuln(!j2.held || paidOut(c2) !== 0, `N3b the next run can't ask Stripe -> held ${j2.held ? "yes" : "no"}; paid out ${paidOut(c2)} cents (must: held: the last finding stands)`);
});
await guard("N4", async () => {
  // a finding saved; the next run finds notices missing again, and the database refuses to save the new finding
  await lib.noticesMissedSave({ count: 3, oldest: now() - 86400 });
  const before = await lib.noticesMissedSeen();
  hooks.db = async (method, table, search, body) => (table === "money_keys" && (method === "POST" || method === "PATCH") && /notices_missed/.test(String(body || "") + String(search || "")) ? jsonRes(503, { message: "connection reset" }) : null);
  let err = null; try { await lib.noticesMissedSave({ count: 5, oldest: now() - 2 * 86400 }); } catch (e) { err = e.message; }
  hooks.db = null;
  const after = await lib.noticesMissedSeen();
  vuln(!before || before.count !== 3 || !after || !(after.count === 3 || after.count === 5),
    `N4 the hourly run's finding (3 missing) is replaced by a new one (5) and the database refuses the write (${err || "no error"}) -> the finding read afterwards: ${JSON.stringify(after)} (must: still one, never none: a run that can't ask Stripe then still holds the payouts)`);
  await lib.noticesMissedSave({ count: 0, oldest: null });
  const gone = await lib.noticesMissedSeen();
  vuln(gone !== null, `N4b a run that finds nothing missing -> the finding read afterwards: ${JSON.stringify(gone)} (must: none)`);
});
await guard("N5", async () => {
  const longest = lib.missedText({ count: 5, oldest: Math.floor(RealDate.UTC(2090, 8, 30, 23, 59) / 1000), more: true });
  vuln(longest.length > 400 || !/more than/i.test(longest), `N5 the admin's note when Stripe lists more than Cuvori reads, with the longest date -> ${longest.length} characters: ${JSON.stringify(longest.slice(0, 100))} (must: at most 400, what the admin page shows, and say there are more)`);
});

// ---------- A1-A3 a missing ledger line is found by its note wherever it stands (lines 977, 1140, 1159) ----------
await guard("A1", async () => {
  for (const [label, inFront] of [["only its own note", null], ["a chargeback's pull-back note in front of it", PULLBACK]]) {
    const c = await unlined(); const pi = c.stripe_payment_intent;
    if (inFront) c.money_error = lib.addNote(c.money_error, inFront);
    c.funded_at = ago(40 * 24 * 60); alone(c);
    const real = chargeOf(pi)._bt.fee, surplus = c.fee_cents - real;
    await hourly();
    vuln(fundLines(c, pi).length !== 1 || moneyOut(c).feeBack !== surplus,
      `A1 a first payment of 40 days ago whose line could not be saved, ${label} -> the hourly run: ${fundLines(c, pi).length} line(s); card-fee surplus back ${moneyOut(c).feeBack} of ${surplus} cents (must: 1 line, the surplus back)`);
  }
});
const msLines = (m) => DB.order_payments.filter(p => p.kind === "release" && p.milestone_id === m.id);
await guard("A2", async () => {
  const c = mk({ has_milestones: true }); await fund(fx, c);
  const ms = [1, 2].map(i => ({ id: uuid(), order_id: c.id, title: "Part " + i, amount_cents: 5000, status: i === 1 ? "submitted" : "pending", position: i }));
  DB.order_milestones.push(...ms); const m = ms[0];
  hooks.db = async (method, table, search, body) => (method === "POST" && table === "order_payments" && /"kind":"release"/.test(String(body || "")) ? jsonRes(503, { message: "connection reset" }) : null);
  const r = await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id, milestone_id: m.id } })); hooks.db = null;
  const noted = lib.hasNote(c.money_error, n => n.startsWith(lib.MS_LINE_NOTE));
  c.money_error = lib.addNote(c.money_error, PULLBACK);
  m.released_at = ago(40 * 24 * 60);                               // paid out 40 days ago: only its note finds it
  await hourly(); await hourly();
  vuln(r.status !== 200 || !noted || msLines(m).length !== 1,
    `A2 a part's payout of 40 days ago whose line could not be saved (noted: ${noted}), a pull-back note in front of it -> two hourly runs: ${msLines(m).length} payout line(s) (must: 1)`);
});
await guard("A3", async () => {
  const dispute = (type, ch, extra = {}) => signed({ type, data: { object: { id: "dp_" + ch.id, object: "dispute", charge: ch.id, payment_intent: ch.payment_intent, amount: ch.amount, status: "needs_response", reason: "fraudulent", ...extra } } });
  const c = mk(); await fund(fx, c); c.status = "delivered";
  await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
  const ch = chargeOf(c.stripe_payment_intent); STRIPE.disputes[ch.id] = { status: "needs_response" };
  await call(fx.webhook, req("POST", "x", dispute("charge.dispute.created", ch)));
  STRIPE.disputes[ch.id] = { status: "won" };
  hooks.db = async (method, table, search, body) => (method === "POST" && table === "order_payments" && /chargeback_won/.test(String(body || "")) ? jsonRes(503, { message: "connection reset" }) : null);
  await call(fx.webhook, req("POST", "x", dispute("charge.dispute.closed", ch, { status: "won" }))); hooks.db = null;
  const noted = lib.hasNote(c.money_error, n => n.startsWith(lib.REPAY_LINE_NOTE));
  c.money_error = lib.addNote(c.money_error, PULLBACK);
  await hourly(); await hourly();
  const repay = DB.order_payments.filter(p => p.order_id === c.id && p.kind === "release" && p.note === "chargeback_won");
  vuln(!noted || repay.length !== 1, `A3 a re-payment after a won chargeback whose line could not be saved (noted: ${noted}), a pull-back note in front of it -> two hourly runs: ${repay.length} re-payment line(s) (must: 1)`);
});

// ---------- L1-L4 a ledger line whose save got no answer (lines 872-886) ----------
await guard("L1", async () => {
  // the first payment's line: its save got no answer and lands a moment later (the database took longer than Cuvori waits)
  const c = mk({ amount_cents: 10000 }); let first = true;
  hooks.db = async (method, table, search, body) => {
    if (first && isFundSave(method, table, body)) { first = false; const row = JSON.parse(body); setTimeout(() => DB.order_payments.push({ id: uuid(), created_at: new Date().toISOString(), ...row }), 400); throw new TypeError("fetch failed"); }
    return null;
  };
  await fund(fx, c); await new Promise(r => setTimeout(r, 2500)); hooks.db = null;
  const noted = lib.hasNote(c.money_error, x => x.startsWith(lib.FIRST_LINE_NOTE));
  vuln(fundLines(c).length !== 1 || noted, `L1 the first payment's line: its save got no answer and landed 0.4 s later -> ${fundLines(c).length} line(s) of ${fundLines(c).map(l => l.amount_cents).join(" + ")}; the Order says it is missing: ${noted} (must: 1 line, never saved again blind while it may still land; found after a pause, so no note)`);
  const r = await call(fx.cancel, req("POST", "x", { token: "tok_ed", body: { contract_id: c.id } }));
  vuln(r.status !== 200 || moneyOut(c).refunded !== 10000, `L1b that Order given back by the freelancer -> ${r.status}; back to the client ${moneyOut(c).refunded} cents (must: 200, 10000)`);
});
await guard("L1d", async () => {
  // a gateway's 504 (it gave up waiting for the database, which goes on): the line lands 0.4 s later
  const c = mk({ amount_cents: 10000 }); let first = true;
  hooks.db = async (method, table, search, body) => {
    if (first && isFundSave(method, table, body)) { first = false; const row = JSON.parse(body); setTimeout(() => DB.order_payments.push({ id: uuid(), created_at: new Date().toISOString(), ...row }), 400); return jsonRes(504, { message: "upstream request timeout" }); }
    return null;
  };
  await fund(fx, c); await new Promise(r => setTimeout(r, 2500)); hooks.db = null;
  vuln(fundLines(c).length !== 1, `L1d the first payment's line: its save answered 504 by the gateway and landed 0.4 s later -> ${fundLines(c).length} line(s) (must: 1)`);
});
await guard("L1c", async () => {
  // the same, landing 1.5 s later (after Cuvori has looked again): still one line, and the Order's note goes once it is there
  const c = mk({ amount_cents: 10000 }); let first = true;
  hooks.db = async (method, table, search, body) => {
    if (first && isFundSave(method, table, body)) { first = false; const row = JSON.parse(body); setTimeout(() => DB.order_payments.push({ id: uuid(), created_at: new Date().toISOString(), ...row }), 1500); throw new TypeError("fetch failed"); }
    return null;
  };
  await fund(fx, c); await new Promise(r => setTimeout(r, 3000)); hooks.db = null;
  const n = fundLines(c).length, noted = lib.hasNote(c.money_error, x => x.startsWith(lib.FIRST_LINE_NOTE));
  c.funded_at = ago(10); await lib.repairFirstLines();
  const after = lib.hasNote(c.money_error, x => x.startsWith(lib.FIRST_LINE_NOTE));
  vuln(n !== 1 || fundLines(c).length !== 1 || after, `L1c the first payment's line: its save got no answer and landed 1.5 s later -> ${n} line(s) (noted on the Order: ${noted}); after the hourly run ${fundLines(c).length} line(s), note still there: ${after} (must: 1 line, then the note gone)`);
});
await guard("L2", async () => {
  // a line that is there already (an earlier try whose answer was lost) is not written again
  const c = mk({ amount_cents: 10000, status: "funded", funded_cents: 10000 });
  const line = { kind: "refund", amount_cents: 500, provider_ref: "re_chk13b0001", note: "test" };
  const a = await lib.ledger(c, line, `kind=eq.refund&provider_ref=eq.re_chk13b0001`);
  const b = await lib.ledger(c, line, `kind=eq.refund&provider_ref=eq.re_chk13b0001`);
  const n = DB.order_payments.filter(p => p.order_id === c.id && p.provider_ref === "re_chk13b0001").length;
  vuln(!a || !b || n !== 1, `L2 a ledger line saved, then the same line again (a step tried again) -> ${a}, ${b}; lines ${n} (must: true, true, 1 line)`);
});
await guard("L3", async () => {
  // the database refuses the save and its look-ups get no answer: never saved again blind
  const c = mk({ amount_cents: 10000, status: "funded", funded_cents: 10000 }); let posts = 0;
  hooks.db = async (method, table) => {
    if (table !== "order_payments") return null;
    if (method === "POST") { posts++; return jsonRes(503, { message: "connection reset" }); }
    if (method === "GET") throw new TypeError("fetch failed");
    return null;
  };
  const ok = await lib.ledger(c, { kind: "refund", amount_cents: 500, provider_ref: "re_chk13b0002" }, `kind=eq.refund&provider_ref=eq.re_chk13b0002`); hooks.db = null;
  vuln(ok !== false || posts > 1, `L3 a ledger save refused, its look-ups get no answer -> ${ok}; saves tried ${posts} (must: false, at most 1)`);
});
await guard("L3b", async () => {
  // the line is there already (an earlier try), and the look-up gets no answer: it is not saved again blind
  const c = mk({ amount_cents: 10000, status: "funded", funded_cents: 10000 });
  DB.order_payments.push({ id: uuid(), created_at: new Date().toISOString(), order_id: c.id, provider: "stripe", status: "succeeded", kind: "refund", amount_cents: 500, provider_ref: "re_chk13b0004" });
  hooks.db = async (method, table) => { if (table === "order_payments" && method === "GET") throw new TypeError("fetch failed"); return null; };
  const ok = await lib.ledger(c, { kind: "refund", amount_cents: 500, provider_ref: "re_chk13b0004" }, `kind=eq.refund&provider_ref=eq.re_chk13b0004`); hooks.db = null;
  const n = DB.order_payments.filter(p => p.provider_ref === "re_chk13b0004").length;
  vuln(ok !== false || n !== 1, `L3b a line already there, its look-up gets no answer -> ${ok}; lines ${n} (must: false, still 1: never saved blind)`);
});
await guard("L4", async () => {
  // a refusal the database answered (nothing saved) is still tried again
  const c = mk({ amount_cents: 10000, status: "funded", funded_cents: 10000 }); let posts = 0;
  hooks.db = async (method, table) => (table === "order_payments" && method === "POST" && ++posts === 1 ? jsonRes(503, { message: "connection reset" }) : null);
  const ok = await lib.ledger(c, { kind: "refund", amount_cents: 500, provider_ref: "re_chk13b0003" }, `kind=eq.refund&provider_ref=eq.re_chk13b0003`); hooks.db = null;
  const n = DB.order_payments.filter(p => p.provider_ref === "re_chk13b0003").length;
  vuln(ok !== true || n !== 1 || posts !== 2, `L4 a ledger save the database refused once (503) -> ${ok}; lines ${n}; saves ${posts} (must: true, 1 line, 2 saves)`);
});

// ---------- V1-V4 the database before schema v56 ----------
await guard("V1", async () => {
  // the test database's list of v56's columns and tables is schema_v56.sql's own
  const sql = fs.readFileSync(root + "/supabase/schema_v56.sql", "utf8");
  const cols = {}; for (const m of sql.matchAll(/alter table public\.(\w+) add column if not exists (\w+)/g)) (cols[m[1]] ||= []).push(m[2]);
  const tables = [...sql.matchAll(/create table if not exists public\.(\w+)/g)].map(m => m[1]);
  const list = H.V56_ONLY || { tables: [], columns: {} };
  const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  const colsOk = same(Object.keys(cols), Object.keys(list.columns)) && Object.keys(cols).every(t => same(cols[t], list.columns[t] || []));
  vuln(!H.V56_ONLY || !colsOk || !same(tables, list.tables), `V1 the test database's v56 columns and tables against schema_v56.sql -> ${H.V56_ONLY ? (colsOk && same(tables, list.tables) ? "the same" : "different: " + JSON.stringify({ sql: { cols, tables }, harness: list }).slice(0, 300)) : "the test database has no 'before v56' mode"} (must: the same)`);
  // and before v56 it refuses them as Supabase does; at v56 it answers
  const ask = async (path, init = {}) => { const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, { headers: { apikey: "x", "content-type": "application/json" }, ...init }); let j = null; try { j = await r.json(); } catch {} return `${r.status}${j && j.code ? " " + j.code : ""}`; };
  const c = mk(); PRE56.on = true;
  const pre = [await ask("contracts?select=id,pricing_version&limit=1"), await ask("contracts?pricing_version=gte.2&select=id"), await ask("order_payments?select=*&order=entry_key.asc"),
    await ask("order_payments", { method: "POST", body: JSON.stringify({ order_id: c.id, kind: "fund", amount_cents: 1, entry_key: "fund:pi_x" }) }), await ask(`contracts?id=eq.${c.id}`, { method: "PATCH", body: JSON.stringify({ pricing_version: 2 }) }),
    await ask("pricing_plans?select=version"), await ask("contracts?select=id&limit=1")];
  PRE56.on = false;
  const at = [await ask("contracts?select=id,pricing_version&limit=1"), await ask("contracts?pricing_version=gte.2&select=id")];
  vuln(pre.join(",") !== "400 42703,400 42703,400 42703,400 PGRST204,400 PGRST204,404,200" || at.join(",") !== "200,200",
    `V1b the test database before v56: select, filter, order on v56's columns, a row and a change holding one, v56's table, an ordinary question -> ${pre.join(", ")}; at v56 -> ${at.join(", ")} (must: 400 42703 three times, 400 PGRST204 twice, 404, 200; at v56 200, 200)`);
});
await guard("V2", async () => {
  // the hourly run on a database before v56, with an Order due and one whose first line is missing
  const c = await dueOrder(); const d = await unlined(); d.funded_at = ago(10);
  PRE56.on = true; PRE56.refused = []; const n0 = logs.length;
  const j = await hourly();
  const newPrices = (j.failures || []).filter(f => /new prices|pricing_version|entry_key|does not exist|schema cache/.test(String(f.why || "")));
  const said = logs.slice(n0).filter(l => /new prices|pricing_version|does not exist|schema cache/.test(l));
  const others = PRE56.refused.filter(x => !(x.method === "GET" && x.table === "contracts" && x.column === "pricing_version" && x.code === "42703"));
  vuln(newPrices.length || said.length || others.length || paidOut(c) !== 10000 || fundLines(d).length !== 1,
    `V2 the hourly run before v56 -> failures about the new prices ${newPrices.length}: ${JSON.stringify(newPrices).slice(0, 200)}; log lines about them ${said.length}: ${JSON.stringify(said.slice(0, 2)).slice(0, 200)}; requests refused other than asking whether v56 is there ${others.length}: ${JSON.stringify(others).slice(0, 160)}; the due Order paid out ${paidOut(c)}; the missing first line added ${fundLines(d).length} (must: none, none, none, 10000, 1)`);
});
await guard("V3", async () => {
  // before v56 the money steps of every day ask for nothing v56 has: pay, approve, the freelancer's cancel, the admin's decision
  PRE56.on = true; PRE56.refused = [];
  const a = mk(); await fund(fx, a); a.status = "delivered";
  const r1 = await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: a.id } }));
  const b = mk(); await fund(fx, b);
  const r2 = await call(fx.cancel, req("POST", "x", { token: "tok_ed", body: { contract_id: b.id } }));
  const d = mk(); await fund(fx, d); Object.assign(d, { status: "disputed", disputed_at: new Date().toISOString(), dispute_by: users.cl.id });
  const r3 = await call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: d.id, decision: "split", editor_percent: 50, note: "Cuvori looked at the files." } }));
  vuln(![r1.status, r2.status, r3.status].every(s => s === 200) || PRE56.refused.length,
    `V3 before v56: pay and approve, pay and the freelancer cancels, pay and the admin splits -> ${r1.status} ${a.status}, ${r2.status} ${b.status}, ${r3.status} ${d.status}; requests refused ${PRE56.refused.length}: ${JSON.stringify(PRE56.refused).slice(0, 200)} (must: 200 each, none refused)`);
});
await guard("V4", async () => {
  PRE56.on = true; const before = await (lib.newPricesInDb ? lib.newPricesInDb() : Promise.resolve("no such check")); PRE56.on = false;
  const at = await (lib.newPricesInDb ? lib.newPricesInDb() : Promise.resolve("no such check"));
  hooks.db = async (method, table) => (table === "contracts" ? jsonRes(503, { message: "connection reset" }) : null);
  let down = "answered"; try { await lib.newPricesInDb(); } catch (e) { down = "threw"; } hooks.db = null;
  vuln(before !== false || at !== true || down !== "threw", `V4 is v56 there? before v56 -> ${before}; at v56 -> ${at}; the database not answering -> ${down} (must: false, true, threw: nothing decided on a guess)`);
});

// ---------- U2-U3 the order of an Order's payments (lines 899, 904) ----------
// a €100 Order and a €20 price increase paid in, in dispute; Cuvori decides half each: €60 back, from the latest payment first
async function splitBack(missingFirst) {
  DBQ.paging = true;                                                     // the database reads the payments in their order, as Supabase does
  const c = missingFirst ? await unlined() : mk({ amount_cents: 10000 });
  if (!missingFirst) await fund(fx, c);
  const first = c.stripe_payment_intent; c.funded_at = ago(10);
  c.amount_cents = 12000; c.price = 120; await fund(fx, c);
  const top = fundLines(c).find(l => l.provider_ref !== first);
  if (c.funded_cents !== 12000 || !top) throw new Error("the price increase was not paid in: " + c.funded_cents);
  Object.assign(c, { status: "disputed", disputed_at: new Date().toISOString(), dispute_by: users.cl.id });
  const r = await call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: c.id, decision: "split", editor_percent: 50, note: "Cuvori looked at the files." } }));
  const back = (pi) => STRIPE.refunds.filter(x => x.payment_intent === pi && !(x.metadata && x.metadata.kind === "fee_surplus")).reduce((a, x) => a + x.amount, 0);
  return { r, fromTop: back(top.provider_ref), fromFirst: back(first), lines: fundLines(c, first).length };
}
await guard("U2", async () => {
  const x = await splitBack(false);
  vuln(x.r.status !== 200 || x.fromTop !== 2000 || x.fromFirst !== 4000, `U2 €100 paid, then a €20 increase; Cuvori splits half each (€60 back) -> ${x.r.status}; back from the increase's payment ${x.fromTop}, from the first ${x.fromFirst} (must: 2000 from the latest payment first, then 4000)`);
});
await guard("U3", async () => {
  const x = await splitBack(true);
  vuln(x.r.status !== 200 || x.lines !== 1 || x.fromTop !== 2000 || x.fromFirst !== 4000, `U3 the same, the first payment's line missing (added from Stripe's record during the decision) -> ${x.r.status}; first line ${x.lines}; back from the increase ${x.fromTop}, from the first ${x.fromFirst} (must: 1 line, 2000, then 4000: the added line carries the payment's own time)`);
});
await guard("U3b", async () => {
  // the first payment's line missing, and money going back before anything else added it: the line added on the way counts as
  // the first payment (line 904)
  const c = await unlined(); const first = c.stripe_payment_intent; c.funded_at = ago(10);
  c.amount_cents = 12000; c.price = 120; await fund(fx, c);
  const top = fundLines(c).find(l => l.provider_ref !== first);
  if (c.funded_cents !== 12000 || !top) throw new Error("the price increase was not paid in");
  await lib.refundToClient(c, 6000);
  const back = (pi) => STRIPE.refunds.filter(x => x.payment_intent === pi && !(x.metadata && x.metadata.kind === "fee_surplus")).reduce((a, x) => a + x.amount, 0);
  vuln(back(top.provider_ref) !== 2000 || back(first) !== 4000, `U3b €60 of €120 back while the first payment's line is missing -> back from the increase ${back(top.provider_ref)}, from the first ${back(first)} (must: 2000, then 4000)`);
});

// ---------- U4-U9 the first payment's line from Stripe's record (lines 936-963) ----------
async function repairOf(change) {
  const c = await unlined(); const pi = c.stripe_payment_intent; c.funded_at = ago(10);
  const asked = []; hooks.stripe = async (path, method) => { if (method === "GET" && path === `/payment_intents/${pi}`) asked.push(path); return null; };
  if (change) change(c, pi);
  let row = null, err = null; try { row = await lib.repairFirstLine(c); } catch (e) { err = e.message; }
  hooks.stripe = null;
  return { c, pi, row, err, asked: asked.length, lines: fundLines(c, pi).length };
}
await guard("U4", async () => {
  const x = await repairOf((c) => { c.paid_mode = "live"; });     // these keys are test keys: the payment was made in the other mode
  vuln(x.row || x.lines || x.asked || x.err, `U4 a first payment made in the other Stripe mode -> line ${x.lines}; Stripe asked ${x.asked} time(s); ${x.err || "no error"} (must: no line, Stripe not asked: these keys cannot see it)`);
});
await guard("U5", async () => {
  const states = [];
  for (const st of ["requires_capture", "canceled"]) { const x = await repairOf((c, pi) => { STRIPE.intents[pi].status = st; }); states.push(`${st}: ${x.lines}`); }
  vuln(states.some(s => !s.endsWith(": 0")), `U5 Stripe says the payment is not "succeeded" -> lines ${states.join(", ")} (must: none)`);
});
await guard("U6", async () => {
  const other = uuid();
  const a = await repairOf((c, pi) => { STRIPE.intents[pi].metadata = { ...STRIPE.intents[pi].metadata, contract_id: other }; });
  const b = await repairOf((c, pi) => { STRIPE.intents[pi].metadata = { ...STRIPE.intents[pi].metadata, kind: "topup" }; });
  vuln(a.lines || b.lines, `U6 Stripe's record names another Order, then another kind of payment -> lines ${a.lines}, ${b.lines} (must: none)`);
});
await guard("U7", async () => {
  const x = await repairOf((c, pi) => { chargeOf(pi).currency = "usd"; });
  vuln(x.lines, `U7 the payment was made in another currency than the Order's -> lines ${x.lines} (must: none)`);
});
await guard("U8", async () => {
  // another writer adds the line at the very moment this one takes the claim
  const c = await unlined(); const pi = c.stripe_payment_intent; c.funded_at = ago(10);
  hooks.db = async (method, table, search, body) => {
    if (method === "POST" && table === "money_keys" && String(body || "").includes(`"ledger:${pi}"`)) DB.order_payments.push({ id: uuid(), created_at: new Date().toISOString(), order_id: c.id, provider: "stripe", status: "succeeded", kind: "fund", amount_cents: 10000, fee_cents: c.fee_cents, connect_cents: c.connect_cents || 0, provider_ref: pi, note: "the other writer's" });
    return null;
  };
  const row = await lib.repairFirstLine(c); hooks.db = null;
  vuln(fundLines(c, pi).length !== 1 || !row || row.note !== "the other writer's", `U8 another writer adds the line just as this one takes the claim -> lines ${fundLines(c, pi).length}; the line given back is ${row ? "the other writer's: " + (row.note === "the other writer's") : "none"} (must: 1 line, the other writer's)`);
});
await guard("U9", async () => {
  // the save of the line from Stripe's record gets no answer: the claim stays, so nobody writes it again for now
  const c = await unlined(); const pi = c.stripe_payment_intent; c.funded_at = ago(10);
  hooks.db = async (method, table, search, body) => { if (isFundSave(method, table, body)) throw new TypeError("fetch failed"); return null; };
  let err = null; try { await lib.repairFirstLine(c); } catch (e) { err = e.message; }
  hooks.db = null;
  const claim = DB.money_keys.some(k => k.scope === `ledger:${pi}`);
  const again = await lib.repairFirstLine(c);
  vuln(!claim || again || fundLines(c, pi).length, `U9 the line's save from Stripe's record got no answer (${err || "no error"}) -> claim kept: ${claim}; tried again at once: ${again ? "written" : "nothing"}; lines ${fundLines(c, pi).length} (must: kept, nothing, 0: written once its answer is clear)`);
});
await guard("U10", async () => {
  // an Order at the new prices: the added line carries Stripe's time of the payment (the commission report goes by the month)
  V56.on = true;
  const c = mk({ amount_cents: 10000, pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14 });
  hooks.db = async (method, table, search, body) => { if (isFundSave(method, table, body)) return jsonRes(503, { message: "connection reset" }); return null; };
  await fund(fx, c); hooks.db = null;
  const pi = c.stripe_payment_intent; c.funded_at = ago(10);
  chargeOf(pi).created = Math.floor(Date.now() / 1000) - 5 * 3600;
  const row = await lib.repairFirstLine(c);
  const want = new Date(chargeOf(pi).created * 1000).toISOString();
  vuln(!row || row.created_at !== want || row.entry_key !== `fund:${pi}`, `U10 a first line at the new prices added from Stripe's record -> dated ${row && row.created_at}, entry key ${row && row.entry_key} (must: ${want}, fund:${pi})`);
});

// ---------- U11-U13 the hourly run's first lines (lines 974-991) ----------
await guard("U11", async () => {
  // a first payment of 20 days ago whose line is missing and whose note could not be saved either
  const c = await unlined(); const pi = c.stripe_payment_intent; c.money_error = null; c.funded_at = ago(20 * 24 * 60);
  const r = await lib.repairFirstLines();
  vuln(fundLines(c, pi).length !== 1, `U11 a payment of 20 days ago, its line missing and no note -> added ${r.added}; lines ${fundLines(c, pi).length} (must: 1: the run reads the last 30 days whatever the notes say)`);
});
await guard("U12", async () => {
  // 100 Orders paid this month with their lines, and the newest one without its line or a note; the database answers like
  // Supabase (order and limit applied)
  DBQ.paging = true;
  for (let i = 0; i < 100; i++) {
    const pi = `pi_chk13bsyn${String(i).padStart(4, "0")}`;
    const x = mk({ status: "completed", funded_cents: 10000, stripe_payment_intent: pi, funded_at: ago(60 * 24 * 2 + i) });
    DB.order_payments.push({ id: uuid(), created_at: x.funded_at, order_id: x.id, provider: "stripe", status: "succeeded", kind: "fund", amount_cents: 10000, provider_ref: pi });
  }
  const c = await unlined(); const pi = c.stripe_payment_intent; c.money_error = null; c.funded_at = ago(10);
  const r = await lib.repairFirstLines();
  vuln(fundLines(c, pi).length !== 1, `U12 the month's newest Order lacks its line (no note), 100 older ones this month have theirs -> added ${r.added}; lines ${fundLines(c, pi).length} (must: 1: the run reads the newest 100)`);
});
await guard("U13", async () => {
  // 20 Orders of 40 days ago whose first line can't be added (their record does not match) and one that can; at most 20 are
  // tried a run, the one that failed least first
  DBQ.paging = true;
  for (const x of DB.contracts) x.money_error = null;
  const bad = [];
  for (let i = 0; i < 20; i++) {
    const c = await unlined({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}` });
    c.funded_cents = 9999; c.funded_at = ago(40 * 24 * 60); bad.push(c);
  }
  const good = await unlined({ id: "ffffffff-ffff-4fff-8fff-ffffffffffff" }); good.funded_at = ago(40 * 24 * 60);
  alone(good);
  await lib.repairFirstLines(); const first = fundLines(good).length;
  await lib.repairFirstLines(); const second = fundLines(good).length;
  vuln(second !== 1, `U13 20 noted Orders whose line can't be added, and one that can (read last) -> its line after the first run ${first}, after the second ${second} (must: 1 after the second run: those that failed go after the others)`);
});

console.log(out.join("\n"));
const badN = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${badN} vulnerable, ${out.filter(l => l.startsWith("safe")).length} safe`);
process.exit(badN ? 1 : 0);
