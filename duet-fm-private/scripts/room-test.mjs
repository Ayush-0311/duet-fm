// Run with node --test scripts/room-test.mjs. No network or credentials required.
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {privateChat,inviteParts} from "../public/privacy.js";
import {roomApi,purgeExpired} from "../lib/room-api.mjs";
import {roomClock,correction} from "../public/room-clock.js";

test("room position removes polling cost and tolerates network jitter",()=>{
  const c=roomClock();
  const state={serverTime:1000000,position:10,playing:true,processingMs:4500};
  c.note(state,100,4660);
  assert.equal(c.position(state,4660),10.03);
  const delayed={...state,position:11,serverTime:1001000,processingMs:20};
  c.note(delayed,5580,6000);
  assert.equal(c.position(delayed,6000),11.37);
  assert.equal(c.position({...delayed,playing:false},6900),11);
  assert.ok(correction(.2,false,true).seek);
  assert.ok(correction(-.2,false,false).rate<1);
  assert.ok(correction(.036,false,true).rate>1);
  assert.equal(correction(.009,false,true).rate,1);
  assert.equal(correction(.013,false,true).rate,1);
  assert.equal(correction(.12,false,true).rate,1.02);
  assert.equal(correction(-.12,false,true).rate,.98);
  assert.equal(correction(.12,true,true).seek,true);
  c.reset();
  assert.equal(c.position(delayed,7200),11);
});

const db=new DatabaseSync(":memory:");
for(const file of readdirSync("drizzle").filter(f=>f.endsWith(".sql")).sort()){
  db.exec(readFileSync("drizzle/"+file,"utf8"));
}
const storage={first:async(sql,args)=>db.prepare(sql).get(...args)};
const durations=[62,53,59,50,55,58];
const queue=[0,3,1,"wm:gauhar"].map(id=>({id,title:String(id)}));
async function call(who,data,status=200){
  const url="https://example.com/api/rooms";
  const headers={"Content-Type":"application/json","X-Duet-Key":who.repeat(32)};
  const request=typeof data==="string"?new Request(url+"?code="+data,{headers}):
    new Request(url,{headers,method:"POST",body:JSON.stringify(data)});
  const response=await roomApi(request,storage,durations);
  const result=await response.json();
  assert.ok([].concat(status).includes(response.status),response.status+" "+JSON.stringify(result));return result;
}
const create=()=>call("a",{action:"create",track:0,queue,position:0,playing:true},201);

test("room permissions, votes and concurrent playlist edits",async()=>{
  const {code,revision}=await create();
  const change=(who,op,value,status)=>call(who,{action:"social",code,revision,op,value},status);
  await Promise.all([change("a","hello"),change("b","hello")]);
  await change("b","controls",true,403);
  await change("a","controls",true);
  await call("b",{action:"set",code,revision,track:1,position:0,playing:true},403);
  await change("a","lock",true);
  await call("c",code,403);
  assert.equal((await call("b",code)).isHost,false);
  await Promise.all([change("a","add",queue[0]),change("b","add",queue[1])]);
  assert.equal((await call("b",code)).playlist.length,2);
  await change("b","vote");
  assert.equal((await change("b","vote")).track,0);
  assert.equal((await change("a","vote")).track,3);
  await change("b","leave");
  await call("b",code,403);
});
test("two clients finishing the same online track advance once",async()=>{
  // Give the online song a real successor. Finishing the last song stops.
  const order=[queue[3],...queue.slice(0,3)];
  const {code,revision}=await call("a",{action:"create",track:queue[3].id,position:0,playing:true,queue:order},201);
  const command={action:"advance",code,revision,track:queue[3].id};
  const replies=await Promise.all(["a","b"].map(id=>call(id,command,[200,409])));
  for(const reply of replies)assert.equal(reply.revision,revision+1);
  const state=await call("b",code);
  assert.equal(state.revision,revision+1);assert.equal(state.track,0);
  assert.equal(state.playing,true);
  await call("b",command,409);
});
test("originals follow queue order and reject stale edits",async()=>{
  const {code}=await call("a",{action:"create",track:0,queue,position:62,playing:true},201);
  const state=await call("a",code);
  assert.equal(state.track,3);
  await call("a",{action:"queue",code,revision:1,queue},409);
  await call("a",{action:"queue",code,revision:2,queue:[{id:"local:test"}]},400);
});
test("library backup cannot persist or return personal data",async()=>{
  await call("a",{action:"library",save:{likes:[1]}},410);
  await call("a",{action:"library"},410);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM libraries").get().n,0);
});

test("repeated tracks cannot jam auto-next or overwrite the queue",async()=>{
  const {code,revision}=await create();
  await call("a",{action:"queue",code,revision,queue:[queue[0],queue[0]]},400);
  await call("b",{action:"set",track:4,position:0,playing:true,code,revision},409);
  const before=await call("a",code);
  assert.equal(before.revision,revision);
  const edited=await call("b",{action:"queue",code,revision,queue:queue.slice(0,3)});
  const skip={action:"set",code,revision,track:3,playing:true,position:0};
  await call("a",skip,409);
  const next=await call("a",{...skip,revision:edited.revision});
  assert.deepEqual(next.queue.map(t=>t.id),[0,3,1]);
});

test("screen-off heartbeat retains the listener, likes and vote without touching playback",async()=>{
  const {code,revision}=await create();
  const social=(who,op)=>call(who,{code,revision,action:"social",op,name:"Artist",picks:queue.slice(0,1)});
  await social("a","hello");
  const joined=await social("b","vote");
  assert.equal((await social("b","heartbeat")).present,true);
  const after=await call("a",code);
  assert.equal(after.revision,revision);
  assert.deepEqual(after.votes,joined.votes);
  assert.match(after.members.find(m=>m.id===joined.me).name,/^Guest [A-F0-9]{4}$/);
  assert.equal(after.members.find(m=>m.id===joined.me).picks[0].id,0);
  await social("b","leave");
  assert.equal((await social("b","heartbeat")).present,false);
});
test("legacy videos are retired without autoplaying the next song",async()=>{
  const {code}=await create();
  const video="yt:0_9TCak--cw";
  await call("a",{action:"create",track:video,position:0,playing:true},400);
  db.prepare("UPDATE rooms SET videoId=?,queue=? WHERE code=?").run(video.slice(3),JSON.stringify([{id:video},queue[3]]),code);
  const room=await call("b",code);
  assert.equal(room.track,"wm:gauhar");assert.equal(room.playing,false);assert.equal(room.queue.length,1);
});

test("shared device files accept a fingerprint, strip URLs and support pause and switch",async()=>{
  const id="local:"+"a".repeat(64);
  const {code,revision}=await call("a",{action:"create",track:id,queue:[{id,file:"file:///private.mp3",onDevice:true},queue[3]],position:0,playing:true},201);
  const paused=await call("b",{action:"set",code,revision,track:id,position:7,playing:false});
  assert.equal(paused.playing,false);assert.equal(paused.track,id);
  assert(!("file" in paused.queue[0]));assert(!("onDevice" in paused.queue[0]));
  const next=await call("b",{action:"set",code,revision:paused.revision,track:"wm:gauhar",position:0,playing:true});
  assert.equal(next.track,"wm:gauhar");
});

test("audio search respects repeated words, script and version labels",async()=>{
  const {rank}=await import("../lib/unified-search.mjs");
  const items=["Paul","Pal","Pal Pal (cover)","Pal Pal x Test","Pal Pal","पल पल","LoFi"].map((title,id)=>({title,id,artist:"Artist"}));
  assert.deepEqual(rank("pal pal",items).map(t=>t.version),["","Cover","Mashup"]);
  assert.equal(rank("पल पल",items)[0].id,5);
  assert.equal(rank("lofi",items)[0].version,"Lo-fi");
});

test("prefer songs over ringtones, previews and short clips without hiding requested versions",async()=>{
  const {rank}=await import("../lib/unified-search.mjs");
  const sample=(id,title,duration)=>({id,title,duration,source:"Audius",artist:"Singer",artistId:"one"});
  const items=[sample(1,"Kal-ho-naa-ho-ringtone",31),sample(2,"Kal Ho Naa Ho",29),
    sample(3,"Kal Ho Naa Ho - Sonu Nigam",287),sample(4,"Kal Ho Naa Ho (preview)",70)];
  const results=rank("Kal Ho Naa Ho",items);
  assert.equal(results[0].id,3);
  assert.equal(results.find(t=>t.id===2).version,"Under 1 min");
  assert.equal(rank("Kal Ho Naa Ho ringtone",items)[0].version,"Ringtone");
  assert.equal(rank("Kal Ho Naa Ho preview",items)[0].version,"Preview");
  assert.equal(rank("Pal Pal",[sample(5,"Pal Pal x Haseen x Dhundhala",58)])[0].version,"Mashup");
  assert.equal(rank("Violet Hour",[{...sample(0,"Violet Hour",50),source:"Duet FM"}])[0].version,"");
});

test("deduplicate only same-provider uploads with identical artist ID, title and length",async()=>{
  const {rank}=await import("../lib/unified-search.mjs");
  const song={id:1,title:"Tum Hi Ho",artist:"Singer",artistId:"1",duration:260,source:"Audius"};
  const rows=[song,{...song,id:2},{...song,id:3,artistId:"2"},{...song,id:4,source:"Jamendo"},{...song,id:5,duration:225}];
  assert.deepEqual(rank("Tum Hi Ho",rows).map(t=>t.id),[1,3,4,5]);
});
test("experimental track IDs sync without carrying provider URLs, permissions or cookies",async()=>{
  const id="js:abcde_9-";
  const q=[{id,title:"Example",duration:120,extra:true,audio:"https://example.org/media"},queue[0]];
  const {code,revision}=await call("a",{action:"create",track:id,position:1,playing:true,queue:q},201);
  const response=await call("b",code);
  assert.deepEqual(response.queue[0],{id,title:"Example",duration:120,artist:""});
  const paused=await call("b",{action:"set",track:id,position:8,playing:false,code,revision});
  assert.equal(paused.playing,false);
  assert.equal((await call("b",{action:"set",track:0,position:0,playing:true,code,revision:paused.revision})).track,0);
  await call("a",{action:"create",track:"js:../other",position:0,playing:true},400);
});

test("catalogue is on by default, respects opt-out, restricts media hosts and keeps media addresses out of queue objects",async t=>{
  const {searchExtra,setExtra,resolveExtra,extraOn}=await import("../public/extra.js");
  const row={id:"abcdEFGH",name:"Example",duration:180,artists:{primary:[{name:"Singer"}]},
    downloadUrl:[{quality:"160kbps",url:"https://aac.saavncdn.com/example"}]};
  let requests=0;
  t.mock.method(globalThis,"fetch",async(url,opts)=>{
    assert.equal(opts.credentials,"omit");assert.equal(opts.referrerPolicy,"no-referrer");
    requests++;
    return Response.json({success:true,data:{results:[
      {...row,id:"Invalid1",downloadUrl:[{quality:"160kbps",url:"https://aac.saavncdn.com.example.org/x"}]},
      {...row,id:"Example2",name:"Example (Cover)"},row
    ]}});
  });
  assert.equal(extraOn(),true);
  const hits=await searchExtra("Example");
  assert.deepEqual(hits.map(r=>r.id),["js:abcdEFGH","js:Example2"]);
  assert(!JSON.stringify(hits).includes("aac.saavncdn"));
  assert.equal((await resolveExtra(hits[0].id)).url,row.downloadUrl[0].url);
  assert.deepEqual(await searchExtra("example"),hits);
  assert.equal(requests,1);
  await searchExtra("example",undefined,true);assert.equal(requests,2);
  setExtra(false);await assert.rejects(resolveExtra(hits[0].id));
  assert.deepEqual(await searchExtra("example"),[]);
  assert.equal(requests,2);
  setExtra(true);
  assert.equal(extraOn(),true);
});

test("search tolerates Hindi variants, missing words and transpositions without reusing words",async()=>{
  const {matchScore,priority}=await import("../public/matching.js");
  assert(matchScore("Tum He Ho","Tum Hi Ho Arijit Singh")>=.75);
  assert(matchScore("Sayi aara","Tum Hi Ho")===0);
  assert(matchScore("saiyaara","saiyaara")>matchScore("saiyaara","saiayara"));
  assert(matchScore("saiyaara","saiayara")>=.75);
  assert.equal(matchScore("Pal Pal","Pal moments"),0);
  assert.equal(matchScore("Tum Hi Ho extra","Tum Hi Ho"),.75);
  const original={title:"Pal Pal",artist:"Singer",id:"js:abcd1234",rank:160};
  assert(priority("Pal Pal",original)>priority("Pal Pal",{...original,title:"Pal Pal (Remix)",version:"Remix"}));
  assert(priority("Pal Pal remix",original)<priority("Pal Pal remix",{...original,title:"Pal Pal (Remix)",version:"Remix"}));
});
test("rate preferences and stream fallback stay on this device and recording",async t=>{
  const {setExtra,chooseQuality,searchExtra,streamOptions,forgetStream}=await import("../public/extra.js");
  const row={name:"Tum Hi Ho",id:"audio123",duration:262,artists:{primary:[{name:"Arijit Singh"}]},
    downloadUrl:[96,160,320].map(rate=>({quality:rate+"kbps",url:"https://aac.saavncdn.com/recording-"+rate}))};
  t.mock.method(globalThis,"fetch",async()=>Response.json({success:true,data:{results:[row]}}));
  setExtra(true);
  try{
    const [song]=await searchExtra("tum he ho");
    assert.equal(song.title,"Tum Hi Ho");
    for(const [mode,rate] of [["High",320],["Auto",160],["Saver",96]]){
      chooseQuality(mode);
      const urls=streamOptions(song.id);
      assert.equal(urls.length,3);assert(urls[0].endsWith("-"+rate));
      assert(!JSON.stringify(song).includes("saavncdn"));
    }
    forgetStream(song.id);
    assert.deepEqual(streamOptions(song.id),[]);
  }finally{chooseQuality("Auto");setExtra(false);}
});

test("the original edition wins over album-only covers and high-play remixes",async()=>{
  const {editionOf,ranked,searchTerm}=await import("../public/matching.js");
  const song={id:"js:a1234567",title:"River Road",artist:"Anya",duration:195,playCount:80000};
  const versions=[
    {...song,album:"Instrumental Film Songs",playCount:40000000},
    {...song,title:"River Road (Lo-Fi)",playCount:80000000},
    {...song,title:"River Road (Acoustic)"},
    {...song,album:"Karaoke Classics"},
    {...song,title:"River Road (slowed + reverb)"},
    {...song,title:"River Road (Encore)"},
    {...song,title:"River Road (Live at the Arena)"}
  ];
  assert.deepEqual(versions.map(editionOf),["Instrumental","Lo-fi","Acoustic","Karaoke","Slowed","Reprise","Live"]);
  const rows=[...versions,song];
  assert.equal(ranked(searchTerm("River Road original song"),rows)[0],song);
  assert.equal(ranked("River Road lo fi",rows)[0],versions[1]);
  assert.equal(ranked("River Road karaoke",rows)[0],versions[3]);
  assert.equal(searchTerm("Original"),"Original");
});
test("artist, title and version intent take priority over plays or a label",async()=>{
  const {ranked}=await import("../public/matching.js");
  const common={title:"Orbit",id:"js:abcde123",duration:212};
  const popular={...common,artist:"Leela",playCount:56000000};
  const other={...common,artist:"Nora, Aman",label:"T-Series",playCount:4200};
  const upload={...common,id:"au:1234",artist:"Other",playCount:200000,source:"Audius"};
  assert.equal(ranked("Orbit",[other,upload,popular])[0],popular);
  assert.equal(ranked("Orbit Aman",[popular,other])[0],other);
  assert.equal(ranked("Nora Orbit",[popular,other])[0],other);
  const cover={...popular,title:"Orbit (Cover)"};
  assert.equal(ranked("Orbit",[cover,other])[0],other);
  assert.equal(ranked("Orbit cover",[other,cover])[0],cover);
});
test("catalogue ranks before trimming and prefers the earlier matched release",async t=>{
  const {searchExtra,setExtra}=await import("../public/extra.js");
  const first={name:"Sunset",id:"track001",year:"2012",album:{name:"Film"},duration:241,
    artists:{primary:[{name:"Rae"}]},playCount:6000000,downloadUrl:[{quality:"160kbps",url:"https://aac.saavncdn.com/test"}]};
  const later={...first,id:"track002",year:"2025",album:{name:"Best Of 2025"},playCount:6000500};
  const others=Array.from({length:22},(_,i)=>({...first,id:"other1"+(10+i),duration:100+i,playCount:1000}));
  t.mock.method(globalThis,"fetch",async()=>Response.json({success:true,data:{results:[...others,later,first]}}));
  setExtra(true);
  const rows=await searchExtra("Sunset",undefined,true);
  assert.equal(rows.length,16);
  assert.equal(rows[0].id,"js:track001");
  assert(!rows.some(t=>t.id==="js:track002"));
});

test("release metadata separates other performers from the requested recording",async()=>{
  const {releaseFor,releaseMatch,ranked,songMatch}=await import("../public/matching.js");
  const original={title:"Pal Pal",artist:"AFUSIC",duration:147,id:"js:12345678"};
  const other={...original,artist:"Another Singer",copyright:"Afusic",playCount:500000000};
  const long={...other,title:"Pal Pal Dil Ke Paas"};
  const mix={...original,title:"Pal Pal (with Another Singer)",duration:208};
  const ref=releaseFor("Afusic Pal Pal original");
  assert.equal(ref,releaseFor("Pal Pal Afusic"));
  assert(ref&&releaseMatch(ref,original));
  assert.equal(releaseMatch(ref,undefined),false);
  for(const t of [other,long,mix,{...original,album:"Karaoke"}])assert(!releaseMatch(ref,t));
  assert.equal(ranked("Pal Pal Afusic",[long,other,mix,original])[0],original);
  assert.equal(ranked("Pal Pal Afusic",[long,other])[0],other);
  assert(!releaseFor("Pal Pal Dil Ke Paas"));
  assert(!releaseFor("Pasoori remix"));
  assert(!releaseMatch(releaseFor("Pasoori"),{...original,title:"Pasoori",artist:"Angel",duration:224}));
  assert.equal(songMatch("Day Day",{title:"Day",album:"Day (Single)",artist:"Musician"}),0);
});
test("performer matching generalizes across names and versions",async()=>{
  const {ranked,editionOf}=await import("../public/matching.js");
  for(const [title,artist] of [["Blue Valley","Amira"],["Night Trip","Carlo Vega"],["Meri Duniya","Riya"]]){
    const recording={title,artist,id:"js:test0001",duration:200,playCount:4};
    const other={...recording,artist:"Unknown",playCount:900000000};
    const cover={...recording,artist:"Sunset Cover Band",playCount:900000000};
    assert.equal(editionOf(cover),"Cover");
    for(const q of [title+" "+artist,artist+" "+title]){
      assert.equal(ranked(q,[other,cover,recording])[0],recording);
    }
  }
});
test("catalogue metadata survives media eviction and playback refreshes the URL",async t=>{
  const {searchExtra,forgetStream,resolveExtra,setExtra}=await import("../public/extra.js");
  const row={name:"Moonrise",id:"mnr00001",duration:192,artists:{primary:[{name:"Maya"}]},
    downloadUrl:[{quality:"160kbps",url:"https://aac.saavncdn.com/example"}]};
  let calls=0;
  t.mock.method(globalThis,"fetch",async url=>{
    calls++;
    return Response.json({success:true,data:url.includes("search/")?{results:[row]}:[row]});
  });
  setExtra(true);
  const hits=await searchExtra("Moonrise",undefined,true);
  forgetStream(hits[0].id);
  assert.deepEqual(await searchExtra(" MOONRISE "),hits);
  assert.equal(calls,1);
  assert.equal((await resolveExtra(hits[0].id)).url,row.downloadUrl[0].url);
  assert.equal(calls,2);
  setExtra(false);
  assert.deepEqual(await searchExtra("Moonrise"),[]);
  setExtra(true);
  await searchExtra("Moonrise");
  assert.equal(calls,3);
});
test("shorter query never substitutes publisher credits for a singer",async t=>{
  const {searchExtra,setExtra}=await import("../public/extra.js");
  const row={name:"Quiet Sea",copyright:"Marta",id:"mnr00002",duration:220,
    artists:{primary:[{name:"Another"}]},downloadUrl:[{quality:"160kbps",url:"https://aac.saavncdn.com/example"}]};
  setExtra(true);
  t.mock.method(globalThis,"fetch",async url=>Response.json({success:true,data:{
    results:new URL(url).searchParams.get("query")==="quiet sea"?[row]:[]
  }}));
  assert.deepEqual(await searchExtra("Quiet Sea Marta",undefined,true),[]);
});

test("temporary catalogue failures retry once but rate limits and cancelled searches stop",async t=>{
  const {searchExtra,setExtra}=await import("../public/extra.js");
  setExtra(true);
  let calls=0,status=503;
  const controller=new AbortController();
  t.mock.method(globalThis,"fetch",async()=>{
    calls++;
    if(calls===2)return Response.json({success:true,data:{results:[]}});
    if(calls===4)controller.abort();
    return new Response(null,{status});
  });
  assert.deepEqual(await searchExtra("Starfish",undefined,true),[]);
  assert.equal(calls,2);
  status=429;
  await assert.rejects(searchExtra("Starfish",undefined,true));
  assert.equal(calls,3);
  status=502;
  assert.deepEqual(await searchExtra("Starfish",controller.signal,true),[]);
  assert.equal(calls,4);
});

test("film catalog has distinct full-length recordings, credits and no audio URLs",async()=>{
  const {films,filmIndex,filmMatches,artists,credited}=await import("../public/films.js");
  const {editionOf}=await import("../public/matching.js");
  assert(films.length>=1000);
  assert.equal(filmIndex.size,films.length);
  assert.equal(new Set(films.map(t=>t.title.toLowerCase().trim())).size,films.length);
  for(const t of films){
    assert.match(t.id,/^js:[\w-]{8}$/);
    assert(t.artist&&t.album&&t.albumId&&Number.isFinite(t.duration)&&t.duration>=105);
    assert.equal(editionOf(t),"",t.title);
    assert.match(t.image,/^https:\/\/c\.saavncdn\.com\//);
    assert(!JSON.stringify(t).includes("aac.saavncdn.com"));
  }
  assert(filmMatches("Pehla Nasha").some(t=>credited(t,"Udit Narayan")));
  assert(filmMatches("Arijit Singh Tum Hi Ho").some(t=>t.album==="Aashiqui 2"));
  for(const artist of artists)assert(films.some(t=>credited(t,artist)),artist);
});
test("mood, decade, and shared favorites collections use their own records",async()=>{
  const {moods,sets,forMood,coupleMix}=await import("../public/films.js");
  const starts=new Set();
  for(const [,code] of moods){
    const rows=forMood(code);
    assert(rows.length>=30);
    assert(rows.every(t=>t.tags.includes(code)));
    starts.add(rows[0].id);
  }
  assert.equal(starts.size,6);
  const ninety=sets.find(s=>s[0]==="90s Rewind")[3];
  assert(ninety.length>200&&ninety.some(t=>t.title==="Pehla Nasha"));
  assert(ninety.every(t=>t.year<2000||t.album==="Aa Ab Laut Chalen"));
  const pick=forMood("r").at(-1);
  assert.equal(coupleMix([pick.id])[0].id,pick.id);
});
test("long film queues keep every ID through a guest skip and automatic advance",async()=>{
  const {films}=await import("../public/films.js");
  const rows=films.map(({id})=>({id}));
  const room=await call("a",{action:"create",track:rows[49].id,queue:rows,position:0,playing:true},201);
  const guest=await call("b",room.code);
  assert.deepEqual(guest.queue,rows);
  const next=await call("b",{action:"advance",code:room.code,track:room.track,revision:room.revision});
  assert.equal(next.track,rows[50].id);
  const end=await call("b",{action:"set",code:room.code,track:rows.at(-1).id,revision:next.revision,position:0,playing:true});
  assert.equal(end.queue.length,rows.length);
  const again=await call("a",{action:"advance",code:room.code,track:end.track,revision:end.revision});
  assert.equal(again.track,rows.at(-1).id);
  assert.equal(again.playing,false);
  assert.deepEqual(again.queue,rows);
  assert.equal(again.revision,end.revision+1);
  await call("a",{action:"queue",code:room.code,queue:[...rows,rows[0]],revision:again.revision},400);
});

test("new music merges feeds and respects artist requests, cache and opt out",async t=>{
  const {freshSongs,setExtra,freshMatches,releaseQuery}=await import("../public/extra.js");
  const {ranked}=await import("../public/matching.js");
  const item={name:"Daydream",album:{id:"905",name:"Daydream"},label:"Indie",language:"hindi",
    year:"2025",id:"daytime1",duration:200,releaseDate:"2025-01-01",
    artists:{primary:[{name:"Mira"}]},downloadUrl:[{quality:"160kbps",url:"https://aac.saavncdn.com/demo"}]};
  const more={...item,name:"Clear Sky",id:"daytime2",releaseDate:"2025-01-02"};
  let requests=0;
  t.mock.method(globalThis,"fetch",async url=>{
    requests++;
    assert.match(url,/playlists\?id=/);
    if(requests===1)return new Response(null,{status:404});
    return Response.json({success:true,data:{songs:[item,more,
      {...item,id:"daytime3",name:"Daydream (Cover)"},{...item,id:"daytime4",releaseDate:"2999-01-01"},
      {...item,id:"daytime5",downloadUrl:[]}
    ]}});
  });
  setExtra(false);setExtra(true);
  const [a,b]=await Promise.all([freshSongs(),freshSongs()]);
  assert.equal(requests,3);
  assert.deepEqual(a,b);
  assert.deepEqual(a.map(t=>t.title),["Clear Sky","Daydream"]);
  assert.equal(releaseQuery("latest songs"),true);
  assert.equal(releaseQuery("New York"),false);
  const older={...a[1],id:"js:daytime0",fresh:false,artist:"Ria",playCount:900000000};
  assert.equal(ranked("Daydream",[older,...freshMatches("Daydream")])[0].artist,"Mira");
  assert.equal(ranked("Daydream Ria",[older,a[1]])[0],older);
  assert.equal((await freshSongs()).length,2);
  setExtra(false);
  assert.deepEqual(await freshSongs(),[]);
  assert.deepEqual(freshMatches("Daydream"),[]);
  assert.equal(requests,3);setExtra(true);
});
test("Hindi title searches can match repeated refrains and duet spellings",async()=>{
  const {ranked,refrainMatch,editionOf}=await import("../public/matching.js");
  const q="Tu Cheez Badi Hai Mast Mast";
  const t={title:"Too Cheez Badi Hain (Duet Version)",artist:"Udit Narayan, Kavita Krishnamurthy",album:"Mohra",
    id:"js:abcdefgh",providerTop:true,playCount:400000};
  assert(refrainMatch(q,t));
  assert(!refrainMatch("Tu Cheez Badi Hai Other Name",t));
  assert.equal(ranked(q,[{...t,title:q,artist:"Other",providerTop:false,playCount:1500},t])[0],t);
  assert.equal(editionOf({...t,title:"Too Cheez Badi Hain (Jhankar Beats)"}),"Remix");
});

test("latest Hindi, English and Punjabi searches use distinct caches",async t=>{
  const {freshSongs,setExtra,releaseQuery,freshMatches,feedLanguage}=await import("../public/extra.js");
  const make=(language,id)=>({id,name:language,album:{id:"955",name:"Track"},label:"Indie",language,
    releaseDate:"2025-02-03",duration:195,artists:{primary:[{name:"Singer"}]},
    downloadUrl:[{quality:"160kbps",url:"https://aac.saavncdn.com/example"}]});
  const data={songs:[make("punjabi","track001"),make("english","track002"),make("hindi","track003")]};
  t.mock.method(globalThis,"fetch",async()=>Response.json({success:true,data}));
  setExtra(false);setExtra(true);
  for(const language of ["hindi","english","punjabi"]){
    const query="Latest "+language+" songs";
    assert(releaseQuery(query));
    const songs=await freshSongs(false,feedLanguage(query));
    assert.deepEqual(songs.map(t=>t.title),[language]);
    assert.deepEqual(freshMatches(query),songs);
  }
  setExtra(false);assert.deepEqual(freshMatches("latest songs"),[]);setExtra(true);
});

test("chat is scoped to membership, paged and deleted when the room ends",async()=>{
  const {code}=await create();
  const change=(who,op,value,status)=>call(who,{action:"social",code,op,value,name:who},status);
  const host=await change("a","hello");
  const guest=await change("b","hello");
  const member=guest.members.find(m=>m.id===guest.me);
  assert.ok(member.joined);
  assert.equal((await change("b","hello")).members.find(m=>m.id===guest.me).joined,member.joined);
  const codec=privateChat();codec.create(code);
  for(let i=0;i<45;i++)await change("a","chat",await codec.seal(host,"message "+i));
  const data=await call("b",code);
  assert.equal(data.chat.length,40);
  assert.equal(data.hasEarlier,true);
  const older=await call("b",code+"&before="+data.chat[0].seq);
  assert.equal(older.chat.length,5);
  await codec.open(older);assert.equal(older.chat[0].text,"message 0");
  assert.equal((await call("c",code)).chat.length,0);
  await change("b","leave");
  assert.equal((await call("b",code)).chat.length,0);
  assert.equal((await call("a",code)).chat.length,40);
  const back=await change("b","hello");
  assert.equal(back.chat.length,0);
  assert.notEqual(back.members.find(m=>m.id===guest.me).joined,member.joined);
  await change("b","end",null,403);
  await change("a","chat",await codec.seal(host,"fresh"));
  const fresh=await call("b",code);await codec.open(fresh);
  assert.deepEqual(fresh.chat.map(m=>m.text),["fresh"]);
  const pending=call("b",code+"&since="+host.revision,404);
  await new Promise(done=>setTimeout(done,20));
  assert.ok((await change("a","end")).closed);
  await pending;
  assert.equal(db.prepare("SELECT * FROM rooms WHERE code=?").get(code),undefined);
  await call("b",code,404);
});
test("leaving the last seat removes room and chat",async()=>{
  const {code}=await create();
  const post=(who,op,value)=>call(who,{action:"social",code,op,value});
  const codec=privateChat();codec.create(code);
  const host=await post("a","hello");await post("b","hello");await post("a","chat",await codec.seal(host,"temporary"));
  await post("a","leave");
  assert.equal((await call("b",code)).chat.length,1);
  assert.equal((await post("b","leave")).closed,true);
  await call("a",code,404);
});

test("chat requires a private link, rejects plaintext and binds room and sender",async()=>{
  const {code}=await create(),sender=privateChat(),receiver=privateChat();
  sender.create(code);
  const invite="https://example.org/?room="+code+sender.fragment(code);
  const parts=inviteParts(invite);
  receiver.attach(parts.code,parts.secret);
  const host=await call("a",{code,action:"social",op:"hello",name:"Full Name",photo:"data:image/jpeg;base64,AAA"});
  const message="गाना ❤️ ".repeat(25);
  await call("a",{code,action:"social",op:"chat",value:message},400);
  const sealed=await sender.seal(host,message);
  await call("a",{code,action:"social",op:"chat",value:sealed});
  const raw=db.prepare("SELECT social FROM rooms WHERE code=?").get(code).social;
  for(const item of ["Full Name","data:image",message,parts.secret])assert(!raw.includes(item));
  const good=await call("a",code),bad=structuredClone(good);
  bad.chat[0].id="changed";
  await receiver.open(bad);assert.deepEqual(bad.chat,[]);
  await receiver.open(good);assert.equal(good.chat[0].text,message);
  const wrong=privateChat();wrong.create(code);
  const other=await call("a",code);await wrong.open(other);assert.equal(other.chat.length,0);
  receiver.clear();assert(!receiver.ready(host));
  await assert.rejects(receiver.seal(host,"hello"));
});
test("sweep removes disconnected sessions and empty rooms, keeps recent activity",async()=>{
  const host=await create(),empty=await create(),active=await create();
  const now=Date.now();
  await call("a",{action:"social",code:host.code,op:"hello"});
  for(const r of [host,empty])db.prepare("UPDATE rooms SET social=json_set(social,'$.lastSeen',?) WHERE code=?").run(now-180001,r.code);
  await purgeExpired(storage,now);
  await call("a",host.code,404);await call("a",empty.code,404);
  assert.equal((await call("a",active.code)).code,active.code);
});

test("original links stay separate from room audio and recognise artist-first searches",async()=>{
  const {releaseFor,releaseMatch,ranked}=await import("../public/matching.js");
  for(const [query,name,artist] of [["Pal Pal by Afusic","Pal Pal","AFUSIC"],["Ali Sethi Pasoori","Pasoori","Shae Gill"]]){
    const r=releaseFor(query);
    assert.equal(r.title,name);assert.match(r.youtube,/^[\w-]{11}$/);
    const song={id:"js:abcdefgh",title:name,duration:r.duration,artist,playCount:100};
    const sameName={...song,artist:artist+" Tribute Band",playCount:99999999};
    assert(!releaseMatch(r,sameName));assert(releaseMatch(r,song));
    assert.equal(ranked(query,[sameName,song])[0],song);
    assert(!releaseFor(name+" remix"));
  }
});

test("catalogue matching works beyond the curated list and keeps requested versions",async()=>{
  const {recordingFromCatalog,ranked,releaseMatch}=await import("../public/matching.js");
  const item={trackName:'Night Bloom (From "Orchid")',artistName:"Mira, Kiran & Aru",trackTimeMillis:219910,trackId:91234};
  const ref=recordingFromCatalog("Night Bloom Kiran",[item]);
  assert.deepEqual(ref.artists,["Mira","Kiran","Aru"]);assert.equal(ref.title,"Night Bloom");
  const orig={id:"js:abc12345",title:"Night Bloom",artist:"Kiran",duration:220};
  const popular={...orig,artist:"Unknown",playCount:77777777};
  const remix={...orig,title:"Night Bloom Remix"};
  const wrongLength={...orig,duration:170};
  for(const t of [popular,remix,wrongLength])assert(!releaseMatch(ref,t));
  assert.equal(ranked("Night Bloom",[popular,remix,wrongLength,orig],ref)[0],orig);
  assert.equal(ranked("Night Bloom remix",[remix,orig])[0],remix);
  assert(!recordingFromCatalog("Night Bloom remix",[item]));
  assert(!recordingFromCatalog("Night Bloom Tara",[item]));
});

test("a same-title cover cannot displace an established recording on weak evidence",async()=>{
  const {recordingFromCatalog,supportedReference}=await import("../public/matching.js");
  const cover={trackName:"Window Lights",artistName:"Tara",trackTimeMillis:210000,trackId:999};
  const remix={...cover,trackName:"Window Lights (Remix)",artistName:"Maya & DJ"};
  assert(!recordingFromCatalog("Window Lights",[remix,cover]));
  const studio={...cover,artistName:"Maya",trackId:143};
  const found=recordingFromCatalog("Window Lights",[remix,cover,studio]);
  assert.equal(found.path,"song/143");
  assert.equal(supportedReference("Window Lights",found,[{id:"au:123",title:"Window Lights",artist:"Unrelated",duration:209,verified:true}]),found);
  const ref=recordingFromCatalog("Window Lights",[cover]);
  const hit={id:"js:xy123456",title:"Window Lights",artist:"Maya",playCount:9000000,duration:200,providerTop:true};
  assert.equal(supportedReference("Window Lights",ref,[hit]),null);
  assert.equal(supportedReference("Window Lights Tara",ref,[hit]),ref);
});

test("recording lookup exposes metadata only and tolerates catalogue failure",async t=>{
  const {findRecording}=await import("../public/recordings.js");
  const old=globalThis.fetch;t.after(()=>globalThis.fetch=old);
  globalThis.fetch=async url=>{
    assert.equal(url.hostname,"itunes.apple.com");
    return Response.json({results:[{trackName:"Velvet Mist",artistName:"Dawn",trackId:98,trackTimeMillis:222000,previewUrl:"https://example.invalid/song"}]});
  };
  const get=async q=>({reference:await findRecording(q)});
  const result=await get("Velvet Mist");
  assert.equal(result.reference.path,"song/98");assert(!JSON.stringify(result).includes("preview"));
  globalThis.fetch=async()=>{throw Error("offline");};
  assert.equal((await get("Other song")).reference,null);
});
