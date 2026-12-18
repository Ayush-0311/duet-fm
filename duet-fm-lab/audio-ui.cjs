const {chromium}=require("playwright"),assert=require("node:assert/strict"),fs=require("node:fs");
const base="https://app.test";
(async()=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROME,args:["--mute-audio"]});
 try{
 for(const width of [360,320,390,430]){
  const errors=[];
  const p=await b.newPage({viewport:{width,height:width===320?640:780},isMobile:true,hasTouch:true});
  p.setDefaultTimeout(6000);p.on("pageerror",e=>{console.log(e.message);errors.push(e.message)});
  await p.addInitScript(()=>{window.sent=[];window.prompt=(k,v)=>{
   if(k==="duet")window.sent.push(JSON.parse(v));
   return k==="duet-version"?"12|3.2.1":k==="duet-restore"?"{}":k==="duet-lab"?"off":k==="duet-members"?"[]":"ok";
  }});
  await p.route("**/*",r=>{
    const u=new URL(r.request().url());if(u.origin!==base)return r.abort();
    if(u.pathname.startsWith("/api/"))return r.fulfill({json:{items:[]}});
    const file="assets"+(u.pathname==="/tracks.json"||u.pathname.startsWith("/art/")?u.pathname:"/ui"+(u.pathname==="/"?"/index.html":u.pathname));
    return fs.existsSync(file)?r.fulfill({path:file}):r.abort();
  });
  await p.goto(base);await p.waitForSelector(".daily-zone .text-link");
  assert.equal(await p.title(),"Duet FM");
  assert.equal((await p.locator(".brand").innerText()).replace(/\s/g,""),"DuetFM");
  assert.doesNotMatch(await p.locator("body").textContent(),/\b(Lab|Unofficial)\b/i);
  const box=s=>p.locator(s).first().boundingBox();
  const all=await box(".daily-zone .text-link"),profile=await box("#profile"),header=await box(".daily-zone .subhead");
  assert(all.y>profile.y+profile.height&&all.y>=header.y-1&&all.y+all.height<=header.y+header.height+1&&all.x+all.width<=width);
  if(width===360)await p.screenshot({path:"build/audio-home.png"});
  await p.tap(".daily-zone .text-link");await p.tap("#dismiss");await p.tap("#mix");
  await p.waitForFunction(()=>sent.some(d=>d.play));
  await p.evaluate(()=>window.nativeUpdate("0",2000,true,true,0,62000,true,"Bluetooth · FLAC · 44.1 kHz"));
  await p.tap("#expand");await p.waitForSelector("#audio-format");
  assert.equal(await p.textContent("#audio-format"),"FLAC · 44.1 kHz");
  assert.equal(await p.textContent("#audio-route"),"Bluetooth");
  if(width===360)await p.screenshot({path:"build/audio-deck.png"});
  await p.evaluate(()=>{window.nativeBack();window.scrollTo(0,0)});
  await p.tap("#profile");await p.waitForSelector("#audio-row");
  const profileText=await p.locator("#panel").innerText();
  assert.match(profileText,/Duet FM · Version 3\.2\.1/);
  assert.doesNotMatch(profileText,/\b(Lab|Unofficial)\b/i);
  if(width===360)await p.screenshot({path:"build/profile-311.png"});
  await p.tap("#audio-row");await p.waitForSelector("#bt-offset");
  assert.equal(await p.inputValue("#bt-offset"),"0");
  await p.tap('.bt-bar button:has-text("+25")');
  assert.equal(await p.evaluate(()=>sent.at(-1).btOffset),25);
  await p.evaluate(()=>{const s=document.querySelector("#bt-offset");s.value=100;s.dispatchEvent(new Event("input"));s.dispatchEvent(new Event("change"));});
  assert.equal(await p.textContent("#bt-value"),"+100 ms");
  assert.equal(await p.evaluate(()=>sent.at(-1).btOffset),100);
  assert.equal(await p.evaluate(()=>localStorage.getItem("btOffset")),"100");
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector(".bt-bar").lastChild.getBoundingClientRect().right<=innerWidth));
  if(width===360)await p.screenshot({path:"build/audio-ui.png"});
  await p.tap('.bt-bar button:has-text("Reset")');
  assert.equal(await p.evaluate(()=>sent.at(-1).btOffset),0);
  await p.tap('.pref-choice button:has-text("Clear")');
  assert.equal(await p.evaluate(()=>sent.at(-1).tone),"Clear");
  await p.evaluate(()=>window.nativeUpdate("0",5000,true,true,0,62000,true,"Device · FLAC · 44.1 kHz"));
  assert.equal(await p.textContent("#active-audio"),"Device · FLAC · 44.1 kHz");
  await p.tap("#dismiss");
  await p.tap("#search-tab");await p.fill("#query","Raataan Lambiyan");await p.press("#query","Enter");
  const hit=p.locator("#matches .song-text").first();
  await hit.waitFor();assert.equal(await hit.locator("b").textContent(),"Raataan Lambiyan");
  const artist="Tanishk Bagchi, Jubin Nautiyal, Asees Kaur";
  assert.equal(await hit.locator("small").textContent(),artist);
  assert.doesNotMatch(await p.locator("#results").innerText(),/YouTube|JioSaavn/i);
  if(width===360)await p.screenshot({path:"build/song-search.png"});
  await hit.tap();await p.waitForFunction(()=>sent.at(-1).id==="js:mPTrDSun");
  if(!await p.isVisible("#song-name"))await p.tap("#expand");
  assert.equal(await p.textContent("#song-name"),"Raataan Lambiyan");
  assert.equal(await p.textContent("#artist"),artist);
  assert.doesNotMatch(await p.locator("#deck").innerText(),/YouTube|JioSaavn/i);
  assert.equal(await p.isVisible("#credit"),false);
  if(width===360){await p.waitForTimeout(330);await p.screenshot({path:"build/song-player.png"});}
  assert.deepEqual(errors,[]);await p.close();
  console.log(width+"px profile, See all, route/format, calibration, EQ PASS");
 }
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
