// Local browser qualification. No external URL is opened.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {mkdtemp,rm,mkdir}=require('node:fs/promises');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
(async()=>{
  const {sample}=await import('../scripts/partners/example.mjs');
  const {preview}=await import('../scripts/partners/flow.mjs');
  const {hostPreview}=await import('../scripts/partners/host.mjs');
  const {buildDelivery}=await import('../scripts/partners/delivery.mjs');
  const x=sample();
  const profile={name:x.prospect.name,kind:'entreprise',sector:x.sector,city:x.city,products:x.products,locale:'fr',
    origin:'https://atelier.example.org',approvalRef:'test-only',summary:'De la révision aux petites réparations.',
    location:'Sur rendez-vous',hours:'Du mardi au samedi, 9 h à 18 h',
    services:[{title:'Révision',description:'Vérification complète',path:'/revision'},
      {title:'Roues',description:'Dévoilage et réglage',path:'/roues'}],
    links:{support:'/contact',booking:'/rendez-vous',members:'/espace',legal:'/mentions-legales',privacy:'/confidentialite'}};
  const dir=await mkdtemp(join(tmpdir(),'purama-browser-'));
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true});
  let first,final;
  try{
    first=await preview(dir,async()=>x);
    final=await hostPreview({files:buildDelivery(profile),maxBytes:2000000,canRead:async()=>true,
      expiresAt:new Date(Date.now()+300000).toISOString()});
    const output=process.env.QA_OUTPUT;
    if(output)await mkdir(output,{recursive:true});
    for(const width of [320,390,1280]){
      const p=await browser.newPage({viewport:{width,height:844}});
      p.setDefaultTimeout(5000);
      const issues=[];
      p.on('pageerror',e=>issues.push(e.message));
      await p.route('**/*',route=>{
        const url=route.request().url();
        if(url.startsWith(first.url)||url.startsWith(new URL('./../',final.url).href))return route.continue();
        issues.push('Unexpected request');return route.abort();
      });
      const fits=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.equal((await p.goto(first.url)).status(),200);
      await fits();
      assert.equal(await p.locator('nav a').count(),2);
      await p.locator('nav a').first().click();await p.locator('[type=submit]').click();
      await p.locator('#result').waitFor();
      await p.locator('#switch').click();await p.getByText('Dossier à examiner').waitFor();
      assert.equal((await p.goto(final.url)).status(),200);
      for(const product of profile.products){
        await fits();
        await p.locator('#search').fill('revision');
        assert.equal(await p.locator('article:visible').count(),1);
        assert.equal(await p.locator('article:visible a').getAttribute('href'),profile.origin+'/revision');
        if(product==='app'){
          await p.locator('article:visible .save').click();
          await p.reload();
          await p.locator('#favorites').click();
          assert.equal(await p.locator('article:visible').count(),1);
          assert.equal(await p.locator('article:visible .save').getAttribute('aria-pressed'),'true');
          await p.locator('article:visible .save').click();
          assert.equal(await p.locator('article:visible').count(),0);
          await p.locator('#favorites').click();
          await fits();
        }
        if(output)await p.screenshot({path:join(output,'delivery-'+product+'-'+width+'.png'),fullPage:true});
        if(product==='site')await p.getByText('Ouvrir l’application').click();
      }
      assert.deepEqual(issues,[]);
      await p.close();
      console.log(width,'private estimate, site, app and approved delivery filters passed');
    }
    x.suppressed=true;
    assert.equal((await fetch(first.url)).status,404);
  }finally{
    await first?.close();await final?.close();await browser.close();
    await rm(dir,{recursive:true,force:true});
  }
})().catch(err=>{console.error(err.message);process.exitCode=1;});
