const {chromium}=require("playwright"),fs=require("node:fs"),assert=require("node:assert/strict");
const base=process.env.DUET_URL;if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(base))throw Error("Use a local server");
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
   if(k==="duet-version")return "12|3.2.1";
   if(k==="duet-restore")return "{}";
   if(k==="duet"){
    const d=JSON.parse(v);
    d.due=performance.timeOrigin+performance.now()+d.waitMs;
    if(!window.hold&&d.needReady&&d.play&&d.waitMs>0&&!d.prime&&!sent.some(s=>s.room===d.room&&s.revision===d.revision&&s.needReady)){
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
 const click=async(p,id)=>p.evaluate(id=>document.getElementById(id).click(),id);
 await click(a,"mix");await a.waitForFunction(()=>sent.at(-1)?.play);
 await click(a,"invite");await a.waitForSelector("#link");const url=await a.inputValue("#link");await click(a,"close");
 await b.goto(base+"/?room="+new URL(url).searchParams.get("room")+new URL(url).hash);await b.click("#join-form button");
 await b.waitForFunction(()=>sent.at(-1)?.play);
 await a.waitForFunction(()=>events.at(-1)?.together);
 await click(b,"play");await a.waitForFunction(()=>!sent.at(-1)?.play);
 const hold=p=>p.evaluate(()=>window.hold=true);
 const ack=p=>p.evaluate(async()=>{
   window.hold=false;
   const d=sent.at(-1);
   const r=await fetch("/api/rooms",{method:"POST",headers:{"X-Duet-Key":d.key,"Content-Type":"application/json"},
     body:JSON.stringify({action:"ready",code:d.room,revision:d.revision})});
   if(!r.ok)throw Error("ack rejected");
 });
 const prepared=p=>p.waitForFunction(()=>{const d=sent.at(-1);return d?.needReady&&!d.prime&&d.waitMs>0});
 const released=p=>p.waitForFunction(()=>{const d=sent.at(-1);return !d.needReady&&d.play&&d.waitMs>0&&d.waitMs<1500});
 await hold(b);await click(a,"play");await prepared(b);
 const init=await b.evaluate(()=>sent.at(-1).queue.length);
 assert(init>1);
 await click(a,"queue-button");await a.locator(".edits [aria-label=Remove]").first().click();
 await a.waitForTimeout(400);
 const modern=await a.evaluate(()=>sent.at(-1).roomProtocol===2);
 assert.equal(await a.evaluate(()=>sent.at(-1).queue.length),modern?init-1:init);
 await ack(b);await released(a);
 await b.waitForFunction(n=>sent.at(-1).queue.length===n,init-1);
 await b.waitForTimeout(1500);console.log("Queue edit while second player loading, protocol",modern?2:1,"PASS");
 await click(a,"dismiss");await click(a,"open-chat");
 await a.click(".chat-menu summary");
 await a.getByText("Host controls only",{exact:true}).click();
 await b.waitForFunction(()=>sent.at(-1)?.hostOnly);
 await click(a,"dismiss");await hold(a);await click(a,"next");
 await prepared(a);await prepared(b);
 await a.waitForTimeout(350);
 await click(a,"open-chat");await a.click(".chat-menu summary");
 await a.locator("#room-tools").getByText("Leave",{exact:true}).click();
 await b.waitForFunction(()=>{const d=sent.at(-1);return !d.hostOnly&&d.waitMs<1550&&d.waitMs>0&&!d.needReady},{},{timeout:2250});
 await b.waitForTimeout(1500);
 const rev=await b.evaluate(()=>sent.at(-1).revision);
 await click(b,"play");
 await b.waitForFunction(rev=>{const d=sent.at(-1);return !d.play&&d.revision>rev},rev);
 await click(b,"room-secondary");
 assert.deepEqual(errors,[]);
 console.log("Host-only + host exits while buffering, shortened wait, listener pause confirmed by server PASS");
 }catch(e){
  console.log(e.stack.slice(0,440));
  for(const p of [a,b])if(p)console.log(await p.evaluate(()=>[document.querySelector("#search-status")?.innerText,document.querySelector("#toast")?.innerText,window.sent?.at(-1)?.roomProtocol,window.sent?.at(-1)?.waitMs,window.sent?.at(-1)?.hostOnly,window.sent?.at(-1)?.queue.length,window.sent?.at(-1)?.play,document.querySelector("dialog[open]")?.id]));
  process.exitCode=1;
 }finally{await browser.close();}
})();