// Check of 9 December 2026: when Cuvori remembers which Stripe account its live keys belong to. SETUP.md (Part 5, item 9)
// said "On the first live payment Cuvori also remembers which Stripe account the live keys belong to". It is remembered
// the first time anything asks Stripe with the live keys, long before a payment: a client pressing Fund (also one who never
// pays), a freelancer pressing "Set up payouts with Stripe", and the hourly job, which (with this code on production) asks
// Stripe every hour whether a notice did not get through. Live keys of another Stripe account, in Netlify even for a short
// time, are remembered that way, and the right keys then pause every payment until the move of item 10 is done.
// R1 Payout details opened by a freelancer with nothing set up in live yet: Stripe is not asked, nothing is remembered.
// R2 a freelancer pressing "Set up payouts with Stripe": remembered.
// R3 a client pressing Fund, the freelancer not set up in live yet (refused): remembered all the same.
// R4 a client pressing Fund, the freelancer set up, and never paying: remembered, nothing charged.
// R5 the hourly job with nothing to pay: remembered.
// R6 the right keys after another account's were remembered: Fund refused ("payments are paused"), no payment page made.
// R7 SETUP.md, item 9 says so: not "on the first live payment"; Fund, "Set up payouts with Stripe" and the hourly job; only
//    the right account's keys; item 10 to undo it.
// Run: node tests/attack-check-dec9.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// ---------- one moment, in a process of its own, with live keys and a database in live mode ----------
// (which Stripe account the keys belong to is asked once per process and kept: each moment starts fresh)
if (process.env.DEC9_CHILD) {
  const H = await import("./fn-harness.mjs");
  const { DB, STRIPE, users, req, call, mk, fns } = H;
  for (const k of ["error", "warn", "log", "info"]) console[k] = () => {};
  const fx = await fns();
  const which = process.env.DEC9_CHILD;
  DB.site_settings.length = 0;
  DB.site_settings.push({ key: "stripe_mode", value: "live" });
  if (which === "R6") DB.site_settings.push({ key: "stripe_platform_live", value: "acct_1OtherCompanyBB" });
  const pd = DB.payout_details.find(p => p.id === users.ed.id);
  const ready = which === "R4" || which === "R6";
  Object.assign(pd, { stripe_live_account_id: ready ? "acct_1EditorAAAAAAAA" : null, stripe_live_payouts_enabled: ready });
  const asked = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => { const u = new URL(String(url)); if (u.hostname === "api.stripe.com") asked.push(`${init.method || "GET"} ${u.pathname}`); return real(url, init); };
  let r;
  if (which === "R1") r = await call(fx.connect, req("GET", "x", { token: "tok_ed" }));
  if (which === "R2") r = await call(fx.connect, req("POST", "x", { token: "tok_ed", body: {} }));
  if (["R3", "R4", "R6"].includes(which)) { const c = mk({ amount_cents: 10000 }); r = await call(fx.checkout, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } })); }
  if (which === "R5") r = await call(fx.autoRelease, req("POST", "x", {}));
  const rec = DB.site_settings.find(x => x.key === "stripe_platform_live");
  process.stdout.write("@@RESULT@@" + JSON.stringify({ status: r.status, code: r.json && r.json.code, error: r.json && r.json.error, remembered: rec ? rec.value : null,
    keysBelongTo: STRIPE.platform, asked, pages: Object.keys(STRIPE.sessions).length, charges: Object.keys(STRIPE.charges).length, transfers: STRIPE.transfers.length }));
  process.exit(0);
}

const H = await import("./fn-harness.mjs");
const root = H.F.replace(/\/netlify\/functions\/$/, "");
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const moment = (which) => {
  try {
    const raw = execFileSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, HARNESS_STRIPE_KEY: "sk_live_fake", DEC9_CHILD: which }, encoding: "utf8" });
    return JSON.parse(raw.split("@@RESULT@@")[1]);
  } catch (e) { return { failed: String(e.stderr || e.message).split("\n").slice(0, 3).join(" ") }; }
};
const said = (x) => x.failed ? `the check stopped: ${x.failed}` : `answer ${x.status}${x.code ? " " + x.code : ""}; Stripe asked: ${x.asked.length ? x.asked.join(", ") : "nothing"}; remembered: ${x.remembered || "nothing"}`;

{ const x = moment("R1");
  vuln(!!x.failed || x.status !== 200 || x.asked.length > 0 || x.remembered !== null,
    `R1 Payout details opened, nothing set up in live yet -> ${said(x)} (must: answered, Stripe not asked, nothing remembered)`); }
{ const x = moment("R2");
  vuln(!!x.failed || x.remembered !== x.keysBelongTo,
    `R2 "Set up payouts with Stripe" pressed -> ${said(x)} (must: the keys' account remembered)`); }
{ const x = moment("R3");
  vuln(!!x.failed || x.code !== "freelancer_not_ready" || x.remembered !== x.keysBelongTo || x.pages !== 0,
    `R3 Fund pressed, the freelancer not set up in live yet -> ${said(x)}; payment pages ${x.pages} (must: refused freelancer_not_ready, no page, the keys' account remembered all the same)`); }
{ const x = moment("R4");
  vuln(!!x.failed || x.status !== 200 || x.remembered !== x.keysBelongTo || x.charges !== 0 || x.transfers !== 0,
    `R4 Fund pressed, the freelancer set up, the client never pays -> ${said(x)}; charged ${x.charges}, paid out ${x.transfers} (must: the page made, nothing charged, the keys' account remembered)`); }
{ const x = moment("R5");
  vuln(!!x.failed || x.status !== 200 || !x.asked.some(a => a === "GET /v1/events") || x.remembered !== x.keysBelongTo,
    `R5 the hourly job with nothing to pay -> ${said(x)} (must: it asks Stripe about notices, the keys' account remembered)`); }
{ const x = moment("R6");
  vuln(!!x.failed || x.status !== 503 || x.code !== "payments_paused" || !/different Stripe account/.test(String(x.error)) || x.pages !== 0 || x.remembered !== "acct_1OtherCompanyBB",
    `R6 the right keys after another account was remembered, Fund pressed -> ${said(x)}; "${String(x.error || "").slice(0, 90)}"; payment pages ${x.pages} (must: 503 payments_paused naming a different Stripe account, no page, the other account still remembered)`); }

// ---------- R7 SETUP.md, Part 5, item 9 ----------
{
  const setup = fs.readFileSync(root + "/SETUP.md", "utf8");
  const item9 = setup.split("\n").find(l => l.startsWith("9. Go live, in this order:")) || "";
  const s = (item9.match(/[^.]*remembers which Stripe account the live keys belong to[^]*?(?=\n|$)/) || [""])[0];
  const checks = {
    "item 9 found": !!item9,
    "never \"on the first live payment\"": !/first live payment/i.test(item9),
    "it says when the account is remembered": /remembers which Stripe account the live keys belong to/.test(item9),
    "the first time anything asks Stripe with them": /the first time anything asks Stripe with (them|the live keys)/.test(s),
    "Fund, also when nobody pays": /Fund/.test(s) && /never pays|nobody pays|not paid/.test(s),
    "Set up payouts with Stripe": /Set up payouts with Stripe/.test(s),
    "the hourly job, every hour": /hourly job/.test(s) && /every hour/.test(s),
    "only the keys of the account Cuvori will use": /only once you are sure/.test(s),
    "the right keys then pause every payment, undone as in item 10": /pause every payment/.test(s) && /item 10/.test(s),
  };
  const missing = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  vuln(missing.length > 0, `R7 SETUP.md, Part 5, item 9 -> ${missing.length ? "MISSING: " + missing.join("; ") : "says when the live account is remembered and what to do"} (must: all said)`);
}

console.log(out.join("\n"));
const badN = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${badN} vulnerable, ${out.filter(l => l.startsWith("safe")).length} safe`);
process.exitCode = badN ? 1 : 0;
