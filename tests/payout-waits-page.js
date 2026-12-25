// Third check of 24 December 2026 (update 91 on GitHub), on the page: what both sides of an Order read when a payout on its date waits.
// SETUP.md said both read that it waits for Cuvori; they only did after an approval or a decision. On an Order handed in, and for a
// part, both read "the money is released automatically on <a date gone by>", and nothing said why it had not come. Now they read
// that Cuvori has to check it, and no date gone by; nothing changes while the date is ahead, when no note says a payout waits, or for
// another note that does not hold up a payout; and while a chargeback is open no date is promised at all.
// Check of 25 December 2026 (update 92 on GitHub): a payout three hours late with no note on its Order (Stripe's notices not reaching
// Cuvori hold up every automatic payout, and only the admin page said so) reads the same; one that waits for its card money to settle
// says that, also for a part and an Order handed in.
// Run: node tests/payout-waits-page.js   (TARGET=<folder> checks another copy)
const { chromium } = require('playwright'); const fs=require('fs'), path=require('path');
const log=[]; const ok=(c,m)=>log.push((c?'PASS ':'FAIL ')+m);
const root=process.env.TARGET?path.resolve(process.env.TARGET):path.resolve(__dirname,'..');   // the copy under test (TARGET), else this one
const html=fs.readFileSync(root+'/index.html','utf8'), lib=fs.readFileSync(root+'/netlify/lib/cuvori.mjs','utf8');
const LANGS=['en','de','ru','lt','es','pl','uk'];
const moneyTexts=()=>{ const a=html.indexOf('const T_MONEY'), b=html.indexOf('for(const code in T_MONEY)',a); if(a<0||b<0) return null; return new Function(html.slice(a,b)+';return T_MONEY;')(); };
// the server's own sentence, as netlify/lib/cuvori.mjs writes it into the Order's note
const said=(name)=>{ const m=new RegExp(`^const ${name} = "([^"]*)";`,'m').exec(lib); return m?m[1]:''; };
const NOT_READY=said('NOT_READY'), SETTLING=said('SETTLING'), REFUND_SETTLING=said('REFUND_SETTLING'), BANNED=said('BANNED');
const step=(what,text)=>`Money step stopped (${what}): ${text}`;
// a text of the page's main table (en, de, ru, lt, es, pl, uk, in that order)
const pageText=(key,l)=>([...html.matchAll(new RegExp(`\\b${key}:"([^"]*)"`,'g'))].map(m=>m[1]))[LANGS.indexOf(l)]||'\u0000missing '+key;

const UNASKED=said('UNASKED'), HOUR=1/24;

(async () => {
  const TM=moneyTexts();
  ok(!!TM&&!!UNASKED&&!!NOT_READY&&!!BANNED,'the texts and the server\'s sentences are found');
  const b=await chromium.launch(); const ctx=await b.newContext({viewport:{width:1400,height:900}});
  await ctx.addInitScript(fs.readFileSync(root+'/mock-supabase.js','utf8'));
  await ctx.route('**/supabase.min.js', r=>r.fulfill({status:200,body:'/* mocked */',contentType:'application/javascript'}));
  const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
  const url='file://'+root+'/index.html';
  try {
    await p.goto(url); await p.waitForTimeout(500);
    const clear=async()=>{ await p.evaluate(()=>document.querySelector('#modalRoot').innerHTML=''); };
    const signUp=async(name,email)=>{ await p.goto(url+'#create-account'); await p.waitForTimeout(300); await p.fill('#suName',name); await p.fill('#suEmail',email); await p.fill('#suPass','password123'); await p.check('#suAgree'); await p.click('[data-auth-signup]'); await p.waitForTimeout(900); };
    const signOut=async()=>{ await clear(); await p.goto(url+'#account'); await p.waitForTimeout(300); await p.click('#signOutBtn'); await p.waitForTimeout(400); };
    const signIn=async(email)=>{ await p.goto(url+'#create-account'); await p.waitForTimeout(300); await p.click('#authSeg [data-auth="signin"]'); await p.waitForTimeout(200); await p.fill('#siEmail',email); await p.fill('#siPass','password123'); await p.click('[data-auth-signin]'); await p.waitForTimeout(1300); };
    await signUp('Ana','ana@test.com'); await signOut(); await signUp('Bo','bo@test.com');
    const DAY=86400000, at=(d)=>new Date(Date.now()+d*DAY).toISOString(), gone=at(-3), ahead=at(5);
    const auto=(s)=>step('automatic payout',s), partNote=(s)=>step('milestone 00000000-0000-4000-8000-000000000001',s), REFUND='Refund of 5.00 EUR made outside Cuvori on payment pi_x; the order holds 5.00 less than before';
    const D=(d,more={})=>({delivered_at:at(-10), auto_release_at:d, delivery_url:'https://example.com/final', ...more}), P=(status,d)=>({part:{status, auto_release_at:d||null, submitted_at:status==='pending'?null:at(-9)}});
    // [name, status, the Order's note, the rest, Cuvori has to check it, a date is promised, its own Stripe setup hint, still settling]
    const CASES=[
      ['handed in, Stripe did not answer','delivered',auto(UNASKED),D(gone),1,0],
      ['handed in, freelancer banned','delivered',auto(BANNED),D(gone),1,0],
      ['handed in, meaning only','delivered',undefined,D(gone,{money_note:'other'}),1,0],
      ['handed in, Stripe setup not finished','delivered',auto(NOT_READY),D(gone),0,0,1],
      ['handed in, two hours late, no note','delivered',null,D(at(-2*HOUR)),0,1],
      ['handed in, an hour late, a note','delivered',auto(UNASKED),D(at(-HOUR)),1,0],
      ['handed in, an hour late, Stripe setup not finished','delivered',auto(NOT_READY),D(at(-HOUR)),0,0,1],
      ['part, an hour late, a note','funded',partNote(UNASKED),P('submitted',at(-HOUR)),1,0],
      ['handed in, four hours late, no note','delivered',null,D(at(-4*HOUR)),1,0],
      ['handed in, three days late, no note','delivered',null,D(gone),1,0],
      ['handed in, card money settling','delivered',auto(SETTLING),D(gone),0,0,0,1],
      ['handed in, card money settling, date ahead','delivered',step('settlement',SETTLING),D(ahead),0,1],
      ['handed in, date ahead, another note','delivered',REFUND,D(ahead),0,1],
      ['handed in, date ahead, chargeback open','delivered',null,D(ahead,{chargeback_status:'open',chargeback_id:'du_x',chargeback_cents:10000}),0,0],
      ['handed in, date gone by, chargeback open, a note','delivered',auto(UNASKED),D(gone,{chargeback_status:'open',chargeback_id:'du_x',chargeback_cents:10000}),0,0],
      ['handed in, increase not paid in','delivered',auto(UNASKED),D(gone,{amount_cents:15000}),0,0],
      ['part approved, Stripe did not answer','funded',partNote(UNASKED),P('approved'),1,0],
      ['part on its date, Stripe did not answer','funded',partNote(UNASKED),P('submitted',gone),1,0],
      ['part on its date, Stripe setup not finished','funded',partNote(NOT_READY),P('submitted',gone),0,0,1],
      ['part, two hours late, no note','funded',null,P('submitted',at(-2*HOUR)),0,1],
      ['part, four hours late, no note','funded',null,P('submitted',at(-4*HOUR)),1,0],
      ['part approved, card money settling','funded',partNote(SETTLING),P('approved'),0,0,0,1],
      ['part approved, no note','funded',null,P('approved'),0,0],
      ['part not handed in, no note','funded',null,P('pending'),0,0],
      ['part, date ahead, another note','funded',REFUND,P('submitted',ahead),0,1],
      ['part, date ahead, chargeback open','funded',null,{...P('submitted',ahead),chargeback_status:'open',chargeback_id:'du_x',chargeback_cents:10000},0,0],
      ['part not handed in, another note','funded',REFUND,P('pending'),0,0],
      ['no parts, in progress, another note','funded',REFUND,{},0,0],
      ['approved, Stripe did not answer','releasing',step('settlement',UNASKED),{},1,0] ];
    await p.evaluate((CASES)=>{ const db=window.__mockdb; const ana=db.profiles.find(x=>x.email==='ana@test.com').id, bo=db.profiles.find(x=>x.email==='bo@test.com').id; const now=new Date().toISOString();
      const [ua,ub]=[ana,bo].sort(); db.conversations.push({id:'cv-notes', user_a:ua, user_b:ub, created_at:now, last_message_at:now});
      CASES.forEach(([name,status,note,more],i)=>{ const m={...more, has_milestones:!!more.part}; const id='c-notes-'+i;
        db.contracts.push({id, conversation_id:'cv-notes', editor:bo, client:ana, proposed_by:ana, title:'Notes: '+name, description:'', price:100, currency:'EUR', pricing:'project', revisions:2, status, payment_mode:'escrow', amount_cents:10000, funded_cents:10000, released_cents:0, refunded_cents:0, terms:{}, terms_version:1, accepted_version:1, client_accepted_version:1, freelancer_accepted_version:1, accepted_at:now, created_at:new Date(Date.now()-i*1000).toISOString(), changes_used:0, amendments:0, money_error:note, ...m, part:undefined});
        if(m.part) db.order_milestones.push({id:'m-'+i, order_id:id, position:1, title:'Part one', amount_cents:10000, created_at:now, transfer_ref:null, ...m.part});
        }); }, CASES);
    const open=async(name)=>{ await clear(); await p.goto(url+'#orders'); await p.waitForTimeout(800);
      if(await p.locator('.modal.locked [data-avpick="open"]').count()){ await p.click('.modal.locked [data-avpick="open"]'); await p.waitForTimeout(500); }
      const row=p.locator('#contractsList .c-row',{hasText:'Notes: '+name}).first(); if(!(await row.count())) return '';
      await row.click(); await p.waitForTimeout(800); return (await p.textContent('#modalRoot')).replace(/\s+/g,' '); };
    const T=(l,k)=>TM?TM[l][k]:'\u0000missing '+k, has=(txt,k,l='en')=>!!TM&&txt.includes(T(l,k));
    const promises=(txt,l='en')=>['es_autoRelease','es_editorDeliveredHint'].some(k=>txt.includes((T(l,k)||pageText(k,l)).split('{d}')[0]));
    for(const [side,email] of [['freelancer','bo@test.com'],['client','ana@test.com']]){
      if(side==='client'){ await signOut(); await signIn(email); }
      for(const [name,,,,check,date,setup,settle] of CASES){ const x=await open(name), c=has(x,'es_moneyCheck'), d=promises(x), s=has(x,side==='freelancer'?'es_flNotReadyHint':'es_clNotReadyHint'), w=x.includes(T('en','es_settling')||pageText('es_settling','en'));
        ok(x&&c===!!check&&d===!!date&&s===!!setup&&w===!!settle,`${side}, ${name}: Cuvori has to check it ${c?'said':'not said'} (must: ${check?'said':'not said'}), an automatic date ${d?'promised':'not promised'} (must: ${date?'promised':'not promised'})${setup?`, the Stripe setup ${s?'said':'NOT SAID'}`:s?', THE STRIPE SETUP SAID':''}${settle?`, still settling ${w?'said':'NOT SAID'}`:w?', STILL SETTLING SAID':''}`); }
    }
    for(const l of ['de','lt']){ await p.evaluate((l)=>document.querySelector(`[data-lang="${l}"]`).click(),l); await p.waitForTimeout(400); const x=await open(CASES[0][0]); ok(x&&has(x,'es_moneyCheck',l)&&!promises(x,l),`in ${l==='de'?'German':'Lithuanian'}: Cuvori has to check it, no date gone by`); }
    await p.evaluate(()=>document.querySelector('[data-lang="en"]').click());
    ok(errs.length===0,'no page errors '+errs.join(' | '));
  } catch(e){ log.push('CRASH '+e.message.split('\n')[0]); }
  await b.close();
  console.log(log.join('\n')); const f=log.filter(l=>!l.startsWith('PASS')).length; console.log(`\n${log.length-f}/${log.length} passed`); process.exit(f?1:0);
})();
