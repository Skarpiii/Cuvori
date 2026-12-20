// Check of 20 December 2026: lines 423-797 of netlify/lib/cuvori.mjs (FS_PREVIEW_VERSION to databaseKeyRefused). Each rule,
// each part of a joined condition, list and pattern piece and text was broken on purpose (285 breaks, each run against the
// library's 79 tests until one noticed it). One fault of the code itself was found (D1-D3), and twelve rules that no test
// held (E1-E10); each check below fails on its break.
// D0 the comments: a notice is written down once it has been handled; Swish; Stripe's library and "Stripe-Should-Retry:
//    false"; 15 days in the Dashboard, 30 with Stripe's command line; the webhook's nine kinds; SETUP.md Part 5 and Part 22.
// D1 a chargeback's notice reaches Cuvori, but handling it fails (the database refuses the writes): answered 500, Stripe sends
//    it again. Until a delivery of it is handled it counts as not received: the payouts on a date wait and the admin page
//    says so, naming the Netlify log. Before update 85 it was written down as arrived before it was handled, and the hourly
//    run paid the Order out on its date (10000) with the chargeback under way.
// D2 the same notice sent again and handled: answered 200, written down, the chargeback recorded open on the Order, and
//    the next hourly run pays nothing out.
// D3 a refund made in the Stripe dashboard whose notice fails to be handled: the same as D1.
// D4 a notice handled (a refund notice for a payment Cuvori does not know): written down as before; one of the same kind
//    about a freelancer's own Stripe account is not.
// D5 the admin's notes for notices not received (and for those cut short by Stripe part-way): at most 400 characters with
//    the longest date and counts, naming the Netlify log and the 15 days.
// D6 Stripe's list says there is more but its last entry can't be followed (an empty page, an id that is not an event's):
//    said as a list Cuvori cannot read, never as "more than 2000".
// E1 the preview version setting: the dot before "preview" is a dot; the 30th and 31st of a month are dates.
// E2 Stripe answers a success with null or a number: refused as an invalid answer whose outcome is not known.
// E3 Stripe answers an error (502) with a list: invalid, outcome not known, and not "a success Cuvori cannot read": the
//    notices check takes it as Stripe not answering.
// E4 a Fees report without the incurred_by column: refused, never read as "no row for the payment".
// E5 a payment whose id starts with py_ (not a card): its fee is read from the report.
// E6 a row whose incurred_by_type is empty: counted for its payment.
// E7 a row whose amount can't be read: the payment's fee is unknown, never counted as 0.
// E8 the report's file: asked with an 8-second limit; a file that never comes is Stripe not answering.
// E9 the report runs: 100 asked at a time, so a finished one behind 60 runs of other reports is still found.
// E10 the hourly run's finding is saved even when another run wrote it between its two steps (the database's 409).
// Run: node tests/attack-check-dec20.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, users, hooks, req, call, mk, fns, signed, reset, fund, past, onlyDue } = H;
const lib = await import(H.F + "../lib/cuvori.mjs");
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const fx = await fns();
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(String).join(" ").slice(0, 300));
STRIPE.balance = 50_000_000_000;
const NET = { fileStall: false, runsLimit: false };
const innerFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (NET.fileStall && u.hostname === "files.stripe.com")       // a file that never comes: only the request's own limit ends it
    return new Promise((_, no) => { const s = init.signal; if (s) s.addEventListener("abort", () => no(s.reason || new DOMException("aborted", "AbortError")), { once: true }); });
  return innerFetch(url, init);
};
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { reset(); V56.on = false; NET.fileStall = false; STRIPE.events = []; delete process.env.STRIPE_PREVIEW_VERSION; } };
const now = () => Math.floor(Date.now() / 1000);
const DAY = 86400;
const hourly = async () => (await call(fx.autoRelease, req("POST", "x", {}))).json || {};
const adminNotes = async () => ((await call(fx.status, req("GET", "x", { token: "tok_adm" }))).json || {}).settingsNotes || [];
const clearNotices = () => { DB.money_keys = DB.money_keys.filter(k => !String(k.scope).startsWith("notice-") && k.scope !== "hourly:notices_missed"); STRIPE.events = []; };
const written = (id) => DB.money_keys.some(k => k.scope === "notice-" + id);
const evId = () => "evt_1Dec20" + Math.random().toString(36).slice(2, 12).replace(/[^a-z0-9]/g, "x");
// an Order handed in 200 hours ago whose payout date has come, the only one due
async function dueOrder() {
  STRIPE.accounts.acct_1EditorAAAAAAAA.payouts_enabled = true; DB.payout_details.find(p => p.id === users.ed.id).stripe_payouts_enabled = true;
  const c = mk({ amount_cents: 10000 }); await fund(fx, c);
  const x = DB.contracts.find(r => r.id === c.id); Object.assign(x, { status: "delivered", delivered_at: past(200), auto_release_at: past(1) }); onlyDue(x);
  return x;
}
const paidOut = (c) => STRIPE.transfers.filter(t => t.contract === c.id).reduce((a, t) => a + t.amount - (t.amount_reversed || 0), 0);
// the database refuses every write but the notes of notices while a notice is handled (a short outage)
const writesFail = () => { hooks.db = (method, table) => (method !== "GET" && table !== "money_keys") ? new Response(JSON.stringify({ message: "upstream connect error" }), { status: 503, headers: { "content-type": "application/json" } }) : null; };

// ---------- D0: the comments ----------
{
  const read = (f) => { try { return fs.readFileSync(root + "/" + f, "utf8"); } catch { return ""; } };
  const L = read("netlify/lib/cuvori.mjs"), W = read("netlify/functions/stripe-webhook.mjs"), S = read("SETUP.md");
  const flat = (t) => t.replace(/\n\s*\/\/\s*/g, " ");
  const near = (t, at, before = 1800, after = 300) => { const i = t.indexOf(at); return i < 0 ? "" : flat(t.slice(Math.max(0, i - before), i + after)); };
  const arrivedLib = near(L, "export const noticeArrived", 600, 100), call54 = W.lastIndexOf("await noticeArrived(event)");
  const callNear = flat(W.slice(Math.max(0, call54 - 1200), call54 + 50));
  const said = {
    "library: written down once handled": /once (it has been|Cuvori has) handled/.test(arrivedLib) && /check of 20 December 2026/.test(arrivedLib),
    "webhook: written down after it is handled": call54 > W.indexOf("await onDisputeCreated(o)") && call54 > W.indexOf("mirrorOutsideRefund(cur, o)") && /check of 20 December 2026/.test(callNear) && /check of 6 December 2026/.test(callNear),
    "webhook: nine kinds of Cuvori's own": !/first six/.test(W),
    "Swish": /Swish/.test(near(L, "export const FS_BLOCKED", 700, 50)),
    "Stripe-Should-Retry: false": /Stripe-Should-Retry: false/.test(near(L, "export const idemBusy", 900, 50)),
    "15 days in the Dashboard, 30 from the command line": /Dashboard/.test(near(L, "const NOTICE_DAYS", 400, 50)) && /command line[^.]*30/.test(near(L, "const NOTICE_DAYS", 400, 50)),
    "SETUP Part 5: a notice that can't be handled": /cannot be handled[^.]*webhook handler/.test(S),
    "SETUP Part 22: the Fees report's end time in the sandbox test": /data_available_end/.test(S.slice(S.indexOf("## Part 22"))),
  };
  vuln(Object.values(said).some(v => !v), `D0 the comments and SETUP.md -> ${Object.entries(said).map(([k, v]) => `${k}: ${v ? "said" : "NOT SAID"}`).join("; ")}`);
}

// ---------- D1, D2: a chargeback's notice whose handling fails ----------
await guard("D1", async () => {
  clearNotices();
  const x = await dueOrder(); const pi = x.stripe_payment_intent, ch = STRIPE.intents[pi].latest_charge, id = evId();
  const body = () => signed({ id, type: "charge.dispute.created", data: { object: { id: "dp_" + ch, object: "dispute", charge: ch, payment_intent: pi, amount: 10000, status: "needs_response", reason: "fraudulent" } } });
  writesFail(); const w = await call(fx.webhook, req("POST", "x", body())); hooks.db = null;
  STRIPE.events.push({ id, type: "charge.dispute.created", created: now() - 3600, pending_webhooks: 1 });     // Stripe: not delivered (it sends it again)
  const wrote = written(id), j = await hourly(), notes = await adminNotes();
  const note = notes.find(n => /^Stripe's notices are not reaching Cuvori/.test(n)) || "";
  vuln(w.status !== 500 || wrote || !j.held || x.released_cents !== 0 || paidOut(x) !== 0 || !/webhook handler/.test(note),
    `D1 a chargeback's notice reaches Cuvori, handling it fails -> answered ${w.status}, written down as arrived: ${wrote ? "YES" : "no"}; the hourly run: held ${j.held ? "yes" : "NO"}, the Order ${x.status}, paid out ${paidOut(x)}; admin note: ${JSON.stringify(note.slice(0, 90))} (must: 500, not written down, held, nothing paid out, the note naming the Netlify log's "webhook handler")`);
  // D2: Stripe sends it again and it is handled
  const w2 = await call(fx.webhook, req("POST", "x", body()));
  const e = STRIPE.events.find(v => v.id === id); if (e) e.pending_webhooks = 0;
  const j2 = await hourly();
  vuln(w2.status !== 200 || !written(id) || x.chargeback_id !== "dp_" + ch || x.chargeback_status !== "open" || paidOut(x) !== 0,
    `D2 the same notice sent again, handled -> answered ${w2.status}, written down: ${written(id) ? "yes" : "NO"}, the Order's chargeback ${x.chargeback_id === "dp_" + ch ? "recorded" : "NOT recorded"} (${x.chargeback_status}); the next hourly run: held for notices ${j2.held ? "yes" : "no"}, paid out ${paidOut(x)} (must: 200, written down, the chargeback recorded open on the Order, nothing paid out)`);
});

// ---------- D3: a refund made in the Stripe dashboard whose notice fails to be handled ----------
await guard("D3", async () => {
  clearNotices();
  const x = await dueOrder(); const pi = x.stripe_payment_intent, ch = STRIPE.intents[pi].latest_charge, id = evId();
  STRIPE.charges[ch].amount_refunded = 10000; STRIPE.refunds.push({ id: "re_1Dec20Dash00001", charge: ch, payment_intent: pi, amount: 10000, status: "succeeded", metadata: {}, created: now() - 4000 });
  writesFail();
  const w = await call(fx.webhook, req("POST", "x", signed({ id, type: "charge.refunded", data: { object: { id: ch, object: "charge", amount: 10000, amount_refunded: 10000, currency: "eur", payment_intent: pi, refunds: { data: [{ id: "re_1Dec20Dash00001", amount: 10000, status: "succeeded", metadata: {} }] } } } })));
  hooks.db = null;
  STRIPE.events.push({ id, type: "charge.refunded", created: now() - 3600, pending_webhooks: 1 });
  const wrote = written(id), j = await hourly();
  vuln(w.status !== 500 || wrote || !j.held || paidOut(x) !== 0,
    `D3 a refund made in the Stripe dashboard, its notice fails to be handled -> answered ${w.status}, written down: ${wrote ? "YES" : "no"}; held ${j.held ? "yes" : "NO"}, paid out ${paidOut(x)} (must: 500, not written down, held, nothing paid out)`);
});

// ---------- D4: a notice handled is written down as before ----------
await guard("D4", async () => {
  clearNotices(); const id = evId();
  const w = await call(fx.webhook, req("POST", "x", signed({ id, type: "charge.refunded", data: { object: { id: "ch_1Dec20Unknown01", object: "charge", amount: 1000, amount_refunded: 0, currency: "eur", payment_intent: "pi_1Dec20Unknown01" } } })));
  vuln(w.status !== 200 || !written(id), `D4 a notice handled -> answered ${w.status}, written down: ${written(id) ? "yes" : "NO"} (must: 200, written down)`);
  // one of the same kind about a freelancer's own Stripe account (Stripe marks it with the account): handled, never written down
  const id2 = evId();
  const w2 = await call(fx.webhook, req("POST", "x", signed({ id: id2, type: "charge.refunded", account: "acct_1EditorAAAAAAAA", data: { object: { id: "ch_1Dec20Connect01", object: "charge", amount: 1000, amount_refunded: 1000, currency: "eur", payment_intent: "pi_1Dec20Connect01" } } })));
  vuln(w2.status !== 200 || written(id2), `D4b a notice of the same kind about a freelancer's own Stripe account -> answered ${w2.status}, written down: ${written(id2) ? "YES" : "no"} (must: 200, not written down: the hourly run never looks for those)`);
});

// ---------- D5: the notes' length and words ----------
{
  const oldest = Date.UTC(2026, 8, 30, 23, 59) / 1000;
  const plain = lib.missedText({ count: 2000, oldest }), part = lib.missedText({ count: 1999, oldest, part: true });
  const okText = (t) => t.length <= 400 && /^Stripe's notices are not reaching Cuvori/.test(t) && /webhook handler/.test(t) && /within 15 days/.test(t) && /STRIPE_WEBHOOK_SECRET/.test(t);
  vuln(!okText(plain) || !okText(part) || !/at least 1999 since 30 September 2026, 23:59 UTC/.test(part) || !/Stripe stopped answering before the rest of its list was read, so automatic payouts wait\./.test(part),
    `D5 the notes for notices not received (2,000; and 1,999 when Stripe stopped part-way, 30 September 2026, 23:59 UTC) -> ${plain.length} and ${part.length} characters; the Netlify log named: ${/webhook handler/.test(plain)}, ${/webhook handler/.test(part)} (must: at most 400 each, naming "webhook handler", the secret and the 15 days)`);
}

// ---------- D6: a list that says there is more but can't be followed ----------
await guard("D6", async () => {
  const res = [];
  for (const [what, data] of [["an empty page", []], ["a last entry whose id is not an event's", [{ id: "evt_1Ab cd", object: "event", type: "charge.refunded", created: now() - 3600, pending_webhooks: 1 }]]]) {
    clearNotices();
    hooks.stripe = async (path, method) => path === "/events" && method === "GET" ? [200, { object: "list", data, has_more: true }] : null;
    const m = await lib.noticesNotReceived(); hooks.stripe = null;
    const t = lib.missedText(m);
    res.push({ what, m, t, ok: lib.noticesHeld(m) && m.odd === true && /cannot read/.test(t) && !/more than 2000/.test(t) });
  }
  vuln(res.some(r => !r.ok), `D6 Stripe's list says there is more, ${res.map(r => `${r.what} -> ${JSON.stringify({ ...r.m, oldest: undefined })}, note ${JSON.stringify(r.t.slice(0, 60))}`).join("; ")} (must: held, said as a list Cuvori cannot read, never "more than 2000")`);
});

// ---------- E1: the preview version setting ----------
{
  const cases = [["2026-12-16xpreview", lib.FS_PREVIEW_VERSION], ["2026-12-31.preview", "2026-12-31.preview"], ["2026-12-30.preview", "2026-12-30.preview"], ["2026-11-30.Preview ", "2026-11-30.preview"]];
  const got = cases.map(([v]) => { process.env.STRIPE_PREVIEW_VERSION = v; return lib.fsPreview(); }); delete process.env.STRIPE_PREVIEW_VERSION;
  vuln(cases.some(([, want], i) => got[i] !== want), `E1 the preview version setting ${JSON.stringify(cases.map(c => c[0]))} -> ${JSON.stringify(got)} (must: ${JSON.stringify(cases.map(c => c[1]))})`);
}

// ---------- E2, E3: answers Stripe should never give ----------
await guard("E2", async () => {
  const ask = async (status, data) => { hooks.stripe = async (path) => path === "/dec_twenty" ? [status, data] : null; try { await lib.stripe("GET", "/dec_twenty", {}); return { answered: true }; } catch (e) { return { message: e.message, unknown: e.outcomeUnknown === true, at: e.unreadableAt || null }; } finally { hooks.stripe = null; } };
  const a = await ask(200, null), b = await ask(200, 5), c = await ask(502, []);
  const okA = a.message === "Invalid payment provider response" && a.unknown && a.at === "/dec_twenty", okB = b.message === "Invalid payment provider response" && b.unknown && b.at === "/dec_twenty";
  vuln(!okA || !okB, `E2 Stripe answers a success with null -> ${JSON.stringify(a)}; with 5 -> ${JSON.stringify(b)} (must: refused as invalid, outcome not known, a success Cuvori cannot read)`);
  clearNotices(); hooks.stripe = async (path, method) => path === "/events" && method === "GET" ? [502, []] : null;
  let n; try { n = await lib.noticesNotReceived(); } catch (e) { n = "thrown: " + e.message; } hooks.stripe = null;
  vuln(!(c.message === "Invalid payment provider response" && c.unknown && c.at === null) || typeof n !== "string",
    `E3 Stripe answers 502 with a list -> ${JSON.stringify(c)}; the notices check -> ${JSON.stringify(n)} (must: invalid, outcome not known, not a success; the check: thrown, as Stripe not answering)`);
});

// ---------- E4-E9: Stripe's Fees report ----------
let runN = 0;
const feeOf = async (chargeId, csv, opts = {}) => {
  const created = now() - 3 * DAY, rid = "frr_1Dec20Run" + (++runN), file = "file_1Dec20File" + runN;
  STRIPE.reports.end = now() - DAY; STRIPE.reports.runs = [];
  STRIPE.files[file] = csv;
  STRIPE.reports.runs.push({ id: rid, object: "reporting.report_run", report_type: lib.FEE_REPORT, status: "succeeded", created: now() - 2 * DAY, parameters: { interval_start: created - DAY, interval_end: STRIPE.reports.end }, result: { id: file, object: "file", url: `https://files.stripe.com/v1/files/${file}/contents` } });
  if (opts.others) for (let i = 0; i < opts.others; i++) STRIPE.reports.runs.push({ id: "frr_1Dec20Other" + runN + "x" + i, object: "reporting.report_run", report_type: "balance.summary.1", status: "succeeded", created: now() - DAY, parameters: {}, result: null });
  const posts = STRIPE.reports.runs.length;
  try { const f = await lib.reportedFee({ id: chargeId, created, balance_transaction: { id: "txn_1Dec20Bt" + runN, created, fee: 0 } }, "EUR", {}); return { fee: f, asked: STRIPE.reports.runs.length - posts }; }
  catch (e) { return { thrown: e.message, network: e.network === true }; }
};
const HEAD = "incurred_by,incurred_by_type,amount,tax,currency\n";
await guard("E4", async () => {
  const r = await feeOf("ch_1Dec20NoCol0001", "incurred_by_type,amount,tax,currency\ncharge,1.75,0.33,eur\n");
  vuln(!(r.thrown && /no incurred_by or amount column/.test(r.thrown)), `E4 a Fees report without the incurred_by column -> ${JSON.stringify(r)} (must: refused: "has no incurred_by or amount column")`);
});
await guard("E5", async () => {
  const r = await feeOf("py_1Dec20Sepa0001", HEAD + "py_1Dec20Sepa0001,charge,0.80,0.15,eur\n");
  vuln(r.fee !== 95, `E5 a payment whose id starts with py_ -> ${JSON.stringify(r)} (must: fee 95)`);
});
await guard("E6", async () => {
  const r = await feeOf("ch_1Dec20NoType01", HEAD + "ch_1Dec20NoType01,,1.75,0.33,eur\n");
  vuln(r.fee !== 208, `E6 a row whose incurred_by_type is empty -> ${JSON.stringify(r)} (must: fee 208)`);
});
await guard("E7", async () => {
  const r = await feeOf("ch_1Dec20BadAmt01", HEAD + "ch_1Dec20BadAmt01,charge,1.7.5,0.00,eur\nch_1Dec20BadAmt01,charge,0.25,0.00,eur\n");
  vuln(r.fee !== null || r.thrown, `E7 a row whose amount can't be read ("1.7.5"), then one of 0.25 -> ${JSON.stringify(r)} (must: fee null, not 25)`);
});
await guard("E8", async () => {
  NET.fileStall = true; const t0 = Date.now();
  const r = await Promise.race([feeOf("ch_1Dec20Stall001", HEAD), new Promise(ok => setTimeout(() => ok({ stillWaiting: true }), 15000))]);
  const secs = (Date.now() - t0) / 1000; NET.fileStall = false;
  vuln(!(r.network && /its Fees report/.test(r.thrown || "")) || secs > 10, `E8 the report's file never comes -> ${JSON.stringify(r)} after ${secs.toFixed(1)} s (must: Stripe not answering, within about 8 seconds)`);
});
await guard("E9", async () => {
  hooks.stripe = async (path, method, p) => path === "/reporting/report_runs" && method === "GET" ? [200, { object: "list", data: [...STRIPE.reports.runs].reverse().slice(0, Math.min(+p.get("limit") || 10, 100)), has_more: STRIPE.reports.runs.length > (+p.get("limit") || 10) }] : null;
  const r = await feeOf("ch_1Dec20Behind01", HEAD + "ch_1Dec20Behind01,charge,1.50,0.20,eur\n", { others: 60 }); hooks.stripe = null;
  vuln(r.fee !== 170 || r.asked !== 0, `E9 a finished Fees report behind 60 runs of another report -> ${JSON.stringify(r)} (must: fee 170, no new report asked for)`);
});

// ---------- E10: the hourly run's finding saved past another run's write ----------
await guard("E10", async () => {
  clearNotices(); let patches = 0, posts = 0;
  hooks.db = async (method, table, search, body) => {
    if (table !== "money_keys" || !/hourly(%3A|:)notices_missed/.test(search + (body || ""))) return null;
    if (method === "PATCH" && ++patches === 1) return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });   // not there yet
    if (method === "POST") { posts++; DB.money_keys.push({ scope: "hourly:notices_missed", key: JSON.stringify({ count: 1, oldest: 5 }), created_at: new Date().toISOString() });   // another run wrote it meanwhile
      return new Response(JSON.stringify({ code: "23505", message: "duplicate key value violates unique constraint \"money_keys_pkey\"" }), { status: 409, headers: { "content-type": "application/json" } }); }
    return null;
  };
  const mine = { count: 4, oldest: now() - 7200 };
  let err = null; try { await lib.noticesMissedSave(mine); } catch (e) { err = e.message; } hooks.db = null;
  const row = DB.money_keys.find(k => k.scope === "hourly:notices_missed");
  vuln(err || !row || row.key !== JSON.stringify(mine), `E10 the finding saved while another run wrote one between its two steps -> ${err ? "failed: " + err : "saved"}; stored ${row ? row.key : "nothing"} (must: saved, the newer finding stored)`);
});

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${bad} vulnerable, ${out.length - bad} safe`);
process.exit(0);
