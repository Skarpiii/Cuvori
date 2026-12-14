// Check of 7 December 2026: how long a notice that never reached Cuvori holds back the payouts on a date. The hourly run
// looked only at Stripe's events of the last 3 days (as long as Stripe keeps trying in live mode), and the notes of arrived
// notices were kept 4 days. A chargeback whose notice never arrived (STRIPE_WEBHOOK_SECRET a signing secret, but not the
// destination's own) and no notice after it: 3 days later the hold and the admin page's note were gone, the Order was paid
// out on its date (100.00 to the freelancer, the chargeback never recorded), although Stripe still lists such an event as
// failed for 30 days and lets you resend it for 15 days. Now the last 15 days are looked at (as long as Stripe lets you
// resend a notice; an Order is paid out 14 days after it is handed in), and the notes of arrived notices are kept 16 days.
// V0 the comment says so.
// V1 a notice missed 3 days and an hour, 10 days, 14 days and 23 hours ago: nothing paid out on a date, the admin page says so.
// V2 one missed 15 days and an hour ago (Stripe no longer lets you resend it): not counted, paid out on its date.
// V3 a notice that arrived 10 days ago and that another destination did not get: not counted (its note is still there).
// V4 the notes of arrived notices: one 16 days and an hour old goes, one 15 days and an hour old stays.
// V5 the admin page's note fits the 400 characters the page shows, also for 2,000 (the most one run reads, since update 75)
//    and the longest date.
// V6 SETUP.md (Part 5) says how long, and that the hold and the admin page's note come from production's hourly job.
// Run: node tests/attack-check-dec7.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
const H = await import("./fn-harness.mjs");
const { DB, STRIPE, req, call, mk, fns, fund, past, onlyDue, reset } = H;
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const lib = await import(H.F + "../lib/cuvori.mjs");
const fx = await fns();
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(String).join(" "));
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${String(e && e.stack || e).slice(0, 300)}`); } finally { reset(); STRIPE.events = []; } };
const now = () => Math.floor(Date.now() / 1000);
const DAY = 86400, HOUR = 3600;
const run = async () => (await fx.autoRelease()).json();
const paid = (c) => STRIPE.transfers.filter(t => t.contract === c.id).reduce((a, t) => a + t.amount, 0);
const due = async () => { const c = mk({ amount_cents: 10000 }); await fund(fx, c); if (c.status !== "funded") throw new Error("funding failed"); Object.assign(c, { status: "delivered", delivered_at: past(200), auto_release_at: past(1) }); onlyDue(c); return c; };
const clean = () => DB.money_keys.splice(0, DB.money_keys.length, ...DB.money_keys.filter(k => !k.scope.startsWith("hourly:") && !k.scope.startsWith("notice-")));
const evId = () => "evt_" + Math.random().toString(36).slice(2, 14);
// the bank's chargeback on the Order's own payment, which Stripe could not deliver (every try refused)
const chargebackMissed = (c, ago) => { const e = { id: evId(), type: "charge.dispute.created", created: now() - ago, pending_webhooks: 1, data: { object: { id: "dp_" + Math.random().toString(36).slice(2, 12), object: "dispute", payment_intent: c.stripe_payment_intent, amount: 10000, status: "needs_response" } } }; STRIPE.events.push(e); return e; };
const adminNote = async () => (((await call(fx.status, req("GET", "x", { token: "tok_adm" }))).json || {}).settingsNotes || []).find(n => /^Stripe's notices are not reaching Cuvori/.test(n)) || "";
const label = (secs) => { const d = Math.floor(secs / DAY), h = Math.round((secs % DAY) / HOUR); return `${d} days${h ? ` ${h} hour${h === 1 ? "" : "s"}` : ""}`; };

// ---------- V0: the comment ----------
{
  const s = (() => { try { return fs.readFileSync(root + "/netlify/lib/cuvori.mjs", "utf8"); } catch { return ""; } })();
  const i = s.indexOf("export async function noticesNotReceived"), near = i >= 0 ? s.slice(Math.max(0, i - 2500), i).replace(/\n\s*\/\/\s*/g, " ") : "";
  vuln(!/check of 7 December 2026/.test(near), `V0 the comment before noticesNotReceived -> ${/check of 7 December 2026/.test(near) ? "names this check" : "DOES NOT NAME THIS CHECK"} (must name it)`);
}

// ---------- V1: a notice missed 3 to 15 days ago still holds the payouts back ----------
for (const ago of [3 * DAY + HOUR, 10 * DAY, 15 * DAY - HOUR])
  await guard(`V1 ${label(ago)}`, async () => {
    clean();
    const c = await due(); chargebackMissed(c, ago);
    const j = await run(); const note = await adminNote();
    vuln(c.status !== "delivered" || paid(c) !== 0 || !j.held || !note,
      `V1 a chargeback whose notice never reached Cuvori, ${label(ago)} ago, nothing since -> the Order due on its date ${c.status}, paid to the freelancer ${paid(c)}; the run held back: ${j.held ? "yes" : "NO"}; admin page: ${note ? "says so" : "NOTHING"} (must: delivered, 0, yes, says so)`);
  });

// ---------- V2: older than Stripe lets you resend: not counted ----------
await guard("V2", async () => {
  clean();
  const c = await due(); chargebackMissed(c, 15 * DAY + HOUR);
  const j = await run();
  vuln(c.status !== "completed" || paid(c) !== 10000 || j.held, `V2 a notice missed 15 days and an hour ago (Stripe no longer resends it) -> Order ${c.status}, paid ${paid(c)}, held: ${j.held ? "YES" : "no"} (must: paid out on its date)`);
});

// ---------- V3: a notice that arrived 10 days ago, another destination did not get it ----------
await guard("V3", async () => {
  clean();
  const id = evId();
  DB.money_keys.push({ scope: `notice-${id}`, key: "charge.refunded", created_at: new Date(Date.now() - 10 * DAY * 1000).toISOString() });
  STRIPE.events.push({ id, type: "charge.refunded", created: now() - 10 * DAY, pending_webhooks: 1 });
  const c = await due(); const j = await run();
  vuln(c.status !== "completed" || paid(c) !== 10000 || j.held, `V3 a notice Cuvori got 10 days ago that another destination did not -> Order ${c.status}, paid ${paid(c)}, held: ${j.held ? "YES" : "no"} (must: paid out on its date)`);
});

// ---------- V4: how long the notes of arrived notices are kept ----------
await guard("V4", async () => {
  clean();
  const old = { scope: "notice-evt_old" + Math.random().toString(36).slice(2, 8), key: "charge.refunded", created_at: new Date(Date.now() - (16 * DAY + HOUR) * 1000).toISOString() };
  const kept = { scope: "notice-evt_kept" + Math.random().toString(36).slice(2, 8), key: "charge.refunded", created_at: new Date(Date.now() - (15 * DAY + HOUR) * 1000).toISOString() };
  DB.money_keys.push(old, kept);
  await run();
  const has = (s) => DB.money_keys.some(k => k.scope === s);
  vuln(has(old.scope) || !has(kept.scope), `V4 the notes of arrived notices -> 16 days and an hour old: ${has(old.scope) ? "KEPT" : "removed"}; 15 days and an hour old: ${has(kept.scope) ? "kept" : "REMOVED"} (must: removed, kept)`);
});

// ---------- V5: the admin page's note fits ----------
{
  let longest = "";
  if (typeof lib.missedText === "function")
    for (const count of [1, 9, 99, 100, 250, 2000]) for (let m = 0; m < 12; m++) for (const d of [1, 10, 28, 30]) {
      const t = lib.missedText({ count, oldest: Date.UTC(2026, m, d, 23, 59) / 1000 });
      if (t.length > longest.length) longest = t;
    }
  vuln(!longest || longest.length > 400, `V5 the admin page's note at its longest (2000, the longest date) -> ${longest ? longest.length + " characters" : "NO NOTE"} (must: 400 at most, as the page shows)`);
}

// ---------- V6: SETUP.md ----------
{
  const setup = fs.readFileSync(root + "/SETUP.md", "utf8");
  const line = (setup.split("\n").find(l => l.includes("`STRIPE_WEBHOOK_SECRET` = whsec_")) || "");
  // (the hold and the note both come from the hourly job, which runs only on production: Cuvori's code on main alone shows nothing)
  // (how far back the hourly run looks, and how long you have to resend)
  const days = /notices of the last 15 days/.test(line) && /resend the failed notices in Stripe within 15 days/.test(line), prod = /hold and (this|the) note[^.]*hourly job[^.]*only on production/.test(line);
  vuln(!days || !prod, `V6 SETUP.md, Part 5 -> how long: ${days ? "15 days" : "NOT SAID"}; the hold and the admin page's note need production's hourly job: ${prod ? "said" : "NOT SAID"} (must: both said)`);
}

console.log(out.join("\n"));
const badN = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${badN} vulnerable, ${out.filter(l => l.startsWith("safe")).length} safe`);
process.exitCode = badN ? 1 : 0;
