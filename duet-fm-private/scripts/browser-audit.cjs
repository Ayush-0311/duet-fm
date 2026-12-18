// With Playwright installed, run against a local server (PORT=4250 node server.mjs).
// Optional CHROME_PATH overrides Playwright's bundled Chromium executable.
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const base=process.env.DUET_URL||"http://localhost:4250";
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH,args:["--mute-audio"]});
 try{
 const a=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const b=await browser.newPage({viewport:{width:1360,height:860}});
 const errors=[];

 const check=(label,ok)=>{console.log(ok?"PASS":"FAIL",label);if(!ok)errors.push(label)};
 for(const p of [a,b]){p.on("pageerror",e=>{console.log("pageerror",e.message);errors.push(e.message)});p.setDefaultTimeout(15000);}
 await a.addInitScript(()=>{
   window.unexpectedFocus=[];
   document.addEventListener("focusin",e=>{
     if(e.target.matches("input:not([type=range])"))window.unexpectedFocus.push(e.target.id||e.target.placeholder);
   });
 });
 await a.goto(base,{waitUntil:"domcontentloaded"});
 await a.waitForSelector("#tracks .track");
 for(const id of ["search-tab","library-tab","rooms-tab","discover"])await a.tap("#"+id);
 await a.tap("#mix-list");await a.tap("#dismiss");
 await a.tap("#expand");await a.tap("#more");await a.tap("#find");
 check("switching sections and opening search never auto-focus text fields",!(await a.evaluate(()=>unexpectedFocus.length)));
 await a.fill("#query","hi");
 await a.tap("#rooms-tab");
 check("leaving search clears the query and releases keyboard focus",await a.evaluate(()=>document.activeElement!==document.querySelector("#query")&&!document.querySelector("#query").value));
 await a.click("#rooms-tab");await a.click("#room-primary");await a.waitForSelector("#link");const url=await a.inputValue("#link");
 await a.click("#close");const room=base+new URL(url).search;
 await b.goto(room,{waitUntil:"domcontentloaded"});await b.click("#join-form button");await b.waitForSelector("#room-chat");
 const snapshot=()=>a.evaluate(async()=>await (await fetch("/api/rooms?code="+new URL(location).searchParams.get("room"))).json());
 const action=async data=>a.evaluate(async data=>{
 const uri="/api/rooms?code="+new URL(location).searchParams.get("room"),s=await(await fetch(uri)).json();
 return (await fetch("/api/rooms",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...data,revision:s.revision,code:s.code})})).status;
 },data);
 const first=await snapshot();
 check("reject duplicate entries that jam auto-next",await action({action:"queue",queue:[first.queue[0],...first.queue]})===400);
 await action({action:"queue",queue:first.queue});await a.waitForTimeout(900);
 let dropped=false;
 await a.route("**/api/rooms",async r=>{
  const data=r.request().postDataJSON();
  if(!dropped&&data?.action==="set"&&data.track===1){dropped=true;await new Promise(x=>setTimeout(x,1100));}
  await r.continue();
 });
 await a.click("#next");await a.click("#play");await a.waitForTimeout(2100);
 const s=await snapshot();check("next immediately followed by pause",s.track===1&&!s.playing);
 check("playback keeps Rooms as the only active tab",await a.evaluate(()=>document.querySelectorAll("nav .active").length===1&&document.querySelector("nav .active").id==="rooms-tab"));
 await a.unrouteAll({behavior:"wait"});
 let delayed=false;
 await a.route("**/api/rooms",async r=>{
  if(!delayed&&r.request().postDataJSON()?.action==="set"){delayed=true;await new Promise(x=>setTimeout(x,1800));}
  await r.continue();
 });
 await a.click("#next");
 const current=await snapshot();const shorter=current.queue.filter(t=>t.id!==5);
 check("remote queue change accepted",await action({action:"queue",queue:shorter})===200);
 await a.waitForTimeout(3000);const after=await snapshot();
 check("skip preserves concurrent queue edit",!after.queue.some(t=>t.id===5));
 await a.unrouteAll({behavior:"wait"});
 await a.click("#room-secondary");
 await a.click("#search-tab");
 await a.route("**/api/search?mode=unified*",r=>r.fulfill({json:{items:[{id:"au:abcd",source:"Audius",artist:"ABC",title:"LoFi Girl",image:"/art/2.webp",duration:60},{id:"yt:0_9TCak--cw",title:"Pal Pal",source:"YouTube",artist:"Afusic",image:"/art/0.webp"}],unavailable:[]}}));
 await a.fill("#query","Lofi");await a.click("#search-submit");await a.locator("#matches button").first().click();
 check("audio search queue avoids video interruption",!(await a.locator("#queue").innerText()).includes("Pal Pal")&&!await a.locator("#queue strong").filter({hasText:"Pal Pal"}).count());
 await a.click("#collapse");
 await a.evaluate(()=>{localStorage.setItem("duet-user","{}");});
 await a.reload({waitUntil:"domcontentloaded"});await a.waitForTimeout(700);
 check("old partial profile still loads player",await a.locator("#tracks .track").count()===6);
 // Independent backup revisions and user input should survive multiple actions without closing the sheet.
 await a.unrouteAll({behavior:"wait"});
 await a.click("#profile");await a.click("#backup-row");
 const backups=[];
 await a.route("**/api/rooms",r=>{
   const payload=r.request().postDataJSON();
   if(payload?.action!=="library")return r.continue();
   backups.push({key:r.request().headers()["x-duet-key"],revision:payload.revision});
   return r.fulfill({json:{revision:backups.length}});
 });
 const save=a.getByRole("button",{name:"Back up now"});
 await save.click();await a.locator("#feedback").filter({hasText:"Saved."}).waitFor();
 await save.click();await a.waitForFunction(()=>localStorage.getItem("backup-rev")==="2");
 check("successive backups use the saved key and latest revision",backups[0].key===backups[1].key&&backups[1].revision===1);
 await a.click("#dismiss");await a.click("#top-room");await a.fill("#code","A1B2C3");await a.click("#join-form button");
 check("invalid room code is not a network error",(await a.innerText("#form-error")).includes("never contain"));
 await a.click("#close");await a.click("#search-tab");
 await a.route("**/api/search?mode=unified*",r=>r.abort("internetdisconnected"));
 await a.fill("#query","Violet Hour");await a.press("#query","Enter");await a.waitForSelector("#retry-search");
 check("built-in tracks still match if search is offline",(await a.innerText("#matches")).includes("Violet Hour"));
 await a.unroute("**/api/search?mode=unified*");
 await a.route("**/api/search?mode=unified*",r=>r.fulfill({json:{items:[{id:0,source:"Duet FM",title:"Violet Hour",duration:62,artist:"Duet FM Originals",image:"/art/0.webp"}]}}));
 await a.click("#retry-search");await a.waitForSelector("#matches .song-text");
 check("retry clears the warning after recovery",await a.isHidden("#retry-search")&&!(await a.innerText("#search-status")).includes("unavailable"));
 console.log("Issues",errors);assert.equal(errors.length,0);
 }finally{await browser.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1})
