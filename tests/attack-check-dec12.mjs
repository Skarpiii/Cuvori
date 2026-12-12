// Check of 12 December 2026 (lines 1-401 of netlify/lib/cuvori.mjs, each rule and each place they are used broken on purpose).
// 1. The admin panel said the database key was fine whenever it looked like one: when Supabase refused it ("Invalid API
//    key": a key deleted or replaced, or an older key Supabase has switched off — Supabase is deprecating the anon and
//    service_role keys in early 2027), every client's payment answered "Something went wrong", the hourly job stopped, and
//    Admin panel → Payment costs still said ON. Now stripe-status asks Supabase (at most once a minute) and says so:
//    K1 refused (401, 403), taken, Supabase not answering (not "refused"), how often it is asked, the key never in the answer,
//    Supabase's public key in Netlify (said to be unusable, as before, never "refused", and never sent).
// 2. SETUP sent the owner to the older service_role key first, and to a Supabase page that no longer exists: K2.
// 3. Stripe ids longer than 83 characters (a PaymentIntent) or 123 (a payment page) were not taken: the card was held, never
//    charged, and nothing said so. Stripe's docs give no length (a 2013 note of Stripe's: never over 255); now ids are taken
//    up to what the database itself takes (240 for an id written into a payment line, 255 for a payment page): K3.
// 4. safe() used AsyncLocalStorage's enterWith, which Node marks experimental ("run() should be preferred"): K4.
// 5. Comments that said what the documentation does not: K5.
// 6. Rules that were right but that no test noticed when they broke (each check below fails on its break):
//    G1 what Stripe is sent (escaped names and values, no empty part), G2 a number that is not one is never sent, G3 the
//    Stripe mode and account read again after a minute, G4 live keys and no mode in the database, G5 Stripe's answer about
//    its account without an account id, G6 the account another start remembered a moment earlier, G7 the admin's
//    decision refusals, G8 a request body that can't be read, G9 the id checks, G10 the "other chargeback" note,
//    G11 money of the other mode, G12 late payments sent back (a new payment, the Order behind a payment, the hourly line
//    repair), G13 the database address, G14 the Order changing meanwhile.
// Run: node tests/attack-check-dec12.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// ---------- G4, in a process of its own: live keys, and the database says nothing about its mode ----------
if (process.env.DEC12_CHILD === "G4") {
  const H = await import("./fn-harness.mjs");
  const { DB, STRIPE, req, call, mk, fns } = H;
  for (const k of ["error", "warn", "log", "info"]) console[k] = () => {};
  const fx = await fns();
  DB.site_settings.length = 0;
  const asked = [], real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => { const u = new URL(String(url)); if (u.hostname === "api.stripe.com") asked.push(`${init.method || "GET"} ${u.pathname}`); return real(url, init); };
  const c = mk({ amount_cents: 10000 });
  const r = await call(fx.checkout, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
  process.stdout.write("@@RESULT@@" + JSON.stringify({ status: r.status, code: r.json && r.json.code, asked, pages: Object.keys(STRIPE.sessions).length }));
  process.exit(0);
}

// ---------- K1g, in a process of its own: the database key in Netlify is Supabase's public key ----------
if (process.env.DEC12_CHILD === "K1g") {
  const H = await import("./fn-harness.mjs");
  for (const k of ["error", "warn", "log", "info"]) console[k] = () => {};
  const fx = await H.fns();
  const n0 = H.urls.length;
  const r = await H.call(fx.status, H.req("GET", "x"));
  process.stdout.write("@@RESULT@@" + JSON.stringify({ status: r.status, json: r.json, asked: H.urls.slice(n0).filter(u => /\/rest\/v1\//.test(u)).length }));
  process.exit(0);
}

const H = await import("./fn-harness.mjs");
const { DB, STRIPE, V56, hooks, req, call, mk, reset, fns, pay, signed, users, F, urls } = H;
const root = F.replace(/\/netlify\/functions\/$/, "");
const lib = await import(F + "../lib/cuvori.mjs");
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const logs = []; console.error = (...a) => logs.push(a.map(x => (x && x.message) || String(x)).join(" "));
const guard = async (name, fn) => { try { await fn(); } catch (e) { out.push(`VULNERABLE ${name}: the check itself stopped: ${e && e.stack ? e.stack.split("\n").slice(0, 2).join(" ") : e}`); } finally { reset(); } };
const fx = await fns();
V56.on = true;
STRIPE.balance = 50_000_000_000;
const RealDate = Date; let skew = 0;
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length === 0) super(RealDate.now() + skew); else super(...a); } static now() { return RealDate.now() + skew; } };
const later = (min) => { skew += min * 60e3; };
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(() => { if (Number(ms) > 0) skew += Number(ms); fn(...args); }, 0);
const read = (f) => fs.readFileSync(root + "/" + f, "utf8");
const mk1 = (o = {}) => mk({ pricing_version: 1, commission_bps: 0, commission_cents: 0, auto_days: 7, ...o });
const mk2 = (o = {}) => mk({ pricing_version: 2, commission_bps: 500, commission_cents: 0, auto_days: 14, ...o });
const row = (c) => DB.contracts.find(x => x.id === c.id) || c;
const lines = (c, kind) => DB.order_payments.filter(p => p.order_id === c.id && (!kind || p.kind === kind));
const jsonRes = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const dbError = () => jsonRes(500, { message: "canceling statement due to statement timeout" });
const checkout = (c) => call(fx.checkout, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
const completed = (s) => signed({ type: "checkout.session.completed", data: { object: s } });
const webhook = (ev) => call(fx.webhook, req("POST", "x", ev));
const giveBack = (c) => call(fx.cancel, req("POST", "x", { token: "tok_ed", body: { contract_id: c.id } }));
const resolve = (c, decision, extra = {}) => call(fx.resolve, req("POST", "x", { token: "tok_adm", body: { contract_id: c.id, decision, note: "Cuvori looked at the chat and the files.", ...extra } }));
const hourly = () => call(fx.autoRelease, req("POST", "x", {}));
const status = (token) => call(fx.status, req("GET", "x", token ? { token } : {}));
const refunded = (c) => STRIPE.refunds.filter(r => r.contract === c.id && !(r.metadata && ["fee_surplus", "late_payment"].includes(r.metadata.kind))).reduce((a, r) => a + r.amount, 0);
const sentOut = (c) => STRIPE.transfers.filter(t => t.metadata && t.metadata.contract_id === c.id).reduce((a, t) => a + t.amount - (t.amount_reversed || 0), 0);
async function payFor(c) {
  const r = await checkout(c); if (r.status !== 200) throw new Error("payment page " + r.status + " " + JSON.stringify(r.json));
  const s = pay(row(c).stripe_checkout_id); const w = await webhook(completed(s));
  return { s, pi: s.payment_intent, w };
}
// what Stripe was sent (the request bodies and query strings, as they went out)
const sentToStripe = [];
const innerFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.hostname === "api.stripe.com") sentToStripe.push({ method: init.method || "GET", path: u.pathname, raw: (init.method || "GET") === "GET" ? u.search.slice(1) : String(init.body || "") });
  return innerFetch(url, init);
};

// ---------- K1 the database key refused by Supabase ----------
await guard("K1", async () => {
  const refuse = (st, message) => async (method, table) => table === "site_settings" ? jsonRes(st, { message }) : null;
  later(2); const a = await status();
  later(2); hooks.db = refuse(401, "Invalid API key"); const b = await status(); hooks.db = null;
  later(2); hooks.db = refuse(403, "permission denied"); const b2 = await status(); hooks.db = null;
  later(2); hooks.db = async (method, table) => { if (table === "site_settings") throw new TypeError("fetch failed"); return null; }; const d = await status(); hooks.db = null;
  later(2); const n0 = urls.length; await status(); await status(); await status();
  const asked = urls.slice(n0).filter(u => /\/rest\/v1\//.test(u)).length;
  const shown = [a, b, b2, d].map(x => JSON.stringify(x.json)).join(" ");
  vuln(a.status !== 200 || a.json.databaseKeyOk !== true || a.json.databaseKeyRefused,
    `K1a Supabase takes the database key -> ${a.status} ${JSON.stringify(a.json)} (must: databaseKeyOk true, nothing said about a refusal)`);
  vuln(b.status !== 200 || b.json.databaseKeyOk !== false || b.json.databaseKeyRefused !== true,
    `K1b Supabase answers 401 "Invalid API key" (a key deleted or replaced, or an older key switched off) -> ${b.status} ${JSON.stringify(b.json)} (must: databaseKeyOk false and databaseKeyRefused true, so Admin panel → Payment costs says so)`);
  vuln(b2.status !== 200 || b2.json.databaseKeyOk !== false || b2.json.databaseKeyRefused !== true,
    `K1c Supabase answers 403 -> ${b2.status} ${JSON.stringify(b2.json)} (must: refused, the same)`);
  vuln(d.status !== 200 || d.json.databaseKeyOk !== true || d.json.databaseKeyRefused,
    `K1d Supabase not answering at all -> ${d.status} ${JSON.stringify(d.json)} (must: the key is not said to be refused: a network fault is not a refused key)`);
  vuln(asked > 1, `K1e three status answers within a minute -> database requests ${asked} (must: at most 1: anyone can ask for the status, so Supabase is asked at most once a minute)`);
  vuln(shown.includes("service_fake"), `K1f the key itself in an answer -> ${shown.includes("service_fake") ? "YES" : "no"} (must: never)`);
  later(2);
});

{
  const p = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, SUPABASE_SECRET_KEY: "sb_publishable_K1gAbCdEf123", DEC12_CHILD: "K1g" }, encoding: "utf8" });
  let x; try { x = JSON.parse(String(p.stdout).split("@@RESULT@@")[1]); } catch { x = { failed: String(p.stderr || p.stdout).split("\n").slice(0, 3).join(" ") }; }
  vuln(!!x.failed || x.status !== 200 || x.json.databaseKeyOk !== false || x.json.databaseKeyRefused || x.asked !== 0,
    `K1g the database key in Netlify is Supabase's public key -> ${x.failed ? "the check stopped: " + x.failed : `${x.status} ${JSON.stringify(x.json)}; Supabase asked ${x.asked} times`} (must: databaseKeyOk false, not said to be refused by Supabase — the panel says the key can't be used — and the public key never sent)`);
}

// ---------- K2 SETUP and the admin panel name Supabase's secret key first ----------
await guard("K2", async () => {
  const setup = read("SETUP.md"), page = read("index.html");
  const part = (n) => { const t = setup.split(/\n(?=## )/).find(x => x.startsWith(`## Part ${n} `)) || ""; return t.split("\n"); };
  const step5 = (part(5).find(l => /^5\. /.test(l)) || "");
  const keyLine = (part(5).find(l => /^\s+- `SUPABASE_(SECRET|SERVICE_ROLE)_KEY` = /.test(l)) || "");
  const launch = (setup.split("\n").find(l => /^2\. \*\*Netlify site\*\* for the payment functions/.test(l)) || "");
  const p1 = part(1), at = p1.findIndex(l => /^5\. /.test(l));
  const part1Key = at < 0 ? "" : p1.slice(at, at + 4).join("\n");
  vuln(!/API Keys/.test(step5) || !/sb_secret_/.test(step5) || /\*\*Project Settings → API\*\*/.test(step5),
    `K2a SETUP Part 5 step 5 -> ${JSON.stringify(step5.slice(0, 160))} (must: Supabase → Settings → API Keys, the secret key sb_secret_…; Supabase's guide: there is no separate API page any more)`);
  vuln(!/^\s+- `SUPABASE_SECRET_KEY` = /.test(keyLine) || !/early 2027/.test(keyLine),
    `K2b SETUP Part 5 step 6, the database key -> ${JSON.stringify(keyLine.slice(0, 160))} (must: SUPABASE_SECRET_KEY first, and that Supabase is deprecating the older service_role key in early 2027)`);
  vuln(!launch.includes("`SUPABASE_SECRET_KEY`") || (launch.includes("SUPABASE_SERVICE_ROLE_KEY") && launch.indexOf("SUPABASE_SERVICE_ROLE_KEY") < launch.indexOf("SUPABASE_SECRET_KEY")) || /Project settings → API\)/.test(launch),
    `K2c SETUP's launch list, the Netlify settings -> ${JSON.stringify(launch.slice(0, 200))} (must: SUPABASE_SECRET_KEY, from Settings → API Keys)`);
  vuln(!/sb_publishable_/.test(part1Key) || /\*\*Project Settings\*\* \(gear icon\) → \*\*API\*\*/.test(part1Key),
    `K2d SETUP Part 1, the key for the page -> ${JSON.stringify(part1Key.slice(0, 200))} (must: the publishable key sb_publishable_…, which index.html uses; the anon key is the older one being deprecated)`);
  const move = setup.split("\n").find(l => /older service_role key to the secret key/i.test(l)) || "";
  vuln(!move || !/databaseKeyOk/.test(move) || !/production/.test(move) || !/early 2027/.test(move) || !/switched on|switch(?:ed)? (?:it|them) off|disable/i.test(move),
    `K2e SETUP: moving from the older service_role key to the secret key -> ${move ? JSON.stringify(move.slice(0, 160)) : "no such step"} (must: add the secret key, rebuild, check "databaseKeyOk", keep the older key on until production runs a deploy built with the new one, all before early 2027)`);
  const off = (page.match(/answered but Stripe is not configured \(SETUP Part 5: [^)]*\)/) || [""])[0];
  vuln(!off.includes("SUPABASE_SECRET_KEY"), `K2f the admin panel's "OFF" line -> ${JSON.stringify(off)} (must: name SUPABASE_SECRET_KEY)`);
  vuln(!/databaseKeyRefused/.test(page) || !/Supabase refused the database key/.test(page),
    `K2g the admin panel reads databaseKeyRefused and says Supabase refused the key -> ${/databaseKeyRefused/.test(page) ? "read" : "NOT READ"}, ${/Supabase refused the database key/.test(page) ? "said" : "NOT SAID"}`);
});

// ---------- K3 Stripe ids as long as the database takes them ----------
const longId = (prefix, n) => prefix + "a1B2c3D4e5".repeat(Math.ceil(n / 10)).slice(0, n);
for (const [label, piLen, ok] of [["a PaymentIntent id of 100 characters", 100, true], ["a PaymentIntent id of 240 characters", 240, true], ["a PaymentIntent id of 241 characters (more than a payment line's key takes)", 241, false]]) {
  await guard(`K3 ${label}`, async () => {
    const c = mk2({ amount_cents: 10000 });
    const r0 = await checkout(c); if (r0.status !== 200) throw new Error("payment page " + r0.status);
    const s = pay(row(c).stripe_checkout_id);
    const old = s.payment_intent, pi = longId("pi_", piLen - 3), it = STRIPE.intents[old];
    STRIPE.intents[pi] = { ...it, id: pi }; delete STRIPE.intents[old]; STRIPE.charges[it.latest_charge].payment_intent = pi;
    s.payment_intent = pi; STRIPE.sessions[s.id].payment_intent = pi;
    const w = await webhook(completed(s));
    const x = row(c);
    const took = x.status === "funded" && x.funded_cents === 10000 && x.stripe_payment_intent === pi && lines(c, "fund").some(l => l.provider_ref === pi);
    vuln(ok ? !took : (took || x.funded_cents !== 0),
      `K3 ${label}: Stripe's notice -> ${w.status}; Order ${x.status}, paid in ${x.funded_cents}, its line ${lines(c, "fund").length ? "written" : "none"} (must: ${ok ? "funded, with its payment line" : "not taken"})`);
  });
}
await guard("K3 a payment page id of 200 characters", async () => {
  const c = mk1({ amount_cents: 10000 });
  hooks.stripe = (path, method, p, hd) => {
    if (!(path === "/checkout/sessions" && method === "POST")) return null;
    const [st, data] = H.stripeHandle(path, method, p, hd); if (st !== 200) return [st, data];
    const id = longId("cs_test_", 192); STRIPE.sessions[id] = { ...STRIPE.sessions[data.id], id }; delete STRIPE.sessions[data.id];
    return [st, { ...data, id }];
  };
  const r0 = await checkout(c); hooks.stripe = null;
  const s = pay(row(c).stripe_checkout_id);
  const back = await call(fx.confirm, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id, session_id: s.id } }));
  vuln(r0.status !== 200 || s.id.length !== 200 || row(c).status !== "funded" || back.json.checked !== true,
    `K3 a payment page id of 200 characters: page ${r0.status}; the client back on the page -> ${back.status} ${JSON.stringify(back.json)}; Order ${row(c).status} (must: funded, the page's id checked)`);
});
{
  const v = (f, s) => { try { return !!f(s); } catch { return "threw"; } };
  const rows = [["isPi", lib.isPi, longId("pi_", 237), true], ["isPi", lib.isPi, longId("pi_", 238), false], ["isStripeId", lib.isStripeId, longId("re_", 237), true], ["isStripeId", lib.isStripeId, longId("pyr_", 236), true],
    ["isStripeId", lib.isStripeId, longId("trr_", 237), false], ["isSession", lib.isSession, longId("cs_", 252), true], ["isSession", lib.isSession, longId("cs_", 253), false]];
  for (const [n, f, s, want] of rows) vuln(v(f, s) !== want, `K3 ${n} of an id of ${s.length} characters -> ${v(f, s)} (must: ${want})`);
  const page = read("index.html"), m = page.match(/const sid=typeof cs==="string"&&\/\^cs_\[A-Za-z0-9_\]\{4,(\d+)\}\$\//);
  vuln(!m || Number(m[1]) !== 252, `K3 the page's rule for the payment page id in Stripe's return link -> ${m ? "{4," + m[1] + "}" : "not found"} (must: {4,252}, the same as isSession, or a long id is not checked first)`);
}

// ---------- K4 safe() keeps each request's website apart with run() only ----------
await guard("K4", async () => {
  const src = read("netlify/lib/cuvori.mjs");
  vuln(/\.enterWith\(/.test(src), `K4a AsyncLocalStorage's enterWith in the payment library -> ${/\.enterWith\(/.test(src) ? "used" : "not used"} (must: not used; Node marks it experimental, "run() should be preferred")`);
  const origins = ["https://cuvori.io", "https://www.cuvori.io", "https://evil.example", null, "https://cuvori.test"];
  hooks.db = async (method, table) => { if (table === "contracts") await new Promise(r => realSetTimeout(r, Math.floor(Math.random() * 5))); return null; };
  const c = mk1({ amount_cents: 10000 });
  const asks = Array.from({ length: 60 }, (_, i) => origins[i % origins.length]);
  const answers = await Promise.all(asks.map(o => fx.status(req("GET", "x", { headers: o ? { origin: o } : {} })).then(r => ({ o, allow: r.headers.get("access-control-allow-origin"), vary: r.headers.get("vary") }))));
  hooks.db = null;
  const allowed = new Set(lib.ALLOWED_ORIGINS);           // (the test address cuvori.test is not Cuvori's own, so not among them)
  const wrong = answers.filter(a => a.allow !== (allowed.has(a.o) ? a.o : null)).length;
  const pre = await fx.status(new Request("https://cuvori.test/.netlify/functions/x", { method: "OPTIONS", headers: { origin: "https://cuvori.io" } }));
  const preEvil = await fx.status(new Request("https://cuvori.test/.netlify/functions/x", { method: "OPTIONS", headers: { origin: "https://evil.example" } }));
  vuln(wrong !== 0 || answers.some(a => !/origin/i.test(a.vary || "")) || pre.status !== 204 || pre.headers.get("access-control-allow-origin") !== "https://cuvori.io" || preEvil.headers.get("access-control-allow-origin") !== null,
    `K4b 60 answers at once from 5 websites -> with another's website ${wrong}; the browser's check from cuvori.io ${pre.status} ${pre.headers.get("access-control-allow-origin")}, from another site ${preEvil.headers.get("access-control-allow-origin")} (must: 0, cuvori.io allowed, the other not)`);
  void c;
});

// ---------- K5 comments that say only what the documentation says ----------
{
  const src = read("netlify/lib/cuvori.mjs"), setup = read("SETUP.md");
  vuln(/a date the documentation does not give/.test(src) || !/12 June 2026/.test(src),
    `K5a the comment on Netlify's 4 KB limit -> ${/a date the documentation does not give/.test(src) ? "still says the date is not in the documentation" : "corrected"} (must: Netlify's changelog of 12 June 2026 gives it)`);
  vuln(/about 180 days/.test(src), `K5b the comment on refunds to the card -> ${/about 180 days/.test(src) ? 'still says "about 180 days"' : "corrected"} (must not: Stripe's refunds guide names no time limit)`);
  vuln(/Stripe refunds a card payment only for a limited time/.test(setup), `K5c SETUP on a refund Stripe can no longer make -> ${/Stripe refunds a card payment only for a limited time/.test(setup) ? "still says Stripe refunds only for a limited time" : "corrected"} (must not: Stripe's guide does not say so)`);
}

// ---------- G1 what Stripe is sent: every name and value escaped, no empty part ----------
await guard("G1", async () => {
  const titles = ["Logo & intro = 2 videos", "x&line_items[0][price_data][unit_amount]=1&mode=setup", "100% done + #1; Ž ė ų 🎬"];
  let plain = null;                                        // what Stripe is asked to charge for the same price with a plain title
  { const c = mk1({ amount_cents: 10000, title: "Logo" }); const n0 = sentToStripe.length; await checkout(c);
    const made = sentToStripe.slice(n0).find(x => x.method === "POST" && x.path === "/v1/checkout/sessions"); plain = made ? new URLSearchParams(made.raw).get("line_items[0][price_data][unit_amount]") : null; }
  for (const t of titles) {
    const c = mk1({ amount_cents: 10000, title: t });
    const n0 = sentToStripe.length;
    const r = await checkout(c);
    const made = sentToStripe.slice(n0).find(x => x.method === "POST" && x.path === "/v1/checkout/sessions");
    const pairs = made ? made.raw.split("&") : [];
    const badPair = pairs.find(p => !/^[A-Za-z0-9%._~*'()!-]+=[A-Za-z0-9%._~*'()!-]*$/.test(p));
    const name = made ? new URLSearchParams(made.raw).get("line_items[0][price_data][product_data][name]") : null;
    const amount = made ? new URLSearchParams(made.raw).get("line_items[0][price_data][unit_amount]") : null;
    vuln(r.status !== 200 || !made || badPair !== undefined || pairs.some(p => p === "") || !String(name || "").includes(t) || !plain || amount !== plain || new URLSearchParams(made.raw).get("mode") !== "payment",
      `G1 the Order title ${JSON.stringify(t)} -> page ${r.status}; a part sent unescaped or empty: ${badPair !== undefined ? JSON.stringify(badPair.slice(0, 60)) : pairs.some(p => p === "") ? "an empty one" : "none"}; Stripe read the name ${JSON.stringify(name)}, amount ${amount} (a plain title: ${plain}), mode ${made ? new URLSearchParams(made.raw).get("mode") : "-"} (must: every part escaped, the title as text, the amount and mode unchanged)`);
  }
  const n1 = sentToStripe.length;
  await lib.stripe("GET", "/charges", { limit: 1, expand: [], metadata: {}, x: undefined }).catch(() => null);
  const q = (sentToStripe.slice(n1).find(x => x.path === "/v1/charges") || {}).raw;
  vuln(q !== "limit=1", `G1 a request with an empty list and an empty object in it -> Stripe got ${JSON.stringify(q)} (must: "limit=1", nothing left over)`);
});

// ---------- G2 a number that is not one is never sent to Stripe ----------
await guard("G2", async () => {
  for (const v of [NaN, Infinity]) {
    const n0 = sentToStripe.length;
    let said = null; try { await lib.stripe("POST", "/refunds", { payment_intent: "pi_g2AAAAAAAA", amount: v }); } catch (e) { said = e.message; }
    const went = sentToStripe.slice(n0).filter(x => x.path === "/v1/refunds").length;
    vuln(went !== 0 || !/non-finite amount/.test(String(said)), `G2 a refund of ${v} -> ${JSON.stringify(said)}; requests that reached Stripe ${went} (must: refused before anything is sent)`);
  }
});

// ---------- G3 the database's Stripe mode and the Stripe account are read again after a minute ----------
await guard("G3", async () => {
  const c = mk1({ amount_cents: 10000 });
  const a = await checkout(c);
  DB.site_settings.push({ key: "stripe_mode", value: "live" });
  later(2); const b = await checkout(mk1({ amount_cents: 10000 }));
  DB.site_settings = DB.site_settings.filter(x => x.key !== "stripe_mode"); later(2);
  vuln(a.status !== 200 || b.status !== 503 || b.json.code !== "payments_paused",
    `G3a the database switched to live while the keys are test keys; a payment page 2 minutes later -> ${b.status} ${JSON.stringify(b.json).slice(0, 120)} (must: 503 payments_paused: the mode is read again after a minute)`);
  const k = DB.site_settings.find(x => x.key === "stripe_platform_test"), was = k && k.value;
  const c2 = await checkout(mk1({ amount_cents: 10000 }));
  if (k) k.value = "acct_1OtherCompanyBB";
  later(2); const d = await checkout(mk1({ amount_cents: 10000 }));
  if (k) k.value = was; later(2);
  vuln(!k || c2.status !== 200 || d.status !== 503 || d.json.code !== "payments_paused",
    `G3b the database remembers another Stripe account (moved in Supabase); a payment page 2 minutes later -> ${d.status} ${JSON.stringify(d.json).slice(0, 120)} (must: 503 payments_paused: the account is read again after a minute)`);
});

// ---------- G4 live keys, and the database says nothing about its mode ----------
{
  const p = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, HARNESS_STRIPE_KEY: "sk_live_fake", DEC12_CHILD: "G4" }, encoding: "utf8" });
  let x; try { x = JSON.parse(String(p.stdout).split("@@RESULT@@")[1]); } catch { x = { failed: String(p.stderr || p.stdout).split("\n").slice(0, 3).join(" ") }; }
  vuln(!!x.failed || x.status !== 503 || x.code !== "payments_paused" || x.pages !== 0 || x.asked.some(a => a.startsWith("POST")),
    `G4 live keys, no mode in the database (a database before v31, or the row deleted) -> ${x.failed ? "the check stopped: " + x.failed : `${x.status} ${x.code}; pages ${x.pages}; Stripe asked ${x.asked.join(", ") || "nothing"}`} (must: paused: a database that says nothing is a test database)`);
}

// ---------- G5 Stripe's answer about the account its keys belong to, without an account id ----------
await guard("G5", async () => {
  const results = [];
  for (const [label, answer] of [["no id", { object: "account" }], ["an id that is no account's", { id: "not_an_account", object: "account" }]]) {
    DB.site_settings = DB.site_settings.filter(x => x.key !== "stripe_platform_test"); lib.forgetStripeMode();
    hooks.stripe = (path, method) => (path === "/account" && method === "GET") ? [200, answer] : null;
    const pages = Object.keys(STRIPE.sessions).length;
    const r = await checkout(mk1({ amount_cents: 10000 }));
    hooks.stripe = null;
    const kept = DB.site_settings.find(x => x.key === "stripe_platform_test");
    results.push(`${label}: ${r.status}, page ${Object.keys(STRIPE.sessions).length > pages ? "MADE" : "none"}, remembered ${kept ? JSON.stringify(kept.value) : "nothing"}`);
    vuln(r.status === 200 || Object.keys(STRIPE.sessions).length !== pages || !!kept,
      `G5 Stripe says which account the keys belong to with ${label} -> ${results[results.length - 1]} (must: refused, nothing remembered)`);
  }
  lib.forgetStripeMode();
  const r = await checkout(mk1({ amount_cents: 10000 }));
  const kept = DB.site_settings.find(x => x.key === "stripe_platform_test");
  vuln(r.status !== 200 || !kept || kept.value !== STRIPE.platform,
    `G5 Stripe answers properly afterwards -> ${r.status}; remembered ${kept ? kept.value : "nothing"} (must: 200, the keys' own account ${STRIPE.platform})`);
});

// ---------- G6 another start remembered another Stripe account a moment earlier ----------
await guard("G6", async () => {
  DB.site_settings = DB.site_settings.filter(x => x.key !== "stripe_platform_test"); lib.forgetStripeMode();
  let first = true;
  hooks.db = async (method, table, search) => {
    if (first && method === "GET" && table === "site_settings" && String(search).includes("stripe_platform_test")) {
      first = false; DB.site_settings.push({ key: "stripe_platform_test", value: "acct_1OtherCompanyBB" });
      return jsonRes(200, []);
    }
    return null;
  };
  const r = await checkout(mk1({ amount_cents: 10000 }));
  hooks.db = null;
  const kept = DB.site_settings.filter(x => x.key === "stripe_platform_test");
  vuln(r.status !== 503 || r.json.code !== "payments_paused" || kept.length !== 1 || kept[0].value !== "acct_1OtherCompanyBB",
    `G6 between reading and writing the remembered account, another start wrote another one -> ${r.status} ${r.json.code || ""}; remembered ${kept.map(x => x.value).join(", ")} (must: paused, the one written first kept)`);
  DB.site_settings = DB.site_settings.filter(x => x.key !== "stripe_platform_test"); lib.forgetStripeMode();
});

// ---------- G7 the admin's decision: what is refused, and that it says so ----------
await guard("G7", async () => {
  const c = mk1({ amount_cents: 10000 }); await payFor(c); row(c).status = "disputed";
  const a = await resolve(c, "maybe");
  const b = await resolve(c, "split", { editor_percent: 150 });
  const s = mk1({ amount_cents: 10000 }); await payFor(s);
  Object.assign(row(s), { status: "resolving", resolution: "refund", refund_cents: 10000, split_editor_cents: 0, resolved_by: users.adm.id, resolved_at: new Date(Date.now() - 3600e3).toISOString() });
  const d = await resolve(s, "split", { editor_percent: 0 });
  for (const [label, r, must] of [["a decision that is none of release, refund or split", a, /decision must be/], ["a split of 150%", b, /editor_percent/], ["a stuck decision replaced by a split of 0%", d, /editor_percent/]])
    vuln(r.status !== 400 || !must.test(String(r.json && r.json.error)), `G7 ${label} -> ${r.status} ${JSON.stringify(r.json).slice(0, 120)} (must: 400 with the reason)`);
  vuln(row(c).status !== "disputed" || row(s).status !== "resolving" || refunded(c) || refunded(s), `G7 nothing moved -> ${row(c).status}, ${row(s).status}, refunded ${refunded(c) + refunded(s)}`);
});

// ---------- G8 a request body that can't be read ----------
await guard("G8", async () => {
  const c = mk1({ amount_cents: 10000 });
  for (const [name, token] of [["checkout", "tok_cl"], ["confirm", "tok_cl"], ["release", "tok_cl"], ["cancel", "tok_ed"], ["resolve", "tok_adm"]]) {
    const r = await call(fx[name], req("POST", "x", { token, raw: '{"contract_id": "' + c.id + '"' }));
    vuln(r.status >= 500 || !(r.json && r.json.error), `G8 stripe-${name} with a request body that is not JSON -> ${r.status} ${JSON.stringify(r.json).slice(0, 100)} (must: refused with a reason, never "Something went wrong")`);
  }
  vuln(row(c).status !== "accepted", `G8 the Order -> ${row(c).status} (must: unchanged)`);
});

// ---------- G9 the id checks ----------
{
  const cases = [["isUuid", lib.isUuid, ["0b5e2a9c-1f2d-4e5f-8a9b-0c1d2e3f4a5b"]], ["isPi", lib.isPi, ["pi_1AbCdEfGh"]], ["isStripeId", lib.isStripeId, ["re_1AbCdEfGh"]], ["isSession", lib.isSession, ["cs_test_1AbC"]], ["isAcct", lib.isAcct, ["acct_1AbCdEfGh"]],
    ["isAcct", lib.isAcct, "acct_1AbC"], ["isAcct", lib.isAcct, "acct_1AbCdEfGh/../x"], ["isAcct", lib.isAcct, "acct_1AbCd.EfGh"], ["isPi", lib.isPi, "pm_1AbCdEfGh"], ["isPi", lib.isPi, "pi_1AbC/../x"],
    ["isStripeId", lib.isStripeId, "abcdefgh_1AbCdEfGh"], ["isStripeId", lib.isStripeId, "re_1AbC/../x"], ["isStripeId", lib.isStripeId, "re_1AbC-x"], ["isSession", lib.isSession, "cx_1AbCdEfGh"], ["isSession", lib.isSession, "cs_1AbC/../x"], ["isSession", lib.isSession, "cs_1AbC.x"]];
  for (const [n, f, v] of cases) vuln(f(v) !== false, `G9 ${n}(${JSON.stringify(v)}) -> ${f(v)} (must: false${Array.isArray(v) ? ": a list is not an id" : ""})`);
}
await guard("G9 confirm", async () => {
  const c = mk1({ amount_cents: 10000 }); await checkout(c);
  for (const sid of ["cs_test_aaaa/../../payment_intents/pi_x", "cs_test_aaaa.json", "pi_1AbCdEfGhIj", ["cs_test_aaaa"]]) {
    const n0 = sentToStripe.length;
    const r = await call(fx.confirm, req("POST", "x", { token: "tok_cl", body: { contract_id: c.id, session_id: sid } }));
    const odd = sentToStripe.slice(n0).filter(x => x.path.startsWith("/v1/checkout/sessions/") && x.path !== "/v1/checkout/sessions/" + row(c).stripe_checkout_id);
    vuln(r.status !== 200 || r.json.checked !== true || odd.length, `G9 the client comes back with the page id ${JSON.stringify(sid)} -> ${r.status} ${JSON.stringify(r.json).slice(0, 90)}; Stripe asked about it ${odd.length} times (must: the Order's own page checked, the other never asked about)`);
  }
});

// ---------- G10 the note of another chargeback counts only as that note ----------
{
  const A = lib.ALSO;
  const cases = [["the note of another chargeback", "chargeback dp_1X also open on payment pi_2Y (Stripe's dispute)", true], ["it after another note", "Money step stopped (payout): x" + A + "chargeback dp_1X also on payment pi_2Y", true],
    ["an admin's words that quote it", "Handled: chargeback dp_1X also on payment pi_2Y was closed by the bank", false], ["a note that mentions it in the middle", "Money step stopped (refund): the chargeback dp_1X also on payment pi_2Y is closed", false]];
  for (const [label, note, want] of cases) vuln(lib.chargebackOpen({ money_error: note }) !== want, `G10 ${label} -> chargebackOpen ${lib.chargebackOpen({ money_error: note })} (must: ${want})`);
}

// ---------- G11 money paid in the other mode never moves ----------
await guard("G11", async () => {
  const c = mk1({ amount_cents: 10000 }); await payFor(c);
  row(c).paid_mode = "live";
  const n0 = sentToStripe.length;
  const r = await giveBack(c);
  const moved = sentToStripe.slice(n0).filter(x => x.method === "POST" && /^\/v1\/(refunds|transfers)/.test(x.path)).length;
  vuln(r.status !== 409 || r.json.code !== "other_mode" || moved !== 0 || refunded(c) !== 0,
    `G11a an Order paid in live mode, the keys are test keys: the freelancer gives it back -> ${r.status} ${r.json.code || ""}; money requests to Stripe ${moved} (must: 409 other_mode, nothing asked)`);
  const n1 = sentToStripe.length;
  let said = null; try { await lib.reverseTransfers({ ...row(c), paid_mode: "live" }, 1000, "chargeback dp_g11"); } catch (e) { said = e.code || e.message; }
  const pulled = sentToStripe.slice(n1).filter(x => x.method === "POST" && /reversals/.test(x.path)).length;
  vuln(said !== "other_mode" || pulled !== 0, `G11b pulling money back from the freelancer of an Order paid in live mode, with test keys -> ${JSON.stringify(said)}; reversals asked ${pulled} (must: other_mode, nothing asked)`);
});

// ---------- G12 a payment Cuvori sent back as a late payment is never the Order's ----------
await guard("G12a", async () => {
  // a late payment whose refund failed afterwards, and whose note the admin marked as handled: it shows at Stripe as
  // charged, not refunded, in the Order's group. The client pays the Order: the new hold is charged.
  const c = mk1({ amount_cents: 10000 });
  const pi = "pi_g12late" + H.uuid().slice(0, 8), ch = "ch_g12late" + H.uuid().slice(0, 8);
  STRIPE.intents[pi] = { id: pi, status: "succeeded", amount: 10000, latest_charge: ch, metadata: { contract_id: c.id } };
  STRIPE.charges[ch] = { id: ch, payment_intent: pi, amount: 10000, currency: "eur", captured: true, refunded: false, amount_refunded: 0, disputed: false, transfer_group: `contract_${c.id}`, created: Math.floor(Date.now() / 1000) - 3600 };
  STRIPE.refunds.push({ id: "re_g12late" + H.uuid().slice(0, 8), payment_intent: pi, charge: ch, amount: 10000, status: "failed", metadata: { kind: "late_payment" }, contract: c.id });
  const { w } = await payFor(c);
  vuln(row(c).status !== "funded" || row(c).funded_cents !== 10000,
    `G12a a late payment's refund failed and was marked as handled; the client pays the Order -> notice ${w.status}; Order ${row(c).status}, paid in ${row(c).funded_cents} (must: funded: the late payment is not on its way into the Order)`);
});
await guard("G12b", async () => {
  // top-up A charged, its count refused, the increase withdrawn: A went back as a late payment (its claim kept, and A's
  // "may not be recorded" note). A new increase C of the same size, paid; neither its line nor its note nor its history
  // line could be saved (the database failing at that moment). Whose is A? Nobody's: never a line for it.
  const c = mk2(); await payFor(c);
  c.amount_cents += 5000; await checkout(c); const sA = pay(row(c).stripe_checkout_id);
  let refusedOnce = false;
  hooks.db = async (method, table, search, body) => { if (!refusedOnce && method === "PATCH" && table === "contracts" && /"funded_cents"/.test(String(body))) { refusedOnce = true; return dbError(); } return null; };
  await webhook(completed(sA)); hooks.db = null;
  c.amount_cents -= 5000; row(c).amount_cents = c.amount_cents;
  later(10); await webhook(completed(sA));
  later(60);
  c.amount_cents += 5000; row(c).amount_cents = c.amount_cents;
  await checkout(c); const sC = pay(row(c).stripe_checkout_id);
  hooks.db = async (method, table, search, body) => {
    if (method === "POST" && table === "order_payments" && String(body).includes(sC.payment_intent)) return dbError();
    if (method === "PATCH" && table === "contracts" && String(body).includes("ledger line failed")) return dbError();
    if (method === "POST" && table === "order_events" && String(body).includes("topped_up")) return dbError();
    return null;
  };
  await webhook(completed(sC)); hooks.db = null;
  const lateBack = STRIPE.refunds.filter(r => r.payment_intent === sA.payment_intent && r.metadata && r.metadata.kind === "late_payment").reduce((a, r) => a + r.amount, 0);
  const whose = await lib.contractByPi(sA.payment_intent);
  later(5); await hourly(); later(60); await hourly();
  const lineA = lines(c, "fund").filter(l => l.provider_ref === sA.payment_intent).length;
  vuln(lateBack !== 5000 || row(c).funded_cents !== 15000 || whose !== null || lineA !== 0,
    `G12b top-up A sent back as a late payment (${lateBack} back), top-up C counted with nothing of it saved; the Order behind A -> ${whose ? "this Order" : "none"}; after the hourly runs, lines for A ${lineA} (must: none and 0: A went back, it is not the Order's money)`);
});

await guard("G12c", async () => {
  // the same, but A went back without Cuvori's marks that say it is a late payment (sent back by code that wrote none, such
  // as production's older code, or marks lost): the hourly run fills the Order's missing line from Stripe's record of its
  // payments, and must take C's, never A's
  const c = mk2(); await payFor(c);
  c.amount_cents += 5000; await checkout(c); const sA = pay(row(c).stripe_checkout_id);
  let refusedOnce = false;
  hooks.db = async (method, table, search, body) => { if (!refusedOnce && method === "PATCH" && table === "contracts" && /"funded_cents"/.test(String(body))) { refusedOnce = true; return dbError(); } return null; };
  await webhook(completed(sA)); hooks.db = null;
  c.amount_cents -= 5000; row(c).amount_cents = c.amount_cents;
  later(10); await webhook(completed(sA));
  later(60);
  c.amount_cents += 5000; row(c).amount_cents = c.amount_cents;
  await checkout(c); const sC = pay(row(c).stripe_checkout_id);
  hooks.db = async (method, table, search, body) => (method === "POST" && table === "order_payments" && String(body).includes(sC.payment_intent)) ? dbError() : null;
  await webhook(completed(sC)); hooks.db = null;
  DB.money_keys = DB.money_keys.filter(k => !(/^(late_seen|late|late_cb|late_full):/.test(k.scope) && k.scope.endsWith(sA.payment_intent)));
  const marks = DB.money_keys.filter(k => /^(late_seen|late|late_cb|late_full):/.test(k.scope) && k.scope.endsWith(sA.payment_intent)).length;
  const lateBack = STRIPE.refunds.filter(r => r.payment_intent === sA.payment_intent && r.metadata && r.metadata.kind === "late_payment").reduce((a, r) => a + r.amount, 0);
  later(5); await hourly(); later(60); await hourly(); later(60 * 24); await hourly();
  const lineA = lines(c, "fund").filter(l => l.provider_ref === sA.payment_intent).length, lineC = lines(c, "fund").filter(l => l.provider_ref === sC.payment_intent).length;
  vuln(lateBack !== 5000 || marks !== 0 || lineA !== 0 || lineC !== 1,
    `G12c the same with no late-payment marks for A (${marks} left, ${lateBack} back): after the hourly runs, lines for A ${lineA}, for C ${lineC} (must: 0 and 1)`);
});

// ---------- G13 every database and sign-in request goes to SUPABASE_URL ----------
await guard("G13", async () => {
  const n0 = urls.length;
  const c = mk1({ amount_cents: 10000 }); await payFor(c); await status("tok_adm");
  const db = urls.slice(n0).map(u => u.split(" ")[1]).filter(u => /\/(rest|auth)\/v1\//.test(u));
  const elsewhere = db.filter(u => !u.startsWith(lib.SUPABASE_URL + "/"));
  vuln(lib.SUPABASE_URL !== process.env.SUPABASE_URL.replace(/\/+$/, "") || !db.some(u => u.includes("/auth/v1/")) || elsewhere.length,
    `G13 the database and sign-in requests of a payment and an admin's status -> ${db.length}, to another address ${elsewhere.length}${elsewhere.length ? " (" + elsewhere[0].slice(0, 60) + ")" : ""} (must: all to ${process.env.SUPABASE_URL})`);
});

// ---------- G14 the Order changes at the moment it is written: nothing is written over it ----------
// (a price increase paid in at that very moment: the Order's price and what was paid in both go up by 50.00)
const bumpOn = (match) => { let done = false; hooks.db = async (method, table, search, body) => { if (!done && method === "PATCH" && table === "contracts" && match(String(search), String(body))) { done = true; const id = (String(search).match(/id=eq\.([0-9a-f-]{36})/) || [])[1]; const x = DB.contracts.find(r => r.id === id); if (x) { x.amount_cents += 5000; x.funded_cents += 5000; } } return null; }; };
await guard("G14 cancel", async () => {
  const c = mk1({ amount_cents: 10000 }); await payFor(c);
  bumpOn((s, b) => s.includes("status=in.(funded,delivered)") && b.includes('"resolving"'));
  const r = await giveBack(c); hooks.db = null;
  vuln(r.status !== 409 || row(c).status !== "funded" || refunded(c) !== 0, `G14 the freelancer gives the Order back as a top-up is recorded -> ${r.status} ${r.json.code || ""}; Order ${row(c).status}, refunded ${refunded(c)} (must: 409 order_changed, nothing refunded: the refund was worked out without the top-up)`);
});
await guard("G14 decision", async () => {
  const c = mk1({ amount_cents: 10000 }); await payFor(c); row(c).status = "disputed";
  bumpOn((s, b) => s.includes("status=in.(funded,delivered,disputed") && b.includes('"resolving"'));
  const r = await resolve(c, "refund"); hooks.db = null;
  vuln(r.status !== 409 || row(c).status !== "disputed" || refunded(c) !== 0, `G14 the admin decides a dispute as a top-up is recorded -> ${r.status} ${JSON.stringify(r.json).slice(0, 80)}; Order ${row(c).status}, refunded ${refunded(c)} (must: 409, nothing moved)`);
});
await guard("G14 stuck decision", async () => {
  const s = mk1({ amount_cents: 10000 }); await payFor(s);
  Object.assign(row(s), { status: "resolving", resolution: "refund", refund_cents: 10000, split_editor_cents: 0, resolved_by: users.adm.id, resolved_at: new Date(Date.now() - 3600e3).toISOString() });
  bumpOn((q, b) => q.includes("status=eq.resolving") && b.includes('"resolution"'));
  const r = await resolve(s, "release"); hooks.db = null;
  vuln(r.status !== 409 || row(s).resolution !== "refund" || sentOut(s) !== 0, `G14 the admin replaces a stuck decision as a top-up is recorded -> ${r.status} ${JSON.stringify(r.json).slice(0, 80)}; decision ${row(s).resolution}, paid out ${sentOut(s)} (must: 409, the old decision kept, nothing moved)`);
});
await guard("G14 automatic payout", async () => {
  const c = mk1({ amount_cents: 10000 }); await payFor(c);
  Object.assign(row(c), { status: "delivered", delivered_at: new Date(Date.now() - 8 * 86400e3).toISOString(), auto_release_at: new Date(Date.now() - 3600e3).toISOString() });
  H.onlyDue(row(c));
  bumpOn((q, b) => q.includes("status=eq.delivered") && q.includes("auto_release_at=lte") && b.includes('"releasing"'));
  await hourly(); hooks.db = null;
  vuln(row(c).status !== "delivered" || sentOut(c) !== 0, `G14 the hourly payout as a top-up is recorded -> Order ${row(c).status}, paid out ${sentOut(c)} (must: not paid out this hour: the amount was worked out without the top-up)`);
});
await guard("G14 closing an Order in parts", async () => {
  const c = mk({ amount_cents: 10000, status: "funded", funded_cents: 10000, released_cents: 6000, refunded_cents: 4000, has_milestones: true, stripe_payment_intent: "pi_g14" + H.uuid().slice(0, 8) });
  const m1 = { id: H.uuid(), order_id: c.id, title: "A", amount_cents: 6000, status: "released", position: 1 }, m2 = { id: H.uuid(), order_id: c.id, title: "B", amount_cents: 4000, status: "pending", position: 2 };
  DB.order_milestones.push(m1, m2);
  DB.order_payments.push({ id: H.uuid(), created_at: new Date().toISOString(), order_id: c.id, provider: "stripe", status: "succeeded", kind: "release", milestone_id: m1.id, amount_cents: 6000, provider_ref: "tr_g14" + c.id.slice(0, 8), note: "approve" });
  bumpOn((q, b) => q.includes("status=in.(funded,delivered)") && b.includes('"closed_at"'));
  await lib.closeEmptyOrders(); hooks.db = null;
  vuln(row(c).status !== "funded", `G14 an Order in parts holding nothing is closed as a top-up is recorded -> Order ${row(c).status}, holds ${lib.heldCents(row(c))} (must: left open: it holds money again)`);
});

console.log(out.join("\n"));
const bad = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`${bad} vulnerable, ${out.length - bad} safe`);
process.exitCode = bad ? 1 : 0;
