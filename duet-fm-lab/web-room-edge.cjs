const {chromium}=require("playwright"),assert=require("node:assert/strict");
const base=process.env.DUET_URL;
if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(base))throw Error("Run against a local server");
(async()=>{
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME,args:["--mute-audio"]});
try{
const [a,b]=await Promise.all([390,360].map(width=>browser.newPage({viewport:{width,height:820},isMobile:true,hasTouch:true})));
const click=async(p,id)=>p.evaluate(id=>document.getElementById(id).click(),id);
const errs=[];
for(const p of [a,b]){
 p.on("pageerror",e=>errs.push(e.message));p.setDefaultTimeout(8500);
 await p.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
}
let hold=null,waiting=false,allow;
let pending;
const stall=p=>{hold=p;waiting=false;pending=new Promise(resolve=>allow=resolve)};
for(const p of [a,b])await p.route("**/api/rooms",async r=>{
 if(hold===p&&r.request().postDataJSON()?.action==="ready"){hold=null;waiting=true;await pending;}
 await r.continue().catch(()=>{});
});
const waitReady=async()=>{for(let n=0;n<60&&!waiting;n++)await a.waitForTimeout(50);assert(waiting,"ready was never sent")};
await a.goto(base);await a.waitForSelector("#tracks .track");await click(a,"mix");
await a.waitForFunction(()=>audio.currentTime>.1);await click(a,"invite");await a.waitForSelector("#link");
const url=new URL(await a.inputValue("#link"));await click(a,"close");
await b.goto(base+url.search+url.hash);await b.click("#join-form button");await b.waitForFunction(()=>audio.currentTime>.1);
await a.waitForFunction(()=>document.querySelector("#room-alert")?.textContent.includes("joined"));
await click(a,"play");await b.waitForFunction(()=>audio.paused);
stall(b);await click(a,"play");await waitReady();
await click(a,"queue-button");await a.locator(".edits [aria-label=Remove]").first().click();
await a.waitForTimeout(300);allow();
await Promise.all([a,b].map(p=>p.waitForFunction(()=>!audio.paused,null,{timeout:2600})));
await a.waitForFunction(()=>document.querySelectorAll(".edits [aria-label=Remove]").length===4);
console.log("Web queue edit during delayed ready and real audio resume PASS");
await click(a,"dismiss");await click(a,"open-chat");await a.click(".chat-menu summary");
await a.getByText("Host controls only",{exact:true}).click();
await a.getByText("Allow everyone",{exact:true}).waitFor({state:"attached"});await click(a,"dismiss");
stall(a);await click(a,"next");await waitReady();await a.waitForTimeout(300);
await click(a,"open-chat");await a.click(".chat-menu summary");await a.locator("#room-tools").getByText("Leave",{exact:true}).click();
await b.waitForFunction(()=>!audio.paused&&audio.currentTime>.05,null,{timeout:2650});allow();
await click(b,"play");await b.waitForFunction(()=>audio.paused);
await click(b,"room-secondary");assert.deepEqual(errs,[]);
console.log("Web host exit during pending start, continued audio and guest pause PASS");
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});