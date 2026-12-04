// Check of 3 December 2026. Lines 38–150 of netlify/lib/cuvori.mjs (the address settings, the keys, the webhook secrets),
// and two mistakes in the tests and the notes; then lines 4–220 (O).
// D  SUPABASE_URL whose name has an empty part (two dots in a row, a dot in front, only dots: "….supabase.co..",
//    "https://.."): production's older code (13 October) would use it, but such a name reaches nothing (the computer's name
//    lookup never asks for it), yet the admin page said production "would use this address and send it the secret database
//    key". Now such a name counts as reaching nothing, like "https://./" already did; another website still gets the warning.
// K  Stripe keys that must never be sent, which no test tried: an organisation key (sk_org_…), a key in capitals, a key with
//    "-", "." or "é" in it (Node sends "é" as it is). And a key with a tab and a line break around it is used without them.
// S  a webhook signing secret written in capitals (WHSEC_…): Stripe never makes one, so it can never check Stripe's
//    signature; without the note and the pause, a chargeback would be refused while automatic payouts went on.
// T  a deadline written into a test runs out: tests/attack-accept.mjs made its Order to be finished by 1 December 2026, which
//    the database refuses since 2 December (a deadline must not be in the past), so its 16 checks stopped running on every
//    branch. A deadline or due date written into a test is either long past (before 2025, to test a refusal) or 2090 and later.
// L  history labels dated ahead of the calendar: written between 13 and 24 November, they said 14 November to 14 December
//    (168 on pricing-v2, 170 on merge-ready, in 33 files; each now says the day its check was done, and CLAUDE.md has the
//    table). A label names the day the check was done, so none may name a day that has not come yet.
// O  two promises of lines 4–220 that no test held: with either one taken out of the code, all 106 parts of tests/run-all.sh
//    still passed. SITE_URL, the page's own address, may always read the payment functions' answers without being listed in
//    ALLOWED_ORIGINS (the list starts from it), also when it is Netlify's own address (SITE_URL not set) or a test address on
//    a computer: without that, the page opened there could not pay or set up payouts. And an empty spot between two commas
//    in ALLOWED_ORIGINS (", ,", a tab between them) is no entry, so the admin page gets no "not one web address" note for it.
// Run: node tests/attack-check-dec3.mjs   (TARGET=<folder> checks another copy)
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const root = process.env.TARGET ? path.resolve(process.env.TARGET) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");   // the copy under test (TARGET), else this one
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
const SECRET = "Zq7Wv3Xp9Lm";              // a key's or secret's own part: never shown anywhere

// ---------- one fresh process per setting: what the payment code makes of it ----------
const CHILD = `
  const root = process.env.T_ROOT, out = { calls: [] };
  const logs = []; console.error = (...a) => logs.push(a.map(String).join(" "));
  try {
    globalThis.fetch = async (u, init = {}) => { const url = new URL(String(u)), h = new Headers(init.headers || {});
      out.calls.push({ host: url.hostname, auth: h.get("authorization"), apikey: h.get("apikey") });
      const ok = (d) => new Response(JSON.stringify(d), { status: 200, headers: { "content-type": "application/json" } });
      if (url.hostname === "api.stripe.com") return ok(url.pathname === "/v1/account" ? { id: "acct_1CuvoriTestAAAA" } : {});
      if (url.pathname === "/rest/v1/site_settings" && url.search.includes("stripe_mode")) return ok([{ value: "test" }]);
      return ok([]); };
    const lib = await import(root + "/netlify/lib/cuvori.mjs");
    Object.assign(out, { supa: lib.SUPABASE_URL, mode: lib.STRIPE_MODE ?? null, hookOk: lib.WEBHOOK_SECRET_OK ?? null, notes: lib.SETTINGS_NOTES || [] });
    const st = (await import(root + "/netlify/functions/stripe-status.mjs")).default;
    // which website may read the answer: the one asking (T_ORIGIN, cuvori.io unless said), the browser's "may I?" check from
    // it, and a stranger's website
    const ask = (method, origin) => st(new Request("https://main--cuvori.netlify.app/.netlify/functions/stripe-status", { method, headers: { origin } }));
    const first = await ask("GET", process.env.T_ORIGIN || "https://cuvori.io");
    out.allow = first.headers.get("access-control-allow-origin");
    out.status = JSON.parse(await first.text());
    out.preAllow = (await ask("OPTIONS", process.env.T_ORIGIN || "https://cuvori.io")).headers.get("access-control-allow-origin");
    out.strangerAllow = (await ask("GET", "https://evil.example")).headers.get("access-control-allow-origin");
    Object.assign(out, { site: lib.SITE_URL, origins: lib.ALLOWED_ORIGINS });
    if (process.env.T_STRIPE) { try { await lib.stripe("GET", "/balance"); } catch (e) { out.stripeError = String(e.message).slice(0, 300); } }
  } catch (e) { out.error = String(e && e.stack || e).slice(0, 400); }
  out.log = logs.join("\\n");
  console.log("RESULT " + JSON.stringify(out));`;
const load = (settings, stripeToo = false) => {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, T_ROOT: root, URL: "https://cuvori.netlify.app", SITE_URL: "https://cuvori.io", STRIPE_SECRET_KEY: "sk_test_51AbCdEf", SUPABASE_SECRET_KEY: "sb_secret_AbCdEf123456", STRIPE_WEBHOOK_SECRET: "whsec_AbCdEf123456", ...settings };
  if (stripeToo) env.T_STRIPE = "1";
  for (const k of Object.keys(env)) if (env[k] === null) delete env[k];
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", CHILD], { env, encoding: "utf8", timeout: 60000 });
  const line = (r.stdout || "").split("\n").find(l => l.startsWith("RESULT ")) || 'RESULT {"error":"no answer"}';
  return JSON.parse(line.slice(7));
};
const shown = (r) => JSON.stringify([r.notes, r.status, r.stripeError]).includes(SECRET) || String(r.log || "").includes(SECRET);

// ---------- D: SUPABASE_URL with an empty part in its name ----------
{
  const NEVER = "never deploy production";
  const nothing = ["https://tnxujwlfatcvxzevllfr.supabase.co..", "https://tnxujwlfatcvxzevllfr.supabase.co../", "https://..", "https://...", "https://a..b.com", "https://.evil.com", "https://abcdefghijklmnopqrst.supabase.co.."];
  const got = nothing.map(v => { const r = load({ SUPABASE_URL: v }); return [v, r.error ? "STOPPED" : (r.notes || []).some(n => n.includes(NEVER)) ? "warned" : "not warned", r.supa, (r.notes || []).filter(n => n.startsWith("SUPABASE_URL is not")).length]; });
  vuln(got.some(([, w, used, n]) => w !== "not warned" || used !== "https://tnxujwlfatcvxzevllfr.supabase.co" || n !== 1),
    `D1 SUPABASE_URL whose name has an empty part (production would reach nothing with it) -> ${got.map(([v, w, used, n]) => `${v}: ${w}, used ${used}, ${n} note`).join("; ")} (must not say production would send it the secret key; Cuvori's own used, with its note)`);
  // the warning stays where production really would send the key somewhere else, and stays away from Cuvori's own address
  const still = [["https://abcdefghijklmnopqrst.supabase.co", "warned"], ["https://evil.com.", "warned"], ["https://evil.com/", "warned"], ["https://tnxujwlfatcvxzevllfr.supabase.co.", "not warned"], ["https://tnxujwlfatcvxzevllfr.supabase.co", "not warned"]];
  const got2 = still.map(([v, want]) => { const r = load({ SUPABASE_URL: v }); const w = r.error ? "STOPPED" : (r.notes || []).some(n => n.includes(NEVER)) ? "warned" : "not warned"; return [v, w, want]; });
  vuln(got2.some(([, w, want]) => w !== want), `D2 the warning where production would send the key elsewhere, and not for Cuvori's own -> ${got2.map(([v, w, want]) => `${v}: ${w} (must be ${want})`).join("; ")}`);
}

// ---------- K: Stripe keys that must never be sent ----------
{ // K1 a client presses Pay on their own Order with each key (the shared stand-ins, a process of its own per key)
  const PAY = `
    const H = await import(process.env.T_ROOT + "/tests/fn-harness.mjs");
    const logs = []; console.error = (...a) => logs.push(a.map(String).join(" "));
    let asked = 0; H.hooks.stripe = async () => { asked++; return null; };
    const fx = await H.fns(); const c = H.mk(); const before = Object.keys(H.STRIPE.sessions).length;
    const r = await H.call(fx.checkout, H.req("POST", "x", { token: "tok_cl", body: { contract_id: c.id } }));
    const st = await H.call(fx.status, H.req("GET", "x"));
    console.log("RESULT " + JSON.stringify({ status: r.status, code: r.json && r.json.code, error: r.json && r.json.error, keyOk: st.json && st.json.stripeKeyOk, asked, pages: Object.keys(H.STRIPE.sessions).length - before, log: logs.join("\\n") }));`;
  const KEYS = [["an organisation key, live", "sk_org_live_51" + SECRET], ["an organisation key", "sk_org_51" + SECRET], ["in capitals", "SK_TEST_51" + SECRET], ["sk_ in capitals", "SK_test_51" + SECRET],
    ["test in capitals", "sk_TEST_51" + SECRET], ["Sk_live_", "Sk_live_51" + SECRET], ["a - inside", "sk_test_51-" + SECRET], ["a . inside", "sk_test_51." + SECRET], ["an é inside (Node would send it)", "sk_test_51é" + SECRET],
    ["a restricted key in capitals", "RK_LIVE_51" + SECRET]];
  const res = KEYS.map(([what, key]) => {
    const p = spawnSync(process.execPath, ["--input-type=module", "-e", PAY], { env: { PATH: process.env.PATH, HOME: process.env.HOME, T_ROOT: root, TARGET: root, HARNESS_STRIPE_KEY: key }, encoding: "utf8", timeout: 60000 });
    const line = (p.stdout || "").split("\n").find(l => l.startsWith("RESULT ")); const r = line ? JSON.parse(line.slice(7)) : { error: (p.stderr || "").slice(-200), log: "" };
    return [what, r, r.keyOk !== false || r.status !== 503 || r.code !== "payments_paused" || r.asked !== 0 || r.pages !== 0 || String(r.log || "").includes(SECRET) || String(r.error || "").includes(SECRET)];
  });
  vuln(res.some(x => x[2]), `K1 STRIPE_SECRET_KEY that is not one of Stripe's secret keys, a client presses Pay -> ${res.map(([w, r, bad]) => `${w}: ${r.status} ${r.code}, stripeKeyOk ${r.keyOk}, asked Stripe ${r.asked}${bad ? " WRONG" : ""}`).join("; ")} (each must pause, never asking Stripe, the key never shown)`);
}
{ // K2 a key with a tab and a line break (\r\n) around it: used without them
  const r = load({ STRIPE_SECRET_KEY: "\t sk_test_51" + SECRET + "\r\n" }, true);
  const sent = (r.calls || []).filter(c => c.host === "api.stripe.com");
  vuln(!!r.error || r.mode !== "test" || !r.status || r.status.stripeKeyOk !== true || !sent.length || sent.some(c => c.auth !== "Bearer sk_test_51" + SECRET),
    `K2 STRIPE_SECRET_KEY with a tab and a line break around it -> mode ${r.mode}, stripeKeyOk ${r.status && r.status.stripeKeyOk}; requests to Stripe ${sent.length}, each sent with the key alone: ${sent.length > 0 && sent.every(c => c.auth === "Bearer sk_test_51" + SECRET)}${r.error ? "; STOPPED " + r.error.slice(0, 200) : ""}`);
}

// ---------- S: a webhook signing secret in capitals ----------
{
  const CAPS = ["WHSEC_" + SECRET, "Whsec_" + SECRET, "wHSEC_" + SECRET];
  const first = CAPS.map(v => { const r = load({ STRIPE_WEBHOOK_SECRET: v }); return [v.slice(0, 6) + "…", r.hookOk, (r.notes || []).filter(n => n.startsWith("STRIPE_WEBHOOK_SECRET ")).length, shown(r)]; });
  vuln(first.some(([, ok, n, s]) => ok !== false || n !== 1 || s), `S1 STRIPE_WEBHOOK_SECRET in capitals -> ${first.map(([v, ok, n, s]) => `${v}: automatic payouts by date ${ok ? "go on" : "wait"}, notes ${n}, secret shown ${s}`).join("; ")} (must wait, with one note naming the setting, never the secret)`);
  const second = CAPS.map(v => { const r = load({ STRIPE_CONNECT_WEBHOOK_SECRET: v }); return [v.slice(0, 6) + "…", r.hookOk, (r.notes || []).filter(n => n.startsWith("STRIPE_CONNECT_WEBHOOK_SECRET ")).length, shown(r)]; });
  vuln(second.some(([, ok, n, s]) => ok !== true || n !== 1 || s), `S2 STRIPE_CONNECT_WEBHOOK_SECRET in capitals (the first one right) -> ${second.map(([v, ok, n, s]) => `${v}: payouts by date ${ok ? "go on" : "wait"}, notes ${n}, secret shown ${s}`).join("; ")} (must have one note of its own; payouts by date go on)`);
  const right = load({ STRIPE_WEBHOOK_SECRET: "whsec_" + SECRET });
  vuln(right.hookOk !== true || (right.notes || []).some(n => /WEBHOOK_SECRET/.test(n)), `S3 a secret written as Stripe shows it (whsec_…) -> payouts by date ${right.hookOk ? "go on" : "wait"}, notes ${(right.notes || []).filter(n => /WEBHOOK_SECRET/.test(n)).length} (normal: go on, no note)`);
}

// ---------- O: the page's own address, and an empty spot in the list ----------
{ // O1 SITE_URL alone (no ALLOWED_ORIGINS naming it): the page opened at that address may read the answers, nobody else may
  const OWN = ["https://cuvori.io", "https://www.cuvori.io"];
  const CASES = [["SITE_URL not set: Netlify's own address (URL) used", { SITE_URL: null }, "https://cuvori.netlify.app"],
    ["SITE_URL not set, ALLOWED_ORIGINS adding another website", { SITE_URL: null, ALLOWED_ORIGINS: "https://partner.example" }, "https://cuvori.netlify.app"],
    ["SITE_URL a test address on a computer", { SITE_URL: "http://localhost:8888" }, "http://localhost:8888"],
    ["SITE_URL a test address written the short way", { SITE_URL: "localhost:8888" }, "http://localhost:8888"],
    ["SITE_URL www.cuvori.io", { SITE_URL: "https://www.cuvori.io" }, "https://www.cuvori.io"]];
  const got = CASES.map(([what, set, page]) => { const r = load({ ...set, T_ORIGIN: page });
    return [what, page, r, !!r.error || r.site !== page || r.allow !== page || r.preAllow !== page || r.strangerAllow !== null || !OWN.every(o => (r.origins || []).includes(o))]; });
  vuln(got.some(x => x[3]), `O1 SITE_URL alone, the page opened at that address -> ${got.map(([what, page, r, bad]) => `${what}: used ${r.site}, may read ${r.allow || "no"}, "may I?" ${r.preAllow || "no"}, a stranger ${r.strangerAllow || "no"}${bad ? " WRONG" : ""}`).join("; ")} (the page's own address must read the answers; a stranger never)`);
}
{ // O2 an empty spot between two commas in ALLOWED_ORIGINS: no entry, no note; a real wrong entry still gets its note
  const BOTH = ["https://cuvori.io", "https://www.cuvori.io", "https://a.example", "https://b.example"];
  const note = (r) => (r.notes || []).filter(n => n.startsWith("ALLOWED_ORIGINS has")).length;
  const got = ["https://a.example, ,https://b.example", "https://a.example,\t,https://b.example", "https://a.example,  , ,https://b.example"].map(v => { const r = load({ ALLOWED_ORIGINS: v, T_ORIGIN: "https://b.example" });
    return [v, r, !!r.error || JSON.stringify(r.origins) !== JSON.stringify(BOTH) || r.allow !== "https://b.example" || note(r) !== 0]; });
  const wrong = load({ ALLOWED_ORIGINS: "https://a.example, x ,https://b.example" });
  const wrongNoted = (wrong.notes || []).some(n => n.startsWith("ALLOWED_ORIGINS has 1 entry that is not one web address"));
  vuln(got.some(x => x[2]) || !wrongNoted, `O2 an empty spot between two commas in ALLOWED_ORIGINS -> ${got.map(([v, r, bad]) => `${JSON.stringify(v)}: allowed ${JSON.stringify(r.origins)}, notes ${note(r)}${bad ? " WRONG" : ""}`).join("; ")}; "x" as an entry: note ${wrongNoted ? "yes" : "NO"} (empty spots: both websites allowed, no note; "x": its note)`);
}

// ---------- the test files: which files are tests, and their text (the test kit's files too) ----------
const walk = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(mjs|js|sh|sql)$/.test(e.name) ? [path.join(dir, e.name)] : []);
const runAll = fs.readFileSync(path.join(root, "tests/run-all.sh"), "utf8");
const ranByRunAll = [...runAll.matchAll(/(?:^|[\s;(])(?:page|node|bash)\s+([\w./-]+\.(?:m?js|sh))\b/g)].map(m => path.normalize(m[1]));
const testFiles = [...new Set([...walk("tests"), ...ranByRunAll, "mock-supabase.js"])].filter(f => fs.existsSync(path.join(root, f))).sort();
const texts = testFiles.map(f => [f, fs.readFileSync(path.join(root, f), "utf8")]);
const kit = spawnSync("tar", ["-tzf", path.join(root, "tests/test-kit.tar.gz")], { encoding: "utf8" });
for (const f of (kit.stdout || "").split("\n").filter(f => /\.(mjs|js|sh|sql)$/.test(f))) {
  const t = spawnSync("tar", ["-xzOf", path.join(root, "tests/test-kit.tar.gz"), f], { encoding: "utf8", maxBuffer: 1 << 26 });
  texts.push(["test kit: " + f, t.stdout || ""]);
}

// ---------- T: a deadline or due date written into a test ----------
{
  const DATE = /\b(deadline|new_deadline|due|due_date|dueDate)\b[^\n]{0,12}?\b(20\d\d)-(\d\d)-(\d\d)\b/gi;
  let seen = 0; const runsOut = [];
  for (const [f, t] of texts) t.split("\n").forEach((l, i) => { for (const m of l.matchAll(DATE)) { seen++; const y = +m[2]; if (y >= 2025 && y < 2090) runsOut.push(`${f}:${i + 1} ${m[0].slice(-10)}`); } });
  vuln(seen < 5 || runsOut.length, `T1 deadlines and due dates written into the ${texts.length} test files (the test kit's included) -> ${seen} found; ones that will run out (2025 to 2089): ${runsOut.length ? runsOut.join(", ") : "none"} (each must be before 2025, to test a refusal, or 2090 and later)`);
  const accept = fs.readFileSync(path.join(root, "tests/attack-accept.mjs"), "utf8");
  const dl = (accept.match(/"deadline":"(\d{4}-\d\d-\d\d)"/) || accept.match(/\bDEADLINE = "(\d{4}-\d\d-\d\d)"/) || [])[1];
  vuln(!dl || dl < new Date().toISOString().slice(0, 10), `T2 the deadline of tests/attack-accept.mjs's Order -> ${dl || "none found"} (must not be in the past, or the database refuses the Order and none of its 16 checks run)`);
}

// ---------- L: history labels dated ahead of the calendar ----------
{
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const LABEL = new RegExp(`\\b(?:[Cc]hecks? of|choice of|reviewed on)\\s+(\\d{1,2})(?:(?: and| to|–|-)\\s*(\\d{1,2}))?\\s+(${MONTHS.join("|")})(?:\\s+(\\d{4}))?`, "g");
  const today = new Date().toISOString().slice(0, 10);
  const files = [];
  const walkAll = (dir) => { for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) { if (e.name === ".git" || e.name === "node_modules") continue; const p = path.join(dir, e.name);
    if (e.isDirectory()) walkAll(p); else if (/\.(mjs|js|sh|sql|md|html|toml|json|txt)$/.test(e.name)) files.push(p); } };
  walkAll(".");
  let n = 0; const ahead = [];
  for (const f of files) fs.readFileSync(path.join(root, f), "utf8").split("\n").forEach((l, i) => { for (const m of l.matchAll(LABEL)) { n++;
    const day = Math.max(+m[1], +(m[2] || 0)), month = MONTHS.indexOf(m[3]) + 1, year = +(m[4] || 2026);
    const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`; if (iso > today) ahead.push(`${f}:${i + 1} "${m[0]}"`); } });
  vuln(n < 20 || ahead.length, `L1 "check of …" labels in the ${files.length} files of the repository -> ${n} found; dated after today (${today}): ${ahead.length}${ahead.length ? " " + ahead.slice(0, 8).join(", ") + (ahead.length > 8 ? ", …" : "") : ""} (a label names the day the check was done)`);
}

console.log(out.join("\n"));
const badN = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${badN} vulnerable, ${out.filter(l => l.startsWith("safe")).length} safe`);
process.exitCode = badN ? 1 : 0;
