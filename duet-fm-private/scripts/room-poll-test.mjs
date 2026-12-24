// Run with node scripts/room-poll-test.mjs. The second module simulates a
// different Worker instance sharing D1 but not the in-memory wake listeners.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {setTimeout as sleep} from "node:timers/promises";
import {roomApi} from "../lib/room-api.mjs";
import {roomApi as remote} from "../lib/room-api.mjs?second";

const db=new DatabaseSync(":memory:");
db.exec(readFileSync(new URL("../cloudflare/rooms.sql",import.meta.url),"utf8"));
let code="",emptyChecks=0,afterCheck;
const storage={first(sql,args){
  const result=db.prepare(sql).get(...args);
  if(sql.includes("LEFT JOIN")&&!result){
    emptyChecks++;
    afterCheck?.();
  }
  return result??null;
}};
async function send(id,body,{watch,handler=roomApi,status=200}={}){
  const url=new URL("https://example.test/api/rooms");
  url.searchParams.set("code",code);
  if(watch){
    url.searchParams.set("since",watch.revision);
    url.searchParams.set("version",watch.version);
  }
  const request=new Request(url,{
    headers:{"Content-Type":"application/json","X-Duet-Key":id.repeat(32)},
    method:body?"POST":"GET",body:body?JSON.stringify({...body,code}):undefined
  });
  const response=await handler(request,storage,[120,150]);
  assert.equal(response.status,status);
  return response.json();
}
const hello={action:"social",op:"hello",syncMode:1,picks:[]};
const chat={action:"social",op:"chat",value:"g1."+"a".repeat(16)+"."+"b".repeat(32)};
const end={action:"social",op:"end"};
const create={action:"create",track:0,position:0,playing:true};
const createRoom=async()=>{
  code=(await send("a",create,{status:201})).code;
  await send("a",hello);
  return send("b",hello);
};
let state=await createRoom();
const idle=send("a",null,{watch:state});
await sleep(100);
for(const id of ["a","b","a","b"]){
  const next=await send(id,hello);
  assert.equal(next.version,state.version);
  assert.deepEqual(next.members.map(m=>m.joined),state.members.map(m=>m.joined));
}
const refreshed=await idle;
assert(refreshed.heldMs>=6500&&refreshed.heldMs<9000);
assert(refreshed.members.every(m=>m.seen>state.members.find(p=>p.id===m.id).seen));
assert(emptyChecks>=10);
console.log("Idle watch, silent presence, final refresh and compact D1 checks PASS");
const now=Date.now;
try{
  // Simulate the D1 check returning after the remaining time has elapsed.
  afterCheck=()=>{Date.now=()=>now()+7100;};
  const pending=send("a",null,{watch:state});
  await sleep(30);
  await send("b",{action:"social",op:"heartbeat"},{handler:remote});
  const late=await pending;
  assert(late.heldMs>=7000);
  assert(late.members[1].seen>refreshed.members[1].seen);
}finally{
  Date.now=now;
  afterCheck=null;
}
console.log("D1 latency spanning the watch deadline preserves background presence PASS");
for(const [id,body,handler] of [
  ["b",chat,remote],["b",{...hello,picks:[{id:1}]},roomApi],
  ["c",hello,remote],["c",{action:"social",op:"leave"},roomApi],
  ["b",{...hello,syncMode:0},remote],["b",hello,roomApi],
  ["b",{action:"set",revision:1,track:0,playing:false,position:10},remote]
]){
  const watching=send("a",null,{watch:state});
  await sleep(50);
  const updated=await send(id,body,{handler});
  state=await watching;
  assert(state.heldMs<1500);
  assert.equal(state.version,updated.version);
  assert.equal(state.revision,updated.revision);
  assert.equal(state.playing,updated.playing);
  assert.deepEqual(state.members,updated.members);
  assert.equal(state.chat.at(-1).text,chat.value);
}
const gone=send("b",null,{watch:state,status:404});
await sleep(50);
await send("a",end,{handler:remote});
await gone;
console.log("Chat, picks, join, leave, sync, pause and cross-instance deletion PASS");

state=await createRoom();
const s=JSON.parse(db.prepare("SELECT social FROM rooms WHERE code=?").get(code).social);
s.members[1].seen-=36000;
db.prepare("UPDATE rooms SET social=? WHERE code=?").run(JSON.stringify(s),code);
const pruned=await send("a",hello);
assert.equal(pruned.members.length,1);
assert(pruned.version>state.version);
await send("a",chat);
const rejoined=await send("b",hello);
assert.deepEqual(rejoined.chat,[]);
assert(rejoined.members[1].joined>state.members[1].joined);
await send("a",end);
db.close();
console.log("Stale members expire and rejoin without earlier messages PASS");
