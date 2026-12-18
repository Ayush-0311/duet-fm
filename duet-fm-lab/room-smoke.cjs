const {chromium}=require("playwright"),fs=require("node:fs"),assert=require("node:assert/strict");
const base=process.env.DUET_URL||"https://duet-fm-together.marvelousverbena512.chatgpt.site";
const hits=q=>fs.readFileSync("build/"+q.replace(/[^a-z]/gi,"")+".tsv","utf8").trim().split(/\r?\n/).map(l=>{
 const [id,d,v,title,artist]=l.split("\t");return {id,duration:Number(d),channelVerified:v==="true",title,artist};
});
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||"C:/Program Files/Google/Chrome/Application/chrome.exe",args:["--mute-audio"]});
 let a,b;
 try{
 a=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 b=await browser.newPage({viewport:{width:360,height:740},isMobile:true,hasTouch:true});
 const errors=[];
 let calls=0;
 for(const p of [a,b]){
 p.setDefaultTimeout(12500);
 p.on("pageerror",e=>{console.log(String(e).slice(0,160));errors.push(e.message)});
 await p.addInitScript(on=>{
  window.sent=[];window.chatReads=[];window.events=[];window.prompt=(k,v)=>{
   if(k==="duet-chat-read")window.chatReads.push(JSON.parse(v));
   if(k==="duet-members")window.events.push(JSON.parse(v));
   if(k==="duet-lab"){if(v!=="read")on=v==="on";return on?"on":"off"}
   if(k==="duet-stats")return "{}";
   if(k==="duet-version")return "17|3.2.6";
   if(k==="duet-restore")return "{}";
   if(k==="duet"){
    const d=JSON.parse(v);
    d.due=performance.timeOrigin+performance.now()+d.waitMs;
    if(d.needReady&&d.play&&d.waitMs>0&&!d.prime&&!sent.some(s=>s.room===d.room&&s.revision===d.revision&&s.needReady)){
     setTimeout(()=>fetch("/api/rooms",{method:"POST",headers:{"X-Duet-Key":d.key,"Content-Type":"application/json"},
      body:JSON.stringify({action:"ready",code:d.room,revision:d.revision})}),200);
    }
    sent.push(d);
   }
   return "ok";
  };
 },p===a||!process.env.TEST_CONSENT);
 await p.route("**/*",async r=>{
  const u=new URL(r.request().url()),path=u.pathname;
  if(u.host==="lrclib.net")return r.fulfill({headers:{"access-control-allow-origin":"*"},json:[
    {artistName:"AFUSIC",trackName:"Pal Pal",duration:209,syncedLyrics:"[00:00]Wrong version"},
    {artistName:"AFUSIC",trackName:"Pal Pal",duration:148,syncedLyrics:"[00:00]Start test\\n[00:25.50]Seek test".replace("\\n","\n")}
  ]});
  if(u.origin!==base)return r.abort();
  if(path==="/api/rooms")return r.continue();
  if(path==="/lab-search"){
   calls++;const q=u.searchParams.get("q");
   if(q==="offline")return r.fulfill({status:503,json:{}});
   return r.fulfill({json:{items:hits(q)}});
  }
  if(path==="/api/search")return r.fulfill({json:{items:[]}});
  const file="assets"+(path==="/tracks.json"||path.startsWith("/art/")?path:"/ui"+(path==="/"?"/index.html":path));
  return fs.existsSync(file)?r.fulfill({path:file}):r.abort();
 });
 }
 await a.goto(base);await a.waitForSelector("#tracks .track");
 await a.waitForSelector(".daily-zone .daily");
 assert.equal(await a.locator(".daily-zone .tile").count(),8);
 await a.click(".daily-zone .text-link");
 assert.equal(await a.locator("#panel .pick").count(),20);
 await a.click("#dismiss");await a.click("#library-tab");
 await a.getByText("Listening stats · 7 & 30 days").click();
 await a.getByText("Listening stats are off.",{exact:false}).waitFor();
 await a.click("#dismiss");await a.click("#search-tab");
 console.log("Daily picks and stats OK");
 async function search(q){await a.fill("#query",q);await a.press("#query","Enter")}
 await search("Pal Pal Afusic");
 async function first(title,duration){
  await a.waitForFunction(t=>document.querySelector("#matches .song-text b")?.textContent===t,title);
  const row=a.locator("#matches > div").first();
  console.log((await row.innerText()).slice(0,140));
  assert.equal(await row.locator("b").innerText(),title);
  assert.doesNotMatch(await a.locator("#results").innerText(),/\b(Lab|Unofficial|YouTube|JioSaavn)\b/i);
  assert.equal(await row.locator(".action").innerText(),duration);
  assert.equal(await a.locator("iframe,video").count(),0);
  assert(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 }
 await first("Pal Pal","2:28");
 await search("Pasoori");await first("Pasoori (Lyrics)","3:44");
 await search("offline");await a.waitForFunction(()=>/Some results are unavailable|Search incomplete/.test(document.querySelector("#search-status").textContent));
 await search("Pal Pal Afusic");await first("Pal Pal","2:28");
 assert.equal(calls,3);console.log("Repeated Lab search served from cache");
 await a.locator("#matches > div > button:first-child").first().click();
 const current=async p=>p.evaluate(()=>sent.at(-1)?.id);
 await a.waitForFunction(()=>sent.at(-1)?.play);const id=await current(a);assert(id.startsWith("local:"));
 if(!await a.isVisible("#invite"))await a.click("#now-title");
 assert.doesNotMatch(await a.locator("#deck").innerText(),/YouTube|JioSaavn/i);
 assert.equal(await a.locator("#artist").innerText(),"AFUSIC & AliSoomroMusic");
 await a.click("#more");await a.click("#lyrics");
 await a.waitForSelector(".lyric-row");
 assert.equal(await a.locator(".lyric-row").first().innerText(),"Start test");
 await a.locator(".lyric-row").nth(1).click();
 await a.waitForFunction(()=>sent.at(-1)?.position>=25);
 await a.click("#dismiss");console.log("Matched synced lyrics and seek OK");
 await a.click("#invite");await a.waitForSelector("#link");const url=await a.inputValue("#link");await a.click("#close");
 assert.match(url,/^duetlab:\/\/room\/[A-Z2-9]{6}\?v=17#k=[A-Za-z0-9_-]{43}$/);
 await b.goto(base+"/?room="+new URL(url).pathname.slice(-6)+new URL(url).hash);await b.click("#join-form button");
 if(process.env.TEST_CONSENT){
   await b.waitForSelector("#pick-match");await b.click("#pick-match");
   await b.click("#lab-enable");console.log("Guest opt-in OK");
 }
 await a.waitForFunction(()=>document.querySelector("#room-alert")?.textContent.includes("joined the room"));
 console.log("Named join alert OK");
 await b.waitForFunction(id=>sent.at(-1)?.id===id&&sent.at(-1)?.play,id);
 console.log("Joined same Lab track");
 await b.click("#play");await a.waitForFunction(()=>sent.at(-1)?.play===false);console.log("Guest pause OK");
 const sharedStart=async()=>{
  if(!process.env.TEST_SYNC)return;
  const times=await Promise.all([a,b].map(async p=>{
   await p.waitForFunction(()=>{const d=sent.at(-1);return d?.play&&d.together&&!d.prime&&!d.needReady&&d.waitMs>0&&d.waitMs<=1600});
   return p.evaluate(()=>sent.at(-1).due);
  }));
  const gap=Math.abs(times[0]-times[1]);console.log("Bridge target difference ms",Math.round(gap));
  assert(gap<150);
  await a.waitForTimeout(1500);
 };
 await a.click("#play");await b.waitForFunction(()=>sent.at(-1)?.play);await sharedStart();console.log("Host resume OK");
 if(!await b.isVisible("#next"))await b.click("#now-title");
 await b.click("#next");await a.waitForFunction(id=>sent.at(-1)?.id!==id,id);
 assert.equal(await current(a),await current(b));await sharedStart();console.log("Guest next OK");
 await a.click("#play");await b.waitForFunction(()=>sent.at(-1)?.play===false);
 await a.evaluate(()=>document.querySelector("#open-chat").click());
 await a.fill(".composer input","First private note");await a.click(".chat-send");
 await b.waitForSelector('#rooms-tab[data-count="1"]');
 await a.fill(".composer input","Second private note");await a.click(".chat-send");
 await b.waitForSelector('#rooms-tab[data-count="2"]');
 await b.waitForSelector("#room-alert.chat-alert");
 assert.match(await b.innerText("#room-alert"),/2 new messages/);
 assert.doesNotMatch(await b.innerText("#room-alert"),/private note/);
 assert.equal(await a.getAttribute("#rooms-tab","data-count"),null);
 assert(!await b.evaluate(()=>window.events.some(e=>e.chat?.some(m=>"text" in m))));
 await b.screenshot({path:"build/unread-chat.png"});
 await b.tap("#room-alert");
 await b.getByText("Second private note",{exact:true}).waitFor();
 assert.equal(await b.getAttribute("#rooms-tab","data-count"),null);
 assert(await b.evaluate(()=>window.chatReads.at(-1)?.through>=2));
 await b.click("#dismiss");
 await a.fill(".composer input","Notification tap");await a.click(".chat-send");
 await b.waitForSelector('#rooms-tab[data-count="1"]');
 assert(await b.evaluate(()=>window.nativeOpenChat()));
 await b.getByText("Notification tap",{exact:true}).waitFor();
 assert.equal(await b.getAttribute("#rooms-tab","data-count"),null);
 console.log("Unread count, private banner, tap to read and native chat launch PASS");

 await a.locator(".composer input").fill("Room test");
 await a.locator(".composer button").click();
 await b.locator("#messages").getByText("Room test").waitFor();
 await b.getByRole("button",{name:"🔥",exact:true}).click();
 await a.locator("#messages").getByText("🔥").waitFor();
 await a.screenshot({path:"build/room-ui.png"});
 for(const p of [a,b])await p.getByRole("button",{name:"Room playlist",exact:true}).click();
 await b.getByRole("button",{name:"Add current song"}).click();
 await a.getByRole("button",{name:"Play together"}).waitFor();
 console.log("Room messages, reactions and playlist OK");
 for(const p of [a,b]){
  await p.click("#dismiss");await p.evaluate(()=>document.querySelector("#open-chat").click());
 }
 await b.click(".chat-menu summary");await b.locator("#room-tools").getByText("Leave",{exact:true}).click();
 await b.waitForFunction(()=>!document.querySelector("#messages")&&!document.querySelector("dialog[open]"));
 await a.waitForFunction(()=>document.querySelectorAll("#people .person").length===1);
 assert(await a.locator("#messages").innerText().then(t=>t.includes("Room test")));
 await b.goto(base+"/?room="+new URL(url).pathname.slice(-6)+new URL(url).hash);await b.click("#join-form button");
 await a.waitForFunction(()=>document.querySelectorAll("#people .person").length===2);
 await b.evaluate(()=>document.querySelector("#open-chat").click());
 await b.waitForSelector(".chat-empty");
 assert.equal(await b.locator(".bubble").count(),0);
 await b.fill(".composer input","New session");await b.click(".chat-send");
 await a.locator("#messages").getByText("New session").waitFor();
 await a.click(".chat-menu summary");
 if(!await a.locator("#room-tools").getByText("End room",{exact:true}).count()){
  assert(process.env.LEGACY_SERVER,"Expected updated room server");
  await b.click(".chat-menu summary");await b.locator("#room-tools").getByText("Leave",{exact:true}).click();
  await a.locator("#room-tools").getByText("Leave",{exact:true}).click();
  for(const p of [a,b])await p.waitForFunction(()=>!document.querySelector("#messages")&&!document.querySelector("dialog[open]"));
  assert.deepEqual(errors,[]);console.log("Legacy server clean rejoin and both leave PASS");return;
 }
 await a.locator("#room-tools").getByText("End room").click();
 await a.getByRole("button",{name:"End and delete chat"}).click();
 for(const p of [a,b])await p.waitForFunction(()=>!document.querySelector("#messages")&&!document.querySelector("dialog[open]"));
 console.log("Leave, clean rejoin and room end on both clients OK");
 assert.deepEqual(errors,[]);console.log("Room PASS");
 }catch(e){
  console.log(String(e).slice(0,400));
  for(const p of [a,b])if(p)console.log(await p.evaluate(()=>[document.querySelector("#search-status")?.innerText,document.querySelector("#toast")?.innerText,window.sent?.length,window.sent?.at(-1)?.play,document.querySelector("dialog[open]")?.id]));
  process.exitCode=1;
 }finally{await browser.close();}
})();