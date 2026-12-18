// Run with node search-delay.cjs using Playwright and a Chromium executable.
const fs=require('node:fs'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const base='https://app.test';
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
 try{
 const p=await b.newPage({viewport:{width:360,height:800},isMobile:true,hasTouch:true});
 p.setDefaultTimeout(11500);
 const errors=[];
 p.on("pageerror",e=>errors.push(e.message));
 await p.addInitScript(()=>{
   window.sent=[];
   window.prompt=(k,v)=>{
     if(k==='duet')sent.push(JSON.parse(v));
     return k==='duet-version'?'17|3.2.6':k==='duet-restore'||k==='duet-stats'?'{}':k==='duet-members'?'[]':k==='duet-lab'?'on':'ok'
   };
   const normal=window.fetch;
   window.fetch=(url,opts)=>{
     if(String(url).includes('/lab-search?'))return new Promise(()=>{});
     return normal(url,opts);
   };
 });
 await p.route('**/*',r=>{
   const u=new URL(r.request().url()),path=u.pathname;
   if(u.origin!==base)return r.abort();
   if(path==='/api/search')return r.fulfill({json:{items:[]}});
   const file='assets'+(path==='/tracks.json'||path.startsWith('/art/')?path:'/ui'+(path==='/'?'/index.html':path));
   return fs.existsSync(file)?r.fulfill({path:file}):r.abort();
 });
 await p.goto(base);await p.click('#search-tab');
 async function type(q){
  await p.evaluate(q=>{
    const input=document.querySelector('#query');
    input.value=q;input.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));
  },q)
 }
 for(const [q,title,time] of [['pal pal','Pal Pal','2:28'],['pasoori','Pasoori (Lyrics)','3:44']]){
   await type(q);
   await p.waitForFunction(t=>document.querySelector('#matches .song-text b')?.textContent===t,title,{timeout:2500});
   assert.equal(await p.locator('#matches .action').first().innerText(),time);
   assert.doesNotMatch(await p.innerText('#results'),/unavailable in Duet FM|Apple Music/i);
 }
 await type('neverresponds');
 await p.waitForFunction(()=>document.querySelector('#search-status').textContent.includes('incomplete'));
 assert(await p.isVisible('#retry-search'));
 await type('pasoori');
 await p.locator('#matches > div > button:first-child').first().click();
 await p.waitForFunction(()=>sent.at(-1)?.play);
 const cmd=await p.evaluate(()=>sent.at(-1));
 assert.equal(Buffer.from(cmd.id.slice(-22),'hex').toString(),'IV_JCpPe3SM');
 assert.equal(cmd.queue.find(t=>t.id===cmd.id)?.duration,224);
 assert(!cmd.queue.some(t=>typeof t.id==="string"&&t.id.endsWith(Buffer.from("5Eqb_-j3FDA").toString("hex"))));
 assert.equal(await p.locator('video,iframe').count(),0);
 assert.deepEqual(errors,[]);
 console.log('PASS: IME, a hung Android search, fast verified results, timeout, recovery and native playback');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
