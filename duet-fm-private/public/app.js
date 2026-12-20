import {transitions} from "./transitions.js";
import {queueOnce} from "./matching.js";
import {stallTimer,candidates,canLoad} from "./recovery.js";
import {extraOn,setExtra,isExtra,resolveExtra,streamOptions,forgetStream,chooseQuality} from "./extra.js";
import {filmIndex,queueLimit} from "./films.js";
import {setupStudio} from "./studio.js";
import {roomClock,correction} from "./room-clock.js";
import {isAudio, lookup, stream, sourceOf} from "./audius.js";
import {expand, showTrack, progress, showQueue, roomLabel} from "./now-playing.js";
import {icon} from "./icons.js";
import {setupSearch} from "./search.js";
const $ = id => document.getElementById(id);
const dialog=$("room-dialog");
let deviceAudio=$("audio"), onlineAudio=new Audio();
let audio=deviceAudio;
const fmt = seconds => Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
const art = id => "/art/" + id + ".webp";
import {privateChat,inviteParts} from "./privacy.js";
const vault=privateChat();
const settings=new Set(["duet-volume","black","quality","streamQuality","tone","fade","bass"]);
const read=(key,fallback)=>{if(!settings.has(key))return fallback;try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}};
const save=(key,value)=>{if(!settings.has(key))return true;try{localStorage.setItem(key,JSON.stringify(value));return true;}catch{return false;}};
const savedArray=key=>{const values=read(key,[]);return Array.isArray(values)?values:[];};
const catalogId=id=>Number.isInteger(id)&&id>=0&&id<6||isAudio(id);
let tracks = [], track = -1, liked = new Set(savedArray("duet-likes").filter(catalogId));
let room = null, joining = false, needsTap = false, dragging = false;
let toastTimer, lastSync = 0, shareOrigin = location.protocol==="https:"?"https://duet-fm.pages.dev":location.origin;
let watchController, watchTimer, session = 0, writing = false, latestAction = null;
let invitePreview, catalogReady, loading = false;
let positionAt = 0, studio, nativeTime=0, nativeStamp=0, nativeRunning=false;
const native=!!window.duetNative;
const clock=roomClock();
const roomPosition=()=>clock.position(room,performance.now());
let calibrated=-Infinity,calibrating,preparing=false;
function warmClock(){
  if(performance.now()-calibrated<25000)return;
  if(calibrating)return calibrating;
  calibrating=(async()=>{
    for(let i=0;i<2;i++){
      try{
        const at=performance.now(),res=await fetch("/api/rooms?clock=1",{cache:"no-store",signal:AbortSignal.timeout(1600)});
        if(!res.ok)break;
        const received=performance.now(),state=await res.json();
        if(!Number.isFinite(state.serverTime))break;
        clock.note(state,at,received);calibrated=received;
      }catch{break;}
    }
  })().finally(()=>{calibrating=null;});
  return calibrating;
}
let alignTimer,lastCorrection=-Infinity,settlingUntil=0,startedAt,preroll=0;
const local=id=>typeof id==="string" && id.startsWith("local:");
const needsSource=id=>isExtra(id)&&!extraOn();
const missingFile=id=>needsSource(id)||(local(id)&&!songs.get(id)?.onDevice);
const sourceDialog=$("catalog-dialog");
function applySource(on){
  if(extraOn()===on)return;
  const position=room&&!writing?roomPosition():playbackPosition();
  blend.cancel();setExtra(on);studio?.refresh();
  if(isExtra(track)){
    loadFailed=true;
    applyPlayback(track,position,room?.playing??(on&&wantPlay),true);
    if(room)refreshRoom();
  }else nativeRefresh();
  if(!$("results").hidden)$("music-form").requestSubmit();
  if(!on)notify("Extended catalogue disabled on this device");
}
function changeSource(){
  if(extraOn())return applySource(false);
  sourceDialog.returnValue="cancel";
  if(!sourceDialog.open)sourceDialog.showModal();
}
sourceDialog.addEventListener("close",()=>{if(sourceDialog.returnValue==="enable")applySource(true);});
function askForFile(){
  if(!missingFile(track))return;
  if(needsSource(track))return changeSource();
  studio.pickFile();
}
$("pick-match").onclick=$("file-needed").onclick=askForFile;
const randomKey=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,"0")).join("");
let identity=randomKey();
const canEdit=()=>!room?.controls||room.isHost;
let bass=native?read("bass",0):0,until=read("timer",0),quality=read("quality","Lossless");
if(!Number.isFinite(until)||until<=Date.now()){until=0;save("timer",0);}
let baseOrder=[],nativeRestoring=native;
let tone=native?read("tone","Flat"):"Flat",fade=read("fade",-1),streamQuality=read("streamQuality","High");
chooseQuality(streamQuality);
const blend=transitions(()=>({
  current:audio,fade,id:order[(order.indexOf(track)+1)%order.length],
  active:wantPlay&&!room&&!joining&&!repeat&&order.length>1&&order.at(-1)!==track
}),async id=>{
  if(missingFile(id))return;
  if(isExtra(id))return (await resolveExtra(id)).url;
  if(isAudio(id))return stream(id);
  if(local(id))return details(id).file;
  if(quality==="Saver")return "/audio/"+id+".m4a";
  return await streamReady?"/listen/"+id+".flac":tracks[id].file;
});
if(!native)setInterval(()=>{if(fade>=0)blend.tick();},90);
async function restoreNative(){
  if(!native)return;
  try{
    let raw;
    for(let i=0;i<15;i++){
      raw=window.prompt("duet-restore","{}");
      if(raw!=="binding")break;
      await new Promise(done=>setTimeout(done,100));
    }
    if(!raw||raw==="binding"||invite||track!==-1||joining||room)return;
    const state=JSON.parse(raw);
    if(!state?.queue?.length)return;
    if(state.availableFiles?.length)window.nativeFiles(state.queue.filter(t=>local(t.id)&&state.availableFiles.includes(t.id)));
    if(state.code){
      if(/^[a-f0-9]{32}$/.test(state.sessionKey))identity=state.sessionKey;
      vault.attach(state.code,state.chatKey||"");
      // Rejoin only the session the foreground service is already playing.
      const reply=await request("GET",{code:state.code});
      if(!room&&!joining&&track===-1){sync(reply);address(state.code);watch();}
      return;
    }
    if(!state.queue.some(t=>t.id===state.track)||!state.queue.every(t=>catalogId(t.id)||local(t.id)))return;
    for(const row of state.queue)if(online(row.id))rememberSong(filmIndex.get(row.id)||{...row,image:art(0),needsLookup:true,genre:sourceOf(row.id)});
    results=order=state.queue.map(t=>t.id);
    repeat=!!state.repeat;$("repeat").setAttribute("aria-pressed",String(repeat));
    until=state.until||0;save("timer",until);
    select(state.track);
    nativeTime=queuedPosition=state.position;nativeStamp=performance.now();nativeRunning=wantPlay=state.playing;

    player();renderTracks();
  }catch{notify("Could not restore the previous session. Reopen your room to sync.");}
  finally{nativeRestoring=false;}
}
window.nativeStopped=()=>{
  if(!native||nativeRestoring||track===-1)return;
  until=0;save("timer",0);
  if(room)leave(true);
  else{
    nativeTime=playbackPosition();nativeRunning=wantPlay=false;

    player();renderTracks();
  }
};
function nativeSend(manual=false){
  if(!native||track===-1)return;
  const localAudio={};
  for(const id of [track,order[(order.indexOf(track)+1)%order.length]]){
    if(isExtra(id)&&extraOn())localAudio[id]=streamOptions(id);
  }
  const ack=window.prompt("duet",JSON.stringify({id:track,manual,cover:details(track).image,localAudio,tone,fade,streamQuality,play:wantPlay,position:queuedPosition,queue:queuePayload(true),
    hostOnly:!canEdit(),room:room?.code||"",revision:room?.revision||0,key:identity,chatKey:room?vault.fragment(room.code).slice(3):"",bass,until,volume:audio.volume,repeat,extra:extraOn(),local:local(track)}));
  if(ack==="error")notify("Android audio could not start. Tap Play to retry.");
}
function nativeRefresh(){
  if(native){queuedPosition=room&&!writing&&room.track===track?roomPosition():playbackPosition();nativeSend();}
}
window.nativeUpdate=(id,ms,playing,ready,revision,duration)=>{
  if(/^[0-5]$/.test(id))id=Number(id);
  if(!native||nativeRestoring||track<0||writing||missingFile(track)||document.hidden||room&&revision!==room.revision)return;
  if(id!==track){
    if(room||!order.includes(id))return;
    select(id);

  }
  if(duration>0&&(isAudio(id)||local(id))&&songs.has(id))songs.get(id).duration=duration/1000;
  const changed=wantPlay!==playing;
  nativeTime=ms/1000;nativeStamp=performance.now();nativeRunning=playing&&ready;
  loading=!ready;wantPlay=playing;player();if(changed)renderTracks();
};
window.nativeResume=()=>{if(native&&room&&!writing)watch(true);};
window.newInvite=(code,secret="")=>{
  if(room&&room.code!==code)leave();
  if(room&&secret){vault.attach(code,secret);refreshRoom();notify("Chat link received");return;}
  if(!room){pendingInvite={code,secret};showDialog("join",code);}
};
window.nativeBack=()=>{
  if(sourceDialog.open){sourceDialog.close("cancel");return true;}
  if($("sheet").open&&$("pref-back")){$("pref-back").click();return true;}
  const open=document.querySelector("dialog[open]");
  if(open)open.close();
  else if($("deck").classList.contains("expanded"))expand(false);
  else if(!$("results").hidden)$("clear-search").click();
  else if(document.body.dataset.tab!=="home")$("discover").click();
  else return false;
  return true;
};
const streamReady = Promise.race([
  enableStreaming(),
  new Promise(resolve => setTimeout(() => resolve(false), 1800))
]);
let mediaReady = false, wantPlay = false, queuedPosition = 0, blobUrl = null, download = null, loadFailed = false;
const notify = message => {clearTimeout(toastTimer); $("toast").textContent = message; toastTimer = setTimeout(() => $("toast").textContent = "", 3700);};
const labelButton = (el, label, symbol) => {el.setAttribute("aria-label", label); el.title = label; el.innerHTML = icon(symbol);};
const online=isAudio;
const songs = new Map(savedArray("duet-saved-songs").filter(pair=>Array.isArray(pair)&&online(pair[0])&&typeof pair[1]?.title==="string"));
let historyIds = [], results = [], order = [], repeat = false, shuffle = false;
function lengthOf(id) {
  if(local(id))return songs.get(id)?.duration||86400;
  if (isAudio(id)) return id === track && mediaReady && Number.isFinite(audio.duration) ? audio.duration : songs.get(id)?.duration || 86400;
  return tracks[id]?.duration || 0;
}
function details(id) {
  if(local(id))return songs.get(id)||{id,title:"Device audio",artist:"Choose the same file",genre:"Device",image:art(4)};
  if(isAudio(id)){
    const t=songs.get(id)||filmIndex.get(id)||{};
    if(needsSource(id))return {...t,id,title:t.title||"Room track",artist:t.artist||"Unknown artist",source:sourceOf(id),image:art(0),link:""};
    return {...t,id,title:t.title||"Audio track",artist:t.artist||sourceOf(id),image:t.image||art(0),
      source:sourceOf(id),genre:t.genre||sourceOf(id),duration:t.duration||0};
  }
  return {...tracks[id], artist:"Duet FM Originals", image:art(id)};
}
function updateQueue(reset = false) {
  const ids = local(track)?[track]:online(track) ? [...new Set([...results,track])] : tracks.map(t => t.id);
  if (reset || !order.includes(track)) {
    order = ids;
    if (shuffle) {
      order = ids.filter(id => id !== track);
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i],order[j]] = [order[j],order[i]];
      }
      order.unshift(track);
    }
  }
  const index = order.indexOf(track);
  const upcoming = order.slice(index+1);
  studio?.queue();
  showQueue(upcoming.slice(0,30).map(details), id => control(id, 0, true));
}
function queuePayload(deviceOnly=false,ids=order) {
  return ids.slice(0,queueLimit).map(id=>{
    if(ids.length>50&&filmIndex.has(id))return {id};
    const {title,artist,duration}=details(id);
    if(local(id)&&!deviceOnly)return {id,title:"Device audio",artist:"",duration:duration||0};
    return {id,title,artist,duration:duration||0};
  });
}
function acceptQueue(rows) {
  if (!rows?.length) return;
  for(const row of rows){
    if(local(row.id)&&!songs.has(row.id))songs.set(row.id,{...row,artist:"On this device",genre:"Device",image:art(4)});
    if(online(row.id)&&!songs.has(row.id))songs.set(row.id,filmIndex.get(row.id)||{...row,genre:sourceOf(row.id),image:art(0),needsLookup:true});
  }
  const ids=[...new Set(rows.map(row=>row.id))];
  if(ids.length===order.length && ids.every((id,i)=>id===order[i]))return;
  results=ids;order=ids;
  updateQueue();
}
function rememberSong(song){
  if(online(song.id))songs.set(song.id,song);
}
function playList(id,rows,pos=0,full=true){
  skippedFilms=0;
  if(!canEdit())return notify("The host controls playback.");
  if(local(id)&&missingFile(id)&&!room)return notify("Choose this file in Library first.");
  rows.forEach(rememberSong);
  rows=queueOnce(rows,id);
  const ids=[...new Set(rows.map(t=>t.id).filter(key=>local(key)===local(id)))];
  results=ids.length?ids:[id];
  const limit=ids.filter(key=>!filmIndex.has(key)).length<=50?queueLimit:50;
  order=results.slice(0,limit);
  if(!order.includes(id))order=[id,...order.slice(0,limit-1)];
  shuffle=false;$("shuffle").setAttribute("aria-pressed","false");
  control(id,pos,true,"playlist");
  updateQueue();
  if(full)expand();
}
setupSearch((id,rows,releases)=>{
  rows.forEach(rememberSong);
  playList(id,releases?rows:local(id)?rows.filter(t=>local(t.id)):studio.mix(id,rows));
},song=>studio.actions(song),value=>studio.searched(value),
  ()=>[...tracks.map(t=>({...details(t.id),source:"Duet FM"})),
    ...[...songs.values()].filter(t=>t.onDevice).map(t=>({...t,source:"On this device"}))]);
let queueEdit=null;
async function editQueue(ids){
  if(!canEdit())return notify("The host controls the queue.");
  if(writing)return notify("Syncing playback. Try again in a moment.");
  if(ids.length>queueLimit||ids.filter(id=>!filmIndex.has(id)).length>50)return notify("Queue full. Start a new playlist.");
  if(!ids.includes(track)||ids.some(id=>local(id)!==local(track)))return notify("Keep device tracks in a separate queue.");
  ids=queueOnce(ids.map(details),track).map(t=>t.id);
  const previous=order;
  order=ids;
  if(room){
    const body={action:"queue",code:room.code,revision:room.revision,queue:queuePayload()};
    order=previous;
    const token=session;
    if(queueEdit?.token===token)return notify("A queue edit is already syncing.");
    queueEdit={token,body};
    try{
      // A v1 server invalidates outstanding ready messages on every queue edit.
      // Let the active countdown finish, following any shortened deadline.
      if(room.roomProtocol!==2&&clock.wait(room,performance.now())>0){
        notify("Queue will update when playback starts.");
        const cap=performance.now()+10000;
        while(true){
          if(token!==session||!room||room.code!==body.code||room.revision!==body.revision||
              writing||!canEdit()||performance.now()>cap)return false;
          const wait=clock.wait(room,performance.now());
          if(wait<=0)break;
          await new Promise(resolve=>setTimeout(resolve,Math.min(100,Math.ceil(wait))));
        }
      }
      const reply=await request("POST",body);
      if(!room||room.code!==body.code)return;
      if(!writing)sync(reply);
      if(reply.conflict)return notify("Queue changed. Check it and try again.");
    }catch{return notify("Couldn't update the shared queue.");}
    finally{if(queueEdit?.body===body)queueEdit=null;}
  }else{results=order.slice();updateQueue();nativeRefresh();}
  return true;
}
function toggleFavorite(id) {
  if(local(id))return notify("Device tracks are temporary.");
  if (liked.has(id)) liked.delete(id);
  else {
    liked.add(id);
  }
  save("duet-likes",[...liked]);
  save("duet-saved-songs",[...songs].filter(([key]) => liked.has(key)));
  renderTracks();
  player();studio?.refresh();
}
$("save-song").onclick = () => toggleFavorite(track);
$("shuffle").onclick = async () => {
  if (!shuffle && order.length < 2) return notify("Search for more songs to shuffle.");
  if(!canEdit())return notify("The host controls the queue.");
  if(!shuffle)baseOrder=order.slice();
  const nextShuffle=!shuffle;
  const shuffled=order.filter(id=>id!==track);
  for(let i=shuffled.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]];}
  $("shuffle").disabled=true;
  try{
    const updated=await editQueue(nextShuffle?[track,...shuffled]:[...new Set([...baseOrder.filter(id=>order.includes(id)),...order])]);
    if(updated){
      shuffle=nextShuffle;
      $("shuffle").setAttribute("aria-pressed",String(shuffle));
    }
  }finally{$("shuffle").disabled=false;}
};
$("repeat").onclick = () => {
  if (room) return notify("Repeat one is available when listening solo.");
  repeat = !repeat;nativeRefresh();
  $("repeat").setAttribute("aria-pressed", String(repeat));
};
function renderTracks(){
  const visible = tracks.map(t => details(t.id));
  $("collection-name").textContent = "After Hours";
  $("count").textContent = visible.length + (visible.length === 1 ? " track" : " tracks");
  const list = $("tracks");
  list.replaceChildren();
  if (!visible.length) list.innerHTML = '<p class="empty">Tap the heart beside a track to save it here.</p>';
  visible.forEach((t,index) => {
    const selected = t.id === track, favorite = liked.has(t.id);
    const row = document.createElement("div");
    row.className = selected ? "track selected" : "track";
    row.dataset.id = t.id;
    row.innerHTML = '<button class="num" data-action="song"></button><button class="song" data-action="song"><img loading="lazy" alt=""><span><b></b><small></small></span></button><span class="genre"></span><span class="duration"></span><button class="icon heart" data-action="like">'+icon("heart")+'</button>';
    const num = row.querySelector(".num"), heart = row.querySelector(".heart");
    num.setAttribute("aria-label","Play or pause "+t.title);
    num.innerHTML = selected && wantPlay ? icon("wave") : String(index+1).padStart(2,"0");
    row.querySelector("img").src = t.image;
    row.querySelector("b").textContent = t.title;
    row.querySelector("small").textContent = t.artist;
    row.querySelector(".genre").textContent = isExtra(t.id) ? "" : t.genre;
    row.querySelector(".duration").textContent = t.duration?fmt(t.duration):"–";
    heart.setAttribute("aria-pressed", String(favorite));
    heart.setAttribute("aria-label", (favorite ? "Unlike " : "Like ") + t.title);
    list.append(row);
  });
}
function player(){
  const enableSound=needsTap;
  const showPlay = enableSound || !wantPlay;
  const label = enableSound ? "Enable sound" : showPlay ? "Play" : "Pause";
  if ($("play").getAttribute("aria-label") !== label) labelButton($("play"), label, showPlay ? "play" : "pause");
  $("play").setAttribute("aria-busy", String(loading && wantPlay));
  if(track < 0)return;
  const unmatched=missingFile(track);
  if(unmatched){
    const needs=needsSource(track);
    $("file-needed").textContent=needs?"Enable extended catalogue to hear this track":"Choose a matching file to hear this room";
    $("match-file").querySelector("p").textContent=needs?"This track uses an optional, unofficial source. Enable it to join in sync.":"Choose your copy of the same audio file to join in sync. The music stays on your device.";
    $("pick-match").textContent=needs?"Review source":"Choose file";
  }
  $("match-file").hidden=!unmatched;$("file-needed").hidden=!unmatched;
  $("save-song").hidden=local(track);
  showTrack({...details(track), liked:liked.has(track)});
  document.body.classList.toggle("is-playing",!showPlay);
  const badge=document.querySelector(".quality");
  badge.hidden = online(track)||local(track);
  badge.lastChild.nodeValue=native?"AAC":quality;
  $("seek").disabled = unmatched;
  const duration = lengthOf(track);
  $("seek").max=duration; $("total").textContent=duration===86400?"–:––":fmt(duration);
  if(!dragging){const time = playbackPosition(); $("elapsed").textContent=fmt(time); $("seek").value=time;}
  progress();
}
async function enableStreaming() {
  if (native||!("serviceWorker" in navigator) || !window.isSecureContext) return false;
  if (location.protocol === "http:") return false;
  try {
    await navigator.serviceWorker.register("/audio-range.js");
    if (!navigator.serviceWorker.controller) {
      await Promise.race([
        new Promise(resolve => navigator.serviceWorker.addEventListener("controllerchange", resolve, {once:true})),
        new Promise(resolve => setTimeout(resolve, 1200))
      ]);
    }
    return !!navigator.serviceWorker.controller;
  } catch { return false; }
}

function playbackPosition() {
  if(native)return nativeTime+(nativeRunning?(performance.now()-nativeStamp)/1000:0);
  if (mediaReady && !audio.seeking) return audio.currentTime;
  const elapsed = wantPlay && room ? (performance.now() - positionAt) / 1000 : 0;
  return Math.min(lengthOf(track), queuedPosition + elapsed);
}

let skippedFilms=0,stall,trial,soloFailed=[];
function cancelTrial(){
  trial?.abort();trial=null;
}
async function fallback(id,signal){
  const state=room,revision=state?.revision,token=session;
  const valid=()=>!signal.aborted&&session===token&&track===id&&wantPlay&&!writing&&!joining&&
    room?.revision===revision&&(!state||room?.playing&&room.track===id&&canEdit());
  if(!valid())return false;
  const song=details(id),failed=state?state.failedTracks||[]:soloFailed;
  const pool=candidates(song,songs.values(),failed);
  if(!pool.length)return false;
  cancelTrial();
  const current=trial=new AbortController();
  for(const item of pool){
    const ok=await canLoad(item,song.duration,current.signal);
    if(current.signal.aborted||!valid())return true;
    if(!ok)continue;
    const pos=state?roomPosition():queuedPosition;
    if(pos>=item.duration-1.5)break;
    const ids=order.filter(key=>key!==item.id).map(key=>key===id?item.id:key);
    if(!ids.includes(item.id))break;
    if(!state){
      soloFailed=[...failed,id];results=order=ids;
      applyPlayback(item.id,pos,true,true);return true;
    }
    try{
      const reply=await request("POST",{action:"set",code:state.code,revision,track:item.id,
        fallback:true,queue:queuePayload(false,ids),position:pos,prepare:true,playing:true});
      if(!current.signal.aborted&&valid())sync(reply);
      return !reply.conflict||reply.data.revision!==revision;
    }catch{break;}
  }
  return false;
}
function select(id,prepared) {
  if (id === track && !loadFailed) return;
  stall?.clear();stall=null;cancelTrial();
  if(room||!soloFailed.includes(track))soloFailed=[];
  resetAlignment();
  download?.abort();
  const controller = download = new AbortController();
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  if(prepared){
    if(isAudio(id))onlineAudio=prepared;
    else{
      deviceAudio.replaceWith(prepared);prepared.id="audio";deviceAudio=prepared;
      studio?.attachTone(deviceAudio);
    }
    bindAudio(prepared);
  }
  const targetAudio=isAudio(id)?onlineAudio:deviceAudio;
  targetAudio.volume=audio.volume;targetAudio.muted=audio.muted;audio=targetAudio;
  if (blobUrl) URL.revokeObjectURL(blobUrl);
  mediaReady = false;
  loading = true;
  queuedPosition = 0;
  loadFailed = false;
  blobUrl = null;
  track = id;
  if (!online(id) && !order.includes(id)) results=[];
  if (online(id)) {
    historyIds = [...historyIds.filter(key => key !== id),id].slice(-25);
    if (!results.includes(id)) results = historyIds.filter(key => isAudio(key) === isAudio(id));
  }
  updateQueue();
  if(missingFile(id)){
    loading=false;needsTap=false;player();renderTracks();return;
  }
  player();
  renderTracks();
  function metadata() {
    const t=details(id);
    if ("mediaSession" in navigator) navigator.mediaSession.metadata = new MediaMetadata({
      title:t.title, artist:t.artist, artwork:[{src:t.image}]
    });
  }
  if(!native)metadata();
  const extraTrack=isExtra(id)?resolveExtra(id,controller.signal):null;
  if (isAudio(id) && (extraTrack||!songs.get(id)?.duration || songs.get(id).needsLookup || !songs.get(id)?.image)) {
    (extraTrack?extraTrack.then(v=>v.song):lookup(id,controller.signal)).then(song => {
      if (song && !controller.signal.aborted) {
        songs.set(id,song);
        if(!native)metadata();
        player();
        if (liked.has(id)) {
          save("duet-saved-songs",[...songs].filter(([key]) => liked.has(key)));
          renderTracks();
        }
      }
    }).catch(()=>{});
  }

  if(native){loading=false;return;}
  const tried=new Set();
  let recovering=false;
  const output=audio;
  const watchdog=stall=stallTimer(()=>{
    if(controller.signal.aborted||!wantPlay||needsTap||loadFailed||recovering)return;
    if(writing||preparing||clock.wait(room,performance.now())>0){watchdog.arm();return;}
    if(!mediaReady||output.readyState<3)recover();
  });
  output.onwaiting=output.onstalled=()=>{
    if(wantPlay&&isAudio(id)&&!controller.signal.aborted&&output.readyState<3)watchdog.arm();
  };
  let refreshed=false;
  function useCandidate(url){
    if(!url||controller.signal.aborted||!extraOn())return;
    if(wantPlay)watchdog.arm();
    tried.add(url);audio.src=url;
  }
  async function recover(){
    if(controller.signal.aborted||recovering)return;
    recovering=true;
    watchdog.clear();
    try{await retrySource();}finally{recovering=false;}
  }
  async function retrySource(){
    queuedPosition=room?roomPosition():playbackPosition();
    positionAt=performance.now();mediaReady=false;loading=true;
    if(isExtra(id)&&extraOn()){
      const next=streamOptions(id).find(url=>!tried.has(url));
      if(next)return useCandidate(next);
      if(!refreshed){
        refreshed=true;forgetStream(id);
        try{const {url}=await resolveExtra(id,controller.signal);return useCandidate(url);}catch{}
      }
    }else if(isAudio(id)&&!refreshed){
      refreshed=true;if(wantPlay)watchdog.arm();audio.src=stream(id);return;
    }
    // A fast media error can beat the room's acknowledgement of the selection.
    for(let i=0;i<100&&writing&&!controller.signal.aborted;i++)
      await new Promise(done=>setTimeout(done,100));
    if(controller.signal.aborted||!wantPlay||await fallback(id,controller.signal))return;
    fail();
  }
  function fail() {
    if (controller.signal.aborted) return;
    watchdog.clear();
    loading = false;
    loadFailed = true;
    if(filmIndex.has(id)&&extraOn()&&wantPlay&&order.length>1&&skippedFilms<Math.min(order.length-1,3)&&!repeat&&!room){
      skippedFilms++;
      notify("Track unavailable. Skipping to the next song.");
      ended();return;
    }
    wantPlay = false;
    notify(isExtra(id)?"Track unavailable. Retry or select another song.":"Track download failed. Tap Play to retry.");
    player();
  }
  async function useWholeFile() {
    audio.onerror = fail;
    try {
      const response = await fetch(tracks[id].file, {signal:controller.signal});
      if (!response.ok) throw Error();
      const data = await response.blob();
      if (controller.signal.aborted) return;
      blobUrl = URL.createObjectURL(data.slice(0, data.size, "audio/flac"));
      audio.src = blobUrl;
    } catch { fail(); }
  }
  audio.onloadedmetadata = () => {
    if (controller.signal.aborted) return;
    if(local(id)&&Number.isFinite(audio.duration))songs.get(id).duration=audio.duration;
    const position = preparing?queuedPosition:room?.track===id&&!writing&&room.playing?roomPosition():playbackPosition();
    mediaReady = true;
    audio.currentTime = position;
    if (wantPlay && !needsTap) playAudio();
    player();
  };
  audio.oncanplay = () => { watchdog.clear();loading = false;if(wantPlay&&!needsTap&&room)playAudio(); player(); };
  audio.onplaying=()=>{
    watchdog.clear();
    if(!controller.signal.aborted)skippedFilms=0;
    if(controller.signal.aborted||!room)return;
    startedAt={time:performance.now(),position:audio.currentTime};
    settlingUntil=performance.now()+850;
    scheduleAlignment(65);
  };
  if(prepared){
    mediaReady=true;loading=false;
    audio.onerror=isAudio(id)?recover:fail;
    if(isExtra(id))tried.add(audio.src);
    return;
  }
  if (isAudio(id)) {
    audio.onerror = recover;
    audio.preload = "auto";
    if(extraTrack){
      extraTrack.then(({url})=>useCandidate(url)).catch(recover);
    }else audio.src = stream(id);
    return;
  }
  if(local(id)||quality==="Saver"){
    audio.onerror=fail;audio.src=local(id)?details(id).file:"/audio/"+id+".m4a";return;
  }
  streamReady.then(enabled => {
    if (controller.signal.aborted) return;
    if (enabled || location.protocol === "http:") {
      audio.onerror = () => {
        if (controller.signal.aborted) return;
        mediaReady = false;
        useWholeFile();
      };
      audio.preload = wantPlay || room || dialog.open ? "auto" : "metadata";
      audio.src = enabled ? "/listen/" + id + ".flac" : tracks[id].file;
    } else useWholeFile();
  });
}

function resetAlignment(){
  clearTimeout(alignTimer);
  startedAt=null;
  preroll=0;
  lastCorrection=-Infinity;
  if(audio.playbackRate!==1)audio.playbackRate=1;
}
function scheduleAlignment(delay){
  clearTimeout(alignTimer);
  if(!native&&room&&room.playing&&wantPlay)alignTimer=setTimeout(alignAudio,delay);
}
function alignAudio(){
  const now=performance.now();
  if(!room?.playing||room.track!==track||!wantPlay||needsTap||audio.paused||missingFile(track)||now-lastSync>16000){
    resetAlignment();return;
  }
  if(writing||dragging||!mediaReady||audio.seeking||audio.readyState<3){
    scheduleAlignment(180);return;
  }
  const delay=studio?.outputDelay(audio)||0;
  const target=roomPosition()+delay,error=target-audio.currentTime;
  // Estimate how long this decoder spent priming its output after "playing".
  // Cap the compensation so a network stall can't turn into an overshoot.
  if(startedAt){
    const elapsed=(now-startedAt.time)/1000;
    // A cold decoder can also stall before the first playing event.
    // Estimate that delay once. Never add a manual seek or a long stall.
    const cold=lastCorrection===-Infinity&&error>0&&error<.125 ? error : 0;
    if(elapsed<.3)preroll=Math.min(.060,Math.max(cold,elapsed-(audio.currentTime-startedAt.position)));
    startedAt=null;
  }
  if(Math.abs(error)<.04&&now-lastCorrection>500)lastCorrection=-Infinity;
  const adjust=correction(error,now<settlingUntil,
    lastCorrection===-Infinity||Math.abs(error)>1.5&&now-lastCorrection>6000,online(track)||delay>0);
  audio.preservesPitch=true;
  if(Math.abs(audio.playbackRate-adjust.rate)>.003||adjust.rate===1&&audio.playbackRate!==1)
    audio.playbackRate=adjust.rate;
  if(adjust.seek&&target<lengthOf(track)-.15){
    lastCorrection=now;
    audio.currentTime=target+(now<settlingUntil?preroll:0);
  }
  scheduleAlignment(adjust.rate!==1||now<settlingUntil?160:450);
}
let playTimer,readyRevision="";
function playAudio() {
  clearTimeout(playTimer);
  if(preparing)return;
  const wait=clock.wait(room,performance.now());
  if(wait>0&&room.track===track&&wantPlay){
    const key=room.code+"/"+room.revision;
    if(room.needReady&&mediaReady&&audio.readyState>=3&&!audio.seeking&&readyRevision!==key){
      readyRevision=key;
      request("POST",{action:"ready",code:room.code,revision:room.revision}).catch(()=>{
        if(readyRevision===key)readyRevision="";
      });
    }
    playTimer=setTimeout(playAudio,Math.min(wait,room.needReady&&readyRevision!==key?140:wait));
    return;
  }
  if (!mediaReady || !audio.paused || !wantPlay) return;
  audio.preload = "auto";
  const current = download;
  audio.play().then(() => {
    if (current !== download) return;
    needsTap = false;
    player();
  }).catch(error => {
    if (current !== download || !wantPlay || error.name === "AbortError"||audio.error||loadFailed) return;
    needsTap = true;
    notify("Tap Play to hear the music on this device.");
    player();
  });
}

let presenceRequest=null;
async function request(method, data, signal, client=identity) {
  const query = method === "GET" ? "?" + new URLSearchParams(data) : "";
  const start = performance.now();
  const options = {method, headers:{"X-Duet-Key":client}, cache:"no-store", signal:signal || AbortSignal.timeout(9000)};
  if (method === "POST") {
    options.headers["Content-Type"]="application/json";
    if(data.op==="hello")data.syncMode=1;
    options.body = JSON.stringify(data);
    if(data.op==="leave"||data.op==="controls"||data.action==="ready")options.keepalive=true;
  }
  const response = await fetch("/api/rooms" + query, options);
  const received = performance.now();
  const result = await response.json();
  if (!response.ok && (response.status !== 409 || !result.code)) {
    throw Object.assign(new Error(result.error || "Room connection failed."), {status:response.status});
  }
  clock.note(result,start,received);
  await vault.open(result);
  return {data:result, received, conflict:response.status === 409};
}

function applyPlayback(id, position, playing, exact, manual=false) {
  const prepared=!native&&!room&&!joining&&playing&&id!==track&&position===0?blend.take(id):null;
  if(!prepared)blend.cancel();
  select(id,prepared);
  if(prepared)position=prepared.currentTime;
  queuedPosition = Math.min(lengthOf(id), Math.max(0, position));
  positionAt = performance.now();
  wantPlay = playing;
  if(!playing){stall?.clear();cancelTrial();}
  else if(!native&&isAudio(id)&&(!mediaReady||audio.readyState<3))stall?.arm();
  if(native){
    nativeTime=queuedPosition;nativeStamp=performance.now();nativeRunning=playing;
    nativeSend(manual);

    player();
    return;
  }
  clearTimeout(playTimer);
  if (!playing||preparing||clock.wait(room,performance.now())>0) {
    resetAlignment();
    audio.pause();
    needsTap = false;
  }
  if (mediaReady && (exact || (!audio.seeking && audio.readyState >= 3 && Math.abs(audio.currentTime - queuedPosition) > .35))) {
    const continuous=room&&playing&&!audio.paused&&!manual;
    const tolerance=continuous ? .45 : (room ? .018 : .045);
    if (Math.abs(audio.currentTime - queuedPosition) > tolerance&&!(continuous&&room?.isHost&&room.revision===1)) audio.currentTime = queuedPosition;
  }
  if (playing && !needsTap && !missingFile(id)) playAudio();
  player();
}

function sync(answer) {
  const state = answer.data;
  if(state.closed){leave(false,true);notify("Room ended");return;}
  if (room && (state.code !== room.code || state.revision < room.revision ||
      (state.revision === room.revision && state.serverTime < room.serverTime))) return;
  const scheduleChanged=preparing||state.startAt!==room?.startAt||state.needReady!==room?.needReady;
  const changed = state.revision !== room?.revision || state.track !== track;
  const first=!room;
  const oldVersion=room?.version,policyChanged=room?.controls!==state.controls;
  if(!first&&state.revision===room.revision&&state.version<room.version)return;
  preparing=false;blend.cancel();room = state;
  lastSync = performance.now();
  if(state.queue?.length) {
    if(state.track!==track){
      results=order=[...new Set(state.queue.map(r=>r.id))];}
    acceptQueue(state.queue);
  }
  const target=roomPosition(),gap=Math.abs(playbackPosition()-target);
  if(first||changed||scheduleChanged||policyChanged||!loadFailed&&(wantPlay!==state.playing||(!state.playing&&gap>.02)||(native&&gap>.055)))
    applyPlayback(state.track,target,state.playing,first||changed||!state.playing);
  if(!native&&state.playing){
    if(first||changed)settlingUntil=performance.now()+850;
    scheduleAlignment(75);
  }
  if(first||changed||oldVersion!==room.version)studio?.roomChanged(first);
  renderRoom();
}
function renderRoom(){
  $("room-status").classList.toggle("live",!!room);
  $("room-status").textContent=room?(performance.now()-lastSync>8000?"Reconnecting":"Live"):"Solo";
  roomLabel(room,$("room-status").textContent);
  if (room && repeat) {
    repeat = false;
    $("repeat").setAttribute("aria-pressed", "false");
  }
  $("room-title").textContent=room?"Room "+room.code:"Listen together";
  $("room-detail").textContent=room?(room.members?.length||1)+" listening · "+(room.controls?"Host controls":"Everyone controls")+(room.locked?" · Locked":""):"Share a link and control the music together.";
  $("room-card").classList.toggle("connected",!!room);
  $("room-primary").innerHTML=room?icon("link")+"Invite friend":icon("plus")+"Create room";
  $("room-secondary").textContent=room?"Leave room":"Join room";
  $("top-room").querySelector("span").textContent=room?"Invite friend":"Join a room";
}
function stopWatch() {
  clearTimeout(watchTimer);
  watchController?.abort();
  watchController = null;
}

// Hold one read open for the next change, rechecking immediately on reconnect.
async function watch(immediate = false) {
  stopWatch();
  if (!room || writing || (native&&document.hidden)) return;
  const controller = watchController = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), 9500);
  let delay = 0;
  try {
    const query = {code:room.code};
    if (!immediate) {query.since = room.revision;query.version=room.version||0;}
    const answer = await request("GET", query, controller.signal);
    if (controller !== watchController) return;
    sync(answer);
    // A legacy server without long polling still needs a bound on read frequency.
    if (!immediate && answer.data.heldMs === undefined) delay = 400;
  } catch (error) {
    if (controller !== watchController) return;
    if (error.status === 404||error.status===403) {
      leave(false,true);
      notify(error.message);
      return;
    }
    renderRoom();
    delay = 750;
  } finally {
    clearTimeout(timer);
    if (controller === watchController) {
      watchTimer = setTimeout(() => watch(delay > 0), delay);
    }
  }
}

function control(id, position, playing, kind = "track") {
  if(id!==track||kind==="playlist")soloFailed=[];
  if(!canEdit()){

    player();
    return notify("The host controls playback. You can vote to skip.");
  }
  if (!online(id) && !tracks[id]&&!local(id)) return;
  if(!order.includes(id)&&typeof id==="number"){order=tracks.map(t=>t.id);kind="playlist";}
  needsTap = false;
  position = Math.max(0, Math.min(position, lengthOf(id)));
  if(!room&&playing)warmClock();
  preparing=!!(room?.together&&playing&&kind!=="seek"&&(!room.playing||room.track!==id||kind==="track"||kind==="playlist"));
  applyPlayback(id, position, playing, true,true);
  if (!room && !joining) return;
  // Each tap is a full desired state. Let the newest one reach the server
  // immediately, even when a previous response is stuck in transit.
  // A rapid pause/seek belongs to the selection that is still being sent.
  const pendingSelection=latestAction?.track===id&&["playlist","track"].includes(latestAction.kind);
  if(pendingSelection&&["toggle","seek"].includes(kind))kind=latestAction.kind;
  if(kind==="track"&&latestAction?.kind==="playlist")kind="playlist";
  const replace=kind==="playlist"||(!room?.queue?.length&&kind==="track");
  latestAction={track:id,position,playing,kind,prepare:preparing,queue:replace?queuePayload():undefined,time:performance.now()};
  if (room) sendControls();
}

async function sendControls() {
  const action = latestAction;
  const token = session;
  const isCurrent = () => session === token && latestAction === action;
  stopWatch();
  writing = true;
  let reconcile = false;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const elapsed = action.playing&&!action.prepare ? (performance.now() - action.time) / 1000 : 0;
      const body = {
        action:"set", code:room.code, revision:room.revision, track:action.track, queue:action.queue,
        playing:action.playing,prepare:action.prepare,sampleAt:action.prepare?undefined:clock.time(performance.now()), position:Math.min(lengthOf(action.track), action.position + elapsed)
      };
      let reply;
      try {
        reply = await request("POST", body);
      } catch (error) {
        if (!isCurrent()) return;
        if (!error.status && attempt === 0) continue;
        throw error;
      }
      if (!isCurrent()) return;
      if (!reply.conflict || attempt === 2) {
        sync(reply);
        return;
      }
      // Another command won this revision. Rebase just the requested
      // operation so a pause doesn't undo the other listener's track change.
      if(reply.data.controls&&!reply.data.isHost){
        sync(reply);notify("The host now controls playback.");return;
      }
      if(action.kind==="track"&&reply.data.queue?.length&&!reply.data.queue.some(t=>t.id===action.track)){
        sync(reply);notify("That song was removed from the queue.");return;
      }
      room = reply.data;
      if (action.kind === "toggle") {
        if (room.playing === action.playing) {
          sync(reply);
          return;
        }
        action.track = room.track;
        action.position = room.position;
        action.time = performance.now();
      } else if (action.kind === "seek") {
        if (room.track !== action.track) {
          sync(reply);
          return;
        }
        action.playing = room.playing;
      }
    }
  } catch (error) {
    reconcile = true;
    notify(error.status===403?error.message:"Connection interrupted. Syncing the room again…");
  } finally {
    if (isCurrent()) {
      latestAction = null;
      writing = false;
      watch(reconcile);
    }
  }
}

function toggle() {
  if(missingFile(track))return askForFile();
  if(loadFailed&&room?.playing){
    applyPlayback(track,roomPosition(),true,true);return;
  }
  if (needsTap && wantPlay) {
    needsTap = false;
    playAudio();
    if (room && !writing) watch(true);
    return;
  }
  control(track, playbackPosition(), !wantPlay, "toggle");
}
function step(delta) {
  if (!order.length) return;
  if (order.length === 1) {
    if (delta === -1) control(track, 0, true);
    else $("find").click();
    return;
  }
  control(order[(order.indexOf(track) + delta + order.length) % order.length],0,true);
}
function showDialog(mode,code=""){
  const share=mode==="share"; $("form-error").textContent="";
  $("dialog-title").textContent=share?"Invite a friend":"Join a room";
  $("dialog-copy").textContent=share?(vault.fragment(room.code)?"Share this link privately for music and encrypted chat. Code "+room.code+" gives music access only.":"Music only · "+room.code+". Ask the host for the private chat link."):"Paste the private invite link for chat, or enter six characters for music only.";
  $("join-form").hidden=share; $("share-box").hidden=!share;
  if(share){
    const url=new URL("/",shareOrigin);
    url.searchParams.set("room",room.code);
    if(String(track).startsWith("local:64756574666d2d6c61622d6e6577706970652d7631"))url.searchParams.set("app","1");
    $("link").value=url.href+vault.fragment(room.code);
    studio?.invite($("link").value);
  }
  else $("code").value=code;
  $("open-android").hidden=share || !/^[A-HJ-NP-Z2-9]{6}$/.test(code);
  if (!$("open-android").hidden) $("open-android").href="duetlab://room/"+code+(pendingInvite.code===code&&pendingInvite.secret?"#k="+pendingInvite.secret:"");
  if(!dialog.open)dialog.showModal();
  (share?$("copy"):$("close")).focus({preventScroll:true});
}
function address(){
  const url=new URL(location.href);
  url.searchParams.delete("room");url.searchParams.delete("app");url.hash="";
  history.replaceState(null,"",url);
}
function leave(stopped=false,ended=false) {
  stall?.clear();cancelTrial();
  clearTimeout(playTimer);readyRevision="";
  preparing=false;
  resetAlignment();
  queuedPosition=playbackPosition();nativeTime=queuedPosition;nativeRunning=false;
  if(!ended)studio?.depart();
  vault.clear();pendingInvite={};identity=randomKey();
  $("code").value=$("link").value="";$("qr").replaceChildren();
  $("whatsapp").removeAttribute("href");$("open-android").removeAttribute("href");
  if(dialog.open)dialog.close();
  clearTimeout(toastTimer);$("toast").textContent="";
  stopWatch();
  session++;
  room = null;
  writing = false;
  latestAction = null;
  invitePreview = null;
  needsTap = false;
  wantPlay = false;
  audio.pause();

  if(!stopped)nativeSend();
  studio?.roomChanged(false);
  address(null);
  renderRoom();
  player();
}

function preview(code) {
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) return null;
  if (invitePreview?.code === code && performance.now() - invitePreview.started < 1800) return invitePreview.promise;
  const promise = request("GET", {code}).catch(error => ({error}));
  invitePreview = {code, promise, started:performance.now()};
  return promise;
}

async function enter(creating, code) {
  if (joining || room) return;
  if(creating&&missingFile(track))return askForFile();
  joining = true;
  const token = ++session;
  const button = creating ? $("room-primary") : $("join-form").querySelector("button");
  button.disabled = true;
  button.textContent = creating ? "Creating…" : "Joining…";
  $("form-error").textContent = "";
  try {
    const invite = creating ? null : preview(code);
    await catalogReady;
    if(creating){await warmClock();if(token!==session)return;}
    const answer = creating
      ? await request("POST", {action:"create",track,queue:queuePayload(),position:playbackPosition(),playing:wantPlay,sampleAt:clock.time(performance.now())})
      : await invite;
    if (token !== session) return;
    if (!answer || answer.error) throw answer?.error || new Error("Invalid room code.");
    if(creating)vault.create(answer.data.code);
    else vault.attach(code,pendingInvite.code===code?pendingInvite.secret:"");
    pendingInvite={};$("code").value="";
    needsTap = false;
    if (latestAction) {
      room = answer.data;
      lastSync = performance.now();
      studio?.roomChanged(true);
      sendControls();
    } else {
      sync(answer);
      // Warm up the room clock with a short read before starting the long poll.
      watch(true);
    }
    address(room.code);
    if (creating) showDialog("share");
    else { dialog.close(); if(missingFile(track))expand(); notify("Joined room " + room.code); }
  } catch (error) {
    if (token !== session) return;
    latestAction = null;
    invitePreview = null;
    const message = error?.status===403?error.message:error?.status === 404 || error?.status === 400
      ? "Room not found. Check the code and try again."
      : "The private room server is unavailable. Try again later.";
    if (creating) notify(message);
    else $("form-error").textContent = message;
  } finally {
    if (token === session) {
      joining = false;
      button.disabled = false;
      if (!creating) button.textContent = "Join room";
      renderRoom();
    }
  }
}
$("code").oninput = () => {
  $("form-error").textContent="";
  $("open-android").hidden=true;
  const info=inviteParts($("code").value);
  pendingInvite=info;
  if(info.code){$("code").value=info.code;preview(info.code);}
};
dialog.addEventListener("close", () => {
  if (room) return;
  pendingInvite={};$("code").value="";$("open-android").removeAttribute("href");
  if (joining) {
    session++;
    joining = false;
    latestAction = null;
    const button = $("join-form").querySelector("button");
    button.disabled = false;
    button.textContent = "Join room";
  }
  if (tracks.length && track < 0) select(0);
});
$("room-primary").onclick=()=>room?showDialog("share"):enter(true);
$("room-secondary").onclick=()=>room?leave():showDialog("join");
$("top-room").onclick=()=>room?showDialog("share"):showDialog("join");
$("close").onclick=()=>dialog.close(); dialog.onclick=e=>{if(e.target===dialog && !e.target.closest("button")){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}};
$("join-form").onsubmit=e=>{
  e.preventDefault();
  const info=inviteParts($("code").value),code=info.code;
  if(info.secret)pendingInvite=info;
  if(!/^[A-HJ-NP-Z2-9]{6}$/.test(code)){
    $("form-error").textContent="Use six characters. Room codes never contain I, O, 0 or 1.";
    return;
  }
  $("code").blur();
  enter(false,code);
};
$("copy").onclick=async()=>{
  const field=$("link"); try{await navigator.clipboard.writeText(field.value);notify("Invite link copied");dialog.close();}
  catch{field.focus();field.select();if(document.execCommand("copy")){notify("Invite link copied");dialog.close();}else $("form-error").textContent="Select and copy the invite link above.";}
};
$("tracks").onclick=e=>{
  const button=e.target.closest("button[data-action]");if(!button)return;
  const key=button.closest(".track").dataset.id;
  const id=online(key) ? key : Number(key);
  if(button.dataset.action==="like"){
    toggleFavorite(id);
    $("tracks").querySelector('[data-id="'+id+'"] .heart')?.focus();
  } else if(id===track) toggle();
  else if(online(id)) {
    results = [...liked].filter(key => online(key) && isAudio(key) === isAudio(id));
    control(id,0,true);
    updateQueue(true);
    expand();
  } else control(id,0,true);
};
$("mix").onclick=()=>playList(0,tracks,0,false);$("prev").onclick=()=>step(-1);$("next").onclick=()=>step(1);$("play").onclick=toggle;
$("seek").oninput=()=>{dragging=true;progress();$("elapsed").textContent=fmt(Number($("seek").value));};
$("seek").onchange=()=>{dragging=false;control(track,Number($("seek").value),wantPlay, "seek");};
$("seek").onblur=()=>{dragging=false;};
function volume(value){blend.cancel();audio.volume=value; audio.muted=value===0; $("vol").value=value; labelButton($("mute"),value?"Mute":"Unmute",value?"volume":"muted"); save("duet-volume",value);nativeRefresh();}
volume(Math.max(0,Math.min(1,Number.isFinite(read("duet-volume",.8))?read("duet-volume",.8):.8)));$("vol").oninput=()=>volume(Number($("vol").value));
let beforeMute=.8;$("mute").onclick=()=>{if(audio.volume){beforeMute=audio.volume;volume(0);}else volume(beforeMute);};
function bindAudio(a){
  a.ontimeupdate=()=>{if(a===audio)player();};
  a.onplay=a.onpause=()=>{if(a===audio){player();renderTracks();}};
  a.onended=()=>{if(a===audio)ended();};
}
for(const a of [deviceAudio,onlineAudio])bindAudio(a);
function ended() {
  if (room) {
    if ((online(track)||local(track))&&canEdit())request("POST",{action:"advance",code:room.code,track,revision:room.revision})
      .then(reply=>{if(room&&!writing)sync(reply);}).catch(refreshRoom);
    else watch(true);
  } else if (repeat) control(track, 0, true);
  else if (order.length === 1||order.at(-1)===track) control(track, 0, false, "toggle");
  else step(1);
}

if (!native && "mediaSession" in navigator) {
  const handlers = {
    play:()=>{if (!wantPlay || needsTap) toggle();},
    pause:()=>{if (wantPlay) toggle();},
    nexttrack:()=>step(1), previoustrack:()=>step(-1),
    seekto:e=>control(track,e.seekTime,wantPlay,"seek")
  };
  for (const [name,fn] of Object.entries(handlers)) {
    try { navigator.mediaSession.setActionHandler(name,e=>{fn(e);}); } catch {}
  }
}
function refreshRoom() {
  if (room && !writing) watch(true);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshRoom(); else if(native)stopWatch(); });
window.addEventListener("online",()=>{clock.reset();calibrated=-Infinity;refreshRoom();});
// A background tab can keep playing. A page that is going away leaves explicitly.
window.addEventListener("pagehide",()=>{
  if(!native&&room)leave();
  if(!native)pendingInvite={};
});
window.addEventListener("pageshow", event => { if (event.persisted) refreshRoom(); });

let pendingInvite=inviteParts(location.href);
const invite=pendingInvite.code;
const appInvite=new URL(location.href).searchParams.get("app")==="1";
if(invite||location.hash)address();
const warmup = invite && preview(invite);
if (invite) {
  showDialog("join",invite);
  if(appInvite){
    $("dialog-copy").textContent="This song plays in the Duet FM Android app. Open it below to listen together, or join here for room controls.";
    $("open-android").classList.add("primary","lilac");
  }
}
catalogReady = fetch("/tracks.json").then(response => {
  if (!response.ok) throw Error("Library unavailable");
  return response.json();
}).then(async catalog => {
  tracks = catalog;
  studio=setupStudio({
    canChat:()=>vault.ready(room),
    changeSource,read,save,randomKey,notify,details,tracks,songs,liked,rememberSong,playList,editQueue,toggleFavorite,expand,leave,
    state:()=>({track,room,order,wantPlay,position:playbackPosition(),quality,bass,until,native,tone,fade,streamQuality}),
    fileLoaded:id=>{
      if(track!==id)return;
      loadFailed=true;
      const pos=room?roomPosition():playbackPosition();
      applyPlayback(id,pos,room?.playing??wantPlay,true);
      if(room)refreshRoom();
    },
    setSound:(key,value)=>{
      save(key,value);
      blend.cancel();
      if(key==="tone")tone=value;
      if(key==="fade")fade=value;
      if(key==="streamQuality"){streamQuality=value;chooseQuality(value);}
      if(key==="quality"){
        quality=value;
        if(typeof track==="number"){loadFailed=true;applyPlayback(track,playbackPosition(),wantPlay,true);}
      }
      if(key==="timer")until=value;
      if(key==="bass")bass=value;
      nativeRefresh();
    },
    stop:()=>{if(room)leave();else control(track,playbackPosition(),false,"toggle");},
    history:async before=>{
      if(!room)return;
      const token=session;
      const reply=await request("GET",{code:room.code,before});
      return token===session?reply.data:null;
    },
    endRoom:async()=>{
      if(!room?.canEnd)return false;
      const token=session;
      try{
        const {data}=await request("POST",{action:"social",op:"end",code:room.code});
        if(!data.closed)return false;
      }catch(e){if(e.status!==404)return false;}
      if(token===session){leave(false,true);notify("Room ended · Chat deleted");}
      return true;
    },
    social:async payload=>{
      if(!room)return;
      const departing=room,{code,revision}=room,token=session,client=identity;
      const isCurrent=()=>session===token&&room?.code===code;
      // A pending hello must finish before a chat or departure can reach the server.
      // A late leave must still use the identity of the room that was left.
      const pending=presenceRequest?.token===token?presenceRequest.task:null;
      if(pending){
        if(payload.op==="hello")return pending;
        if(payload.op==="chat"||payload.op==="leave")await pending.catch(()=>{});
      }
      if(payload.op==="leave"){
        // v2 handles both operations inside the same membership transaction.
        // For v1, release host controls before leaving and withdraw our wait.
        const legacy=departing.roomProtocol!==2;
        const send=body=>request("POST",{code,revision,...body},undefined,client);
        if(legacy){
          const tasks=[];
          if(departing.isHost&&departing.controls)
            tasks.push(send({action:"social",op:"controls",value:false}));
          if(departing.needReady)tasks.push(send({action:"ready"}));
          if(tasks.length)await Promise.allSettled(tasks);
        }
        const {data}=await send({action:"social",op:"leave"});
        // A new song may have been requested as the participant was leaving.
        if(legacy&&data.needReady)await send({action:"ready",revision:data.revision});
        return;
      }
      if(!isCurrent())return;
      if(payload.op==="chat"){
        if(!pending&&!room.members.some(m=>m.id===room.me)){
          const hello=await request("POST",{action:"social",op:"hello",code,revision});
          if(!isCurrent())return;
          if(!writing)sync(hello);
        }
        if(!isCurrent())return;
        const value=await vault.seal(room,payload.value);
        if(!isCurrent())return;
        payload={op:"chat",value};
      }
      const task=request("POST",{action:"social",...payload,code,revision});
      if(payload.op==="hello")presenceRequest={token,task};
      try{
        const reply=await task;
        if(isCurrent()&&!writing)sync(reply);
      }finally{
        if(presenceRequest?.task===task)presenceRequest=null;
      }
    }
  });
  renderTracks();
  await restoreNative();
  if ((!warmup || !dialog.open) && track === -1) select(0);
  else if(warmup)warmup.then(answer => {
    if (!room && !joining && dialog.open && answer.data && typeof answer.data.track==="number" && track < 0) {
      select(answer.data.track);
      queuedPosition = answer.data.position;
    }
  });
});
catalogReady.catch(() => notify("The music library could not load. Refresh to try again."));
if (["localhost","127.0.0.1","[::1]"].includes(location.hostname)) {
  fetch("/api/invite-origin").then(r => r.json()).then(v => {
    if (v.origin) {
      shareOrigin = v.origin;
      if(room&&dialog.open&&!$("share-box").hidden)showDialog("share");
    }
  }).catch(() => {});
}

