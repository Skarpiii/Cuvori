// A web address written the way people write it in Netlify never stops the payment functions.
// SITE_URL (where Stripe sends the client back after paying), ALLOWED_ORIGINS (which websites may call the functions) and
// SUPABASE_URL were only accepted as complete addresses ("https://cuvori.io"). Anything else — "cuvori.io" without
// https://, "www.cuvori.io/", "https//cuvori.io", a path at the end, "*" — made netlify/lib/cuvori.mjs throw as it loaded,
// so every payment function, the Stripe webhook and the hourly job stopped at once until the setting was corrected, and
// only the Netlify log said why.
// Now those addresses are read the way people write them, and one that is not a web address at all is left out
// (ALLOWED_ORIGINS) or replaced by Cuvori's own address; the admin page says which setting to correct. What was typed is
// never written to the log or shown anywhere (a key pasted into the wrong field must not travel further), and "*" never
// lets every website in.
// A line break or a tab inside an address (a paste that wrapped, two lines in one field) is never glued together into a
// made-up address that Stripe would send clients to: it counts as not an address. And when SITE_URL is not set at all,
// the admin page says so, since Stripe then sends clients back to Netlify's own address, which may show an older page.
// ALLOWED_ORIGINS is split only at commas and semicolons, and the page's own addresses (SITE_URL, cuvori.io,
// www.cuvori.io) are always allowed, so no setting can lock the page out of its payment functions. SUPABASE_URL takes only a
// Supabase project address: since the check of 21 November 2026 only Cuvori's own (or a local one for testing), as anything else would
// receive the secret database key.
// The notes name the setting, never the address read from it (stripe-status can be asked by anyone; since 1 November only
// a signed-in admin is given the notes).
// A1 the usual ways of writing an address, A2 not an address at all, A3 a key pasted into the wrong field, A4 ALLOWED_ORIGINS
// written loosely, A5 "*" and nonsense in ALLOWED_ORIGINS, A6 SUPABASE_URL, A7 what stays as it was (normal), A8 a line
// break or tab inside an address (A8b a space or the "delete" character after its name, check of 29 November 2026), A9 SITE_URL not set, A10 ALLOWED_ORIGINS can't lock the page out, A11 notes name the
// setting only, A12 an "@" inside an address (the part before it is a user name to a web address, so "cuvori.io@evil.com"
// means evil.com): never read as an address. A13 a character that is not a plain letter, digit or sign (an invisible one
// pasted along, a look-alike letter from another alphabet, a full-width dot): the address reader would quietly turn it into
// another website (cuvori.io + an invisible space + evil.com is cuvori.ioevil.com; a Cyrillic "о" in cuvori.io is a domain
// anyone can register), so it counts as not an address. A14 SITE_URL that leads somewhere other than cuvori.io (a typo, a
// password-like value, another website, cuvori.io with another port): since the check of 20 November 2026 it is not used, Cuvori's
// own address is, and the admin page says so without repeating it (it was used: a typo such as cuvori.co sent a client who had
// just paid to whoever owns that address, and a password with a dot in it went to Stripe and into every client's address bar). A15 the notes go only to a signed-in admin; A15b not
// to someone signed in who is not an admin, nor to an admin who is banned (check of 20 November 2026).
// Check of 15 November 2026: A16 a webhook signing secret that can't be one (quotes around it, a line break, space or invisible
// character inside, another key pasted in its place): every notice from Stripe would be refused and nothing would say why;
// now the admin page names the setting, never the secret. A17 SITE_URL a test address on a computer (localhost), where Stripe
// would send clients after paying to a page that only opens there: used, for testing, and the admin page says so, never which
// address (cuvori.io with a port number was used too; since the check of 20 November 2026 it is A14). A19 (check of 20 November 2026) the
// addresses Stripe sends people back to come from SITE_URL only.
// Check of 21 November 2026: A20 a %-code in the address itself (cuv%D0%BEri.io, a Russian "о" written as %-codes): the address
// reader decodes it, so it became the look-alike website the rule against such letters keeps out; now it is not an address.
// A21 SUPABASE_URL only Cuvori's own project address (or a test address on a computer): any ….supabase.co address was taken,
// so a typo in the project code, or another project's address, would have received the secret database key.
// Check of 21 November 2026: A22 SUPABASE_URL a test address on a computer: used, for testing, but on Netlify every payment function
// then fails to reach the database, and nothing said why; now the admin page says so (as for SITE_URL), never which address.
// Check of 22 November 2026: A23 the address reader's first steps (an "@", slashes before the address, https written without its
// colon, another kind of address, HTTP in capitals), checked where falling back to Cuvori's own address can't hide a mistake:
// with three of those steps broken, every other check here still passed, as A1's answers are the fallback's too.
// Check of 22 November 2026: A24 a very long setting (a pasted file, a long run of slashes): the step that works out whether an
// address was "corrected" took time growing with the square of a run of slashes (120,000 slashes: 5 s before the payment
// functions could answer; a million: over 5 minutes). Now an address setting longer than 2,000 characters is not an address,
// and that step takes one pass. Check of 22 November 2026: Netlify's documentation allows a setting at most 5,000 characters
// (its 4 KB limit on all of them together is only for functions in Lambda compatibility mode), where that step took about
// 0.02 s, so it never slowed a start by seconds. A24c the code and SETUP.md say so: they said Netlify keeps settings of any size.
// Check of 23 November 2026: A25 the rule for a host name (HOST_OK) at each of its limits, through ALLOWED_ORIGINS, where it alone
// decides whether an entry becomes an allowed website. It could be broken in any one of 10 ways (no 253 limit, parts of 64,
// any sign in a part, no rule for the ending, a one-letter ending, digits in the ending, a name of one part, "_", "-" at the
// edge of a part, an empty part) and every check here still passed; only switching it off was noticed.
// Check of 28 November 2026: A26 SUPABASE_URL an address the host-name rule refuses (one ending in a dot, an IP address, a
// name with "_", an ending of one letter) but production's older code (13 October) reads, and would use if deployed again,
// sending it the secret database key: the note said only "not a web address", without the warning another project's
// address gets (tests/attack-check-nov26.mjs, E2). Now it warns, but not for Cuvori's own address with a dot at the end.
// A26b 1,632 ways of writing SUPABASE_URL, each loaded on its own: that warning stopped every payment function at startup
// for 108 of them, an address whose name is only a dot ("https://./", also written %2e or as a full-width dot), which had
// only given a note before. Every one must start, use Cuvori's own address (or a test one on a computer), and warn exactly
// when production would use another address with a name, never one with an empty part ("https://..", which reaches nothing:
// check of 3 December 2026, tests/attack-check-dec3.mjs, D1).
// Check of 15 November 2026: A18 an address setting written in a way production's older code (13 October) can't read — semicolons
// between the addresses in ALLOWED_ORIGINS, two slashes at the end, a list with no address in it — stopped every payment
// function there at its next deploy while this code said nothing; now the admin page says so, naming only the setting.
// Check of 30 November 2026: A18 also with a password and no user name, and with "#…" after the address.
// Run: node tests/attack-settings.mjs
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = process.env.TARGET ? path.resolve(process.env.TARGET) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");   // the copy under test (TARGET), else this one
const out = [];
const vuln = (cond, m) => out.push((cond ? "VULNERABLE " : "safe       ") + m);
// Loads the payment functions with these settings in a fresh process, asks stripe-status (as the page on cuvori.io does:
// for anyone, and for a signed-in admin, who alone is given the settings notes since 1 November) and sends the webhook an
// unsigned event, and returns what they answered plus everything they wrote to the log. body: the admin's answer;
// publicBody: the answer anyone gets. The admin's sign-in is checked by a small stand-in for Supabase in the child.
const CHILD = `
  const root = process.env.T_ROOT, out = {};
  try {
    // who each sign-in is: an admin, a client (not an admin), an admin who is banned (check of 20 November 2026)
    const ADMIN = "00000000-0000-4000-8000-0000000000ad", WHO = { admin_token: { is_admin: true, banned: false }, client_token: { is_admin: false, banned: false }, banned_admin_token: { is_admin: true, banned: true } };
    let token = null;
    globalThis.fetch = async (u, init = {}) => { const p = new URL(String(u)).pathname, ok = (d) => new Response(JSON.stringify(d), { status: 200, headers: { "content-type": "application/json" } });
      if (p === "/auth/v1/user") { token = String(new Headers(init.headers || {}).get("authorization") || "").replace(/^Bearer +/i, "")   /* (a plain space: this code is text inside a template, where a backslash is dropped) */; return WHO[token] ? ok({ id: ADMIN }) : new Response(JSON.stringify({ error_code: "bad_jwt" }), { status: 401, headers: { "content-type": "application/json" } }); }
      if (p === "/rest/v1/profiles") return ok([{ id: ADMIN, email: "a@t.com", first_name: "a", role: "client", ...WHO[token] }]);
      throw new TypeError("fetch failed"); };
    const lib = await import(root + "/netlify/lib/cuvori.mjs");
    Object.assign(out, { site: lib.SITE_URL, origins: lib.ALLOWED_ORIGINS, supabase: lib.SUPABASE_URL, notes: lib.SETTINGS_NOTES ?? null });
    const st = (await import(root + "/netlify/functions/stripe-status.mjs")).default;
    const r = await st(new Request("https://main--cuvori.netlify.app/.netlify/functions/stripe-status", { headers: { origin: "https://cuvori.io" } }));
    Object.assign(out, { status: r.status, cors: r.headers.get("access-control-allow-origin"), publicBody: await r.text() });
    const as = async (t) => (await st(new Request("https://main--cuvori.netlify.app/.netlify/functions/stripe-status", { headers: { origin: "https://cuvori.io", authorization: "Bearer " + t } }))).text();
    out.body = await as("admin_token"); out.clientBody = await as("client_token"); out.bannedBody = await as("banned_admin_token");
    // the same call from a stranger's website: no allow-origin, so the browser never lets that site read the answer
    out.corsStranger = (await st(new Request("https://main--cuvori.netlify.app/.netlify/functions/stripe-status", { headers: { origin: "https://evil.example" } }))).headers.get("access-control-allow-origin");
    const wh = (await import(root + "/netlify/functions/stripe-webhook.mjs")).default;
    out.webhook = (await wh(new Request("https://main--cuvori.netlify.app/.netlify/functions/stripe-webhook", { method: "POST", body: "{}" }))).status;
  } catch (e) { out.error = String(e && e.message); }
  console.log("RESULT " + JSON.stringify(out));`;
const load = (settings) => {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, T_ROOT: root, STRIPE_SECRET_KEY: "sk_test_abc123", SUPABASE_SERVICE_ROLE_KEY: "eyJ.a.b", STRIPE_WEBHOOK_SECRET: "whsec_x", URL: "https://cuvori.netlify.app", ...settings };
  for (const k of Object.keys(env)) if (env[k] === null) delete env[k];
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", CHILD], { env, encoding: "utf8", timeout: 30000 });
  const all = (r.stdout || "").split("\n").filter(l => !l.startsWith("RESULT ")).join("\n") + (r.stderr || "");   // what the functions wrote, not this test's own report
  const line = (r.stdout || "").split("\n").find(l => l.startsWith("RESULT ")) || "RESULT {}";
  return { ...JSON.parse(line.slice(7)), log: all };
};
const works = (r) => !r.error && r.status === 200 && r.webhook === 400 && r.cors === "https://cuvori.io";
const said = (r) => r.error ? `stops: "${r.error}"` : `loads; SITE_URL ${r.site}, allowed ${JSON.stringify(r.origins)}, status ${r.status}, webhook ${r.webhook}`;
const noted = (r, name) => Array.isArray(r.notes) && r.notes.some(n => n.includes(name)) && (r.body || "").includes(name);

{ // A1 the ways people write cuvori.io
  for (const v of ["cuvori.io", "www.cuvori.io/", "https//cuvori.io", "https:/cuvori.io", "http://cuvori.io", "https://cuvori.io/orders?x=1#top", "  CUVORI.IO  ", "http://cuvori.io:80"]) {
    const r = load({ SITE_URL: v });
    const want = v.includes("www") ? "https://www.cuvori.io" : "https://cuvori.io";
    vuln(!works(r) || r.site !== want, `A1 SITE_URL written as ${JSON.stringify(v)} -> ${said(r)} (must load and read it as ${want})`);
  }
}
{ // A2 not a web address at all: replaced by Cuvori's own address, the admin page is told, nothing typed is repeated
  for (const v of ["cuvori io", "cuvori", "ftp://cuvori.io", "https://", "-"]) {
    const r = load({ SITE_URL: v });
    vuln(!works(r) || r.site !== "https://cuvori.io" || !noted(r, "SITE_URL"),
      `A2 SITE_URL written as ${JSON.stringify(v)} -> ${said(r)}; admin note: ${r.notes ? JSON.stringify(r.notes).slice(0, 140) : "none"} (must load, use https://cuvori.io, and say SITE_URL needs correcting)`);
  }
}
{ // A3 a key pasted into an address field: never repeated in the log or the status answer
  for (const [name, v] of [["SITE_URL", "sk_live_51SECRETdoNotShow0000"], ["SITE_URL", "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRueHVqd2xmYXRjdnh6ZXZsbGZyIiwicm9sZSI6InNlcnZpY2Vfcm9sZSJ9.SECRETdoNotShow"],
                           ["ALLOWED_ORIGINS", "https://cuvori.io,whsec_SECRETdoNotShow"], ["SUPABASE_URL", "sb_secret_SECRETdoNotShow"],
                           ["SITE_URL", "MySECRETdoNotShow0.Secret"], ["ALLOWED_ORIGINS", "https://cuvori.io,MySECRETdoNotShow0.Secret"], ["SUPABASE_URL", "MySECRETdoNotShow0.supabase.co"]]) {
    const r = load({ SITE_URL: "https://cuvori.io", [name]: v });
    const leaked = /SECRETdoNotShow|secretdonotshow/i.test(r.log + (r.body || "") + (r.publicBody || "") + JSON.stringify(r.notes || ""));
    vuln(!works(r) || leaked || !noted(r, name), `A3 a key pasted into ${name} -> ${said(r)}; repeated anywhere: ${leaked ? "YES" : "no"}; admin note names ${name}: ${noted(r, name) ? "yes" : "no"} (must load, never repeat the key, name the setting)`);
  }
}
{ // A4 ALLOWED_ORIGINS written loosely: every entry read as an address
  const r = load({ SITE_URL: "https://cuvori.io", ALLOWED_ORIGINS: "cuvori.io, www.cuvori.io/ ;https://main--cuvori.netlify.app" });
  vuln(!works(r) || JSON.stringify(r.origins) !== JSON.stringify(["https://cuvori.io", "https://www.cuvori.io", "https://main--cuvori.netlify.app"]),
    `A4 ALLOWED_ORIGINS "cuvori.io, www.cuvori.io/ ;https://main--cuvori.netlify.app" -> ${said(r)} (must load with the three addresses)`);
  const lines = load({ SITE_URL: "https://cuvori.io", ALLOWED_ORIGINS: "https://cuvori.io\nhttps://main--cuvori.netlify.app" });
  vuln(!works(lines) || JSON.stringify(lines.origins) !== JSON.stringify(["https://cuvori.io", "https://www.cuvori.io"]) || !noted(lines, "ALLOWED_ORIGINS"),
    `A4b ALLOWED_ORIGINS on two lines (no comma) -> ${said(lines)} (must be one entry with a line break inside, left out with a note; the page's own addresses stay allowed)`);
}
{ // A5 "*" never lets every website in; nonsense is left out; nothing usable at all -> the default list
  const star = load({ SITE_URL: "https://cuvori.io", ALLOWED_ORIGINS: "*" });
  const mixed = load({ SITE_URL: "https://cuvori.io", ALLOWED_ORIGINS: "https://cuvori.io, not a website" });
  vuln(!works(star) || star.origins?.includes("*") || JSON.stringify(star.origins) !== JSON.stringify(["https://cuvori.io", "https://www.cuvori.io"]) || !noted(star, "ALLOWED_ORIGINS"),
    `A5a ALLOWED_ORIGINS "*" -> ${said(star)} (must load with Cuvori's own list, never every website, and say so)`);
  vuln(!works(mixed) || JSON.stringify(mixed.origins) !== JSON.stringify(["https://cuvori.io", "https://www.cuvori.io"]) || !noted(mixed, "ALLOWED_ORIGINS"),
    `A5b ALLOWED_ORIGINS "https://cuvori.io, not a website" -> ${said(mixed)} (must keep the page's own addresses, leave the rest out, and say so)`);
}
{ // A6 SUPABASE_URL
  const a = load({ SITE_URL: "https://cuvori.io", SUPABASE_URL: "tnxujwlfatcvxzevllfr.supabase.co" });
  const b = load({ SITE_URL: "https://cuvori.io", SUPABASE_URL: "https://tnxujwlfatcvxzevllfr.supabase.co/rest/v1/" });
  const c = load({ SITE_URL: "https://cuvori.io", SUPABASE_URL: "my supabase" });
  const P = "https://tnxujwlfatcvxzevllfr.supabase.co";
  vuln(!works(a) || a.supabase !== P || !works(b) || b.supabase !== P || !works(c) || c.supabase !== P || !noted(c, "SUPABASE_URL"),
    `A6 SUPABASE_URL without https:// -> ${a.error || a.supabase}; with /rest/v1/ -> ${b.error || b.supabase}; "my supabase" -> ${c.error || c.supabase} (must load with the project address each time; the last one noted)`);
  // the Supabase dashboard's own address pasted in, or any other website: never given the secret database key
  const d = load({ SITE_URL: "https://cuvori.io", SUPABASE_URL: "https://supabase.com/dashboard/project/tnxujwlfatcvxzevllfr/settings/api" });
  const e = load({ SITE_URL: "https://cuvori.io", SUPABASE_URL: "https://evil.example" });
  const f = load({ SITE_URL: "https://cuvori.io", SUPABASE_URL: "http://localhost:54321" });
  vuln(d.supabase !== P || !noted(d, "SUPABASE_URL") || e.supabase !== P || !noted(e, "SUPABASE_URL") || f.supabase !== "http://localhost:54321",
    `A6b SUPABASE_URL the dashboard's address -> ${d.error || d.supabase}; another website -> ${e.error || e.supabase}; local testing -> ${f.error || f.supabase} (must use the project address for the first two, with a note; local stays)`);
}
{ // A7 what stays as it was: correct settings give no note; local testing keeps http; a missing SITE_URL still uses Netlify's own address
  const ok = load({ SITE_URL: "https://cuvori.io" });
  const local = load({ SITE_URL: "localhost:8888", ALLOWED_ORIGINS: "http://localhost:8888,https://cuvori.io" });
  const none = load({ SITE_URL: null });
  vuln(!works(ok) || !Array.isArray(ok.notes) || ok.notes.length !== 0 || JSON.stringify(ok.origins) !== JSON.stringify(["https://cuvori.io", "https://www.cuvori.io"]) || !/"settingsNotes":\[\]/.test(ok.body || ""),
    `A7a correct settings -> ${said(ok)}; notes ${JSON.stringify(ok.notes)} (normal: no note)`);
  vuln(local.error || local.site !== "http://localhost:8888" || !local.origins?.includes("http://localhost:8888"), `A7b local testing, SITE_URL "localhost:8888" -> ${local.error || local.site} (normal: http://localhost:8888)`);
  vuln(none.error || none.site !== "https://cuvori.netlify.app", `A7c SITE_URL not set -> ${none.error || none.site} (normal: Netlify's own address, as before; A9 checks the note)`);
  const evil = load({ SITE_URL: "https://cuvori.io", ALLOWED_ORIGINS: "https://main--cuvori.netlify.app" });
  vuln(!works(evil) || evil.corsStranger !== null, `A7d the page on cuvori.io may call the functions (allow-origin ${evil.cors}); a stranger's website may not (allow-origin ${evil.corsStranger}) (normal: cuvori.io yes, the stranger null)`);
}
{ // A8 a line break or a tab inside an address is never glued into a made-up one
  for (const [name, v] of [["SITE_URL", "cuvori.io\nwww.cuvori.io"], ["SITE_URL", "cuvori\t.io"], ["SITE_URL", "https://cuvo\r\nri.io"], ["SUPABASE_URL", "tnxujwlfatcvxzevllfr.supa\nbase.co"]]) {
    const r = load({ SITE_URL: "https://cuvori.io", [name]: v });
    const used = name === "SITE_URL" ? r.site : r.supabase, want = name === "SITE_URL" ? "https://cuvori.io" : "https://tnxujwlfatcvxzevllfr.supabase.co";
    vuln(!works(r) || used !== want || !noted(r, name) || !r.notes.some(n => n.includes("is not a web address")),
      `A8 ${name} with a line break or tab inside (${JSON.stringify(v)}) -> ${r.error || used}; note: ${r.notes ? JSON.stringify(r.notes).slice(0, 110) : "none"} (must use ${want} and say ${name} is not a web address, never a glued-together address)`);
  }
}
{ // A8b (check of 29 November 2026) a space or the "delete" character after an address's name: not one address either. The
  // address reader would keep the name and drop the rest, so two addresses pasted with a space between them quietly became
  // the first; the rule against anything but plain letters, digits and signs refuses them, and with that rule weakened to let
  // a space or "delete" through no check here noticed.
  const OWN = ["https://cuvori.io", "https://www.cuvori.io"];
  for (const [name, v, what] of [["SITE_URL", "https://www.cuvori.io/ x", "a space after the name"], ["SITE_URL", "https://www.cuvori.io/\x7f", "the delete character after the name"],
    ["ALLOWED_ORIGINS", "https://main--cuvori.netlify.app/ https://evil.example", "two addresses with a space between them"], ["ALLOWED_ORIGINS", "https://main--cuvori.netlify.app/\x7fhttps://evil.example", "two addresses with the delete character between them"]]) {
    const r = load({ SITE_URL: "https://cuvori.io", [name]: v });
    const ok = name === "SITE_URL" ? r.site === "https://cuvori.io" && (r.notes || []).some(n => n.startsWith("SITE_URL is not a web address"))
      : JSON.stringify(r.origins) === JSON.stringify(OWN) && (r.notes || []).some(n => n.startsWith("ALLOWED_ORIGINS has 1 entry that is not one web address"));
    vuln(!works(r) || !ok, `A8b ${name}: ${what} -> ${name === "SITE_URL" ? "SITE_URL " + r.site : "allowed " + JSON.stringify(r.origins)}; note: ${r.notes ? JSON.stringify(r.notes.filter(n => n.startsWith(name)).map(n => n.slice(0, 60))) : "none"} (must be ${name === "SITE_URL" ? "Cuvori's own address, https://cuvori.io, with the note that it is not a web address" : "only Cuvori's own two, with the note that 1 entry is not one web address"})`);
  }
}
{ // A9 SITE_URL not set: Netlify's own address is used as before, and the admin page says so
  const r = load({ SITE_URL: null });
  vuln(!works(r) || r.site !== "https://cuvori.netlify.app" || !noted(r, "SITE_URL") || !r.notes.some(n => n.includes("not set") && n.includes("https://cuvori.netlify.app")),
    `A9 SITE_URL not set -> ${said(r)}; note: ${r.notes ? JSON.stringify(r.notes).slice(0, 140) : "none"} (must say SITE_URL is not set and where Stripe sends clients back)`);
}
{ // A10 ALLOWED_ORIGINS can never lock the page out of its payment functions, nor let a fragment of a wrapped paste in
  const wrapped = load({ SITE_URL: "https://cuvori.io", ALLOWED_ORIGINS: "https://cuvo\nri.io" });
  vuln(!works(wrapped) || wrapped.origins?.includes("https://ri.io") || !noted(wrapped, "ALLOWED_ORIGINS"),
    `A10a ALLOWED_ORIGINS "https://cuvo⏎ri.io" (a wrapped paste) -> ${said(wrapped)} (must not allow ri.io; cuvori.io must still work; a note)`);
  const spaced = load({ SITE_URL: "https://cuvori.io", ALLOWED_ORIGINS: "https://cuvo ri.io" });
  vuln(!works(spaced) || spaced.origins?.includes("https://ri.io"), `A10b ALLOWED_ORIGINS "https://cuvo ri.io" -> ${said(spaced)} (must not allow ri.io; cuvori.io must still work)`);
  const other = load({ SITE_URL: "https://cuvori.io", ALLOWED_ORIGINS: "https://main--cuvori.netlify.app" });
  vuln(!works(other) || JSON.stringify(other.origins) !== JSON.stringify(["https://cuvori.io", "https://www.cuvori.io", "https://main--cuvori.netlify.app"]) || other.notes.length,
    `A10c ALLOWED_ORIGINS with only another address -> ${said(other)}; notes ${JSON.stringify(other.notes)} (normal: that address is added, cuvori.io stays allowed, no note)`);
}
{ // A11 the notes (shown by the public stripe-status) name the setting, never the address read from it
  const r = load({ SITE_URL: "www.cuvori.io/", ALLOWED_ORIGINS: "main--cuvori.netlify.app", SUPABASE_URL: "tnxujwlfatcvxzevllfr.supabase.co" });
  const shown = JSON.stringify(r.notes || []) + (r.body || "");
  vuln(!works(r) || r.site !== "https://www.cuvori.io" || !noted(r, "SITE_URL") || !noted(r, "ALLOWED_ORIGINS") || !noted(r, "SUPABASE_URL") || /www\.cuvori\.io|main--cuvori|tnxujwlfatcvxzevllfr/.test(shown),
    `A11 three settings written the short way -> ${said(r)}; notes: ${r.notes ? JSON.stringify(r.notes).slice(0, 200) : "none"} (must name the three settings, and none of the addresses read from them)`);
}
{ // A12 an "@" inside an address: "cuvori.io@evil.com" is the website evil.com, so it is never used
  for (const [name, v] of [["SITE_URL", "cuvori.io@evil.com"], ["SITE_URL", "https://cuvori.io@evil.com"], ["ALLOWED_ORIGINS", "cuvori.io@evil.com"], ["SUPABASE_URL", "x@other-project.supabase.co"]]) {
    const r = load({ SITE_URL: "https://cuvori.io", [name]: v });
    const bad = name === "SITE_URL" ? r.site !== "https://cuvori.io" : name === "ALLOWED_ORIGINS" ? (r.origins || []).some(o => /evil/.test(o)) : r.supabase !== "https://tnxujwlfatcvxzevllfr.supabase.co";
    vuln(!works(r) || bad || !noted(r, name), `A12 ${name} = ${JSON.stringify(v)} -> ${said(r)}${name === "SUPABASE_URL" ? ", database " + r.supabase : ""} (must never use the address after the "@"; a note names ${name})`);
  }
}
{ // A13 a character that is not a plain letter, digit or sign: never turned into another website
  const cases = [["SITE_URL", "cuvori.io\u200bevil.com"], ["SITE_URL", "https://cuvori.io\u200bevil.com"], ["SITE_URL", "cuvori.io\u3002evil.com"], ["SITE_URL", "cuvori.io\uff0eevil.com"],
                 ["SITE_URL", "cuv\u043eri.io"], ["SITE_URL", "https://cuv\u043eri.io"], ["SITE_URL", "cuvori.io\u00ad"],
                 ["SUPABASE_URL", "other\u200bproject.supabase.co"], ["ALLOWED_ORIGINS", "https://cuvori.io\u200bevil.com"], ["ALLOWED_ORIGINS", "main--cuv\u043eri.netlify.app"]];
  for (const [name, v] of cases) {
    const r = load({ SITE_URL: "https://cuvori.io", [name]: v });
    const bad = name === "SITE_URL" ? r.site !== "https://cuvori.io" : name === "SUPABASE_URL" ? r.supabase !== "https://tnxujwlfatcvxzevllfr.supabase.co"
      : JSON.stringify(r.origins) !== JSON.stringify(["https://cuvori.io", "https://www.cuvori.io"]);
    const why = name === "ALLOWED_ORIGINS" ? "not one web address" : "is not a web address";
    vuln(!works(r) || bad || !noted(r, name) || !r.notes.some(n => n.includes(why)),
      `A13 ${name} = ${JSON.stringify(v)} -> ${said(r)}${name === "SUPABASE_URL" ? ", database " + r.supabase : ""}; note: ${r.notes ? JSON.stringify(r.notes).slice(0, 110) : "none"} (must count as not a web address: ${name === "ALLOWED_ORIGINS" ? "left out" : "Cuvori's own address used"}, with a note)`);
  }
}
{ // A14 SITE_URL leads to a website other than cuvori.io, or to cuvori.io with another port: not used (check of 20 November 2026),
  // Cuvori's own address is, and the admin page says so without repeating what was typed
  const OTHER = /is not Cuvori's own address/, INSTEAD = /uses https:\/\/cuvori\.io instead/;
  for (const v of ["cuvori.co", "cuvory.io", "MySECRETdoNotShow0.Secret", "Summer.Garden", "https://egidijus.github.io/cuvori/", "https://xn--cuvri-lye.io", "https:\\\\evil.example",
                   "cuvori.io:80", "https://cuvori.io:8443", "https://www.cuvori.io:8443"]) {
    const r = load({ SITE_URL: v });
    const shown = JSON.stringify(r.notes || []) + (r.body || "") + r.log;
    const repeated = /cuvori\.co[^a-z]|cuvory|secretdonotshow|summer|garden|github|cuvri|evil|8443|:80\b/i.test(shown);
    const own = JSON.stringify(r.origins) === JSON.stringify(["https://cuvori.io", "https://www.cuvori.io"]);
    vuln(!works(r) || r.site !== "https://cuvori.io" || !own || !noted(r, "SITE_URL") || !r.notes.some(n => OTHER.test(n) && INSTEAD.test(n)) || repeated,
      `A14 SITE_URL = ${JSON.stringify(v)} -> ${said(r)}; notes: ${r.notes ? JSON.stringify(r.notes).slice(0, 200) : "none"}; repeated: ${repeated ? "YES" : "no"} (must use https://cuvori.io, allow only Cuvori's own addresses, and say SITE_URL is not Cuvori's own address, never which one)`);
  }
  for (const v of ["cuvori.io", "https://www.cuvori.io", "https://cuvori.io/#home"]) {      // a test address on a computer: A17
    const r = load({ SITE_URL: v });
    vuln(r.error || (r.notes || []).some(n => OTHER.test(n)), `A14b SITE_URL = ${JSON.stringify(v)} -> ${r.error || r.site}; notes ${JSON.stringify(r.notes)} (normal: no "other website" note)`);
  }
}
{ // A15 the settings notes go to a signed-in admin only: the answer anyone gets says what the page needs, never the notes
  const r = load({ SITE_URL: "cuvori.co", ALLOWED_ORIGINS: "*" });
  let pub = {}; try { pub = JSON.parse(r.publicBody || "{}"); } catch {}
  vuln(!works(r) || !noted(r, "SITE_URL") || /SITE_URL|ALLOWED_ORIGINS|settingsNotes/.test(r.publicBody || "") || pub.escrow !== true || pub.autoReleaseDays !== 7 || pub.stripeKeyOk !== true || pub.databaseKeyOk !== true,
    `A15 two settings to correct -> the admin is told: ${noted(r, "SITE_URL") ? "yes" : "no"}; anyone else gets ${r.publicBody} (must be only escrow, the two key checks and the days, no notes)`);
  const told = (b) => /SITE_URL|ALLOWED_ORIGINS|settingsNotes/.test(b || "");
  vuln(!works(r) || !noted(r, "SITE_URL") || told(r.clientBody) || told(r.bannedBody),
    `A15b the same, asked with a sign-in -> a client (not an admin) is told: ${told(r.clientBody) ? "YES" : "no"}; a banned admin is told: ${told(r.bannedBody) ? "YES" : "no"}; the admin: ${noted(r, "SITE_URL") ? "yes" : "no"} (must be the admin only)`);
}
{ // A16 (check of 15 November 2026) a webhook signing secret that can't be one: every notice from Stripe would be refused, and
  // nothing would say why. The admin page names the setting; the secret is never shown or written to the log; payments stay on.
  const GOOD = "whsec_" + "Ab1".repeat(11), CLI = "whsec_" + "0123456789abcdef".repeat(4), SIGNS = "whsec_Ab1+Cd2/Ef3_Gh4-Ij5=";
  const WH = /STRIPE_(CONNECT_)?WEBHOOK_SECRET/;
  for (const [label, sec] of [["as Stripe's dashboard shows them", GOOD], ["from the Stripe CLI", CLI], ["with spaces and a line break at the ends", `  ${GOOD} \n`], ["with the signs a base64 secret may hold (+ / = _ -)", SIGNS]]) {
    const r = load({ SITE_URL: "https://cuvori.io", STRIPE_WEBHOOK_SECRET: sec, STRIPE_CONNECT_WEBHOOK_SECRET: sec });
    vuln(!works(r) || (r.notes || []).some(n => WH.test(n)), `A16a both webhook secrets ${label} -> notes ${JSON.stringify(r.notes)} (normal: no note)`);
  }
  for (const [name, label, sec] of [
    ["STRIPE_WEBHOOK_SECRET", "with quotes around it", '"whsec_SECRETdoNotShow00000000000"'],
    ["STRIPE_WEBHOOK_SECRET", "wrapped onto two lines", "whsec_SECRETdoNot\nShow00000000000"],
    ["STRIPE_WEBHOOK_SECRET", "with a space inside", "whsec_SECRETdoNot Show00000000000"],
    ["STRIPE_WEBHOOK_SECRET", "with an invisible character inside", "whsec_SECRETdoNot\u200bShow0000000000"],
    ["STRIPE_WEBHOOK_SECRET", "with the Stripe secret key pasted in its place", "sk_live_51SECRETdoNotShow0000"],
    ["STRIPE_CONNECT_WEBHOOK_SECRET", "with quotes around it", "'whsec_SECRETdoNotShow00000000000'"],
    ["STRIPE_CONNECT_WEBHOOK_SECRET", "with the publishable key pasted in its place", "pk_live_51SECRETdoNotShow0000"]]) {
    const r = load({ SITE_URL: "https://cuvori.io", STRIPE_WEBHOOK_SECRET: GOOD, STRIPE_CONNECT_WEBHOOK_SECRET: GOOD, [name]: sec });
    const other = name === "STRIPE_WEBHOOK_SECRET" ? "STRIPE_CONNECT_WEBHOOK_SECRET" : "STRIPE_WEBHOOK_SECRET";
    const named = (r.notes || []).some(n => n.startsWith(name + " ")) && (r.body || "").includes(name);
    const wrongOne = (r.notes || []).some(n => n.startsWith(other + " "));
    const leaked = /SECRETdoNot|secretdonot|Show0000/i.test(r.log + (r.body || "") + (r.publicBody || "") + JSON.stringify(r.notes || ""));
    const on = /"escrow":true/.test(r.body || "");
    vuln(!works(r) || !named || wrongOne || leaked || !on,
      `A16 ${name} ${label} -> the admin is told which setting: ${named ? "yes" : "no"}${wrongOne ? " (and the other one too)" : ""}; the secret shown or logged: ${leaked ? "YES" : "no"}; payments on: ${on ? "yes" : "no"} (must name it, never show it)`);
  }
}
{ // A17 (check of 15 November 2026) SITE_URL a test address on a computer: Stripe would send clients there after paying, to a page
  // that only opens there. Used, for testing, and the admin page says so (cuvori.io with a port number: A14 since 20 November 2026).
  const SAYS = /is not Cuvori's own address|a website other than cuvori\.io/;
  for (const [v, site] of [["http://localhost:8888", "http://localhost:8888"], ["localhost:8888", "http://localhost:8888"], ["http://127.0.0.1:8888", "http://127.0.0.1:8888"],
                           ["http://[::1]:8888", "http://[::1]:8888"]]) {
    const r = load({ SITE_URL: v });
    const repeated = /8888|8443|localhost|127\.0\.0\.1|::1/.test(JSON.stringify(r.notes || []) + (r.body || "") + r.log);
    vuln(!works(r) || r.site !== site || !noted(r, "SITE_URL") || !r.notes.some(n => SAYS.test(n) && /test address on a computer/.test(n)) || repeated,
      `A17 SITE_URL = ${JSON.stringify(v)} -> ${said(r)}; notes: ${r.notes ? JSON.stringify(r.notes).slice(0, 160) : "none"}; repeated: ${repeated ? "YES" : "no"} (must be used, and the admin told it is not Cuvori's own address, never which one)`);
  }
  for (const v of ["https://cuvori.io", "https://www.cuvori.io", "cuvori.io", "https://cuvori.io:443", "http://www.cuvori.io:80"]) {
    const r = load({ SITE_URL: v });
    vuln(r.error || (r.notes || []).some(n => SAYS.test(n)), `A17b SITE_URL = ${JSON.stringify(v)} -> ${r.error || r.site}; notes ${JSON.stringify(r.notes)} (normal: no such note)`);
  }
}
{ // A19 (check of 20 November 2026) the addresses Stripe sends people back to (after paying, after setting up payouts) come from
  // SITE_URL only, so no other setting or address can send a client who has just paid to another website
  const fs = await import("node:fs");
  const found = [];
  for (const f of fs.readdirSync(root + "/netlify/functions").filter(f => f.endsWith(".mjs"))) {
    const src = fs.readFileSync(root + "/netlify/functions/" + f, "utf8");
    for (const m of src.matchAll(/\b(success_url|cancel_url|refresh_url|return_url)\s*:\s*(`[^`]*`|[^,\n]+)/g)) found.push([f, m[1], m[2].trim()]);
  }
  const names = found.map(([f, k]) => f.replace(".mjs", "") + " " + k).sort().join(", ");
  const bad = found.filter(([, , v]) => !v.startsWith("`${SITE_URL}/"));
  vuln(names !== "stripe-checkout cancel_url, stripe-checkout success_url, stripe-connect refresh_url, stripe-connect return_url" || bad.length,
    `A19 the addresses Stripe sends people back to: ${names}; not built from SITE_URL: ${bad.length ? bad.map(b => b.join(" ")).join("; ") : "none"} (must be these four, each starting with SITE_URL)`);
}
{ // A20 (check of 21 November 2026) a %-code in the address itself: the address reader decodes it, so a look-alike letter written
  // that way became another website, and a sign became part of the name. Not an address, like the letter itself; nothing typed
  // is repeated. After the address (a folder) it is dropped as before.
  const P = "https://tnxujwlfatcvxzevllfr.supabase.co", OWN = ["https://cuvori.io", "https://www.cuvori.io"];
  const NOT = (name) => (n) => n.startsWith(name + " is not a web address") || (name === "ALLOWED_ORIGINS" && /^ALLOWED_ORIGINS has 1 entry that is not one web address/.test(n));
  for (const [name, v, want] of [
    ["SITE_URL", "cuv%D0%BEri.io", "https://cuvori.io"], ["SITE_URL", "https://cuvori%2Eio", "https://cuvori.io"], ["SITE_URL", "https:\\\\cuv%D0%BEri.io", "https://cuvori.io"],
    ["SUPABASE_URL", "x%D0%BE.supabase.co", P], ["SUPABASE_URL", "tnxujwlfatcvxzevllf%72.supabase.co", P],
    ["ALLOWED_ORIGINS", "https://cuvori.io,https://cuv%D0%BEri.io", OWN], ["ALLOWED_ORIGINS", "https://main--cuvori.netlify%2Eapp", OWN]]) {
    const r = load({ SITE_URL: "https://cuvori.io", [name]: v });
    const read = name === "SITE_URL" ? r.site : name === "SUPABASE_URL" ? r.supabase : r.origins;
    const repeated = /%|xn--|cuvri/i.test(JSON.stringify(r.notes || []) + (r.body || "") + r.log);
    vuln(!works(r) || JSON.stringify(read) !== JSON.stringify(want) || !(r.notes || []).some(NOT(name)) || repeated,
      `A20 ${name} = ${JSON.stringify(v)} -> ${said(r)}; SUPABASE_URL ${r.supabase}; notes: ${r.notes ? JSON.stringify(r.notes).slice(0, 200) : "none"}; repeated: ${repeated ? "YES" : "no"} (must not be read as an address: ${JSON.stringify(want)}, and the admin told ${name} is not a web address)`);
  }
  for (const [name, v, want] of [["SITE_URL", "https://cuvori.io/a%20b", "https://cuvori.io"], ["SUPABASE_URL", P + "/rest%2Fv1/", P], ["ALLOWED_ORIGINS", "https://main--cuvori.netlify.app/?x=%41", [...OWN, "https://main--cuvori.netlify.app"]]]) {
    const r = load({ SITE_URL: "https://cuvori.io", [name]: v });
    const read = name === "SITE_URL" ? r.site : name === "SUPABASE_URL" ? r.supabase : r.origins;
    vuln(!works(r) || JSON.stringify(read) !== JSON.stringify(want) || (r.notes || []).some(NOT(name)), `A20b ${name} = ${JSON.stringify(v)} (a %-code after the address) -> ${JSON.stringify(read)}; notes ${JSON.stringify(r.notes)} (normal: read as ${JSON.stringify(want)}, no "not a web address" note)`);
  }
}
{ // A21 (check of 21 November 2026) SUPABASE_URL only Cuvori's own project address, or a test address on a computer: every call to
  // it carries the secret database key, so another project's address or a typo in the project code never receives it
  const P = "https://tnxujwlfatcvxzevllfr.supabase.co", OWNP = /is not Cuvori's own Supabase project address/;
  for (const v of ["tnxujwlfatcvxzevllfx.supabase.co", "https://other-project.supabase.co", "https://abcdefghijklmnopqrst.supabase.co/", "https://tnxujwlfatcvxzevllfr.supabase.co:8443",
                   "https://x.tnxujwlfatcvxzevllfr.supabase.co", "https://tnxujwlfatcvxzevllfr.supabase.co.evil.example", "MySECRETdoNotShow0.supabase.co"]) {
    const r = load({ SITE_URL: "https://cuvori.io", SUPABASE_URL: v });
    const repeated = /llfx|other-project|abcdefghij|8443|x\.tnx|evil|secretdonotshow/i.test(JSON.stringify(r.notes || []) + (r.body || "") + r.log);
    vuln(!works(r) || r.supabase !== P || !noted(r, "SUPABASE_URL") || !r.notes.some(n => OWNP.test(n)) || repeated,
      `A21 SUPABASE_URL = ${JSON.stringify(v)} -> ${r.supabase}; notes: ${r.notes ? JSON.stringify(r.notes).slice(0, 200) : "none"}; repeated: ${repeated ? "YES" : "no"} (must use ${P} and say SUPABASE_URL is not Cuvori's own project, never what was typed)`);
  }
  for (const [v, want] of [[P, P], [P + "/", P], ["tnxujwlfatcvxzevllfr.supabase.co", P], ["HTTPS://TNXUJWLFATCVXZEVLLFR.SUPABASE.CO/rest/v1/", P], ["http://localhost:54321", "http://localhost:54321"], ["http://127.0.0.1:54321", "http://127.0.0.1:54321"]]) {
    const r = load({ SITE_URL: "https://cuvori.io", SUPABASE_URL: v });
    vuln(!works(r) || r.supabase !== want || (r.notes || []).some(n => OWNP.test(n)), `A21b SUPABASE_URL = ${JSON.stringify(v)} -> ${r.supabase}; notes ${JSON.stringify(r.notes)} (normal: ${want}, no "not Cuvori's own project" note)`);
  }
}
{ // A22 (check of 21 November 2026) SUPABASE_URL a test address on a computer: still used (testing with a local Supabase), and the
  // admin page says the payment functions reach the database only on that computer, without repeating the address
  const SAYS = /^SUPABASE_URL is a test address on a computer/;
  for (const [v, want] of [["http://localhost:54321", "http://localhost:54321"], ["127.0.0.1:54321", "http://127.0.0.1:54321"], ["http://[::1]:54321", "http://[::1]:54321"], ["HTTP://LOCALHOST:54321/rest/v1/", "http://localhost:54321"]]) {
    const r = load({ SITE_URL: "https://cuvori.io", SUPABASE_URL: v });
    const repeated = /54321|localhost|127\.0\.0\.1|::1/i.test(JSON.stringify(r.notes || []) + (r.body || "") + r.log);
    vuln(!works(r) || r.supabase !== want || !noted(r, "SUPABASE_URL") || !(r.notes || []).some(n => SAYS.test(n)) || repeated,
      `A22 SUPABASE_URL = ${JSON.stringify(v)} -> ${r.supabase}; notes: ${r.notes ? JSON.stringify(r.notes).slice(0, 220) : "none"}; repeated: ${repeated ? "YES" : "no"} (must stay ${want}, and the admin told it is a test address on a computer, never which one)`);
  }
  for (const v of ["https://tnxujwlfatcvxzevllfr.supabase.co", "tnxujwlfatcvxzevllfr.supabase.co", null, "https://other-project.supabase.co", "my supabase"]) {
    const r = load({ SITE_URL: "https://cuvori.io", SUPABASE_URL: v });
    vuln(!works(r) || (r.notes || []).some(n => SAYS.test(n)), `A22b SUPABASE_URL = ${JSON.stringify(v)} -> ${r.supabase}; notes ${JSON.stringify(r.notes)} (normal: no "test address on a computer" note)`);
  }
}
{ // A23 (check of 22 November 2026) the address reader's first steps, in ALLOWED_ORIGINS: it adds to Cuvori's own addresses, so a
  // mistake in reading can't hide behind the fallback, as it does in A1 (a broken reading of "https//cuvori.io" falls back to
  // https://cuvori.io, the answer A1 wants). Each entry must be read, or left out, exactly so.
  const OWN = ["https://cuvori.io", "https://www.cuvori.io"], MAIN = "https://main--cuvori.netlify.app";
  for (const [v, want, why] of [
    ["https//main--cuvori.netlify.app", [...OWN, MAIN], "https written without its colon: still read"],
    ["/https://main--cuvori.netlify.app", [...OWN, MAIN], "a slash before the address: still read"],
    ["evil.com://main--cuvori.netlify.app", OWN, "another kind of address: left out, never read as evil.com"],
    ["HTTP://localhost:8888", [...OWN, "http://localhost:8888"], "HTTP in capitals: read in small letters, as a browser sends it"],
    ["cuvori.io@main--cuvori.netlify.app", OWN, "an @: left out"]]) {
    const r = load({ SITE_URL: "https://cuvori.io", ALLOWED_ORIGINS: v });
    vuln(!works(r) || JSON.stringify(r.origins) !== JSON.stringify(want), `A23 ALLOWED_ORIGINS = ${JSON.stringify(v)} (${why}) -> allowed ${JSON.stringify(r.origins)} (must be ${JSON.stringify(want)})`);
  }
}
{ // A24 (check of 22 November 2026) very long settings: the payment functions still start at once, and an address longer than
  // 2,000 characters is not read; one of exactly 2,000 still is (its folder is dropped). 120,000 characters: within what one
  // setting can hold when the test starts the functions (a computer takes at most 128 KB per setting from the program starting it),
  // and far beyond the 5,000 characters Netlify's documentation allows a setting (check of 22 November 2026).
  const slashes = (n) => "/".repeat(n);
  for (const [label, set, check] of [
    ["SITE_URL: 120,000 slashes, then https://cuvori.io", { SITE_URL: slashes(120000) + "https://cuvori.io" }, (r) => r.site === "https://cuvori.io" && r.notes.some(n => n.startsWith("SITE_URL is not a web address"))],
    ["SITE_URL: https://cuvori.io/, 120,000 slashes, then x", { SITE_URL: "https://cuvori.io/" + slashes(120000) + "x" }, (r) => r.site === "https://cuvori.io" && r.notes.some(n => n.startsWith("SITE_URL is not a web address"))],
    ["ALLOWED_ORIGINS: one entry with 120,000 slashes", { SITE_URL: "https://cuvori.io", ALLOWED_ORIGINS: "https://main--cuvori.netlify.app/" + slashes(120000) + "x" }, (r) => JSON.stringify(r.origins) === JSON.stringify(["https://cuvori.io", "https://www.cuvori.io"]) && r.notes.some(n => n.startsWith("ALLOWED_ORIGINS has 1 entry that is not one web address"))],
    ["ALLOWED_ORIGINS: 5,000 entries", { SITE_URL: "https://cuvori.io", ALLOWED_ORIGINS: Array.from({ length: 5000 }, (_, i) => "https://x" + i + ".example").join(",") }, (r) => r.origins.length === 5002],
    ["SUPABASE_URL: 120,000 slashes inside", { SITE_URL: "https://cuvori.io", SUPABASE_URL: "https://tnxujwlfatcvxzevllfr.supabase.co/" + slashes(120000) + "x" }, (r) => r.supabase === "https://tnxujwlfatcvxzevllfr.supabase.co" && r.notes.some(n => n.startsWith("SUPABASE_URL is not a web address"))],
    ["SITE_URL of exactly 2,000 characters (a long folder)", { SITE_URL: "https://www.cuvori.io/" + "a".repeat(2000 - 22) }, (r) => r.site === "https://www.cuvori.io" && !r.notes.some(n => n.startsWith("SITE_URL is not a web address"))],
    ["SITE_URL of 2,001 characters", { SITE_URL: "https://www.cuvori.io/" + "a".repeat(2001 - 22) }, (r) => r.site === "https://cuvori.io" && r.notes.some(n => n.startsWith("SITE_URL is not a web address"))]]) {
    const t0 = Date.now(); const r = load(set); const ms = Date.now() - t0;
    const repeated = /\/\/\/\/|x4999|aaaa/.test(JSON.stringify(r.notes || []) + (r.body || ""));
    vuln(!works(r) || ms > 2000 || !check(r) || repeated, `A24 ${label} -> ${r.error ? "stops: " + r.error : "loads"} in ${ms} ms (with the status and webhook answers); SITE_URL ${r.site}; ${Array.isArray(r.origins) ? r.origins.length : 0} allowed; notes ${r.notes ? JSON.stringify(r.notes.map(n => n.slice(0, 50))) : "none"} (must start well within 2 s, as with a normal setting, and read it as shown)`);
  }
  // A24b the step that was made faster still says "corrected" exactly when the address was changed: a "/" at the end, or
  // capital letters, change nothing; a port that is the address's own (:443) does, and so does a "\\" at the end, which the
  // address reader takes for a "/" (check of 28 November 2026: taking "\\" off with the "/" went unnoticed). (No check here
  // noticed when that step broke.)
  const FIX = (name) => (n) => n.startsWith(name + " ") && /not written as a full web address; Cuvori corrected it/.test(n);
  for (const [name, v, said] of [["SITE_URL", "https://cuvori.io/", false], ["SITE_URL", "HTTPS://WWW.CUVORI.IO/", false], ["SITE_URL", "https://cuvori.io:443", true], ["SITE_URL", "https://cuvori.io\\", true],
    ["SUPABASE_URL", "https://tnxujwlfatcvxzevllfr.supabase.co/", false], ["ALLOWED_ORIGINS", "https://main--cuvori.netlify.app/", false], ["ALLOWED_ORIGINS", "https://main--cuvori.netlify.app:443/", true]]) {
    const r = load({ SITE_URL: "https://cuvori.io", [name]: v });
    const got = (r.notes || []).some(n => FIX(name)(n) || (name === "ALLOWED_ORIGINS" && /^ALLOWED_ORIGINS has 1 entry not written as a full web address/.test(n)));
    vuln(!works(r) || got !== said, `A24b ${name} = ${JSON.stringify(v)} -> "corrected it" note: ${got ? "yes" : "no"} (must be ${said ? "yes" : "no"})`);
  }
  // A24c (check of 22 November 2026) what the code and SETUP.md say about long settings: Netlify's documentation allows a setting at
  // most 5,000 characters (its 4 KB limit on all settings together is only for Lambda compatibility mode), and at that length the old
  // step took about 0.02 s. They said Netlify keeps settings of any size, and that a long run of slashes slowed every start of
  // the payment functions by seconds or minutes. (Only these words are checked: a text saying the same in other words passes.)
  const fs = await import("node:fs");
  const libPart = (s) => { const l = s.split("\n"), i = l.findIndex(x => x.startsWith("const noEndSlashes")), j = l.findIndex(x => x.includes("if (typed.length > LONGEST_ADDRESS)"));
    return i < 4 || j < i ? "" : l.slice(i - 4, j).join("\n"); };
  for (const [file, part] of [["netlify/lib/cuvori.mjs", libPart], ["SETUP.md", (s) => s.split("\n").find(l => l.includes("anything longer than 2,000 characters")) || ""]]) {
    const text = part(fs.readFileSync(root + "/" + file, "utf8"));
    const named = /5,000 characters/.test(text), wrong = text.match(/settings of any size|by seconds, or minutes|at every start of the payment functions/g) || [];
    vuln(!text || !named || wrong.length, `A24c ${file}, where it speaks of long settings: ${text ? "found" : "NOT FOUND"}; Netlify's limit of 5,000 characters ${named ? "named" : "NOT named"}; wrong words: ${wrong.length ? JSON.stringify(wrong) : "none"} (must name Netlify's limit, and never say settings of any size or starts slowed by seconds or minutes)`);
  }
}
{ // A25 (check of 23 November 2026) the rule for a host name (HOST_OK) at each of its limits: a part of at most 63 characters,
  // a name of at most 253, at least two parts, each of a-z, 0-9 and "-" but never "-" at its edges, and an ending of 2 to 63
  // letters or an international one (xn--…). Through ALLOWED_ORIGINS, where the rule alone decides whether an entry becomes
  // an allowed website: names at each limit are kept, names just past it are left out, and nothing typed is repeated.
  const L = (k, c = "a") => c.repeat(k);
  const n253 = [L(63), L(63), L(63), L(58)].join(".") + ".io", n254 = [L(63), L(63), L(63), L(59)].join(".") + ".io";
  // a made-up key in the shape of Supabase's old keys: three parts, the middle one far longer than 63, the last all letters
  const fakeKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9." + Buffer.from(JSON.stringify({ iss: "supabase", ref: "madeupmadeupmadeupmx", role: "service_role", iat: 1700000000, exp: 2000000000 })).toString("base64url") + ".QwErTyUiOpAsDfGhJkLzXcVbNmQwErTyUiOpAsDfGhJ";
  const KEEP = [["a part of 63 characters", L(63) + ".io"], ["a name of 253 characters", n253], ["an ending of 63 letters", "cuvori." + L(63, "z")],
    ["an international ending (xn--)", "xn--80ak6aa92e.xn--p1ai"], ["a part that starts with a digit", "1password.com"], ["two hyphens inside a part", "main--cuvori.netlify.app"],
    ["parts of digits before the ending", "1.2.3.com"]];
  const OUT = [["a part of 64 characters", L(64) + ".io"], ["a name of 254 characters", n254], ["an ending of 64 letters", "cuvori." + L(64, "z")],
    ["a name of one part", "cuvori"], ["an ending of one letter", "cuvori.i"], ["an ending with a digit", "cuvori.io1"], ["an underscore", "a_b.cuvori.io"],
    ["a sign (*) in a part", "a*b.cuvori.io"], ["a hyphen at the start of a part", "-a.cuvori.io"], ["a hyphen at the end of a part", "a-.cuvori.io"],
    ["an empty part", "a..cuvori.io"], ["a made-up key in the shape of Supabase's old keys", fakeKey]];
  const r = load({ SITE_URL: "https://cuvori.io", ALLOWED_ORIGINS: [...KEEP, ...OUT].map(([, h]) => "https://" + h).join(",") });
  const got = Array.isArray(r.origins) ? r.origins : [];
  for (const [what, h] of KEEP) vuln(!works(r) || !got.includes("https://" + h), `A25 ALLOWED_ORIGINS: ${what} -> ${got.includes("https://" + h) ? "kept" : "LEFT OUT"} (a real host name: must be kept)`);
  for (const [what, h] of OUT) vuln(!works(r) || got.includes("https://" + h.toLowerCase()), `A25 ALLOWED_ORIGINS: ${what} -> ${got.includes("https://" + h.toLowerCase()) ? "KEPT" : "left out"} (not a host name: must be left out)`);
  const said = (r.notes || []).map(n => /^ALLOWED_ORIGINS has (\d+) entr(y|ies) that (is|are) not one web address/.exec(n)).find(Boolean);
  const repeated = /zzzz|aaaaaaaa|a_b|a\*b|-a\.|a-\.|\.\.|io1|cuvori\.i[^o]|eyj|qwerty/i.test(JSON.stringify(r.notes || []) + (r.body || "") + r.log);
  vuln(!works(r) || got.length !== 2 + KEEP.length || !said || +said[1] !== OUT.length || repeated,
    `A25 ALLOWED_ORIGINS with ${KEEP.length} host names at the limits and ${OUT.length} just past them -> ${got.length}allowed; the admin is told ${said ? said[1] : "nothing"} ${said && said[1] === "1" ? "entry is" : "entries are"} not one web address; repeated: ${repeated ? "YES" : "no"} (must be ${2 + KEEP.length} allowed: Cuvori's own 2 and the ${KEEP.length}; told ${OUT.length}; nothing typed repeated)`);
}
{ // A26 (check of 28 November 2026) SUPABASE_URL an address the host-name rule refuses but production's older code reads: the
  // note warns that production, if deployed again, would send that address the secret database key. PROD: production's own
  // rule (configuredOrigin, netlify/lib/cuvori.mjs at commit 7131dd0): the address it would use, or null when it stops.
  const PROD = (value) => { let url; try { url = new URL(value.trim()); } catch { return null; }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return (url.protocol !== "https:" && !(local && url.protocol === "http:")) || url.username || url.password || url.pathname !== "/" || url.search || url.hash ? null : url.origin; };
  const P = "https://tnxujwlfatcvxzevllfr.supabase.co";
  const WARN = [["another project's address, with a dot at the end", "https://abcdefghijklmnopqrst.supabase.co./"], ["an IP address", "https://203.0.113.7/"], ["an IPv6 address", "https://[2001:db8::7]/"],
    ["a name with an underscore", "https://my_project.supabase.co/"], ["an ending of one letter", "https://abcdefghijklmnopqrst.supabase.c/"], ["an ending with a digit", "https://tnxujwlfatcvxzevllfr.supabase.co1"],
    ["Cuvori's own name inside another, with a dot at the end", "https://tnxujwlfatcvxzevllfr.supabase.co.evil.example./"], ["Cuvori's own address with another port and a dot at the end", "https://tnxujwlfatcvxzevllfr.supabase.co.:8443/"]];
  const QUIET = [["Cuvori's own address with a dot at the end (the same project)", "https://tnxujwlfatcvxzevllfr.supabase.co./", true], ["Cuvori's own address", P, false], ["Cuvori's own address, with \"/\"", P + "/", false],
    ["no address at all (production stops on it)", "my supabase", true], ["an IP address without https:// (production stops on it)", "203.0.113.7", true]];
  const warns = (n) => /never deploy production/.test(n) && /secret database key/.test(n);
  for (const [what, v] of WARN) {
    const r = load({ SITE_URL: "https://cuvori.io", SUPABASE_URL: v });
    const n = (r.notes || []).filter(x => x.startsWith("SUPABASE_URL ")), w = n.filter(warns);
    const prod = PROD(v), u = prod && new URL(prod), same = u && `${u.protocol}//${u.hostname.replace(/[.]$/, "")}${u.port ? ":" + u.port : ""}` === P;   // production would use Cuvori's own
    const onPage = w.length === 1 && (r.body || "").includes(JSON.stringify(w[0]).slice(1, -1));
    vuln(!prod || same || !works(r) || r.supabase !== P || w.length !== 1 || !onPage || w[0].length > 400 || n.some(x => x.toLowerCase().includes(v.replace(/^https:[/][/]/, "").replace(/[/]$/, "").toLowerCase())),
      `A26 SUPABASE_URL ${what} (production's older code would use ${prod ? "it" : "NOTHING: stops"}) -> used ${r.supabase}; the admin warned never to deploy production: ${w.length === 1 ? "yes" : "NO"}${onPage ? "" : " (not on the admin page)"}; notes: ${JSON.stringify(n).slice(0, 260)} (must use Cuvori's own, and warn once, without the address)`);
  }
  for (const [what, v, noted] of QUIET) {
    const r = load({ SITE_URL: "https://cuvori.io", SUPABASE_URL: v });
    const n = (r.notes || []).filter(x => x.startsWith("SUPABASE_URL "));
    vuln(!works(r) || r.supabase !== P || n.some(warns) || (noted ? !n.length : n.length > 0),
      `A26 SUPABASE_URL ${what} (production's older code ${PROD(v) ? "would use " + PROD(v) : "stops"}) -> used ${r.supabase}; notes: ${JSON.stringify(n).slice(0, 220)} (must use Cuvori's own; ${noted ? "a note, but no warning that production would send the key elsewhere" : "no note"})`);
  }
  // the warning is about the secret database key: never in the note of another setting (SITE_URL, ALLOWED_ORIGINS)
  for (const [name, v] of [["SITE_URL", "https://203.0.113.7/"], ["SITE_URL", "https://cuvori.io./"], ["ALLOWED_ORIGINS", "https://203.0.113.7"]]) {
    const r = load({ SITE_URL: "https://cuvori.io", [name]: v });
    const n = (r.notes || []).filter(x => x.startsWith(name + " "));
    vuln(!works(r) || !n.length || n.some(warns) || (r.notes || []).some(x => x.startsWith("SUPABASE_URL")),
      `A26 ${name} ${JSON.stringify(v)} (production's older code would use ${PROD(v)}) -> notes: ${JSON.stringify(n).slice(0, 200)} (a note, without the warning about the secret database key)`);
  }
  // A26b 1,632 ways of writing SUPABASE_URL (6 beginnings x 34 names x 8 endings), each loaded on its own
  const names = [".", "..", "...", "%2e", "%2E", "%2e%2e", "\u3002", "\uff0e", "\uff61", ".%2e", "a.", "a..", ".a", "203.0.113.7", "203.0.113.7.", "[::1]", "[2001:db8::7]", "localhost", "localhost.", "127.0.0.1", "127.0.0.1.",
    "tnxujwlfatcvxzevllfr.supabase.co", "tnxujwlfatcvxzevllfr.supabase.co.", "tnxujwlfatcvxzevllfr.supabase.co..", "abcdefghijklmnopqrst.supabase.co.", "my_project.supabase.co", "x.c", "x.c.", "0x7f.1", "2130706433", "xn--a.io", "-a.io", "a-.io", "*.io"];
  const ways = [];
  for (const b of ["https://", "HTTPS://", "http://", "https:", "//", ""]) for (const h of names) for (const e of ["", "/", ":8443/", ":443/", ":0/", ":/", "/x", "//"]) ways.push(b + h + e);
  const SWEEP = `
    const { pathToFileURL } = await import("node:url"), cases = JSON.parse(process.env.T_CASES), res = [];
    Object.assign(process.env, { URL: "https://cuvori.netlify.app", SITE_URL: "https://cuvori.io", STRIPE_SECRET_KEY: "sk_test_abc123", SUPABASE_SERVICE_ROLE_KEY: "eyJ.a.b", STRIPE_WEBHOOK_SECRET: "whsec_x" });
    console.error = () => {};
    for (let i = 0; i < cases.length; i++) {
      process.env.SUPABASE_URL = cases[i];
      try { const m = await import(pathToFileURL(process.env.T_ROOT + "/netlify/lib/cuvori.mjs").href + "?way=" + i);
        res.push({ url: m.SUPABASE_URL, warn: m.SETTINGS_NOTES.some(n => n.startsWith("SUPABASE_URL") && /never deploy production/.test(n)) }); }
      catch (e) { res.push({ error: String(e && e.message).slice(0, 60) }); }
    }
    console.log("MEMORY " + Math.round(process.memoryUsage().rss / 1048576));
    console.log("RESULT " + JSON.stringify(res));`;
  // 200 to a child process: each load keeps its own copy of the payment code, and one process for all 1,632 held about 1.7 GB;
  // with four test runs at once one was stopped for want of memory and reported every way as stopping (check of 28 November
  // 2026); 400 held up to 800 MB on Node 24. A batch that gives no answer counts as stopping; MB is the most memory a batch held.
  const res = []; let MB = 0;
  for (let c = 0; c < ways.length; c += 200) {
    const sw = spawnSync(process.execPath, ["--input-type=module", "-e", SWEEP], { env: { PATH: process.env.PATH, HOME: process.env.HOME, T_ROOT: root, T_CASES: JSON.stringify(ways.slice(c, c + 200)) }, encoding: "utf8", timeout: 300000, maxBuffer: 64 << 20 });
    const got = JSON.parse(((sw.stdout || "").split("\n").find(l => l.startsWith("RESULT ")) || "RESULT []").slice(7));
    MB = Math.max(MB, +(((sw.stdout || "").match(/^MEMORY (\d+)$/m) || [])[1] || 0));
    for (let k = c; k < Math.min(c + 200, ways.length); k++) res.push(got[k - c] || null);
  }
  const loaded = res.filter(Boolean).length;
  const LOCAL = ["localhost", "127.0.0.1", "[::1]"];
  // what production would do: use another address with a name (warn), or Cuvori's own, a test one on a computer, one with no
  // name left once the dot at its end is taken off ("https://./"), or with an empty part in its name (two dots in a row, a dot
  // in front: "https://..", check of 3 December 2026): those reach nothing; or stop (no warning)
  const wantWarn = (v) => { const o = PROD(v); if (!o) return false; const u = new URL(o), h = u.hostname.replace(/[.]$/, "");
    return !!h && !h.split(".").includes("") && !LOCAL.includes(h) && `${u.protocol}//${h}${u.port ? ":" + u.port : ""}` !== P; };
  const stops = ways.filter((v, i) => !res[i] || res[i].error);
  const other = ways.filter((v, i) => res[i] && !res[i].error && res[i].url !== P && !LOCAL.includes(new URL(res[i].url).hostname));
  const told = ways.filter((v, i) => res[i] && !res[i].error && res[i].warn !== wantWarn(v));
  vuln(loaded !== ways.length || stops.length || other.length || told.length || MB > 800,
    `A26b ${ways.length} ways of writing SUPABASE_URL, each loaded on its own (200 to a process; the most memory one held: ${MB} MB, must be at most 800) -> loaded ${loaded}; the payment code stops: ${stops.length}${stops.length ? " " + JSON.stringify(stops.slice(0, 4)) : ""}; another address used: ${other.length}; warned wrongly about production: ${told.length}${told.length ? " " + JSON.stringify(told.slice(0, 3)) : ""} (production would use another address in ${ways.filter(wantWarn).length}; must be: every one starts, none uses another address, none warned wrongly)`);
}
{ // A18 (check of 15 November 2026) an address setting written in a way production's older code can't read. Production
  // (cuvori.netlify.app) still runs the code of 13 October, which reads SITE_URL, SUPABASE_URL and ALLOWED_ORIGINS strictly and
  // stops at startup on any other way of writing them: every payment function there, and the hourly payouts with them. Netlify
  // gives production a changed setting only when it is deployed again, and SETUP.md (Part 3, item 7) says to do just that after
  // changing one; so a setting this code reads without a word stopped production at that deploy: semicolons between the
  // addresses in ALLOWED_ORIGINS (which a comment here said were fine), two slashes at the end of an address, a list with no
  // address in it. Now the admin page says so, naming only the setting, and this code still reads it as before.
  // OLD_ONE and OLD: production's own rule, copied from netlify/lib/cuvori.mjs at commit 7131dd0 (configuredOrigin, and the
  // line that splits ALLOWED_ORIGINS): true when that code loads with the setting.
  const OLD_ONE = (value) => { let url; try { url = new URL(value); } catch { return false; }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return !((url.protocol !== "https:" && !(local && url.protocol === "http:")) || url.username || url.password || url.pathname !== "/" || url.search || url.hash); };
  const OLD = (name, value) => { const v = value.trim(); if (name !== "ALLOWED_ORIGINS") return OLD_ONE(v);
    const list = v.split(",").map(s => s.trim()).filter(Boolean); return list.length > 0 && list.every(OLD_ONE); };
  // the note that production's older code can't read the setting (oldCodeNote); not the one that it would read it and use
  // another Supabase project's address (check of 26 November 2026: tests/attack-check-nov26.mjs, E2)
  const prodNotes = (notes, name) => (notes || []).filter(n => n.startsWith(name + " is written in a way production's older code"));
  const P = "https://tnxujwlfatcvxzevllfr.supabase.co", OWN = ["https://cuvori.io", "https://www.cuvori.io"], MAIN = [...OWN, "https://main--cuvori.netlify.app"];
  const texts = {};
  // a: production stops on these; this code must load, read them as before, and tell the admin, once, naming the setting only.
  // A password with no user name (":secret@"), and "#…" after the address, too (check of 30 November 2026): with production's
  // rule copied here without its password or "#" part, no check noticed the note going missing.
  for (const [name, v, want] of [
    ["SITE_URL", "https://:secret@cuvori.io/", "https://cuvori.io"], ["SUPABASE_URL", "https://:secret@tnxujwlfatcvxzevllfr.supabase.co/", P],
    ["SITE_URL", "https://cuvori.io/#top", "https://cuvori.io"], ["ALLOWED_ORIGINS", "https://main--cuvori.netlify.app/#top", MAIN],
    ["ALLOWED_ORIGINS", "https://cuvori.io;https://main--cuvori.netlify.app", MAIN], ["ALLOWED_ORIGINS", "https://cuvori.io; https://main--cuvori.netlify.app", MAIN],
    ["ALLOWED_ORIGINS", "https://main--cuvori.netlify.app//", MAIN], ["ALLOWED_ORIGINS", ",", OWN], ["ALLOWED_ORIGINS", ";;", OWN],
    ["SITE_URL", "https://cuvori.io//", "https://cuvori.io"], ["SITE_URL", "HTTPS://WWW.CUVORI.IO///", "https://www.cuvori.io"], ["SUPABASE_URL", P + "//", P],
    ["SITE_URL", "cuvori.io", "https://cuvori.io"], ["ALLOWED_ORIGINS", "*", OWN], ["SUPABASE_URL", "my supabase", P], ["ALLOWED_ORIGINS", "cuvori.io;main--cuvori.netlify.app/", MAIN]]) {
    const r = load({ SITE_URL: "https://cuvori.io", [name]: v });
    const read = name === "SITE_URL" ? r.site : name === "SUPABASE_URL" ? r.supabase : r.origins;
    const mine = prodNotes(r.notes, name), all = (r.notes || []).filter(n => n.startsWith(name + " "));
    for (const n of mine) (texts[name] = texts[name] || new Set()).add(n);
    const told = mine.length === 1 && (r.body || "").includes(JSON.stringify(mine[0]).slice(1, -1)) && mine[0].length <= 400 && (name !== "ALLOWED_ORIGINS" || /commas/.test(mine[0]));
    const twice = all.filter(n => /full/.test(n)).length > 1;   // "write it in full", "not written as a full web address"
    vuln(OLD(name, v) || !works(r) || JSON.stringify(read) !== JSON.stringify(want) || !told || twice,
      `A18 ${name} = ${JSON.stringify(v)} (production's code: ${OLD(name, v) ? "loads" : "stops"}) -> ${said(r)}; the admin told production can't read it: ${told ? "yes" : "no"}${twice ? " (and told twice to write it in full)" : ""}; notes: ${r.notes ? JSON.stringify(r.notes).slice(0, 220) : "none"} (must load and read it as before, and say so once, in at most 400 characters, the page's limit)`);
  }
  for (const [name, set] of Object.entries(texts))   // one text per setting: nothing typed in the setting gets into the note
    vuln(set.size !== 1, `A18 the note for ${name} is the same whatever was typed: ${set.size === 1 ? "yes" : "no, " + set.size + " texts"} (must be one text, so nothing typed is repeated)`);
  // b: the ways production's code reads: no such note
  for (const [name, v] of [["SITE_URL", "https://cuvori.io"], ["SITE_URL", "https://cuvori.io/"], ["SITE_URL", "HTTPS://CUVORI.IO"], ["SITE_URL", "https://www.cuvori.io/"], ["SITE_URL", null],
    ["ALLOWED_ORIGINS", "https://cuvori.io,https://www.cuvori.io"], ["ALLOWED_ORIGINS", " https://cuvori.io , https://main--cuvori.netlify.app/ ,"], ["ALLOWED_ORIGINS", "http://localhost:8888,https://cuvori.io"],
    ["SUPABASE_URL", P], ["SUPABASE_URL", P + "/"]]) {
    const r = load({ SITE_URL: "https://cuvori.io", [name]: v });
    const any = ["SITE_URL", "URL", "SUPABASE_URL", "ALLOWED_ORIGINS"].flatMap(k => prodNotes(r.notes, k));
    vuln(!works(r) || any.length, `A18b ${name} = ${JSON.stringify(v)} -> ${said(r)}; notes ${JSON.stringify(r.notes)} (normal: no note about production)`);
  }
  // c: the note comes exactly when production's code would stop: 633 ways of writing the three settings, each loaded on its own
  const SWEEP = `
    const { pathToFileURL } = await import("node:url"), cases = JSON.parse(process.env.T_CASES), res = [], quiet = console.error;
    const base = { URL: "https://cuvori.netlify.app", SITE_URL: "https://cuvori.io", STRIPE_SECRET_KEY: "sk_test_abc123", SUPABASE_SERVICE_ROLE_KEY: "eyJ.a.b", STRIPE_WEBHOOK_SECRET: "whsec_x" };
    console.error = () => {};
    for (let i = 0; i < cases.length; i++) {
      for (const k of ["SITE_URL", "SUPABASE_URL", "ALLOWED_ORIGINS"]) delete process.env[k];
      Object.assign(process.env, base, { [cases[i][0]]: cases[i][1] });
      try { res.push({ notes: (await import(pathToFileURL(process.env.T_ROOT + "/netlify/lib/cuvori.mjs").href + "?case=" + i)).SETTINGS_NOTES }); }
      catch (e) { res.push({ error: String(e && e.message) }); }
    }
    console.error = quiet; console.log("RESULT " + JSON.stringify(res));`;
  const cases = [];
  for (const p of ["https://", "HTTPS://", "Https://", "https:", "https:/", "https:///", "//", "", "http://"])
    for (const s of ["", "/", "//", "///", "/.", "/./", "/x", "?", "/?", "#", "/#", "?a=1", ":443", ":8443", "\\", "/\\", ".", "/%2e", ":", "/;", ";"])
      cases.push(["SITE_URL", p + "cuvori.io" + s], ["SUPABASE_URL", p + "tnxujwlfatcvxzevllfr.supabase.co" + s], ["ALLOWED_ORIGINS", p + "main--cuvori.netlify.app" + s]);
  for (const sep of [",", ", ", " ,", ";", "; ", " ; ", ",,", ";,", ",;", "\n", "\r\n", " ", "\t", "|", "\uff0c", "\uff1b", " and "])
    for (const [a, b] of [["https://cuvori.io", "https://www.cuvori.io"], ["https://cuvori.io", "https://main--cuvori.netlify.app"], ["http://localhost:8888", "https://cuvori.io"]])
      cases.push(["ALLOWED_ORIGINS", a + sep + b]);
  for (const v of [",", ";", ",,", ", ,", ";;", " , ; ", "https://cuvori.io,", ",https://cuvori.io", "https://cuvori.io;", ";https://cuvori.io", "https://cuvori.io,,https://www.cuvori.io", "https://cuvori.io, ,https://www.cuvori.io", "*", "https://*.cuvori.io", "null"])
    cases.push(["ALLOWED_ORIGINS", v]);
  const sw = spawnSync(process.execPath, ["--input-type=module", "-e", SWEEP], { env: { PATH: process.env.PATH, HOME: process.env.HOME, T_ROOT: root, T_CASES: JSON.stringify(cases) }, encoding: "utf8", timeout: 120000, maxBuffer: 64 << 20 });
  const res = JSON.parse(((sw.stdout || "").split("\n").find(l => l.startsWith("RESULT ")) || "RESULT []").slice(7));
  const wrong = cases.map(([name, v], i) => ({ name, v, stops: !OLD(name, v), r: res[i] || { error: "no answer" } }))
    .filter(c => c.r.error || (prodNotes(c.r.notes, c.name).length === 1) !== c.stops || prodNotes(c.r.notes, c.name).length > 1);
  const stopsN = cases.filter(([name, v]) => !OLD(name, v)).length;
  vuln(res.length !== cases.length || wrong.length, `A18c ${cases.length} ways of writing the three settings (production's code stops on ${stopsN}) -> ${res.length} loaded; told wrongly: ${wrong.length}${wrong.length ? ", e.g. " + wrong.slice(0, 4).map(c => `${c.name}=${JSON.stringify(c.v)} (production ${c.stops ? "stops" : "loads"}; ${c.r.error ? "this code stops: " + c.r.error : "notes " + JSON.stringify(c.r.notes).slice(0, 90)})`).join("; ") : ""} (must be told exactly when production's code stops, and this code never stops)`);
  // d: everything wrong at once: every note still reaches the admin page whole (it shows at most 10, each up to 400 characters)
  const r = load({ SITE_URL: "cuvori io", SUPABASE_URL: "my supabase", ALLOWED_ORIGINS: "*;cuvori.io", STRIPE_WEBHOOK_SECRET: '"whsec_x"', STRIPE_CONNECT_WEBHOOK_SECRET: "sk_live_x" });
  vuln(!works(r) || !r.notes || r.notes.length > 10 || r.notes.some(n => n.length > 400) || ["SITE_URL", "SUPABASE_URL", "ALLOWED_ORIGINS"].some(k => prodNotes(r.notes, k).length !== 1),
    `A18d five settings wrong at once -> ${said(r)}; ${r.notes ? r.notes.length : 0} notes, the longest ${r.notes ? Math.max(0, ...r.notes.map(n => n.length)) : 0} characters (must be at most 10, each at most 400, with the production note for each address setting)`);
}
console.log(out.join("\n"));
const badN = out.filter(l => l.startsWith("VULNERABLE")).length;
console.log(`\n${badN} vulnerable, ${out.filter(l => l.startsWith("safe")).length} safe`);
// exitCode, not process.exit(): through a pipe (run-all.sh reads the last line) process.exit() cut what was printed at 65,536
// characters, the last line with it, once this report grew past that (check of 28 November 2026: A26 took it to 65,905)
process.exitCode = badN ? 1 : 0;
