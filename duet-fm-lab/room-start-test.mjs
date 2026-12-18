import {strict as assert} from "node:assert";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {roomApi} from "../duet-fm-private/lib/room-api.mjs";
import {roomClock} from "./assets/ui/room-clock.js";
const db=new DatabaseSync(":memory:");
for(const f of readdirSync("../duet-fm-private/drizzle").filter(f=>f.endsWith(".sql")).sort())
  db.exec(readFileSync("../duet-fm-private/drizzle/"+f,"utf8"));
const store={first:async(sql,p)=>db.prepare(sql).get(...p)};
let now=1700000000000,code;
Date.now=()=>now;
async function api(id,body,expected){
 const r=await roomApi(new Request("https://example.test/api/rooms?code="+(code||""),{method:body?"POST":"GET",headers:{"Content-Type":"application/json","X-Duet-Key":id.repeat(32)},body:body?JSON.stringify({code,...body}):undefined}),store,[62,60]);
 const result=await r.json();if(expected)assert.equal(r.status,expected);else assert.ok(r.ok,result.error||"status "+r.status);return result;
}
const c=roomClock();c.note({serverTime:now},0,80);
let r=await api("a",{action:"create",track:0,position:15,playing:true,sampleAt:now-670,queue:[{id:0},{id:1}]});
code=r.code;assert.equal(r.position,15.67);
const hello={action:"social",op:"hello",syncMode:1};
await api("a",hello);r=await api("b",hello);assert.ok(r.together);
let set={action:"set",revision:r.revision,track:1,playing:true,position:0,prepare:true};
r=await api("a",set);
assert.ok(r.needReady);assert.equal(c.position(r,50),0);
const ready={action:"ready",revision:r.revision};
now+=650;await api("a",ready);await api("a",ready);
const pending=await api("a");assert.equal(pending.startAt,r.startAt);assert.equal(pending.needReady,false);
assert.equal((await api("b")).needReady,true);
now+=200;await api("b",ready);
const guest=await api("b"),host=await api("a");
assert.equal(guest.startAt,now+1350);assert.equal(host.startAt,guest.startAt);assert.equal(guest.position,0);
assert.equal(c.position(guest,40+850+1350+500),.5);
now+=2000;assert.equal((await api("a")).position,.65);
r=await api("b",{...set,revision:r.revision,track:0});
r=await api("a",{...set,revision:r.revision,playing:false,track:0,prepare:false});
await api("a",{...ready,revision:r.revision-1});
assert.equal((await api("b")).playing,false);
r=await api("a",{...set,revision:r.revision});now+=5150;
assert.equal((await api("a")).position,.35);
r=await api("c",{action:"social",op:"hello"});assert.equal(r.together,false);
r=await api("a",{...set,track:0,revision:r.revision});assert.equal(r.startAt,0);
assert.ok((await api("a",{action:"social",op:"end"})).closed);
console.log("Early host compensation, readiness, common clock, stale ack, pause, timeout, legacy listener, room deletion PASS");
// Interleave queue writes and readiness, including a listener leaving
// before and after the host has buffered. No live room or music is used.
const leave={action:"social",op:"leave"};
for(const track of [1,"wm:gauhar"]){
 const queue=[{id:0},{id:track,title:"Song",duration:80}];
 async function make(){
   code=undefined;
   const created=await api("a",{action:"create",track:0,position:10,playing:true,queue});
   code=created.code;await api("a",hello);return api("b",hello);
 }
 let state=await make();
 await api("a",{action:"social",op:"controls",value:true});
 await api("a",{action:"social",op:"lock",value:true});
 await assert.rejects(api("b",{...set,track,revision:state.revision}),/host/);
 await api("a",leave);state=await api("b");
 assert.ok(!state.controls&&state.locked&&!state.canEnd&&!state.isHost);
 await assert.rejects(api("c",hello),/locked/);
 state=await api("b",{...set,track,revision:state.revision});
 assert.equal(state.track,track);assert.equal(state.startAt,0);
 assert((await api("b",leave)).closed);
 for(const order of ["host-first","listener-first","three","multiple-edits","concurrent","cancel"]){
   state=await make();
   if(order==="three")await api("c",hello);
   state=await api("a",{...set,track,revision:state.revision});
   const ack={action:"ready",revision:state.revision},deadline=state.startAt;
   now+=250;
   if(order==="listener-first")await api("b",leave);
   if(order==="concurrent"){
     await Promise.all([api("a",ack),api("b",{action:"queue",revision:state.revision,queue})]);
     state=await api("a");
   }else await api("a",ack);
   if(order==="cancel"||order==="multiple-edits"||order==="concurrent"){
     for(let n=0;n<3;n++){
       state=await api("a",{action:"queue",revision:state.revision,queue:n%2?queue:[...queue].reverse()});
       assert.equal(state.startAt,deadline);assert(!state.needReady);
       assert((await api("b")).needReady);
     }
     if(order==="cancel"){
       state=await api("a",{...set,track,revision:state.revision,playing:false});
       await api("b",ack);assert(!(await api("a")).playing);
       state=await api("a",{...set,track,revision:state.revision});
       await api("b",ack);assert((await api("b")).needReady);
       await api("a",{action:"social",op:"end"});continue;
     }
     await api("b",ack);
   }else if(order!=="listener-first"){
     await api("b",leave);
     if(order==="three"){assert.equal((await api("a")).startAt,deadline);await api("c",ack);}
   }
   const released=await api("a");
   assert.equal(released.startAt,now+1350);
   now+=250;await api("a",ack);
   assert.equal((await api("a")).startAt,released.startAt);
   now+=1500;assert.equal((await api("a")).position,.4);
   await api("a",{action:"social",op:"end"});
 }
}
console.log("Host control release, lock retention, both leave orders, third listener, overlapping queue/ready, stale reply isolation PASS");
for(const queue of [[{id:0},{id:1}],undefined]){
  r=await api("a",{action:"create",track:0,position:61,playing:true,queue});
  code=r.code;now+=1100;
  r=await api("a");assert.equal(r.track,1);assert.equal(r.playing,true);
  now+=60100;
  r=await api("b");assert.equal(r.track,1);assert.equal(r.playing,false);
  now+=2000;assert.equal((await api("a")).revision,r.revision);
  await api("a",{action:"social",op:"end"});
}
console.log("Two listeners stop at the final original with explicit and implicit queues PASS");
const ids=["au:aaa","au:bbb","au:ccc","au:ddd","au:eee"];
const select=(track,revision,fallback=true)=>({action:"set",track,revision,queue:[{id:track}],position:4,playing:true,prepare:true,fallback});
r=await api("a",{...select(ids[0],0,false),action:"create"});code=r.code;
await api("a",hello);await api("b",hello);
const originalRevision=r.revision;
r=await api("a",select(ids[1],r.revision));
assert.deepEqual((await api("b")).failedTracks,[ids[0]]);
assert.equal((await api("b",select(ids[2],originalRevision),409)).track,ids[1]);
assert.equal((await api("b",select(ids[0],r.revision),409)).track,ids[1]);
r=await api("a",{...select(ids[1],r.revision,false),playing:false});
r=await api("a",select(ids[1],r.revision,false));assert.deepEqual(r.failedTracks,[ids[0]]);
r=await api("b",select(ids[2],r.revision));assert.deepEqual(r.failedTracks,ids.slice(0,2));
r=await api("a",select(ids[3],r.revision));assert.deepEqual(r.failedTracks,ids.slice(0,3));
assert.equal((await api("b",select(ids[4],r.revision),409)).track,ids[3]);
r=await api("a",select(ids[0],r.revision,false));assert.deepEqual(r.failedTracks,[]);
await api("a",{action:"social",op:"end"});
console.log("Room rejects circular replacements, stale revisions and source churn, allows manual reselection PASS");
