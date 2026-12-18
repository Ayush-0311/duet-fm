import {songMatch,priority,editionOf} from "../public/matching.js";
// Audio catalogues only. Keep URLs derived from IDs rather than trusting a room payload.
const archive=[
  ["gauhar","Krishna Madho Ram Narayan","Gauhar Jaan",170,"Hindustani Hindi old songs 1904","2/28/Krishna_Madho_Ram_Narayan.ogg",5],
  ["meeker","Take Me Out to the Ball Game","Edward Meeker",129,"English old songs 1908","c/cd/MeekerBallGame.ogg",2]
].map(([key,title,artist,duration,tags,file,art])=>({
  id:"wm:"+key,title,artist,duration,tags,source:"Wikimedia Commons",genre:"Archive",
  image:"/art/"+art+".webp",file:"https://upload.wikimedia.org/wikipedia/commons/"+file,
  link:"https://commons.wikimedia.org/wiki/File:"+file.split("/").pop()
}));
const normalize=value=>String(value||"").normalize("NFC").toLowerCase()
  .replace(/[^\p{L}\p{M}\p{N}]+/gu," ").trim();
const localTracks=catalog=>catalog.map(t=>({...t,source:"Duet FM",artist:"Duet FM Originals",image:"/art/"+t.id+".webp"}));
const cache=new Map();
async function cached(key,make,ttl=180000){
  const old=cache.get(key);
  if(old?.until>Date.now())return old.work;
  if(cache.size>=180)cache.delete(cache.keys().next().value);
  const work=make();
  cache.set(key,{work,until:Date.now()+ttl});
  try{return await work;}catch(err){cache.delete(key);throw err;}
}
async function get(url){
  const res=await fetch(url,{signal:AbortSignal.timeout(4800)});
  if(!res.ok)throw Error("Catalogue unavailable");
  return res.json();
}
function audius(query,trending=false){
  return cached("au:"+normalize(query)+":"+trending,async()=>{
    const url=new URL("https://api.audius.co/v1/tracks/"+(trending?"trending":"search"));
    url.search=new URLSearchParams({...(trending?{time:"week"}:{query}),limit:"50",app_name:"DuetFM"});
    const {data}=await get(url);
    return data.filter(t=>/^[a-zA-Z0-9]{3,16}$/.test(t.id)&&!t.is_stream_gated&&t.access?.stream!==false&&
      t.is_streamable!==false&&t.is_available!==false&&t.duration>0&&t.duration<86400&&t.title)
      .map(t=>({id:"au:"+t.id,title:t.title,artist:t.user?.name||"Audius",artistId:t.user?.id,playCount:Number(t.play_count)||0,verified:t.user?.is_verified===true,
        duration:t.duration,image:/^https:\/\//.test(t.artwork?.["480x480"]||"")?t.artwork["480x480"]:"/art/0.webp",
        source:"Audius",genre:"Audius",link:/^\/[\w-]+\/[\w%-]+$/.test(t.permalink||"")?"https://audius.co"+t.permalink:""}));
  });
}
export function jamendo(key,query,id){
  return cached("jam:"+(id||normalize(query)),async()=>{
    const url=new URL("https://api.jamendo.com/v3.0/tracks/");
    url.search=new URLSearchParams({client_id:key,format:"json",limit:"25",audioformat:"mp32",
      ...(id?{id}:{search:query})});
    const {results,headers}=await get(url);
    if(headers?.status==="failed"||!Array.isArray(results))throw Error("Jamendo unavailable");
    return results.filter(t=>/^\d{1,12}$/.test(t.id)&&t.duration>0&&/^https:\/\/([\w-]+\.)*jamendo\.com\//.test(t.audio))
      .map(t=>({id:"jm:"+t.id,title:t.name,artist:t.artist_name,artistId:t.artist_id,album:t.album_name,duration:Number(t.duration),source:"Jamendo",genre:"Jamendo",
        image:t.image||t.album_image||"/art/3.webp",link:"https://www.jamendo.com/track/"+t.id,...(id?{audio:t.audio}:{})}));
  });
}
export function rank(query,rows,includeRank=false){
  const term=normalize(query);
  if(!term)return [];
  const result=[];
  for(const row of new Map(rows.map(t=>[t.id,t])).values()){
    const ratio=songMatch(term,row);
    if(!ratio)continue;
    const version=editionOf(row);
    result.push({weight:priority(term,row),row:{...row,version}});
  }
  // Keep distinct performances and providers, collapse repeat uploads by the same account.
  const seen=new Set(),items=[];
  for(const {row,weight} of result.sort((a,b)=>b.weight-a.weight)){
    const key=row.artistId&&row.duration?JSON.stringify([row.source,row.artistId,normalize(row.title),row.duration]):row.id;
    if(seen.has(key))continue;
    seen.add(key);items.push(includeRank?{...row,rank:weight}:row);
    if(items.length===36)break;
  }
  return items;
}
export async function unified(query,key,catalog,provider){
  const services=[];
  if(provider!=="jamendo")services.push(["Audius",audius(query)]);
  if(key&&provider!=="audius")services.push(["Jamendo",jamendo(key,query)]);
  const replies=await Promise.allSettled(services.map(s=>s[1]));
  const base=provider==="jamendo"?[]:[...localTracks(catalog),...archive];
  const items=rank(query,[...base,...replies.flatMap(r=>r.value||[])],!!provider);
  return {items,unavailable:services.filter((_,i)=>replies[i].status==="rejected").map(s=>s[0])};
}
export async function discover(catalog){
  return cached("shelves",async()=>{
    const [weekly,hindi,punjabi,bolly]=await Promise.allSettled([audius("",true),audius("hindi"),audius("punjabi"),audius("bollywood")]);
    const picks=(weekly.value||[]).filter(t=>t.duration>40&&t.duration<720).slice(0,14);
    const seen=new Set(picks.map(t=>t.id));
    const groups=[rank("hindi",hindi.value||[]),rank("punjabi",punjabi.value||[]),rank("bollywood",bolly.value||[])];
    const india=[];
    for(let i=0;i<25&&india.length<14;i++)for(const list of groups){
      const t=list[i];if(t&&t.duration>=60&&t.duration<720&&!seen.has(t.id)&&!/hindia\b/i.test(t.title)){india.push(t);seen.add(t.id);}
    }
    return {picks:picks.length?picks:localTracks(catalog),india,archive,trending:!!picks.length};
  },300000);
}
export function archiveTrack(id){return archive.find(t=>t.id===id);}
