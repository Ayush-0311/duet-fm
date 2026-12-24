const {chromium}=require("playwright"),assert=require("node:assert/strict"),fs=require("node:fs");
const base=process.env.DUET_URL||"http://127.0.0.1:4295";
(async()=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROME||"C:/Program Files/Google/Chrome/Application/chrome.exe",args:["--mute-audio"]});
 try{
 for(const native of [false,true]){
  const errors=[],sent=[],pages=[];
  for(let i=0;i<2;i++){
   const p=await b.newPage({viewport:{width:i?360:390,height:760},isMobile:true,hasTouch:true});
   pages.push(p);p.setDefaultTimeout(9000);p.on("pageerror",e=>errors.push(e.message));
   if(native)await p.addInitScript(()=>{window.prompt=(k,v)=>k==="duet-version"?"21|3.2.10":k==="duet-restore"?"{}":k==="duet-lab"?"off":k==="duet-members"?"[]":"ok"});
   await p.route("**/*",route=>{
    const request=route.request(),u=new URL(request.url());
    if(u.origin!==base)return route.abort();
    if(u.pathname==="/api/rooms"){
     sent.push(request.postData()||"");
     if(i&&process.env.SLOW_JOIN&&request.postData()?.includes('"op":"hello"')){
       return new Promise(r=>setTimeout(r,1800)).then(()=>route.continue());
     }
     return route.continue();
    }
    if(u.pathname.startsWith("/api/"))return route.fulfill({json:{items:[]}});
    if(!native)return route.continue();
    const file=(process.env.DUET_ASSETS||"assets")+(u.pathname==="/tracks.json"||u.pathname.startsWith("/art/")?u.pathname:"/ui"+(u.pathname==="/"?"/index.html":u.pathname));
    return fs.existsSync(file)?route.fulfill({path:file}):route.abort();
   });
   await p.goto(base,{waitUntil:"domcontentloaded"});await p.waitForSelector("#tracks .track");
  }
  const [a,g]=pages;
  const prefs=async()=>a.evaluate(()=>document.querySelector("#profile").click());
  await prefs();await a.click("#edit-row");await a.fill("#display-name","NotForRooms");
  if(native)await a.locator(".pref-form input[type=file]").setInputFiles((process.env.DUET_ASSETS||"assets")+"/art/0.webp");
  if(native)await a.locator(".pref-preview img").waitFor();
  await a.click(".pref-form button[type=submit]");await a.waitForSelector("#privacy-row");
  if(native){
    assert.equal(await a.evaluate(()=>localStorage.getItem("duet-user")),null);
    const saved=await a.evaluate(()=>JSON.parse(localStorage.getItem("duet-profile-v1")));
    assert.deepEqual(Object.keys(saved).sort(),["name","photo"]);
    assert(saved.photo.startsWith("data:image/jpeg;base64,"));
    await a.reload({waitUntil:"domcontentloaded"});await a.waitForSelector("#tracks .track");
    await prefs();assert.equal(await a.innerText("#edit-row strong"),"NotForRooms");
    assert.equal(await a.getAttribute("#edit-row img","src"),saved.photo);
    assert(!await g.evaluate(()=>localStorage.getItem("duet-profile-v1")));
    await a.click("#edit-row");await a.getByText("Remove photo",{exact:true}).click();
    await a.click(".pref-form button[type=submit]");await a.waitForSelector("#privacy-row");
    assert.deepEqual(await a.evaluate(()=>JSON.parse(localStorage.getItem("duet-profile-v1"))),{name:"NotForRooms",photo:""});
    console.log("Profile survives reload, device isolation and remove photo PASS");
  }
  await a.click("#privacy-row");
  assert.equal(await a.getAttribute("#history-opt-row","aria-checked"),"false");
  await a.click("#history-opt-row");
  assert.equal(await a.getAttribute("#history-opt-row","aria-checked"),"true");
  assert(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await a.click("#dismiss");await a.click("#rooms-tab");await a.click("#room-primary");await a.waitForSelector("#link");
  const invite=await a.inputValue("#link"),code=new URL(invite).searchParams.get("room");
  await a.click("#close");await g.click("#rooms-tab");await g.click("#top-room");await g.fill("#code",code);await g.click("#join-form button");await g.waitForSelector("#room-chat");
  await g.click("#room-chat");assert(await g.isDisabled(".composer input"));
  await g.click(".chat-menu summary");await g.getByText("Leave",{exact:true}).click();
  await g.waitForFunction(()=>!document.querySelector("#room-chat"));
  await g.click("#top-room");await g.fill("#code",invite);await g.click("#join-form button");await g.waitForSelector("#room-chat");await g.click("#room-chat");
  assert(await g.isEnabled(".composer input"));await g.fill(".composer input","Private test");await g.click(".chat-send");
  await g.locator("#messages").getByText("Private test").waitFor();
  assert(!sent.join("").includes("Private test")&&!sent.join("").includes("NotForRooms")&&!sent.join("").includes(new URL(invite).hash.slice(3)));
  await a.click("#room-chat");await a.click(".chat-menu summary");await a.getByText("End room",{exact:true}).click();await a.getByText("End and delete chat").click();
  await a.waitForFunction(()=>!document.querySelector("#room-chat"));
  await a.evaluate(()=>localStorage.setItem("duet-user","old-data"));
  await prefs();await a.click("#privacy-row");a.once("dialog",d=>d.accept());
  await Promise.all([a.waitForEvent("framenavigated"),a.click("#erase-data")]);
  await a.waitForSelector("#tracks .track");assert.equal(await a.evaluate(()=>localStorage.getItem("duet-user")),null);
  assert.equal(await a.evaluate(()=>localStorage.getItem("duet-profile-v1")),null);
  await prefs();await a.click("#privacy-row");assert.equal(await a.getAttribute("#history-opt-row","aria-checked"),"false");
  assert.deepEqual(errors,[]);console.log(native?"APK WebView simulation":"Mobile web","Profile isolation, history opt-in/reset, music code only, paste-link chat and erase PASS");
  for(const p of pages)await p.close();
 }
 } finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
