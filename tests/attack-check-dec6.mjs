// Check of 6 December 2026: Stripe's notices that never reached Cuvori. STRIPE_WEBHOOK_SECRET in Netlify can be a real
// signing secret and still the wrong one (the test destination's, or an old one after the destination was made again):
// every notice is refused (its signature does not fit), the admin page said nothing, and automatic payouts on a date went
// on (WEBHOOK_SECRET_OK holds them back only for a secret that can't be one). A chargeback, or a refund made in the Stripe
// dashboard, reaches its Order only as a notice: the Order was paid out on its date with money the bank was taking back.
// Now each notice is written down when it arrives (noticeArrived), and the hourly run asks Stripe for the events it has not
// delivered to every destination (delivery_success=false: "still pending or have failed all delivery attempts") of the
// kinds Cuvori's destination receives (SETUP.md, Part 5, step 4), from the last 15 days (3 days until the check of 7 December
// 2026, tests/attack-check-dec7.mjs) and older than 20 minutes. Those
// that never arrived hold back the automatic payouts on a date, and the admin page says so; a notice another destination
// did not get but Cuvori did changes nothing.
// W0 the comments say so.
// W1 a notice is written down when it arrives; one signed with another destination's secret (refused) and one about a
//    freelancer's own Stripe account are not.
// W2 Stripe has not delivered a notice that never reached Cuvori: nothing is paid out on a date (a whole Order, a part),
//    the hourly run says why, the admin page says so (an admin only), and the client's own approval still pays out.
// W3 the notice reached Cuvori (another destination did not get it): paid out on its date as before.
// W4 not counted: one on its way (newer than 20 minutes), one older than 15 days, one of a kind Cuvori's destination is not
//    set up for, one about a freelancer's own Stripe account.
// W5 Stripe can't be asked: what the last run found stays (still held back while it said notices were missing).
// W6 the notices get through (Stripe sends them again): paid out on the next run, and the admin page's note goes.
// W7 what Cuvori asks Stripe: undelivered events, the nine kinds (seven until the check of 17 December 2026, which added
//    refund.updated and refund.failed: tests/attack-check-dec17.mjs), created between 15 days and 20 minutes ago, 100 at most.
// W8 the nine kinds are SETUP.md's (Part 5, step 4), each one handled by the webhook.
// W9 the notes of arrived notices are kept 16 days (the 15 days looked at, and a day), the hourly run's own note is not touched.
// Run: node tests/attack-check-dec6.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, users, hooks, req, call, mk, fns, fund, signed, past, uuid, onlyDue, reset } = H;
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const lib = await import(H.F + "../lib/cuvori.mjs");
const fx = await fns();
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(String).join(" "));
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { reset(); STRIPE.events = []; } };
const now = () => Math.floor(Date.now() / 1000);
const run = async () => (await fx.autoRelease()).json();
const paid = (c) => STRIPE.transfers.filter(t => t.contract === c.id).reduce((a, t) => a + t.amount, 0);
const funded = async (o = {}) => { const c = mk({ amount_cents: 10000, ...o }); const f = await fund(fx, c); if (c.status !== "funded") throw new Error("funding failed: " + JSON.stringify(f.checkout || f.webhook)); return c; };
const due = async () => { const c = await funded(); Object.assign(c, { status: "delivered", delivered_at: past(200), auto_release_at: past(1) }); onlyDue(c); return c; };
const evId = () => "evt_" + Math.random().toString(36).slice(2, 14);
const undelivered = (type = "charge.dispute.created", agoSecs = 3600, extra = {}) => { const e = { id: evId(), type, created: now() - agoSecs, pending_webhooks: 1, ...extra }; STRIPE.events.push(e); return e; };
const recorded = (id) => DB.money_keys.some(k => k.scope === `notice-${id}`);
const adminNotes = async (token = "tok_adm") => { const r = await call(fx.status, req("GET", "x", { token })); return r.json && r.json.settingsNotes; };
const MISSED = /^Stripe's notices are not reaching Cuvori/;
// a notice the webhook takes without side effects (a refund notice for a payment Cuvori does not know), with a given id
const harmless = (id, secret) => signed({ id, type: "charge.refunded", data: { object: { id: "ch_unknown" + id.slice(-6), object: "charge", amount: 1000, amount_refunded: 0, currency: "eur", payment_intent: "pi_unknown" + id.slice(-6) } } }, secret);
const KINDS = ["checkout.session.completed", "checkout.session.async_payment_succeeded", "charge.refunded", "charge.dispute.created", "charge.dispute.funds_withdrawn", "charge.dispute.closed", "charge.refund.updated", "refund.updated", "refund.failed"];

// ---------- W0: the comments ----------
{
  const read = (f) => { try { return fs.readFileSync(root + f, "utf8"); } catch { return ""; } };
  const said = [["netlify/lib/cuvori.mjs", "noticesNotReceived"], ["netlify/lib/cuvori.mjs", "noticeArrived"], ["netlify/functions/stripe-webhook.mjs", "noticeArrived"], ["netlify/functions/stripe-auto-release.mjs", "noticesNotReceived"], ["netlify/functions/stripe-status.mjs", "noticesMissedNote"]]
    .map(([f, name]) => { const s = read("/" + f); const i = s.lastIndexOf(name); /* (the step itself, not its import) */ const near = i >= 0 ? s.slice(Math.max(0, s.lastIndexOf("\n\n", i) - 2500), i + 400) : ""; return [f, name, i >= 0 && /check of 6 December 2026/.test(near.replace(/\n\s*\/\/\s*/g, " "))]; });   // (a comment's lines read as one)
  vuln(said.some(([, , ok]) => !ok), `W0 the comments -> ${said.map(([f, name, ok]) => `${f.split("/").pop()} ${name}: ${ok ? "said" : "NOT SAID"}`).join("; ")} (must: each names this check where the step is)`);
}

// ---------- W1: a notice is written down when it arrives ----------
await guard("W1", async () => {
  const a = evId(), b = evId(), cn = evId();
  const ra = await call(fx.webhook, req("POST", "x", harmless(a)));
  const rb = await call(fx.webhook, req("POST", "x", harmless(b, "whsec_anotherDestination")));
  const rc = await call(fx.webhook, req("POST", "x", signed({ id: cn, type: "account.updated", account: "acct_1EditorAAAAAAAA", data: { object: { id: "acct_1EditorAAAAAAAA", object: "account" } } })));
  vuln(ra.status !== 200 || !recorded(a) || rb.status !== 400 || recorded(b) || recorded(cn),
    `W1 a notice arrives -> ${ra.status}, written down: ${recorded(a) ? "yes" : "NO"}; signed with another destination's secret -> ${rb.status}, written down: ${recorded(b) ? "YES" : "no"}; about a freelancer's own Stripe account -> ${rc.status}, written down: ${recorded(cn) ? "YES" : "no"} (must: yes, no, no)`);
});

// ---------- W2: a notice Stripe has not delivered never reached Cuvori ----------
await guard("W2", async () => {
  const c = await due();
  const p = await funded({ has_milestones: true, amount_cents: 20000 }); p.status = "funded";
  const m = { id: uuid(), order_id: p.id, title: "Part 1", amount_cents: 10000, status: "submitted", position: 1, submitted_at: past(200), auto_release_at: past(1) };
  DB.order_milestones.push(m, { id: uuid(), order_id: p.id, title: "Part 2", amount_cents: 10000, status: "pending", position: 2 });
  const ev = undelivered("charge.dispute.created", 3600);
  const j = await run();
  const part = m.status, partPaid = paid(p), order = c.status;   // (read now: the next Order made due marks every other one paid)
  const notes = await adminNotes(), clientNotes = await adminNotes("tok_cl");
  const a = await due(); undelivered("charge.dispute.created", 3600, { id: ev.id });   // (the same event, still undelivered)
  const appr = await call(fx.release, req("POST", "x", { token: "tok_cl", body: { contract_id: a.id } }));
  const note = (notes || []).find(n => MISSED.test(n)) || "";
  vuln(order !== "delivered" || paid(c) !== 0 || part !== "submitted" || partPaid !== 0 || !MISSED.test(String(j.held || "")) || !note || !/\b1\b/.test(note) || note.length > 400 || clientNotes !== undefined || appr.status !== 200 || a.status !== "completed",
    `W2 Stripe has not delivered a notice of an hour ago that never reached Cuvori -> the Order due ${order}, paid ${paid(c)}; the part due ${part}, paid ${partPaid}; the run says ${JSON.stringify(String(j.held || "nothing").slice(0, 70))}; admin page: ${note ? JSON.stringify(note.slice(0, 90)) + ` (${note.length} characters)` : "NOTHING"}; a client's page: ${clientNotes === undefined ? "no notes" : "NOTES SHOWN"}; the client's own approval meanwhile -> ${appr.status}, Order ${a.status} (must: nothing paid on a date, said by the run and on the admin page only, within 400 characters, the approval paid out)`);
});

// ---------- W3: the notice reached Cuvori, another destination did not get it ----------
await guard("W3", async () => {
  DB.money_keys.splice(0, DB.money_keys.length, ...DB.money_keys.filter(k => !k.scope.startsWith("hourly:")));
  const id = evId(); await call(fx.webhook, req("POST", "x", harmless(id)));
  undelivered("charge.refunded", 3600, { id });
  const c = await due(); const j = await run();
  vuln(c.status !== "completed" || paid(c) !== 10000 || j.held, `W3 a notice Cuvori got and another destination did not -> Order ${c.status}, paid ${paid(c)}, held: ${j.held ? JSON.stringify(String(j.held).slice(0, 60)) : "no"} (must: paid out on its date)`);
});

// ---------- W4: what is not counted ----------
for (const [what, args] of [["one on its way (5 minutes old)", ["charge.dispute.created", 300]], ["one older than 15 days", ["charge.dispute.created", 15 * 86400 + 3600]], ["a kind Cuvori's destination is not set up for (payment_intent.succeeded; refund.failed was this example until the check of 17 December 2026 added it)", ["payment_intent.succeeded", 3600]],
  ["one about a freelancer's own Stripe account", ["charge.dispute.created", 3600, { account: "acct_1EditorAAAAAAAA" }]]])
  await guard(`W4 ${what}`, async () => {
    DB.money_keys.splice(0, DB.money_keys.length, ...DB.money_keys.filter(k => !k.scope.startsWith("hourly:")));
    undelivered(...args);
    const c = await due(); const j = await run();
    vuln(c.status !== "completed" || paid(c) !== 10000 || j.held, `W4 ${what}, not delivered -> Order ${c.status}, paid ${paid(c)}, held: ${j.held ? "YES" : "no"} (must: paid out on its date)`);
  });

// (and should Stripe ever answer with other kinds than those asked for, they still do not count)
await guard("W4 Stripe answers with another kind anyway", async () => {
  DB.money_keys.splice(0, DB.money_keys.length, ...DB.money_keys.filter(k => !k.scope.startsWith("hourly:")));
  hooks.stripe = async (path, method) => (path === "/events" && method === "GET" ? [200, { object: "list", data: [{ id: evId(), object: "event", type: "payment_intent.succeeded", created: now() - 3600, pending_webhooks: 1 }], has_more: false }] : null);
  const c = await due(); const j = await run(); hooks.stripe = null;
  vuln(c.status !== "completed" || paid(c) !== 10000 || j.held, `W4 Stripe answers with an undelivered payment_intent.succeeded although it was not asked for -> Order ${c.status}, paid ${paid(c)}, held: ${j.held ? "YES" : "no"} (must: paid out on its date)`);
});

// ---------- W5, W6: Stripe can't be asked; then the notices get through ----------
await guard("W5", async () => {
  DB.money_keys.splice(0, DB.money_keys.length, ...DB.money_keys.filter(k => !k.scope.startsWith("hourly:")));
  const ev = undelivered("charge.dispute.created", 3600);
  const c = await due(); const j1 = await run();
  hooks.stripe = async (path, method) => (path === "/events" && method === "GET" ? [500, { error: { type: "api_error", message: "An error occurred with our connection to Stripe." } }] : null);
  const j2 = await run(); hooks.stripe = null;
  const kept = ((await adminNotes()) || []).some(n => MISSED.test(n));
  vuln(!j1.held || !j2.held || c.status !== "delivered" || paid(c) !== 0 || !kept, `W5 notices were missing, then Stripe can't be asked -> first run held: ${j1.held ? "yes" : "NO"}; next run held: ${j2.held ? "yes" : "NO"}; Order ${c.status}, paid ${paid(c)}; admin note kept: ${kept ? "yes" : "NO"} (must: still held back, the note kept)`);
  // W6: Stripe sends the notice again and it gets through
  ev.pending_webhooks = 0; await call(fx.webhook, req("POST", "x", harmless(ev.id)));
  const j3 = await run();
  const after = ((await adminNotes()) || []).some(n => MISSED.test(n));
  vuln(c.status !== "completed" || paid(c) !== 10000 || j3.held || after, `W6 the notice gets through -> Order ${c.status}, paid ${paid(c)}, held: ${j3.held ? "YES" : "no"}, admin note: ${after ? "STILL THERE" : "gone"} (must: paid out on the next run, the note gone)`);
});

// ---------- W7: what Cuvori asks Stripe ----------
await guard("W7", async () => {
  STRIPE.eventsAsked.length = 0; await run();
  const asked = STRIPE.eventsAsked[STRIPE.eventsAsked.length - 1] || "";
  const p = new URLSearchParams(asked), t = now();
  const types = [...p.keys()].filter(k => /^types\[\d*\]$/.test(k)).map(k => p.get(k));
  const ok = p.get("delivery_success") === "false" && Math.abs(+p.get("created[gte]") - (t - 15 * 86400)) < 120 && Math.abs(+p.get("created[lte]") - (t - 20 * 60)) < 120 && p.get("limit") === "100" && JSON.stringify([...types].sort()) === JSON.stringify([...KINDS].sort());
  vuln(!asked || !ok, `W7 the hourly run asks Stripe -> ${asked ? `delivery_success=${p.get("delivery_success")}, created from ${t - +p.get("created[gte]")} to ${t - +p.get("created[lte]")} seconds ago, limit ${p.get("limit")}, ${types.length} kinds` : "NOTHING ASKED"} (must: false, 1296000 to 1200 seconds ago, 100, the nine kinds)`);
});

// ---------- W8: the nine kinds ----------
{
  const setup = fs.readFileSync(root + "/SETUP.md", "utf8"), step = (setup.match(/Under \*\*All events\*\* tick these nine: ([^\n]*?)\(the last three: a refund that fails/) || [])[1] || "";
  const fromSetup = [...step.matchAll(/`([a-z_.]+)`/g)].map(m => m[1]);
  const hook = fs.readFileSync(root + "/netlify/functions/stripe-webhook.mjs", "utf8");
  const kinds = Array.isArray(lib.NOTICE_KINDS) ? lib.NOTICE_KINDS : [];
  const handled = kinds.filter(k => hook.includes(`"${k}"`) || (lib.OWN_NOTICES || []).includes(k));
  vuln(fromSetup.length !== 9 || JSON.stringify([...kinds].sort()) !== JSON.stringify([...fromSetup].sort()) || handled.length !== kinds.length,
    `W8 the kinds looked for -> ${kinds.length ? kinds.length + " kinds" : "NONE"}; SETUP.md Part 5 lists ${fromSetup.length}; the same: ${JSON.stringify([...kinds].sort()) === JSON.stringify([...fromSetup].sort()) ? "yes" : "NO"}; handled by the webhook: ${handled.length} of ${kinds.length} (must: the nine of SETUP.md, each handled)`);
}

// ---------- W9: how long the notes of arrived notices are kept ----------
await guard("W9", async () => {
  const old = { scope: "notice-evt_oldOne" + Math.random().toString(36).slice(2, 6), key: "charge.refunded", created_at: new Date(Date.now() - 16 * 86400e3 - 3600e3).toISOString() };
  const young = { scope: "notice-evt_young" + Math.random().toString(36).slice(2, 6), key: "charge.refunded", created_at: new Date(Date.now() - 15 * 86400e3 - 3600e3).toISOString() };
  // (older than the notes of arrived notices are kept: a removal that also took it would be seen)
  const mine = { scope: "hourly:notices_missed", key: JSON.stringify({ count: 1, oldest: now() - 3600 }), created_at: new Date(Date.now() - 20 * 86400e3).toISOString() };
  DB.money_keys.push(old, young, mine);
  // Stripe can't be asked this time, so the hourly run's own note stays as it is; only the old notes of arrived notices go
  hooks.stripe = async (path, method) => (path === "/events" && method === "GET" ? [500, { error: { type: "api_error", message: "An error occurred with our connection to Stripe." } }] : null);
  await run(); hooks.stripe = null;
  const has = (s) => DB.money_keys.some(k => k.scope === s);
  vuln(has(old.scope) || !has(young.scope) || !has(mine.scope), `W9 the notes of arrived notices -> 16 days and an hour old: ${has(old.scope) ? "KEPT" : "removed"}; 15 days and an hour old: ${has(young.scope) ? "kept" : "REMOVED"}; the hourly run's own note: ${has(mine.scope) ? "kept" : "REMOVED"} (must: removed, kept, kept)`);
});

console.log(out.join("\n"));
const badN = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${badN} vulnerable, ${out.filter(l => l.startsWith("safe")).length} safe`);
process.exitCode = badN ? 1 : 0;
