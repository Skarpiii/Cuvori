// Hourly. Hardened copy: compare-and-set claim, skips banned freelancers, resumes stuck releases.
// Releases whole Orders and single milestones whose review window has passed with no answer, finishes
// releases and decisions that failed at the provider earlier (money settling, account not ready), and
// expires stale job posts. Everything it does is idempotent; running it twice changes nothing.
import { escrowEnabled, WEBHOOK_SECRET_OK, sweepHeldApart, announceDecision, tellDecisions, markCountedParts, INQUIRY_HEAD, db, stripe, isSession, applyPaidSession, settle, releaseMilestone, json, heldCents, owedCents, MIN_TOPUP_CENTS, isBanned, orderPayoutAccount, accountReady, chargebackOpen, inquiryOpen, inquiryStillOpen, repayWon, coverChargeback, nextChargeback, OTHER_CB, hasNote, acctCols, settleFee, closeCheckout, moneyUnchanged, repairFirstLines, repairTopupLines, repairPayoutLines, retryLateRefunds, repairPlan2Lines, recordPlan2Fees, retryStates, retryDue, retryTries, retryLater, retryDone, FEE_WAIT_MS, noteFeeUnknown, retryOrder, RETRY_READ, decisionMissing, closeEmptyOrders, takeoverUnfinished, noteShortPart, outsideRefundsCounted, payoutWaits, noticesNotReceived, noticesUnsure, unheardCounted, stoppedNote, settlingNote, oldNotesGone, payoutStopped, hourlyTurn, hourlyTurnSave, paidAtStripe, NOT_NOW, chargebackDecided, noticesMissedSeen, noticesMissedSave, noticesForget, missedText, noticesHeld } from "../lib/cuvori.mjs";

export const config = { schedule: "@hourly" };
const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();
// Each list (Orders due, stuck payouts and decisions) is read at most PAGES pages of PAGE rows a run: up to its 1,000
// oldest, from which the hour's batch is taken: at most 100 Orders and 50 parts (inTurn).
const BATCH = 50, PAGE = 200, PAGES = 5;
// The freelancers among `ids` who can't be paid right now, from the database alone (no Stripe call): banned (no profile
// counts as banned, as everywhere), or their Stripe setup not finished by the "ready" mark that every account check and
// Stripe's account notice keep in line with Stripe. id -> why. The mark is only read when these keys' mode can be told
// (otherwise nobody is set aside for it). A profile answer without a clear yes or no for "banned" decides nothing here:
// that freelancer goes after the others, and the Order's own check (isBanned, which stops on such an answer) decides
// (check of 18 November 2026: it was taken for "banned", the payout held and the admin told the freelancer could not receive
// payments).
async function unpayable(ids) {
  const out = new Map(), all = [...new Set(ids)];
  let col = null; try { col = acctCols(); } catch {}
  for (let i = 0; i < all.length; i += 100) {
    const part = all.slice(i, i + 100), list = part.join(",");
    const profiles = (await db.select("profiles", `id=in.(${list})&select=id,banned`)) || [];
    const ready = col ? ((await db.select("payout_details", `id=in.(${list})&select=id,${col.ready}`)) || []) : null;
    for (const id of part) {
      const p = profiles.find(x => x.id === id);
      if (!p || p.banned === true) out.set(id, "freelancer banned");
      else if (p.banned !== false) out.set(id, "banned mark unclear");
      else if (ready && !(ready.find(x => x.id === id) || {})[col.ready]) out.set(id, "freelancer account not ready");
    }
  }
  return out;
}
// The hour's batch. What can't be paid out now is set aside before it takes a place: hold(row) says why (a chargeback or
// the bank's inquiry open, a price increase not paid in), and so does a banned freelancer (unless banned ones only go
// last: a step already started may have its transfer at Stripe and only needs to be counted). ready: nothing is known against
// it. settling: its Order's note says it waits for its card money to settle at Stripe (settlingNote; noteOf(row): that note).
// later: its freelancer's ready mark says their Stripe setup isn't finished (a mark that is behind still catches up), or the
// note says that a step of it stopped for another reason (stoppedNote). Orders that fail every hour can no
// longer hold back every other automatic release (audit of 31 October: the oldest 50 were tried, and only those; second
// check of 24 December 2026: 50 whose question Stripe refused took every place).
async function sortOut(rows, editorOf, hold, aside, into, bannedLast = false, noteOf = r => r.money_error) {
  const cannot = await unpayable(rows.map(editorOf).filter(Boolean));
  for (const r of rows) {
    const no = cannot.get(editorOf(r));
    const why = (await hold(r)) || (no === "freelancer banned" && !bannedLast ? no : null);
    // (one that has started and may not go on now: Stripe may have paid it already, so it has its turn, to be counted: paidAtStripe)
    if (why && why.started) { r.held = why.started; into.later.push(r); continue; }
    // (one Stripe has to be asked about before it can go on, or wait: in its turn, inTurn. Check of 27 December 2026: asked here, 60
    // Orders whose client's bank had asked took every run's payout time, so no automatic payout was made any more)
    if (why && why.ask) { r.ask = why.ask; into.asks.push(r); continue; }
    if (why) { await aside(r, why); continue; }
    (no ? into.later : settlingNote(noteOf(r)) ? into.settling : stoppedNote(noteOf(r)) ? into.later : into.ready).push(r);
  }
}
// The order the run works in: the ready ones, oldest first, and in every fifth place (and after them) one of the others. Every
// second of these places is for the oldest whose card money is settling (the oldest usually settles first); the rest go round all
// the others, settling or stopped, in the order of their ids, on from where the last run stopped (hourlyTurn, saved below), so each
// comes round before any is tried again, whatever the others do, also when the run's time is up early. Before: oldest first among
// them all, an Order that had failed once was never tried again behind 50 older ones that can never be paid (third check of
// 24 December 2026); by lot, some waited for days (check of 25 December 2026); the settling ones only oldest first, one whose
// money had settled was never tried while ten older ones waited for theirs (second check of 25 December 2026).
// from: where the round stands; each row comes with where it stands once that row was tried.
// asks: Orders and parts Stripe is asked about first (the client's bank asked about the payment, a price increase not paid in): up to
// three before the run's first payout and before every fifth one after it, more once the ready ones are through. A round of their own
// (askFrom: where it stands; they come with no place of the others'), so they never take a stopped payout's turn (check of 27 December 2026).
function inTurn({ ready, settling, later, asks }, places, from, askFrom) {
  const onFrom = (rows, at) => { const all = rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), i = all.findIndex(r => r.id > at); return i > 0 ? [...all.slice(i), ...all.slice(0, i)] : all; };
  const first = ready.slice(), calm = settling.slice(), round = onFrom([...settling, ...later], from.at), ask = onFrom(asks.slice(), askFrom), list = [];
  for (let { at, n } = from, k = 0; list.length < places && first.length + round.length + ask.length; k++) {
    if (!first.length || k % 5 === 0) for (const r of ask.splice(0, 3)) list.push([r, null]);
    if (!first.length && !round.length) continue;
    let r;
    if (first.length && !(round.length && n % 5 === 4)) r = first.shift();
    else if (calm.length && n % 2 === 0) { r = calm.shift(); round.splice(round.indexOf(r), 1); }
    else { r = round.shift(); at = r.id; if (calm.includes(r)) calm.splice(calm.indexOf(r), 1); }
    n = (n + 1) % 10;
    list.push([r, { at, n }]);
  }
  return list;
}
const others = (l) => l.settling.length + l.later.length > 0;
const asksFrom = async (l, kind) => (l.asks.length > 1 ? (await hourlyTurn(kind + "_asks")).at : "");
const asksSave = async (l, kind, asked, at) => { if (asked && asked < l.asks.length) await hourlyTurnSave(kind + "_asks", { at, n: 0 }).catch(e => console.error("where the round of questions stands was not saved", e && e.message)); };
// a list read page by page, oldest first, until the hour's batch is full of rows nothing is known against. Each page starts
// where the one before ended, and only an empty page is the end: one answer holds at most what Supabase's "Max rows"
// allows (1,000 unless changed), and set under a page, a shorter answer was taken for the last one, so the rows after it
// were never read (check of 18 November 2026). The list's order ends with the id (`oldestFirst`): Postgres gives rows of one
// same time in no set order, another one for another page, and a row was then read twice and another not at all (a run
// gives every Order it starts the same time).
const oldestFirst = (col) => `order=${col}.asc,id.asc`;
async function batchOf(table, query, editorOf, hold, aside, bannedLast = false) {
  const into = { ready: [], settling: [], later: [], asks: [] }, seen = new Set();
  for (let p = 0, from = 0; p < PAGES && into.ready.length < BATCH; p++) {
    const page = (await db.select(table, `${query}&limit=${PAGE}&offset=${from}`)) || [];
    if (!page.length) break;
    from += page.length;
    await sortOut(page.filter(r => !seen.has(r.id) && seen.add(r.id)), editorOf, hold, aside, into, bannedLast);
  }
  return into;
}
const ASKED = "the client's bank asked about the payment (an inquiry): no automatic release until it ends";
// Stripe's notices can't be checked (STRIPE_WEBHOOK_SECRET in Netlify can't be a signing secret; the admin page says so): a
// chargeback, or a refund made in the Stripe dashboard, would never reach its Order, so nothing is paid out on a date alone
// until the setting is corrected (check of 26 November 2026: the chargeback's notice was refused and the Order paid out on
// its date). What a person decided goes on: the client's approval, Cuvori's decision, a cancellation.
const NO_NOTICES = "STRIPE_WEBHOOK_SECRET in Netlify can't be a Stripe webhook signing secret, so a chargeback could not reach the Order: automatic payouts wait until it is corrected";
const UNHEARD = "a chargeback or a refund was found at Stripe that no notice had told Cuvori: the Order is not paid out";
const UNASKED_WHY = "Stripe did not say whether the payment has a chargeback or a refund";
const UNRECORDED = "Cuvori's decision is not on record: it waits for the admin to decide again";
const SHORT = "not enough money is held for this part any more: it waits for Cuvori's decision";
// An Order not released because a price increase both sides accepted is not paid in: its payment page may have been paid a
// moment ago (Stripe's notice not in yet). That payment is added now, the same way the webhook does, so it is never lost
// and the Order is released in full on the next run. The page is left open otherwise: the client can still pay it.
// Not paid in: the Order says so (payoutWaits, at the end of the run), as a payout that waits for its freelancer does
// (check of 25 November 2026: it waited in silence, its payout date gone by); just paid: nothing to say.
const OWING = "an accepted price increase is not paid in yet", JUST_PAID = "the price increase was paid a moment ago: released in full on the next run";
async function owing(c) {
  if (isSession(c.stripe_checkout_id)) {
    try {
      const s = await stripe("GET", `/checkout/sessions/${c.stripe_checkout_id}`);
      if (s && s.status === "complete" && s.client_reference_id === c.id && s.payment_intent && s.payment_intent !== c.stripe_payment_intent) {
        await applyPaidSession(s);
        const now = await db.contract(c.id).catch(() => null);
        if (now && owedCents(now) < MIN_TOPUP_CENTS) return JUST_PAID;
      }
    } catch (e) { console.error("checking the price increase's payment page failed for", c.id, e && e.message); }
  }
  return OWING;
}

// Netlify stops a scheduled function after 30 seconds. The run stops starting new work in time, so it never stops in the
// middle of a step, and each part of it gets its turn every hour: what is left waits for the next run (its order: inTurn).
// The notes on payouts that wait come last: they never take the payouts' time.
// The missing ledger lines end before the late payments' refunds and the fees, so a client's refund is made whatever they take (check
// of 26 December 2026: 45 Orders whose lines could never be added took every run's time, and a late refund was never made).
const LIMITS = { orders: 12e3, parts: 17e3, chargebacks: 20e3, lines: 22.5e3, repairs: 25e3, notes: 26e3 };

export default async () => {
  const t0 = performance.now(), over = (part) => performance.now() - t0 > LIMITS[part];
  let waiting = 0;
  // jobs first: open posts past their date become "expired" (the owner can renew; the feed no longer shows them). Needs no Stripe.
  let expired = 0;
  try { expired = Number(await db.rpc("expire_jobs", {})) || 0; } catch (e) { console.error("expire_jobs failed", e.message); }
  if (!escrowEnabled()) return json(200, { skipped: "escrow not configured", expired });
  // Stripe's notices that never reached Cuvori (STRIPE_WEBHOOK_SECRET a signing secret, but not the destination's own; check
  // of 6 December 2026): nothing is paid out on a date then either, and the admin page says so (noticesMissedNote). Stripe or
  // the database not answering: Cuvori can't be sure, so the payouts wait: for what the last run found, or, when it found
  // nothing (or can't be read), until a run can ask again (noticesUnsure; check of 22-23 December 2026: with nothing found
  // before they went out). The last finding is never written over by "could not find out".
  let missed = null;
  if (WEBHOOK_SECRET_OK) {
    let save = true;
    try { missed = await noticesNotReceived(); }
    catch (e) {
      console.error("asking Stripe which notices did not reach Cuvori failed", e && e.message);
      try { missed = await noticesMissedSeen(); save = !missed; } catch { save = false; }
      if (!missed) missed = noticesUnsure();
    }
    if (save) await noticesMissedSave(missed).catch(e => console.error("what the hourly run found about Stripe's notices was not saved", e && e.message));
    await noticesForget().catch(e => console.error("old notes of arrived notices not removed", e && e.message));
  }
  const byDate = WEBHOOK_SECRET_OK && !noticesHeld(missed);   // automatic payouts (on a date alone) only while Stripe's notices get through (not when some are missing, when more are listed than one run reads, or reads in its 4 seconds, or when Cuvori can't be sure)
  const HELD = !WEBHOOK_SECRET_OK ? NO_NOTICES : byDate ? null : missedText(missed);
  if (!byDate) console.error("hourly job:", HELD);
  // "Stripe check failed" notes on unpaid Orders with no new failure for a day (each failure renews its note) or from
  // before notes had a time: nothing needs doing on those — no money was taken — so they leave the admin panel's "Needs
  // a hand" list. "Stripe account check" notes stay until the account is sorted out; other notes are never touched.
  const dayAgo = encodeURIComponent(ago(24 * 60));
  for (const when of [`lt.${dayAgo}`, "is.null"])
    await db.update("contracts", `status=eq.accepted&money_error=like.${encodeURIComponent("Stripe check failed:")}*&money_error_at=${when}`, { money_error: null }).catch(e => console.error("clearing old Stripe check notes failed", e.message));
  const now = new Date().toISOString();
  const done = [], failed = [], skipped = [];
  const aside = (r, why) => (why === "freelancer banned" ? failed : skipped).push({ id: r.id, why });
  // An automatic payout that can't go through says so on its Order, under "Needs a hand" (payoutWaits): the freelancer is
  // banned, or their Stripe setup isn't finished (check of 17 November 2026: it was skipped every hour without a word, and the
  // Order kept promising the payout on a date gone by), or an accepted price increase is not paid in (check of 25 November
  // 2026: the same silence). One set aside while the lists are read (a banned freelancer's, an unpaid increase's) is
  // noted at the end of the run, in the time left (check of 17 November 2026: written while the lists were read, before the
  // run looked at the clock, the notes of 40 such Orders at slow answers left no time for any payout at all).
  const waits = async (c, what, why) => { await payoutWaits(c, what, why === "freelancer banned" ? "banned" : why === OWING ? "increase_unpaid" : why === UNASKED_WHY ? "unasked" : "not_ready").catch(e => console.error("payout note not saved", c && c.id, e && e.message)); };
  const notes = [], noteLater = (c, what, why) => notes.push({ c, what, why });
  // Stripe asked about the Order's own payments right before a payout the hourly run makes (unheardCounted). Not answered: that
  // payout waits for the next hour and its Order says so (check of 24 December 2026: it waited in silence, for good when the
  // question was refused every time); answered: that note goes (unheardCounted).
  const askAbout = async (c, what) => {
    try { return await unheardCounted(c); }
    catch (e) { noteLater(c, what, UNASKED_WHY); throw e; }
  };
  // a payout that failed: said on its Order at the end of the run, unless something says it already (payoutStopped)
  const stopped = [], stoppedLater = (c, what, e) => stopped.push({ c, what, e });
  // due: delivered, the review window over. Not while a chargeback or the bank's inquiry is open on the Order's payment,
  // and not while a price increase both sides accepted is not paid in: closing the Order then would drop the increase
  // for good (the client pays it, or the admin decides). The client's own approval and the admin's decision still work.
  const due = !byDate ? { ready: [], settling: [], later: [], asks: [] } : await batchOf("contracts", `status=eq.delivered&payment_mode=eq.escrow&auto_release_at=lte.${encodeURIComponent(now)}&select=*&${oldestFirst("auto_release_at")}`, c => c.editor,
    c => chargebackOpen(c) ? "chargeback open" : inquiryOpen(c) || owedCents(c) >= MIN_TOPUP_CENTS ? { ask: async () => inquiryOpen(c) && await inquiryStillOpen(c) ? ASKED : owedCents(c) >= MIN_TOPUP_CENTS ? owing(c) : null } : null,
    async (c, why) => { aside(c, why); if (why === "freelancer banned") noteLater(c, "automatic payout", why); });
  // stuck: a release or a decision whose money move failed earlier; not one that started a moment ago. Oldest first; one
  // that still has to pay a freelancer who can't be paid goes with the later ones (it may only need its transfer at Stripe
  // counted), and so does one whose note says why it stopped (inTurn).
  // Cuvori's decision is carried out only once it is on record (its history line): one whose record could not be saved
  // waits for the admin, and the Order's note says so (decisionMissing; check of 2 November: it was carried out anyway)
  const stuck = await batchOf("contracts", `status=in.(releasing,resolving)&payment_mode=eq.escrow&resolved_at=lte.${encodeURIComponent(ago(10))}&select=*&${oldestFirst("resolved_at")}`,
    c => (Number.isInteger(c.split_editor_cents) && c.split_editor_cents > 0 && !c.stripe_transfer_id ? c.editor : null),
    async c => chargebackOpen(c) ? "chargeback open" : await decisionMissing(c) ? UNRECORDED : c.status === "releasing" && !c.resolved_by && !byDate ? { started: HELD } : c.status === "releasing" && !c.resolved_by && inquiryOpen(c) ? { ask: async () => await inquiryStillOpen(c) ? ASKED : null } : null, aside, true);
  // (one order for both lists: up to 50 of each, then the rest while there is room; the later ones of either take turns with
  // each other)
  const firstOf = (l) => l.ready.slice(0, BATCH), restOf = (l) => l.ready.slice(BATCH);
  const work = { ready: [...firstOf(due), ...firstOf(stuck), ...restOf(due), ...restOf(stuck)], settling: [...due.settling, ...stuck.settling], later: [...due.later, ...stuck.later], asks: [...due.asks, ...stuck.asks] };
  let turn = others(work) ? await hourlyTurn("orders") : { at: "", n: 0 }, askAt = await asksFrom(work, "orders"), asks = 0;
  for (const [c, next] of inTurn(work, 2 * BATCH, turn, askAt)) {
    if (over("orders")) { waiting++; continue; }
    if (next) turn = next; else { askAt = c.id; asks++; }
    try {
      if (chargebackOpen(c)) { skipped.push({ id: c.id, why: "chargeback open" }); continue; }
      const wait = c.ask ? await c.ask() : null;
      if (wait && c.status === "releasing") c.held = wait;                 // (started: Stripe may have paid it already)
      else if (wait) { aside(c, wait); if (wait === OWING) noteLater(c, "automatic payout", wait); continue; }
      if (c.held) {
        if (await paidAtStripe(c)) { await settle(c, null, "auto_release", NOT_NOW); done.push(c.id); } else skipped.push({ id: c.id, why: c.held });
        continue;
      }
      // Stripe is asked about the Order's own payments right before it is paid out on a date, or before such a payout that
      // stopped is tried again (askAbout; Stripe not answering: this Order waits for the next hour, and says so)
      if (c.status === "delivered" || (c.status === "releasing" && !c.resolved_by)) {
        const x = await askAbout(c, "automatic payout");
        if (chargebackOpen(x)) { skipped.push({ id: c.id, why: UNHEARD }); continue; }           // (a refund: the step below, or the payout itself, goes by what is held now)
        if (inquiryOpen(x) && await inquiryStillOpen(x)) { skipped.push({ id: c.id, why: ASKED }); continue; }
      }
      const cents = heldCents(c);
      let row = c;
      if (c.status === "delivered") {
        // a refund made in the Stripe dashboard that the Order does not count yet is counted first (its notice did not get
        // through): the Order goes into a dispute as when its notice comes, and is not paid out (check of 13 November 2026)
        if ((await outsideRefundsCounted(c)).status !== "delivered") { skipped.push({ id: c.id, why: "a refund made in the Stripe dashboard was counted first; the Order is in a dispute" }); continue; }
        if (!cents) throw new Error("amount missing");
        if (await isBanned(c.editor)) { await waits(c, "automatic payout", "freelancer banned"); failed.push({ id: c.id, why: "freelancer banned" }); continue; }
        const acct = await orderPayoutAccount(c);
        if (!accountReady(acct)) { await waits(c, "automatic payout", "freelancer account not ready"); failed.push({ id: c.id, why: "freelancer account not ready" }); continue; }
        // Nothing can be paid into the Order once it is closed: its Stripe payment page is closed first. (An accepted price
        // increase not paid in yet keeps the Order out of the list above: closing it would drop the increase for good.)
        if ((await closeCheckout(c)) === "paid") { skipped.push({ id: c.id, why: "a payment has just come in; released on the next run" }); continue; }
        // only while its review period is still over at this moment: the client may have sent it back and the freelancer
        // delivered again since this run read its list (a new period then runs)
        const rows = await db.update("contracts", `id=eq.${c.id}&status=eq.delivered&auto_release_at=lte.${encodeURIComponent(now)}&${moneyUnchanged(c)}`, { status: "releasing", resolution: "release", split_editor_cents: cents, refund_cents: 0, resolved_at: now, auto_release_at: null });
        row = rows && rows[0] || null;
        if (!row) continue;                                               // disputed / sent back / delivered again / paid into meanwhile
        await settle(row, null, "auto_release", true);                     // (Stripe was asked just above)
      } else {
        const ev = c.status === "releasing" ? (c.resolved_by ? "approve" : "auto_release") : (c.resolution === "refund" && c.resolved_by === c.editor ? "cancel_refund" : `resolved_${c.resolution}`);
        // Cuvori's decision carried out here (its first try lost its answer): both sides are told it now, once
        if (ev.startsWith("resolved_")) await announceDecision(row).catch(e => console.error("decision not told", c.id, e && e.message));
        // a payout on a date was asked about just above; what a person approved or decided is asked about by the step itself
        await settle(row, null, ev, ev === "auto_release");
      }
      done.push(c.id);
    } catch (e) { failed.push({ id: c.id, why: e.message }); console.error("auto-release failed for", c.id, e.message); stoppedLater(c, c.status === "delivered" ? "automatic payout" : "settlement", e); }
  }
  await asksSave(work, "orders", asks, askAt);
  if (others(work)) await hourlyTurnSave("orders", turn).catch(e => console.error("where the hourly round stands was not saved", e && e.message));
  // milestones: submitted with the review window over, or approved by the client but never paid out (provider trouble).
  // Only those of protected Orders that can still pay out: a milestone of an Order paid directly is approved and never
  // has a transfer, and those filled the list for good (audit of 31 October). Oldest first, set aside like the Orders above.
  // (a part the Order no longer holds enough for, after a chargeback the bank decided for the client, is set aside: it can't
  // be paid now, and tried every hour it took a place from the others; check of 2 November)
  // (every protected Order still open, page by page until none is left: one answer holds at most what Supabase's "Max rows"
  // allows, 1,000 unless changed, so an answer shorter than asked for is not taken for the last one. Check of 17 November 2026:
  // 2,000 were read in one answer, and the parts of every Order after them were never paid)
  const open = [];
  for (let from = 0, p = 0; p < 50; p++) {
    const page = (await db.select("contracts", `payment_mode=eq.escrow&status=in.(funded,delivered)&select=id,editor,status,currency,chargeback_status,money_error,amount_cents,funded_cents,released_cents,refunded_cents&order=id.asc&limit=1000&offset=${from}`)) || [];
    if (!page.length) break;
    open.push(...page); from += page.length;
  }
  const orderOf = new Map(open.map(c => [c.id, c]));
  const msDue = [], msOwed = [];
  for (let i = 0; i < open.length; i += 100) {
    const list = open.slice(i, i + 100).map(c => c.id).join(",");
    msDue.push(...((await db.select("order_milestones", `order_id=in.(${list})&status=eq.submitted&auto_release_at=lte.${encodeURIComponent(now)}&select=*&order=auto_release_at.asc&limit=${PAGE}`)) || []));
    msOwed.push(...((await db.select("order_milestones", `order_id=in.(${list})&status=eq.approved&transfer_ref=is.null&select=*&order=approved_at.asc&limit=${PAGE}`)) || []));
  }
  const when = (m) => String(m.auto_release_at || m.approved_at || "");
  const byTime = (a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0);
  const msInto = { ready: [], settling: [], later: [], asks: [] };
  // (such a part is said on its Order once, so a person decides it: check of 6 November, it waited without a word)
  // (a part's payout on its date that has started and stopped keeps that date: like an Order's, it does not go on while the bank
  // asks about the payment or Stripe's notices are missing. One the client approved has none, and does. Check of 25 December
  // 2026: the two could not be told apart, and both went on)
  const onItsDate = m => m.status === "submitted" || !!m.auto_release_at;
  const msStop = (m, why) => m.status === "approved" ? { started: why } : why, evOf = m => onItsDate(m) ? "auto_release" : "approve";
  // (a part worth more than its Order holds whose payout has started may be paid at Stripe already, its answer lost, and counted in
  // the Order's total: that is looked up first, in its turn, before anything is said. Check of 26 December 2026: it stayed
  // "approved" for good, and the Order said that money had gone back to the client)
  const msHold = async m => {
    const c = orderOf.get(m.order_id);
    if (chargebackOpen(c)) return "chargeback open";
    if (!byDate && onItsDate(m)) return msStop(m, HELD);
    if (m.amount_cents > heldCents(c)) { if (m.status !== "approved") await noteShortPart(c, m).catch(() => {}); return msStop(m, SHORT); }
    return onItsDate(m) && inquiryOpen(c) ? { ask: async (x) => await inquiryStillOpen(x) ? ASKED : null } : null;
  };
  const msEditor = m => (orderOf.get(m.order_id) || {}).editor, msNote = m => (orderOf.get(m.order_id) || {}).money_error;
  await sortOut(byDate ? msDue.sort(byTime) : [], msEditor, msHold, async (m, why) => { aside(m, why); if (why === "freelancer banned") noteLater(orderOf.get(m.order_id) || { id: m.order_id }, `milestone ${m.id}`, why); }, msInto, false, msNote);
  // (a part the client approved is tried after the others also when its freelancer is banned: its payout may be at Stripe
  // already, its answer lost, and is then counted; no new payout is made while the ban lasts. Check of 7 November)
  await sortOut(msOwed.sort(byTime), msEditor, msHold, aside, msInto, true, msNote);
  let msTurn = others(msInto) ? await hourlyTurn("parts") : { at: "", n: 0 }, msAskAt = await asksFrom(msInto, "parts"), msAsks = 0;
  for (const [m, next] of inTurn(msInto, BATCH, msTurn, msAskAt)) {
    if (over("parts")) { waiting++; continue; }
    if (next) msTurn = next; else { msAskAt = m.id; msAsks++; }
    try {
      let c = await db.contract(m.order_id);
      if (!c || c.payment_mode !== "escrow" || !["funded", "delivered"].includes(c.status)) continue;
      if (chargebackOpen(c)) { skipped.push({ id: m.id, why: "chargeback open" }); continue; }
      const wait = m.ask ? await m.ask(c) : null;
      if (wait && m.status === "approved") m.held = wait; else if (wait) { skipped.push({ id: m.id, why: wait }); continue; }
      if (m.held) {
        if (await paidAtStripe(c, m.id)) { await releaseMilestone(c, m, null, evOf(m), NOT_NOW); done.push(m.id); continue; }
        if (m.held === SHORT) await noteShortPart(c, m).catch(() => {});
        skipped.push({ id: m.id, why: m.held });
        continue;
      }
      // (Stripe is asked about the Order's own payments right before the part is paid, as for a whole Order above)
      c = await askAbout(c, `milestone ${m.id}`);
      if (chargebackOpen(c) || !["funded", "delivered"].includes(c.status)) { skipped.push({ id: m.id, why: UNHEARD }); continue; }
      if (onItsDate(m) && inquiryOpen(c) && await inquiryStillOpen(c)) { skipped.push({ id: m.id, why: ASKED }); continue; }
      // a part the client approved may have its payout at Stripe already (its answer was lost): it is counted whatever the
      // freelancer's ban or account (the payout step finds it before it checks them, and makes no new one while they stop
      // it). Checked first here, while banned, it stayed uncounted, and a decision then recorded amounts that never moved
      // (check of 7 November)
      if (m.status !== "approved") {
        if (await isBanned(c.editor)) { await waits(c, `milestone ${m.id}`, "freelancer banned"); failed.push({ id: m.id, why: "freelancer banned" }); continue; }
        const acct = await orderPayoutAccount(c);
        if (!accountReady(acct)) { await waits(c, `milestone ${m.id}`, "freelancer account not ready"); failed.push({ id: m.id, why: "freelancer account not ready" }); continue; }
      }
      await releaseMilestone(c, m, null, evOf(m), true);   // (Stripe was asked just above)
      done.push(m.id);
    } catch (e) { failed.push({ id: m.id, why: e.message }); console.error("milestone auto-release failed for", m.id, e.message); stoppedLater({ id: m.order_id }, `milestone ${m.id}`, e); }
  }
  await asksSave(msInto, "parts", msAsks, msAskAt);
  if (others(msInto)) await hourlyTurnSave("parts", msTurn).catch(e => console.error("where the hourly round stands was not saved", e && e.message));
  // The three chargeback lists below are each read in a fixed order, and worked the one that failed least first; one that has
  // failed for a day is tried after 1, 2, 4, 8 and 16 hours, then daily (retryOrder). Before, each took any 20 Orders, so 20
  // that failed for ever (re-payments to banned freelancers, say) hid every later one (check of 2 November).
  const list = async (kind, query, keep) => {
    const rows = await db.select("contracts", `${query}&order=id.asc&limit=${RETRY_READ}`).catch(() => null);
    return retryOrder(kind, (rows || []).filter(keep), { whole: !!rows && rows.length < RETRY_READ });
  };
  const still = async (id, which) => { const x = await db.contract(id).catch(() => null); return !!x && which(x); };
  // chargebacks whose pull-back from the freelancer did not go through at the time (provider said no, or did not answer)
  const pullBack = (x) => String(x.money_error || "").startsWith("chargeback:");
  const pullBacks = await list("pullback", "chargeback_status=eq.open&payment_mode=eq.escrow&money_error=like.chargeback:*&select=id,chargeback_id,money_error", pullBack);
  for (const c of pullBacks.list) {
    if (over("chargebacks")) { waiting++; continue; }
    try { const r = await coverChargeback(c.id, c.chargeback_id); done.push(c.id); await (r && pullBack(r) ? pullBacks.failed(c.id) : pullBacks.ok(c.id)); }
    catch (e) { failed.push({ id: c.id, why: e.message }); console.error("pull-back retry failed for", c.id, e.message); await pullBacks.failed(c.id); }
  }
  // freelancers still owed a re-payment after a won chargeback (the provider could not pay at the time), also while the
  // Order still holds money for its other parts (check of 2 November: waiting for the Order to close could freeze it)
  const repayOwed = (x) => String(x.money_error || "").startsWith("chargeback won");
  const owed = await list("repay", "chargeback_status=eq.won&payment_mode=eq.escrow&money_error=like.chargeback%20won*&select=*", repayOwed);
  for (const c of owed.list) {
    if (over("chargebacks")) { waiting++; continue; }
    try {
      if (await repayWon(c)) { done.push(c.id); await owed.ok(c.id); }
      else if (await still(c.id, repayOwed)) { failed.push({ id: c.id, why: c.money_error }); await owed.failed(c.id); }
      else await owed.ok(c.id);
    }
    catch (e) { failed.push({ id: c.id, why: e.message }); console.error("re-payment retry failed for", c.id, e.message); await owed.failed(c.id); }
  }
  // Cuvori's decisions not told to both sides yet (the database refused it at the time): told now, once
  if (!over("chargebacks")) { try { await tellDecisions(() => over("chargebacks")); } catch (e) { console.error("telling decisions failed", e && e.message); } }
  // parts whose payout is in the books but whose "paid out" mark could not be saved then: marked now (check of 8 November)
  if (!over("chargebacks")) { try { await markCountedParts(() => over("chargebacks")); } catch (e) { console.error("marking counted parts failed", e && e.message); } }
  // the bank's inquiries noted on any Order, also one closed or paid out already (the lists above only look at Orders still
  // waiting for their automatic release): Stripe is asked, and one that ended without a notice, or was noted after it had
  // ended (its notices came out of order), has its note removed (check of 7 November: such a note stayed for good)
  const asked = await list("inquiry", `payment_mode=eq.escrow&money_error=like.${encodeURIComponent("*" + INQUIRY_HEAD + "*")}&select=*`, inquiryOpen);
  for (const c of asked.list) {
    if (over("chargebacks")) { waiting++; continue; }
    try { await ((await inquiryStillOpen(c)) ? asked.failed(c.id) : asked.ok(c.id)); }
    catch (e) { failed.push({ id: c.id, why: "inquiry: " + e.message }); console.error("checking an inquiry failed for", c.id, e.message); await asked.failed(c.id); }
  }
  // chargebacks recorded as open: Stripe is asked whether the bank has decided, so a decision whose notice never came does not
  // freeze the Order for good (chargebackDecided; one the bank is still deciding is asked about less often after a day)
  const openCb = await list("cbopen", "chargeback_status=eq.open&payment_mode=eq.escrow&select=id,chargeback_id,paid_mode", x => !!x.chargeback_id);
  for (const c of openCb.list) {
    if (over("chargebacks")) { waiting++; continue; }
    try { if (await chargebackDecided(c)) { done.push(c.id); await openCb.ok(c.id); } else await openCb.failed(c.id); }
    catch (e) { failed.push({ id: c.id, why: "open chargeback: " + e.message }); console.error("asking Stripe about an open chargeback failed for", c.id, e.message); await openCb.failed(c.id); }
  }
  // a second chargeback noted on an Order whose recorded one is decided (Stripe could not be asked at the time, or the
  // re-payment above had to go first): taken over now, so it is handled and the Order's money moves again once it is. (One
  // still waiting for that re-payment has nothing to do this hour; one whose note is still there after its try counts as
  // failing.) And one taken over that could not be finished (recorded, then one database answer did not come): it is the
  // Order's open chargeback and its note still names it; finished now (check of 6 November: frozen for good).
  const otherCb = (x) => hasNote(x.money_error, n => OTHER_CB.test(n)) && (x.chargeback_status !== "open" || takeoverUnfinished(x));
  const noted = await list("nextcb", `chargeback_status=in.(won,lost,open)&payment_mode=eq.escrow&money_error=like.${encodeURIComponent("*chargeback *also*on payment *")}&select=id,money_error,chargeback_status,chargeback_id`, x => otherCb(x) && !repayOwed(x));
  for (const c of noted.list) {
    if (over("chargebacks")) { waiting++; continue; }
    try { await nextChargeback(c.id); done.push(c.id); await ((await still(c.id, otherCb)) ? noted.failed(c.id) : noted.ok(c.id)); }
    catch (e) { failed.push({ id: c.id, why: "next chargeback: " + e.message }); console.error("taking over the next chargeback failed for", c.id, e.message); await noted.failed(c.id); }
  }
  // first payments counted on their Order whose ledger line could not be saved: added from Stripe's record, and their
  // card-fee surplus sent back (refunds, a chargeback and the surplus all go by that line)
  let linesAdded = 0, feesSettled2 = 0;
  // (feeOnce: what Stripe says about its Fees report is read once for the whole run, also for the late payments and the first and
  // top-up lines: 20 late payments waiting for their fee asked 20 times over)
  const feeOnce = {};
  // (one that would start too late waits for the next run, and each looks at the clock before every Order: what is left waits too.
  // Check of 26 December 2026: only the start was looked at, and after an hour without the database, 80 Orders whose lines
  // were missing kept the run at slow answers past the 30 seconds: it was cut off, and what comes after was not done)
  const repair = async (why, fn, end = "repairs") => { if (over(end)) { waiting++; return null; } try { const r = await fn(() => over(end), feeOnce); failed.push(...r.failed); waiting += r.waiting || 0; return r; } catch (e) { failed.push({ id: null, why: why + ": " + e.message }); console.error(why + " check failed", e.message); return null; } };
  linesAdded += ((await repair("first payment lines", repairFirstLines, "lines")) || {}).added || 0;
  // top-ups at today's prices counted on their Order whose ledger line could not be saved: the same, from Stripe's record
  linesAdded += ((await repair("top-up lines", repairTopupLines, "lines")) || {}).added || 0;
  // payout lines (a milestone's payout, a re-payment after a won chargeback) that could not be saved: added the same way
  linesAdded += ((await repair("payout lines", repairPayoutLines, "lines")) || {}).added || 0;
  // Orders at the new prices: any ledger line of any kind their totals count but their books don't show (a top-up, a payout,
  // a pull-back, a refund, a lost chargeback), added from Stripe's record, so the ledger check's line_missing clears by itself
  linesAdded += ((await repair("ledger lines (new prices)", repairPlan2Lines, "lines")) || {}).added || 0;
  // Orders in parts that hold nothing any more and are owed nothing, still open (their last payout's closing write was not
  // answered, or a chargeback took the money for the parts left): closed, both price plans (check of 2 November)
  await repair("Orders that hold nothing", closeEmptyOrders, "lines");
  // late payments charged but not back on the card yet (Stripe refused the refund, or did not answer): tried again until
  // the money is back; Stripe itself stops sending them again after about 3 days. Before the card fees below: a client's
  // whole payment goes back before anyone's card-fee surplus or Cuvori's own fee records (check of 2 November)
  const lateRefunded = ((await repair("late payments", retryLateRefunds)) || {}).done || 0;
  // and Stripe's real fee on their payments (Cuvori's cost: nothing goes back to the client for card costs), once it is known
  feesSettled2 = ((await repair("fees (new prices)", recordPlan2Fees)) || {}).done || 0;
  // payments whose processing-fee surplus has not gone back to the card yet (the provider's fee was not known at the
  // time, or the refund failed); older than a couple of minutes so it never races the payment being recorded
  // (the 200 oldest and the 50 newest: payments that can never settle, a charged-back one, never keep a newer one from being
  // looked at; what has failed least goes first, and one that has failed for a day waits longer each time)
  let feesSettled = 0;
  const feeRows = async (dir, n) => (await db.select("order_payments", `kind=eq.fund&status=eq.succeeded&provider=eq.stripe&fee_refund_cents=is.null&created_at=lt.${encodeURIComponent(ago(2))}&select=*&order=created_at.${dir}&limit=${n}`).catch(() => [])) || [];
  const feeTries = await retryStates("fee");
  const unsettled = [...new Map([...(await feeRows("asc", 200)), ...(await feeRows("desc", 50)).reverse()].map(r => [r.id, r])).values()]
    .filter(r => retryDue(feeTries.get(r.id))).sort((a, b) => retryTries(feeTries.get(a.id)) - retryTries(feeTries.get(b.id)));
  for (const row of unsettled) {
    if (over("repairs")) { waiting++; continue; }
    const st = feeTries.get(row.id);
    let c = null;
    try {
      c = await db.contract(row.order_id); if (!c) continue;
      if ((await settleFee(c, row, feeOnce)) !== "pending") { feesSettled++; await retryDone("fee", row.id, st); }
      else if (Date.now() - Date.parse(row.created_at) > FEE_WAIT_MS) {
        await retryLater("fee", row.id, st).catch(() => {});                            // 4 days and Stripe's fee still not known: counts as failing
        await noteFeeUnknown(c, row).catch(e => console.error("fee note", c.id, e && e.message));   // and the Order says so, once
      }
    }
    catch (e) {
      failed.push({ id: row.order_id, why: "fee: " + e.message }); console.error("fee settle retry failed for", row.order_id, e.message); await retryLater("fee", row.id, st).catch(() => {});
      // still failing 4 days on (Stripe refusing Cuvori's key access to its reports, a report Cuvori can't read, a refund Stripe
      // refused): the Order gets the same one note, saying why (check of 10 December 2026: said only in the Netlify log)
      if (c && Date.now() - Date.parse(row.created_at) > FEE_WAIT_MS) await noteFeeUnknown(c, row, e).catch(x => console.error("fee note", c.id, x && x.message));
    }
  }
  // money Stripe still holds apart for closed Orders (funds segregation; nothing to do for an Order never paid that way)
  const heldApart = await repair("money held apart", sweepHeldApart);
  // last, the notes on the payouts set aside above (oldest first): one already there costs nothing, and those left when
  // the time is up are written the next hour
  for (const n of notes) {
    if (over("notes")) { waiting++; continue; }
    await waits(n.c, n.what, n.why);
  }
  for (const s of stopped) {
    if (over("notes")) { waiting++; continue; }
    await payoutStopped(s.c, s.what, s.e).catch(e => console.error("payout note not saved", s.c.id, e && e.message));
  }
  // and the notes of payouts that do not wait any more
  await oldNotesGone(() => over("notes")).catch(e => console.error("old payout notes not removed", e && e.message));
  // One line in the log when something failed or was left for the next hour (its time was up): Netlify keeps nothing a
  // scheduled function sends back, so the answer below was read by nobody, and payouts put off hour after hour showed
  // nowhere (check of 18 November 2026). A payout that waits for its freelancer (banned, Stripe setup not finished) is no
  // failure here: its Order says so, and the log names it each hour.
  const forFreelancer = (f) => f && (f.why === "freelancer banned" || f.why === "freelancer account not ready");
  const broke = failed.filter(f => !forFreelancer(f));
  if (broke.length || waiting)
    console.error(`hourly run summary: ${broke.length} failed, ${waiting} left for the next hour${waiting ? " (its time was up)" : ""}, ${done.length} done` +
      (broke.length ? `; failed: ${broke.slice(0, 5).map(f => `${f.id || "-"} (${String(f.why || "").slice(0, 120)})`).join(", ")}${broke.length > 5 ? ` and ${broke.length - 5} more` : ""}` : ""));
  return json(200, { released: done, failed: failed.length, failures: failed.slice(0, 20), skipped, ...(byDate ? {} : { held: HELD }), expired, feesSettled: feesSettled + feesSettled2, linesAdded, lateRefunded, waiting,
    ...(heldApart && heldApart.done ? { heldApartReleased: heldApart.done } : {}) });
};
