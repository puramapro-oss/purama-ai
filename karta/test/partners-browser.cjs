const http = require('node:http');
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs=require('node:fs/promises');
(async function() {
  const {renderProject}=await import('../scripts/partners/render.mjs');
  const output=process.env.QA_OUTPUT;
  if(output)await fs.mkdir(output,{recursive:true});
  const projects={
    atelier:['Atelier du Lison','Une précision utile'],
    association:['Le Jardin des Rives','Places insuffisantes'],
    boutique:['Papier / Rive','Dossier déjà ouvert'],
    services:['Des courges et des coquelicots','Devis à préparer'],
  };
  const assets = {};
  for (const [sector,[name]] of Object.entries(projects)) {
    const files=renderProject({name,kind:sector==='association'?'association':'entreprise',sector,city:'Frasne',products:['site','app'],observation:'Exemple fourni par le porteur du projet.',offline:true});
    for (const [key,value] of Object.entries(files)) assets['/'+sector+'/'+key]=value;
  }
  const srv=http.createServer((req,res)=>{
    const mime={html:'text/html; charset=utf-8',js:'application/javascript',css:'text/css',svg:'image/svg+xml',webmanifest:'application/manifest+json'}[req.url.split('.').at(-1)];
    if(!assets[req.url]){res.writeHead(404);res.end();return}
    res.writeHead(200,{'Content-Type':mime,'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self'; form-action 'none'; script-src 'self'",'X-Content-Type-Options':'nosniff'});
    res.end(assets[req.url]);
  });
  await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+srv.address().port;
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true});
  let passes=0;
  try {
    for(const width of [390,1280,320]){
      const ctx=await browser.newContext({viewport:{width,height:844},isMobile:width<450});
      const p=await ctx.newPage();
      const errors=[];
      p.on('pageerror',e=>errors.push(String(e)));
      p.on('console',e=>{if(e.type()==='error')errors.push(e.text())});
      p.on('request',req=>{if(!req.url().startsWith(url+'/'))errors.push(req.url())});
      for (const [sector,[name,title]] of Object.entries(projects)) {
        await p.goto(url+'/'+sector+'/site/index.html');
        assert.equal(await p.locator('header').innerText().then(x=>x.includes(name)),true);
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        if(sector==='association')await p.locator('select').nth(1).selectOption({index:1});
        await p.locator('[type=submit]').click();
        assert.equal(await p.locator('#heading').innerText(),title);
        if(output)await p.screenshot({path:output+'/'+sector+'-'+width+'.png',fullPage:true});
        await p.locator('#switch').click();
        await p.waitForURL(/app\/index.html#/);
        assert.equal(await p.locator('#heading').innerText(),title);
        assert.ok(await p.locator('#next').isVisible());
        assert.ok(await p.locator('[type=reset]').evaluate(el => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return range.getClientRects().length === 1;
        }), 'reset text fits one line');
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        if(output)await p.screenshot({path:output+'/app-'+sector+'-'+width+'.png',fullPage:true});
        await p.locator('[type=reset]').click();
        assert.equal(await p.locator('#result').isVisible(),false);
        await p.locator('select').nth(0).selectOption({index:1});
        await p.locator('[type=submit]').click();
        assert.ok((await p.locator('#answer').innerText()).length>25);
        const updated = await p.locator('#heading').innerText();
        await p.waitForFunction(()=>!!navigator.serviceWorker.controller);
        await ctx.setOffline(true);
        await p.reload();
        assert.equal(await p.locator('#heading').innerText(),updated);
        await ctx.setOffline(false);
        passes++;
      }
      assert.deepEqual(errors,[]);
      console.log(width,'passed',passes);
      await ctx.close();
    }
  } finally {await browser.close();srv.close();}
})().catch(err=>{console.error(err);process.exit(1)});
