import {refrainMatch,songMatch,releaseFor,releaseMatch,titleKey,priority,editionOf,category} from "./matching.js";
// Optional client-only catalogue. Neither credentials nor room data go to the provider.
const base="https://api-jio-saavan.vercel.app/api/";
const memory=new Map();
const recentQueries=new Map();
export const isExtra=id=>typeof id==="string"&&/^js:[\w-]{8}$/.test(id);
// New installations can play immediately. Respect a saved opt-out on this device.
let enabled=true;
try{enabled=localStorage.getItem("duet-extra")!=="off";}catch{}
let preference="High";
export function chooseQuality(value){
  preference=["High","Saver"].includes(value)?value:"Auto";
}
export function streamOptions(id){
  const entry=memory.get(id);
  if(!enabled||!entry||entry.until<=Date.now())return [];
  const order=preference==="High"?[320,160,96]:preference==="Saver"?[96,160,320]:[160,320,96];
  return [...new Set(order.map(k=>entry.options[k]).filter(Boolean))];
}
export function forgetStream(id){memory.delete(id);}
export const extraOn=()=>enabled;
export function setExtra(on){
  enabled=!!on;
  if(!enabled){memory.clear();recentQueries.clear();latest.clear();for(const pending of feedRequests.values())pending.abort();feedRequests.clear();}
  try{localStorage.setItem("duet-extra",enabled?"on":"off");}catch{}
}
function clean(value){
  const entities={quot:'"',amp:"&",apos:"'",lt:"<",gt:">","#039":"'","#39":"'",nbsp:" "};
  return String(value||"").replace(/&(quot|amp|apos|lt|gt|#039|#39|nbsp);/gi,(_,k)=>entities[k.toLowerCase()]).trim().slice(0,180);
}
const norm=s=>clean(s).normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu," ").trim();
function safe(value,host){
  try{
    const u=new URL(value);
    if(u.origin==="https://"+host&&!u.username&&!u.password)return u.href;
  }catch{}
  return "";
}
async function load(path,signal){
  if(!enabled||signal?.aborted)throw Error("Not connected");
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  const timer=setTimeout(cancel,path.startsWith("search/")?4500:5300);
  signal?.addEventListener("abort",cancel,{once:true});
  try{
    const request=()=>fetch(base+path,{credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",signal:controller.signal});
    let r;
    try{r=await request();}
    catch(e){if(!path.startsWith("search/")||controller.signal.aborted||e.name!=="TypeError")throw e;}
    // One retry for a dropped connection or transient gateway failure within the same deadline.
    if(path.startsWith("search/")&&(!r||[500,502,503,504].includes(r.status))&&!r?.headers?.has("retry-after")){
      await new Promise(done=>setTimeout(done,160));
      if(!enabled||controller.signal.aborted)throw Error("Interrupted");
      r=await request();
    }
    if(!r.ok)throw Error("Catalogue temporarily unavailable");
    const body=await r.json();
    if(!body.success||!enabled||signal?.aborted)throw Error("Interrupted");
    return body.data;
  }finally{clearTimeout(timer);signal?.removeEventListener("abort",cancel);}
}
function parse(t){
  const id="js:"+t?.id;
  const title=clean(t?.name), duration=Number(t?.duration);
  if(!isExtra(id)||!title||!Number.isFinite(duration)||duration<=0||duration>86400||!Array.isArray(t.downloadUrl))return;
  const options={};
  for(const rate of [96,160,320]){
    options[rate]=safe(t.downloadUrl.find(v=>v?.quality===rate+"kbps")?.url,"aac.saavncdn.com");
  }
  if(!Object.values(options).some(Boolean))return;
  const artist=Array.isArray(t.artists?.primary)?t.artists.primary.map(a=>clean(a?.name)).filter(Boolean).join(", ").slice(0,130):"";
  const image=Array.isArray(t.image)?safe(t.image.find(v=>v?.quality==="500x500")?.url,"c.saavncdn.com"):"";
  const song={id,title,artist:artist||"Unknown artist",source:"JioSaavn · Unofficial",genre:"JioSaavn",duration,
    image:image||"/art/0.webp",link:safe(t.url,"www.jiosaavn.com"),label:clean(t.label),year:clean(t.year).slice(0,4),
    album:clean(t.album?.name),releaseDate:/^\d{4}-\d\d-\d\d$/.test(t.releaseDate)?t.releaseDate:"",playCount:Number(t.playCount)||0};
  song.version=editionOf(song);
  if(Array.isArray(t.image))song.thumbnail=safe(t.image.find(v=>v?.quality==="150x150")?.url,"c.saavncdn.com");
  memory.delete(id);
  if(memory.size>=320)memory.delete(memory.keys().next().value);
  memory.set(id,{song,options,get url(){return streamOptions(id)[0];},until:Date.now()+240000});
  return song;
}
export async function resolveExtra(id,signal){
  if(!enabled||!isExtra(id))throw Error("Not connected");
  const cached=memory.get(id);
  if(cached?.until>Date.now())return cached;
  const rows=await load("songs/"+encodeURIComponent(id.slice(3)),signal);
  const song=Array.isArray(rows)&&parse(rows.find(t=>"js:"+t?.id===id));
  if(!song)throw Error("Recording unavailable");
  return memory.get(id);
}
// Cache titles independently of expiring stream URLs. resolveExtra refreshes on play.
async function lookup(query,signal,refresh){
  const key=norm(query);
  const cached=recentQueries.get(key);
  if(!refresh&&cached?.until>Date.now())return cached.songs;
  const data=await load("search/songs?limit=40&query="+encodeURIComponent(query),signal);
  if(!Array.isArray(data?.results))throw Error("Invalid catalogue");
  const songs=data.results.slice(0,40).map((row,i)=>{
    const song=parse(row);
    return song?{...song,providerTop:i<3,firstResult:i===0}:null;
  }).filter(Boolean);
  if(enabled&&!signal?.aborted){
    if(recentQueries.size>=48)recentQueries.delete(recentQueries.keys().next().value);
    recentQueries.set(key,{songs,until:Date.now()+(songs.length?360000:20000)});
  }
  return songs;
}
export async function creditedMatches(ref,signal,refresh){
  if(!enabled||!ref||signal?.aborted)return [];
  const rows=await lookup(ref.title+" "+ref.artists[0],signal,refresh);
  return rows.filter(t=>releaseMatch(ref,t));
}
export async function searchExtra(query,signal,refresh=false,onPartial){
  const term=norm(query);
  if(!term||!enabled||signal?.aborted)return [];
  const ref=releaseFor(term),words=term.split(" ");
  const hits=new Map();
  function collect(records){
    for(const song of records){
      // Copyright and publisher credits are not performer credits.
      if(!songMatch(term,song)&&!(ref&&songMatch(ref.title,song))&&!refrainMatch(term,song))continue;
      if(ref&&term!==norm(ref.title)&&titleKey(song.title)!==norm(ref.title)&&
        !song.version&&songMatch(term,song)<1)continue;
      hits.set(song.id,{score:priority(term,song),song});
    }
  }
  const primary=ref?.title||query;
  const canWiden=!ref&&!category(term)&&words.length>=3&&words.length<=10;
  const shorter=canWiden?(words.at(-2)===words.at(-1)&&words.length===3?words.slice(1):
    words.slice(0,words.length>=5?-2:-1)).join(" "):"";
  const alternate=ref?(term!==norm(primary)?query:primary+" "+ref.artists[0]):shorter;
  const secondary=new AbortController();
  const cancel=()=>secondary.abort();
  signal?.addEventListener("abort",cancel,{once:true});
  let fallback,timer;
  let waiting=true;
  const start=()=>fallback??=lookup(alternate,secondary.signal,refresh).then(rows=>{
    if(waiting&&!secondary.signal.aborted&&enabled){
      collect(rows);
      if(hits.size)onPartial?.(best(hits.values()));
    }
    return rows;
  }).catch(()=>null);
  // Hedge only slow multi-word queries. Fast, strong results cost one request.
  if(alternate)timer=setTimeout(start,ref?240:450);
  try{
    let failure;
    try{collect(await lookup(primary,signal,refresh));}catch(e){failure=e;}
    waiting=false;
    clearTimeout(timer);
    if(!enabled||signal?.aborted)return [];
    const strong=[...hits.values()].some(({song})=>ref?releaseMatch(ref,song):
      !song.version&&songMatch(term,{title:song.title,artist:song.artist})===1);
    if(alternate&&!strong){
      if(hits.size)onPartial?.(best(hits.values()));
      const more=await start();
      if(!enabled||signal?.aborted)return [];
      if(more)collect(more);
      else if(failure)throw failure;
    }else if(failure&&!hits.size)throw failure;
    return best(hits.values());
  }finally{
    clearTimeout(timer);cancel();signal?.removeEventListener("abort",cancel);
  }
}
function best(hits){
  // Prefer the earlier release only among matching title, credits, duration and version.
  const editions=new Map();
  const year=t=>/^\d{4}$/.test(t.year)?Number(t.year):Infinity;
  for(const hit of hits){
    const s=hit.song;
    const key=[titleKey(s.title),s.version,norm(s.artist).split(" ").sort().join(" "),s.duration].join("|");
    const previous=editions.get(key);
    // Nearly identical play counts often belong to a later compilation of the same single.
    // Compare years only if both rows match the query to the same degree.
    const prior=previous?.song;
    const sameRelease=prior&&s.playCount>0&&Math.abs(prior.playCount-s.playCount)<s.playCount*.02
      &&Math.abs(previous.score-hit.score)<=15&&year(s)!==year(prior);
    if(!previous||(sameRelease?year(s)<year(prior):hit.score>previous.score))editions.set(key,hit);
  }
  const songs=[...editions.values()].sort((a,b)=>b.score-a.score).slice(0,16).map(h=>h.song);
  return songs;
}

const latest=new Map(),feedRequests=new Map();
const playlists={hindi:["6689255","1210453303","1300709425"],english:["1219007021"],punjabi:["1219048856"]};
export function feedLanguage(q){
  const term=norm(q);
  return term.includes("english")?"english":term.includes("punjabi")?"punjabi":"hindi";
}
export const releaseQuery=q=>/^(latest|new|naye|taaza)( (hindi|bollywood|english|punjabi))?( (releases?|songs?|music|gaane|gane|tracks?))?$/.test(norm(q))&&norm(q)!=="new";
export function freshMatches(q){
  if(!enabled)return [];
  const query=norm(q);
  if(releaseQuery(q)){
    const cache=latest.get(feedLanguage(q));
    return cache?.until>Date.now()?cache.items:[];
  }
  return [...latest.values()].filter(entry=>entry.until>Date.now()).flatMap(entry=>entry.items).filter(t=>query===titleKey(t.title)||songMatch(query,t)===1).slice(0,12);
}
// Fetch only when the listener opens Search or New Bollywood. No search text or room data is sent.
export async function freshSongs(refresh=false,language="hindi"){
  if(!enabled||!Object.hasOwn(playlists,language))return [];
  const feeds=playlists[language],cache=latest.get(language);
  if(feedRequests.has(language))return feedRequests.get(language).work;
  if(!refresh&&cache?.until>Date.now())return cache.items;
  const request=new AbortController();
  feedRequests.set(language,request);
  request.work=(async()=>{
    const rows=new Map(),today=new Date().toISOString().slice(0,10);
    let available=0;
    await Promise.allSettled(feeds.map(async id=>{
      const data=await load("playlists?id="+id+"&limit=50",request.signal);
      if(!Array.isArray(data?.songs)||request.signal.aborted)return;
      available++;
      for(const row of data.songs.slice(0,50)){
        if(row.language!==language||!row.album?.id||!row.label)continue;
        const t=parse(row);
        if(!t||t.version||t.duration<60||!t.releaseDate||t.releaseDate>today||
          /jhank|remaster|recreat|mashup|lo.?fi|tribute|acoustic/i.test(t.title+" "+t.album))continue;
        rows.set(t.id,{...t,fresh:true});
      }
    }));
    if(request.signal.aborted||!enabled)return [];
    if(!available)throw Error("Release lists unavailable");
    const items=[...rows.values()].sort((a,b)=>b.releaseDate.localeCompare(a.releaseDate)||b.playCount-a.playCount);
    latest.set(language,{items,until:Date.now()+(items.length&&available===feeds.length?1800000:60000)});
    return items;
  })().finally(()=>{if(feedRequests.get(language)===request)feedRequests.delete(language);});
  return request.work;
}
export async function recentFilmSongs(){
  return (await freshSongs()).filter(t=>/\(from ["“]|motion picture soundtrack/i.test(t.album+" "+t.title)).slice(0,50);
}
