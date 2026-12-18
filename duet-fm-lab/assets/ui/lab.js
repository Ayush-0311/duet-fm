import {category,releaseFor,wordsOf,songMatch} from "./matching.js";
const prefix="local:64756574666d2d6c61622d6e6577706970652d7631";
export function decode(id){
  if(typeof id!=="string"||!id.startsWith(prefix)||id.length!==70)return "";
  const hex=id.slice(prefix.length);
  if(!/^[a-f0-9]{22}$/.test(hex))return "";
  const video=String.fromCharCode(...hex.match(/../g).map(h=>parseInt(h,16)));
  return /^[a-zA-Z0-9_-]{11}$/.test(video)?video:"";
}
export const isLab=id=>!!decode(id);
let enabled=!!globalThis.duetNative&&window.prompt("duet-lab","read")==="on";
export const labOn=()=>enabled;
export function setLab(on){
  enabled=window.prompt("duet-lab",on?"on":"off")==="on";
  if(!enabled){cache.clear();try{localStorage.removeItem("lab-results");}catch{}}
  return enabled;
}
export function labArt(id){
  const video=decode(id);
  return enabled&&video?"https://i.ytimg.com/vi/"+video+"/hqdefault.jpg":"/art/0.webp";
}
function recordingId(video){
  return prefix+Array.from(video,c=>c.charCodeAt(0).toString(16)).join("");
}
// Separate selectable row. Never substitute an upload of a different duration in a room.
export function lyricsRecording(ref){
  if(!enabled||!ref?.lyricsUpload)return null;
  const {video,seconds}=ref.lyricsUpload,id=recordingId(video);
  if(!isLab(id))return null;
  return {id,title:ref.title+" (Lyrics)",artist:ref.artists.join(" & "),duration:seconds,source:"YouTube",
    image:labArt(id),version:"Lyrics",genre:"YouTube",alternateUpload:true};
}
// Exact, verified releases can be shown while the network search is still pending.
export function knownRecording(ref){
  if(!enabled||!ref?.recording)return null;
  const {video,seconds}=ref.recording;
  const id=recordingId(video);
  if(!isLab(id))return null;
  return {id,title:ref.title,artist:ref.artists.join(" & "),duration:seconds,source:"YouTube",
    image:labArt(id),version:"",channelVerified:true,labMatch:true,genre:"YouTube"};
}
const normal=s=>wordsOf(s).join(" ");
const contains=(s,word)=>(" "+s+" ").includes(" "+normal(word)+" ");
export function prepareLab(q,t){
  if(t==null||!isLab(t.id)||!t.title||!t.artist||!Number.isFinite(t.duration))return null;
  const known=knownRecording(releaseFor(q));
  if(known?.id===t.id)return known;
  const lyrics=lyricsRecording(releaseFor(q));
  if(lyrics?.id===t.id)return lyrics;
  const raw=t.title,channel=t.artist.replace(/\s*-\s*Topic$/i,"").trim();
  const ref=releaseFor(q),name=normal(raw),by=normal(channel);
  const fromStudio=/^coke studio(?: pakistan)?$/.test(by);
  const credits=ref?.artists.every(a=>contains(name,a)||contains(by,a));
  // Artist collaborations in an official studio credit are often separated by an x.
  const version=category(fromStudio&&credits?raw.replace(/\s+x\s+/gi," & "):raw);
  const credible=!version&&!/\b(lyrics?|reaction|tutorial|extended|mashup)\b/.test(name)&&ref&&contains(name,ref.title)&&
    (ref.artists.some(a=>contains(by,a))&&Math.abs(t.duration-ref.duration)<=3||
    fromStudio&&credits&&Math.abs(t.duration-ref.duration)<=65);
  let title=raw.replace(/\s*[(\[]?official (?:music )?(?:video|audio|visuali[sz]er|song)\b.*$/i,"").trim()||raw;
  const split=title.split(/\s+[-–|]\s+/);
  if(split.length>1&&contains(by,split[0]))title=split.slice(1).join(" · ");
  const song={id:t.id,title:credible?ref.title:title,artist:credible?ref.artists.join(" & "):channel,
    duration:t.duration,version,source:"YouTube",labMatch:!!credible,
    image:labArt(t.id),label:raw+" · "+t.artist,tags:raw,
    channelVerified:!!t.channelVerified,genre:"YouTube"};
  return songMatch(q,song)>0?song:null;
}
const cache=new Map();
export async function searchLab(q,signal,refresh,submit){
  if(!enabled)return {items:[]};
  const key=q.toLowerCase().trim().replace(/\s+/g," ");
  if(!refresh&&cache.get(key)?.until>Date.now())return cache.get(key).data;
  if(!submit)await new Promise(resolve=>setTimeout(resolve,190));
  if(signal.aborted||!enabled)return {items:[]};
  const r=await fetch("/lab-search?q="+encodeURIComponent(q),{signal,credentials:"omit",cache:"no-store"});
  if(!r.ok)throw Error();
  const result=await r.json();
  if(!Array.isArray(result.items)||signal.aborted||!enabled)throw Error();
  const data={items:result.items.map(t=>prepareLab(q,t)).filter(Boolean)};
  if(cache.size>=32)cache.delete(cache.keys().next().value);
  cache.set(key,{data,until:Date.now()+(data.items.length?900000:15000)});
  // Search results stay in memory only.
  return data;
}
