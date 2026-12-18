const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const base=process.env.DUET_URL||"http://127.0.0.1:4250";
(async()=>{
const b=await chromium.launch({headless:true,executablePath:process.env.CHROME,args:["--mute-audio"]});
try{const errors=[];
const page=await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(6000);
const a=page,b2=await b.newPage({viewport:{width:1200,height:768}});
await a.goto(base,{waitUntil:"domcontentloaded"});await a.waitForSelector("#tracks .track");await a.click('#mix');await a.waitForFunction(()=>audio.currentTime>.25);await a.click('#expand');await a.click('#invite');
await a.waitForSelector('#link');const url=await a.inputValue("#link");await a.click('#close');
b2.on("pageerror",e=>errors.push(e.message));await b2.goto(base+new URL(url).search,{waitUntil:"domcontentloaded"});await b2.click('#join-form button');await b2.waitForFunction(()=>!audio.paused&&audio.currentTime>.25);
const measure=async()=>{const [x,y]=await Promise.all([a,b2].map(p=>p.evaluate(()=>({t:audio.currentTime*1000-(performance.timeOrigin+performance.now()),rate:audio.playbackRate,paused:audio.paused}))));assert(!x.paused&&!y.paused);return Math.round(Math.abs(x.t-y.t))};
const check=async(n)=>{const samples=[];for(const wait of [150,350,500,1000]){await a.waitForTimeout(wait);samples.push(await measure())} console.log(n,samples);assert(samples.at(-1)<100,n+" gap remained above 100 ms after 2s")};
await check('join');
await b2.evaluate(()=>{audio.currentTime-=.22});await check('220 ms behind');
await a.evaluate(()=>{audio.currentTime+=.18});await check('180 ms ahead');
await b2.click('#play');await a.waitForFunction(()=>audio.paused);console.log('paused',await Promise.all([a,b2].map(p=>p.evaluate(()=>audio.currentTime))));
await b2.click('#play');await a.waitForFunction(()=>!audio.paused);await check('resume');
await b2.click('#next');await a.waitForFunction(()=>document.querySelector('#now-title').textContent==="Neon Transit"&&!audio.paused);await check('next');
assert.deepEqual(errors,[]);console.log('Web sync PASS')
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
