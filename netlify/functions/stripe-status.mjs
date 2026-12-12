// GET /.netlify/functions/stripe-status → { escrow: true|false, stripeKeyOk: true|false, databaseKeyOk: true|false, [databaseKeyRefused: true,] autoReleaseDays }
// (+ settingsNotes and heldApart for a signed-in admin)
// The processing cost is not here on purpose: the page asks the database (order_quote) for the exact amount.
// stripeKeyOk: whether the Stripe key in Netlify is a secret key at all (never the key itself), so the admin panel can say
// "ON, but paused" when it is not. databaseKeyOk: the same for the database key (SUPABASE_SECRET_KEY or the older
// SUPABASE_SERVICE_ROLE_KEY): whether it can be used, never the key; and databaseKeyRefused when Supabase itself refuses it
// (asked at most once a minute: databaseKeyRefused in the library; check of 12 December 2026: a key Supabase refused was
// said to be fine). Both stay in the answer anyone gets: without a working database key nobody can be told apart as an
// admin, and that is exactly when the admin panel must say so.
// settingsNotes: a web-address setting in Netlify that had to be read loosely or replaced (SITE_URL, ALLOWED_ORIGINS,
// SUPABASE_URL) or that production's older code can't read (check of 15 November 2026), SITE_URL that is not Cuvori's own
// address, or a webhook signing secret that can't be one
// (STRIPE_WEBHOOK_SECRET, STRIPE_CONNECT_WEBHOOK_SECRET; check of 15 November 2026), for the admin panel. Only the setting's name
// and the address Cuvori uses, never what was typed. First among them, what the hourly run last found about Stripe's notices
// that never reached Cuvori (a count and a time; noticesMissedNote, check of 6 December 2026). Only an
// admin (the request carries their sign-in) gets them: anyone can call this, and how Cuvori's settings are set up is
// nobody else's business. A sign-in that can't be checked right now never stops the answer: the notes are then left out.
// heldApart: whether money is held apart at Stripe (STRIPE_FUNDS_SEGREGATION), where it is asked for (STRIPE_FS_WHERE: on
// Stripe's payment page, "checkout", or just before the card is charged, "capture") and with which Stripe preview version
// (STRIPE_PREVIEW_VERSION, or Cuvori's own), as the payment code reads them: for an admin only, like the notes (SETUP.md,
// Part 22; check of 14 November 2026: before, only Netlify's settings page showed it).
import { escrowEnabled, STRIPE_MODE, SERVICE_KEY_OK, databaseKeyRefused, AUTO_RELEASE_DAYS, SETTINGS_NOTES, json, safe, userFromRequest, segregationOn, fsWhere, fsPreview, noticesMissedNote } from "../lib/cuvori.mjs";
export default safe(async (req) => {
  const refused = await databaseKeyRefused();
  const out = { escrow: escrowEnabled(), stripeKeyOk: !!STRIPE_MODE, databaseKeyOk: SERVICE_KEY_OK && !refused, ...(refused ? { databaseKeyRefused: true } : {}), autoReleaseDays: AUTO_RELEASE_DAYS };
  if (req && /^Bearer\s+\S+$/i.test(req.headers.get("authorization") || "")) {
    const me = await userFromRequest(req).catch(() => null);
    if (me && me.is_admin === true && me.banned !== true) { out.settingsNotes = [...await noticesMissedNote(), ...SETTINGS_NOTES]; out.heldApart = { on: segregationOn(), where: fsWhere(), version: fsPreview() }; }
  }
  return json(200, out);
});
