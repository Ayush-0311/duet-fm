import {titleKey,wordsOf} from "./matching.js";
export function parseLrc(text){
  const result=[];
  const offset=Number(text.match(/\[offset:([+-]?\d+)\]/i)?.[1]||0)/1000;
  for(const raw of text.split(/\r?\n/)){
    const stamps=[...raw.matchAll(/\[(\d{1,3}):([0-5]?\d(?:\.\d{1,3})?)\]/g)];
    const line=raw.slice(raw.lastIndexOf("]")+1).trim();
    if(!line)continue;
    for(const m of stamps)result.push([Math.max(0,60*Number(m[1])+Number(m[2])-offset),line]);
  }
  return result.sort((a,b)=>a[0]-b[0]).slice(0,2000);
}
export function timedMatch(rows,song){
  const by=wordsOf(song.artist.split(/,| & | and | - Topic/i)[0]).join(" ");
  if(!by||!song.duration)return [];
  const best=rows.filter(r=>typeof r.syncedLyrics==="string"&&r.syncedLyrics.length<=500000&&
    titleKey(r.trackName)===titleKey(song.title)&&Math.abs(r.duration-song.duration)<=3&&
    (" "+wordsOf(r.artistName).join(" ")+" ").includes(" "+by+" "))
    .sort((a,b)=>Math.abs(a.duration-song.duration)-Math.abs(b.duration-song.duration));
  for(const row of best){
    const result=parseLrc(row.syncedLyrics);
    if(result.length)return result;
  }
  return [];
}
export async function lookupLines(song,signal){
  const params=new URLSearchParams({track_name:titleKey(song.title),artist_name:song.artist.split(/,| & | and | - Topic/i)[0]});
  const request=new AbortController(),cancel=()=>request.abort();
  signal.addEventListener("abort",cancel,{once:true});
  const timer=setTimeout(cancel,7000);
  try{
    const r=await fetch("https://lrclib.net/api/search?"+params,{signal:request.signal,credentials:"omit",referrerPolicy:"no-referrer",redirect:"error"});
    if(!r.ok)throw Error();
    return timedMatch(await r.json(),song);
  }finally{
    clearTimeout(timer);signal.removeEventListener("abort",cancel);
  }
}