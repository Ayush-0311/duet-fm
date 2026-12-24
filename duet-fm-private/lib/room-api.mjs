// The room code grants playback control to anyone who knows it.
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const codePattern = /^[A-HJ-NP-Z2-9]{6}$/;

// Writes wake listeners on this instance immediately. A periodic D1 read
// also observes writes handled by another instance or region.
const listeners = new Map();
function wake(code) {
  for (const finish of listeners.get(code) ?? []) finish();
}

function waitForChange(code, signal, delay) {
  return new Promise(resolve => {
    const group = listeners.get(code) ?? new Set();
    listeners.set(code, group);
    function finish() {
      clearTimeout(timer);
      group.delete(finish);
      if (!group.size) listeners.delete(code);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    const timer = setTimeout(finish, delay);
    group.add(finish);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });
}

function json(payload, status = 200) {
  return Response.json(payload, { status, headers: { "Cache-Control": "no-store" } });
}

function trackLength(track, durations) {
  if (typeof track === "string" && /^au:[a-zA-Z0-9]{3,16}$/.test(track)) return 86400;
  if (typeof track === "string" && /^(js:[\w-]{8}|wm:(gauhar|meeker)|jm:\d{1,12}|local:[a-f0-9]{64})$/.test(track)) return 86400;
  return Number.isInteger(track) && track >= 0 && track < durations.length ? durations[track] : -1;
}

function validPlayback(data, durations) {
  return trackLength(data.track, durations) > 0 &&
    typeof data.playing === "boolean" && Number.isFinite(data.position) &&
    data.position >= 0 && data.position <= trackLength(data.track, durations) + 0.1;
}


const error=(message,status=400)=>json({error:message},status);
const hash=async key=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))),v=>v.toString(16).padStart(2,"0")).join("");
const split=id=>typeof id==="number"?[id,null]:[0,id];
const current=row=>row.videoId||row.track;
const position=(row,at=Date.now())=>row.position+(row.playing?Math.max(0,at-row.updatedAt)/1000:0);
function compact(rows,durations,large=false){
  const ref=t=>/^js:[\w-]{8}$/.test(t?.id)&&t.title===undefined;
  if(!Array.isArray(rows)||rows.length>(large?2200:50)||rows.filter(t=>!ref(t)).length>50||!rows.every(t=>t&&trackLength(t.id,durations)>0))return null;
  if(new Set(rows.map(t=>t.id)).size!==rows.length)return null;
  return rows.map(t=>String(t.id).startsWith("local:")&&!t.id.startsWith("local:64756574666d2d6c61622d6e6577706970652d7631")?{id:t.id,title:"Device audio",artist:"",duration:Math.min(86400,Math.max(0,Number(t.duration)||0))}:large&&ref(t)?{id:t.id}:({id:t.id,title:String(t.title||"").slice(0,160),
    artist:String(t.artist||"").slice(0,100),duration:Math.min(86400,Math.max(0,Number(t.duration)||0))}));
}
const lifetime=180000;
// Both Android and the web player give a watch 9.5s, including the network.
// Keep a margin for a slow D1 round trip and the return trip to the phone.
// Other instances cannot wake our in-memory listeners. At 250ms there are
// at most 28 regular rechecks per watch, below the Free D1 limit of 50.
const watchMs=7000,checkMs=250;
// A missing room returns a row with a null code. An unchanged room returns
// no row at all, so idle checks never download the whole chat and queue.
const changedRoom=`SELECT r.* FROM (SELECT 1) LEFT JOIN rooms r ON r.code=?
  WHERE r.revision IS NOT ? OR json_extract(r.social,'$.version') IS NOT ?`;
let nextSweep=0;
export async function purgeExpired(db,now=Date.now()){
  // Never use the advancing music clock as proof of a listener.
  await db.first("DELETE FROM rooms WHERE COALESCE(json_extract(social,'$.lastSeen'),updatedAt)<=? RETURNING code",[now-lifetime]);
}
export async function roomApi(request, db, durations) {
  const arrived=Date.now();
  if(request.method==="GET"&&new URL(request.url).searchParams.get("clock")==="1")
    return json({serverTime:Date.now(),processingMs:Date.now()-arrived});
  // Use a bounded server-clock sample from the playing host, before upload.
  function sampledAt(data){
    const now=Date.now();
    return data.playing&&Number.isFinite(data.sampleAt)?Math.round(Math.max(now-3000,Math.min(now,data.sampleAt))):now;
  }
  if(arrived>=nextSweep){
    await purgeExpired(db,arrived);
    nextSweep=arrived+15000;
  }
  const params=new URL(request.url).searchParams;
  const key=request.headers.get("X-Duet-Key")||"";
  const identity=/^[a-f0-9]{32,64}$/.test(key)?await hash("room:"+key):null;
  const me=identity?.slice(0,24);
  let data,queue;
  if(request.method==="POST"){
    if(request.headers.get("content-type")?.split(";")[0]!=="application/json")return error("Send JSON.",415);
    try{data=await request.json()}catch{return error("Invalid JSON.");}
    if(data?.action==="library")return error("Cloud backups are disabled.",410);
    if(!["create","set","social","queue","advance","ready"].includes(data?.action))return error("Unknown action.");
    if(["create","set"].includes(data.action)&&!validPlayback(data,durations))return error("Invalid playback settings.");
    if(data.queue!==undefined||data.action==="queue"){
      queue=compact(data.queue,durations,true);
      if(!queue)return error("Invalid room queue.");
    }
  }else if(request.method!=="GET")return error("Unsupported method.",405);
  const code=String(data?.code??params.get("code")??"").trim().toUpperCase();
  const onlyAudio=list=>(list||[]).filter(t=>trackLength(t?.id,durations)>0);
  const read=async(previous,version)=>{
    let row=previous
      ?await db.first(changedRoom,[code,previous.revision,version])
      :await db.first("SELECT * FROM rooms WHERE code=?",[code]);
    if(!row)return previous||null;
    if(!row.code)return null;
    // Reclaim abandoned sessions on access. A brief connection loss is not a leave.
    const prior=JSON.parse(row.social||"{}");
    if(Date.now()-(prior.lastSeen||row.updatedAt)>=lifetime){
      const gone=await db.first("DELETE FROM rooms WHERE code=? AND social IS ? RETURNING code",[code,row.social]);
      if(gone){wake(code);return null;}
      row=await db.first("SELECT * FROM rooms WHERE code=?",[code]);
      if(!row)return null;
    }
    // Older rooms store a raw video ID. Keep audio entries and never autoplay a replacement.
    const items=JSON.parse(row.queue||"[]"),audio=onlyAudio(items);
    const expired=trackLength(current(row),durations)<0;
    if(expired||audio.length!==items.length){
      const [track,videoId]=split(expired?(audio[0]?.id??0):current(row));
      const updated=await db.first("UPDATE rooms SET track=?,videoId=?,queue=?,position=?,playing=?,revision=revision+1 WHERE code=? AND revision=? RETURNING *",
        [track,videoId,JSON.stringify(audio),expired?0:row.position,expired?0:row.playing,code,row.revision]);
      row=updated||await db.first("SELECT * FROM rooms WHERE code=?",[code]);
    }
    return row;
  };
  const social=row=>JSON.parse(row.social||'{"members":[],"chat":[],"votes":[],"version":0}');
  const host=row=>!!identity&&row.host===identity;
  const allowed=row=>row&&(!row.locked||host(row)||social(row).admitted?.includes(me));
  const present=s=>s.members.filter(m=>Date.now()-m.seen<35000);
  const together=members=>members.length>=2&&members.every(m=>m.sync===1);
  function plan(row,id,enabled){
    if(!enabled)return null;
    const group=present(social(row));
    if(!together(group))return null;
    return {rev:row.revision+1,until:Date.now()+(typeof id==="number"?4800:8500),pending:group.map(m=>m.id)};
  }
  const ended=()=>error("This room has ended.",404);
  const locked=()=>error("This room is locked. Ask the host to unlock it.",403);
  function snapshot(row,extra={}){
    if(!row)return {closed:true};
    const s=social(row);
    const viewer=present(s).find(m=>m.id===me);
    const before=Number(params.get("before"))||Infinity;
    const history=viewer?s.chat.filter(m=>m.seq>=(viewer.from||1)&&m.seq<before):[];
    const members=present(s).map(m=>({...m,picks:onlyAudio(m.picks)}));
    const now=Date.now();
    const scheduled=!!row.playing&&row.updatedAt>now;
    return {roomProtocol:2,syncMode:1,together:together(members),startAt:scheduled?row.updatedAt:0,
      failedTracks:s.failedTracks||[],
      needReady:!!(scheduled&&s.gate?.rev===row.revision&&s.gate.pending.includes(me)),
      code:row.code,track:current(row),queue:JSON.parse(row.queue||"[]"),position:position(row,now),
      playing:!!row.playing,revision:row.revision,updatedAt:now,serverTime:now,processingMs:Math.max(0,now-arrived),me,isHost:host(row),
      locked:!!row.locked,controls:!!row.controls,members,chat:history.slice(-40),hasEarlier:history.length>40,chatSession:true,privateChat:1,canEnd:host(row),playlist:onlyAudio(s.playlist),version:s.version,
      votes:s.revision===row.revision?s.votes.filter(v=>members.some(m=>m.id===v)):[],...extra};
  }
  if(data?.action==="create"&&queue?.length&&!queue.some(t=>t.id===data.track))return error("Missing current track.");
  if(data?.action==="create"){
    if(!identity)return error("A temporary session is required.",400);
    for(let n=0;n<4;n++){
      const name=Array.from(crypto.getRandomValues(new Uint8Array(6)),b=>alphabet[b%alphabet.length]).join("");
      const row=await db.first("INSERT INTO rooms (code,track,videoId,queue,position,playing,updatedAt,revision,host,social) VALUES (?,?,?,?,?,?,?,1,?,?) ON CONFLICT(code) DO NOTHING RETURNING *",
        [name,...split(data.track),queue?JSON.stringify(queue):null,data.position,+data.playing,sampledAt(data),identity,JSON.stringify({members:[],chat:[],votes:[],version:0,sessionChat:true,seq:0,lastSeen:Date.now()})]);
      if(row)return json(snapshot(row),201);
    }
    return error("Try again.",503);
  }
  if(!codePattern.test(code))return error("Enter the six-character room code.");
  let row=await read();
  if(!row)return error("Room not found.",404);
  if(!allowed(row))return locked();
  const people=present(social(row));
  if(people.length>=16&&!host(row)&&!people.some(m=>m.id===me)&&data?.op!=="leave")return error("Room is full.",403);
  const advance=async r=>{
    const list=[...new Set(JSON.parse(r.queue||"[]").map(t=>t.id))];
    if(!list.length&&!r.videoId)list.push(...durations.keys());
    // Automatic completion stops on the last item. Manual selection can still restart it.
    const index=list.indexOf(current(r));
    const next=index<0?current(r):list[index+1]??current(r);
    const gate=plan(r,next,next!==current(r));
    const updated=await db.first("UPDATE rooms SET track=?,videoId=?,position=0,playing=?,updatedAt=?,social=json_set(social,'$.gate',json(?),'$.failedTracks',json('[]')),revision=revision+1 WHERE code=? AND revision=? RETURNING *",
      [...split(next),+(next!==current(r)),gate?.until??Date.now(),JSON.stringify(gate),code,r.revision]);
    if(updated)wake(code);
    return updated||await read();
  };
  // Bind readiness to one playback revision and preserve concurrent chat updates.
  if(data?.action==="ready"){
    for(let i=0;i<6;i++){
      if(!row)return ended();
      if(!allowed(row))return locked();
      const s=social(row),gate=s.gate;
      // Queue edits keep the same playback. Accept in-flight replies from
      // that sequence only. A play, seek, pause or skip replaces the gate.
      if(!row.playing||gate?.rev!==row.revision||!Number.isSafeInteger(data.revision)||
         data.revision<(gate.firstRev??gate.rev)||data.revision>row.revision||
         gate.until<=Date.now()||!gate.pending.includes(me))return json({ok:true});
      const active=present(s).map(m=>m.id);
      gate.pending=gate.pending.filter(id=>id!==me&&active.includes(id));
      const release=gate.pending.length===0;
      if(release)s.version++;
      const start=release?Math.min(gate.until,Date.now()+1350):gate.until;
      const updated=await db.first("UPDATE rooms SET social=?,updatedAt=? WHERE code=? AND revision=? AND social IS ? RETURNING code",
        [JSON.stringify(s),start,code,row.revision,row.social]);
      if(updated){if(release)wake(code);return json({ok:true});}
      row=await read();
    }
    return error("Retry readiness.",503);
  }
  if(data?.action==="social"){
    if(!me)return error("Please reload to join.");
    for(let i=0;i<6;i++){
      if(!row)return ended();
      if(!allowed(row))return locked();
      const s=social(row),op=data.op;
      if(op==="end"){
        if(!host(row))return error("Only the host can end this room.",403);
        const removed=await db.first("DELETE FROM rooms WHERE code=? AND host=? RETURNING code",[code,identity]);
        if(removed)wake(code);
        return json({closed:true});
      }
      const migrating=!s.sessionChat;
      if(migrating){
        s.sessionChat=true;
        s.chat=s.chat.map((m,i)=>({...m,seq:i+1}));
        s.seq=s.chat.length;
        for(const m of s.members){m.from=1;m.joined=1;}
      }
      s.lastSeen=Date.now();
      // The Android service keeps an existing listener present while the UI sleeps.
      if(op==="heartbeat"){
        const member=s.members.find(m=>m.id===me);
        if(!member)return json({present:false});
        member.seen=Date.now();
        const updated=await db.first("UPDATE rooms SET social=? WHERE code=? AND social IS ? RETURNING code",[JSON.stringify(s),code,row.social]);
        if(updated)return json({present:true});
        row=await read();continue;
      }
      if(!["hello","leave","lock","controls","vote","add","remove","chat"].includes(op))return error("Invalid room action.");
      let controls=row.controls,lock=row.locked;
      const active=present(s),previous=active.find(m=>m.id===me);
      // A routine foreground hello refreshes liveness only. Keep the member's
      // slot, chat boundary and version. Real roster or pick changes still wake
      // every listener. Retry against a fresh snapshot if another writer won.
      const picks=compact(data.picks,durations)?.slice(0,3)||[];
      if(op==="hello"&&!migrating&&previous&&active.length===s.members.length&&
         previous.sync===+(data.syncMode===1)&&JSON.stringify(previous.picks)===JSON.stringify(picks)){
        previous.seen=s.lastSeen;
        const updated=await db.first("UPDATE rooms SET social=? WHERE code=? AND social IS ? AND revision=? RETURNING *",
          [JSON.stringify(s),code,row.social,row.revision]);
        if(updated)return json(snapshot(updated));
        row=await read();continue;
      }
      const wasMember=s.members.some(m=>m.id===me);
      if(op==="chat"&&!previous)return error("Join the room to send a message.",403);
      s.members=active.filter(m=>m.id!==me);
      if(op==="leave"&&!s.members.length&&(wasMember||host(row))){
        // Delete with a compare-and-swap so a simultaneous join cannot be lost.
        const removed=await db.first("DELETE FROM rooms WHERE code=? AND social IS ? RETURNING code",[code,row.social]);
        if(removed){wake(code);return json({closed:true});}
        row=await read();continue;
      }
      const name="Guest "+me.slice(0,4).toUpperCase(),photo="";
      if(op!=="leave"){
        if(s.members.length>=16&&!host(row))return error("Room is full.",403);
        s.members.push({id:me,name,photo,seen:Date.now(),host:host(row),sync:op==="hello"?+(data.syncMode===1):previous?.sync||0,
          joined:previous?.joined||s.version+1,from:previous?.from||s.seq+1,picks});
      }else if(s.admitted)s.admitted=s.admitted.filter(id=>id!==me);
      if(op==="lock"||op==="controls"){
        if(!host(row))return error("Only the host can change this.",403);
        if(op==="controls")controls=+!!data.value;
        else{lock=+!!data.value;s.admitted=lock?s.members.map(m=>m.id):[];}
      }
      if(op==="add"||op==="remove"){
        const t=compact([data.value],durations)?.[0];
        if(!t)return error("Unknown track.");
        s.playlist=(s.playlist||[]).filter(old=>old.id!==t.id);
        if(op==="add"){
          if(s.playlist.length>=50)return error("Room playlist limit is 50 songs.");
          s.playlist.push(t);
        }
      }
      if(op==="chat"){
        if(typeof data.value!=="string"||!/^g1\.[a-zA-Z0-9_-]{16}\.[a-zA-Z0-9_-]{23,1024}$/.test(data.value))return error("Encrypted messages only.",400);
        if(new TextEncoder().encode(row.social||"").length>1250000)return error("Room chat is full. Start a new room to continue.",409);
        s.chat.push({name,id:me,text:data.value,at:Date.now(),seq:++s.seq});
      }
      s.votes=s.revision===row.revision?s.votes.filter(id=>s.members.some(m=>m.id===id)):[];
      s.revision=row.revision;
      if(op==="vote"&&data.revision===row.revision&&!s.votes.includes(me))s.votes.push(me);
      const skip=op==="vote"&&s.votes.length>s.members.length/2&&data.revision===row.revision;
      s.version++;
      let start=row.updatedAt;
      if(op==="leave"&&s.members.length){
        // Relinquish playback controls only. Do not transfer room ownership,
        // unlock the room, or grant anyone else permission to delete it.
        if(host(row))controls=0;
        const gate=s.gate;
        if(row.playing&&start>Date.now()&&gate?.rev===row.revision&&gate.pending.length){
          gate.pending=gate.pending.filter(id=>s.members.some(m=>m.id===id));
          if(!gate.pending.length)start=Math.min(start,Date.now()+1350);
        }
        const oldest=Math.min(...s.members.map(m=>m.from||1));
        s.chat=s.chat.filter(m=>m.seq>=oldest);
      }
      const updated=await db.first("UPDATE rooms SET social=?,locked=?,controls=?,updatedAt=? WHERE code=? AND social IS ? AND revision=? RETURNING *",
        [JSON.stringify(s),lock,controls,start,code,row.social,row.revision]);
      if(updated){wake(code);return json(snapshot(skip?await advance(updated):updated));}
      row=await read();
    }
    return error("Room busy, try again.",503);
  }
  if(data){
    if(!Number.isSafeInteger(data.revision))return error("Refresh the room.");
    if(row.revision!==data.revision)return json(snapshot(row),409);
    if(data.action==="advance"&&row.playing&&data.track===current(row)&&(!row.controls||host(row))){
      return json(snapshot(await advance(row)));
    }
    if(row.controls&&!host(row))return error("Only the host can control playback.",403);
    if(data.action==="advance")return json(snapshot(row));
    if(data.action==="queue"&&!queue.length)return error("Queue needs a current track.");
    if(queue?.length&&!queue.some(t=>t.id===(data.action==="queue"?current(row):data.track)))return error("Missing current track.");
    if(data.action==="set"&&!queue&&row.queue){
      const ids=JSON.parse(row.queue).map(t=>t.id);
      if(ids.length&&!ids.includes(data.track)&&data.track!==current(row))return json(snapshot(row),409);
    }
    // Keep a bounded history for this selection only. The server derives the
    // previous ID from the revision being replaced, never from a listener's list.
    let failedTracks=social(row).failedTracks||[];
    if(data.action==="set"&&data.fallback===true){
      if(!row.playing||!data.playing||!queue?.length||typeof current(row)!=="string"||
         typeof data.track!=="string"||data.track===current(row)||failedTracks.includes(data.track)||
         failedTracks.length>=3)return json(snapshot(row),409);
      failedTracks=[...failedTracks,current(row)];
    }else if(data.track!==current(row))failedTracks=[];
    const gate=plan(row,data.track,data.action==="set"&&data.playing&&data.prepare===true);
    const guard=" WHERE code=? AND revision=? AND controls=? AND locked=? RETURNING *";
    const args=[code,data.revision,row.controls,row.locked];
    const updated=data.action==="queue"?
      // Change the revision atomically without overwriting concurrent readiness or chat.
      await db.first(`UPDATE rooms SET queue=?,revision=revision+1,
        social=CASE WHEN json_extract(social,'$.gate.rev')=revision THEN
          json_set(social,'$.gate.firstRev',COALESCE(json_extract(social,'$.gate.firstRev'),revision),
                   '$.gate.rev',revision+1) ELSE social END`+guard,[JSON.stringify(queue),...args]):
      await db.first("UPDATE rooms SET track=?,videoId=?,queue=COALESCE(?,queue),position=?,playing=?,updatedAt=?,social=json_set(social,'$.gate',json(?),'$.failedTracks',json(?)),revision=revision+1"+guard,
      [...split(data.track),queue?JSON.stringify(queue):null,data.position,+data.playing,gate?.until??sampledAt(data),JSON.stringify(gate),JSON.stringify(failedTracks),...args]);
    if(updated){wake(code);return json(snapshot(updated));}
    const newer=await read();
    if(!newer)return ended();
    return allowed(newer)?json(snapshot(newer),409):locked();
  }
  const since=Number(params.get("since")),started=Date.now();
  let version=social(row).version;
  while(true){
    const left=row.playing&&!row.videoId?(durations[row.track]-position(row))*1000:Infinity;
    if(left<=0){row=await advance(row);break;}
    const remaining=watchMs+arrived-Date.now();
    const delay=Math.min(checkMs,left,remaining);
    if(request.signal.aborted||row.revision!==since||delay<=0||
      (params.has("version")&&version!==Number(params.get("version"))))break;
    await waitForChange(code,request.signal,delay);
    if(request.signal.aborted)break;
    // Always refresh the full row at timeout or track end, including silent
    // heartbeats and partial readiness updates that don't bump a version.
    const prior=row;
    row=await read(delay===checkMs&&delay<remaining&&delay<left&&Number.isSafeInteger(version)?row:null,version);
    // A D1 round trip itself can cross the deadline. Never finish a watch
    // with the cached member timestamps or a stale readiness gate.
    if(row===prior&&(Date.now()-arrived>=watchMs||
       (row.playing&&!row.videoId&&position(row)>=durations[row.track])))row=await read();
    if(!row)return ended();
    if(row!==prior){
      if(!allowed(row))return locked();
      version=social(row).version;
    }
  }
  if(!row)return ended();
  return allowed(row)?json(snapshot(row,{heldMs:Date.now()-started})):locked();
}
