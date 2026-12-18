import {titleKey,editionOf} from "./matching.js";
import {isLab} from "./lab.js";

export const dayKey=(d=new Date())=>[d.getFullYear(),d.getMonth()+1,d.getDate()].map(n=>String(n).padStart(2,"0")).join("-");
const names=t=>String(t.artist||"").toLowerCase().split(/\s*(?:,|&| feat\.? | and )\s*/).filter(Boolean);
const hash=s=>{let h=2166136261;for(const x of s)h=Math.imul(h^x.charCodeAt(0),16777619);h^=h>>>16;h=Math.imul(h,0x7feb352d);return ((h^(h>>>15))>>>0)/4294967296;};
const keys=t=>typeof t.tags==="string"&&/^[crfpwshn]{1,8}$/.test(t.tags)?[...t.tags]:[];
export function recommend({day,seed,films,fresh,picks,liked,recent,followed,extra,lab,previous=[]}){
  const usable=t=>t&&t.title&&t.duration>0&&(!String(t.id).startsWith("js:")||extra)&&(!isLab(t.id)||lab)&&!t.onDevice;
  const singers=new Map(),moods=new Map(),history=new Set(recent.map(t=>t.id));
  const add=(map,k,v)=>map.set(k,(map.get(k)||0)+v);
  followed.forEach(n=>add(singers,n.toLowerCase(),5));
  for(const t of [...liked,...recent.slice(0,18)].filter(usable)){
    names(t).forEach(k=>add(singers,k,history.has(t.id)?1:2));
    keys(t).forEach(k=>add(moods,k,1));
  }
  const seen=new Set(),seenTitles=new Set(),albums=new Set(),artists=new Map(),rows=[];
  const yesterday=new Set(previous);
  function fill(items,limit,relaxed=false){
    let count=0;
    for(const t of items){
      if(count>=limit||rows.length>=20)break;
      if(!usable(t)||seen.has(t.id))continue;
      const key=titleKey(t.title),lead=names(t)[0]||"";
      if(!key||seenTitles.has(key))continue;
      if(!relaxed&&(history.has(t.id)||yesterday.has(t.id)||(artists.get(lead)||0)>=3||t.album&&albums.has(t.album)))continue;
      rows.push(t);seen.add(t.id);seenTitles.add(key);add(artists,lead,1);if(t.album)albums.add(t.album);
      count++;
    }
  }
  const rank=items=>items.filter(usable).map((t,i)=>{
    const artist=Math.max(0,...names(t).map(k=>singers.get(k)||0));
    const mood=Math.max(0,...keys(t).map(k=>moods.get(k)||0));
    const score=hash(day+"|"+seed+"|"+t.id)*8+Math.min(artist,5)+Math.min(mood,3)*.7+
      3/(1+i/125)+(t.verified?1:0);
    return {t,score};
  }).sort((a,b)=>b.score-a.score).map(v=>v.t);
  const releases=rank(fresh.filter(t=>!editionOf(t)));
  const movies=rank(extra?films:[]);
  const other=rank(picks.filter(t=>!editionOf(t)));
  fill(movies,2);fill(releases,4);fill(rank(liked),2);
  fill(movies,5);fill(other,3);fill(movies,20);fill(other,20);
  fill([...movies,...releases,...other,...liked,...recent],20,true);
  return rows;
}
export function rollingStats(log,count,date=new Date()){
  const days=[],tracks=new Map();
  let total=0;
  for(let offset=count-1;offset>=0;offset--){
    const d=new Date(date.getFullYear(),date.getMonth(),date.getDate()-offset,12);
    const key=dayKey(d),entries=log[key]||{};
    let ms=0;
    for(const [id,record] of Object.entries(entries)){
      if(!Number.isFinite(record.ms)||record.ms<=0)continue;
      const item=tracks.get(id)||{title:record.title,artist:record.artist,ms:0};
      item.ms+=record.ms;tracks.set(id,item);ms+=record.ms;
    }
    days.push({key,ms});total+=ms;
  }
  return {days,total,tracks:[...tracks.values()].sort((a,b)=>b.ms-a.ms)};
}
