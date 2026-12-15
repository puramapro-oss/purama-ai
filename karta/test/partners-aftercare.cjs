// Browser checks against self-contained example and the actual delivery component.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {mkdir,writeFile}=require('node:fs/promises');
const {join}=require('node:path');
(async()=>{
  const {renderAftercare}=await import('../scripts/partners/aftercare.mjs');
  const {placementPreview,decorate}=await import('../scripts/partners/placement.mjs');
  const {buildDelivery}=await import('../scripts/partners/delivery.mjs');
  const {hostPreview}=await import('../scripts/partners/host.mjs');
  const output=process.env.QA_OUTPUT;
  const visitor={product:'PURAMA ONE',percent:50,months:1};
  const link='https://purama.example.org/affiliate?ref=opaqueDemoToken_123';
  const demo=renderAftercare(placementPreview(visitor,link,'2027-02-15T12:00:00Z'));
  assert.ok(!demo.includes(link));
  if(output){
    await mkdir(output,{recursive:true});
    await writeFile(join(output,'PURAMA_Apres_paiement.html'),demo);
  }
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true});
  const profile={name:'Atelier du Lison',kind:'entreprise',sector:'atelier',city:'Frasne',products:['site','app'],
    origin:'https://atelier.example.org',approvalRef:'test-only',summary:'De la révision aux petites réparations.',
    location:'Sur rendez-vous',hours:'Du mardi au samedi, 9 h à 18 h',
    services:[{title:'Révision',description:'Vérification complète',path:'/revision'},
      {title:'Roues',description:'Dévoilage et réglage',path:'/roues'}],
    links:{support:'/contact',booking:'/rendez-vous',members:'/espace',legal:'/mentions-legales',privacy:'/confidentialite'}};
  const now=Date.now();
  const files=decorate(buildDelivery(profile),{visitor,affiliateUrl:link,surfaces:['app'],
    startsAt:new Date(now-60000).toISOString(),endsAt:new Date(now+3600000).toISOString()});
  let live;
  try{
    live=await hostPreview({files,maxBytes:2000000,canRead:async()=>true,expiresAt:new Date(now+180000).toISOString()});
    const origin=new URL(live.url).origin;
    for(const width of [320,390,1280]){
      const p=await browser.newPage({viewport:{width,height:844},reducedMotion:'reduce'});
      p.setDefaultTimeout(4500);
      const issues=[];
      p.on('pageerror',err=>issues.push(err.message));
      await p.route('**/*',r=>{
        if(new URL(r.request().url()).origin===origin)return r.continue();
        issues.push('Unexpected request');return r.abort();
      });
      const fits=async()=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      const shot=async label=>{if(output)await p.screenshot({path:join(output,label+'-'+width+'.png'),fullPage:true});};
      const price=async expected=>assert.equal(await p.textContent('#amount'),expected+' € HT');
      await p.setContent(demo);
      await fits();await shot('proposal');
      assert.ok(await p.isDisabled('#approve'));
      for(const field of ['site','app'])assert.ok(!await p.isChecked('#'+field));
      await p.click('#preview .p-offer a');
      assert.match(await p.textContent('#visitor'),/Aucun clic/);
      for(const action of ['later','refuse']){
        await p.click('#'+action);await price('199,00');
        assert.ok(await p.isHidden('#placement'));
        await p.check('#site');
      }
      await p.click('#approve');await price('99,50');
      await p.click('#view-app');assert.ok(await p.isHidden('#placement'));
      await p.check('#app');await p.click('#approve');await price('99,50');
      await fits();await shot('approved');
      await p.uncheck('#site');await p.click('#approve');await price('99,50');
      await p.click('#view-site');assert.ok(await p.isHidden('#placement'));
      await p.click('#view-app');assert.ok(await p.isVisible('#placement'));
      await p.click('#withdraw');await price('199,00');assert.ok(await p.isHidden('#placement'));
      await p.click('summary');await fits();
      await p.clock.install({time:now});
      await p.goto(live.url);
      assert.equal(await p.locator('.p-offer').count(),0);
      await p.getByText('Ouvrir l’application').click();
      const ad=p.locator('.p-offer a');
      await ad.waitFor();
      assert.equal(await ad.getAttribute('href'),link);
      assert.match(await ad.getAttribute('rel'),/sponsored/);
      await ad.focus();
      await fits();await shot('partner');
      await p.clock.fastForward(3605000);
      assert.equal(await ad.count(),0);
      assert.deepEqual(issues,[]);
      await p.close();
      console.log(width,'choice, refusal, later, changes, revocation, actual app-only offer and expiry passed');
    }
  }finally{await live?.close();await browser.close();}
})().catch(err=>{console.error(err.stack);process.exitCode=1;});
