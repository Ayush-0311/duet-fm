const {chromium}=require("playwright"),assert=require("node:assert/strict");
(async()=>{
 const b=await chromium.launch({headless:true,executablePath:"C:/Program Files/Google/Chrome/Application/chrome.exe",args:["--mute-audio"]});
 const base=process.env.DUET_URL||"http://127.0.0.1:4295";
 try{
 const a=await b.newPage({viewport:{width:1200,height:800}}),g=await b.newPage({viewport:{width:360,height:700},isMobile:true});
 for(const p of [a,g]){
 p.setDefaultTimeout(8000);p.on("pageerror",e=>console.log("ERROR",e.message));
 await p.route("**/*",r=>{const u=new URL(r.request().url());return u.origin!==base||u.pathname==="/api/search"?r.abort():r.continue()});
 }
 const sent=[];for(const p of [a,g]){p.setDefaultTimeout(12000);p.on("request",r=>{if(r.url().includes("/api/rooms"))sent.push(r.url()+(r.postData()||""))})}
 await a.goto(base);await a.waitForSelector("#tracks .track");await a.click("#rooms-tab");await a.click("#room-primary");await a.waitForSelector("#link");const url=await a.inputValue("#link");
 await g.goto(base+new URL(url).search+new URL(url).hash);await g.click("#join-form button");
 await a.waitForSelector("#room-alert");await a.click("#close");
 await a.click("#room-chat");await a.fill(".composer input","temporary");await a.click(".chat-send");
 await g.waitForFunction(()=>document.querySelector("#open-chat")?.dataset.count==="1");
 await g.evaluate(()=>document.querySelector("#open-chat").click());
 await g.locator("#messages").getByText("temporary").waitFor();
 assert.equal(await g.locator("#open-chat").getAttribute("data-count"),null);
 await a.click(".chat-menu summary");await a.getByText("End room",{exact:true}).click();await a.getByText("End and delete chat",{exact:true}).click();
 for(const p of [a,g])await p.waitForFunction(()=>!document.querySelector("#messages")&&!document.querySelector("#sheet[open]"));
 assert.match(url,/#k=[A-Za-z0-9_-]{43}$/);
 assert(!sent.join("").includes("temporary")&&!sent.join("").includes(new URL(url).hash.slice(3)));
 assert(sent.some(s=>s.includes('"value":"g1.')));
 for(const p of [a,g]){
  const keys=await p.evaluate(()=>[...Object.keys(localStorage),...Object.keys(sessionStorage)]);
  assert(keys.every(k=>["duet-volume","black","quality","streamQuality","tone","fade","bass","btOffset","duet-extra"].includes(k)));
 }
 const old=await a.evaluate(async code=>(await fetch("/api/rooms?code="+code)).status,new URL(url).searchParams.get("room"));
 assert.equal(old,404);
 console.log("No chat text or invite secret in room requests. No personal keys persisted. Ended room returns 404.");
 console.log("Desktop and mobile web join, chat, unread count and room deletion PASS");
 }finally{await b.close()}
})()