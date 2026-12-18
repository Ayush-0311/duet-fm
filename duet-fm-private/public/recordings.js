import {category,recordingFromCatalog,releaseFor,wordsOf} from "./matching.js";

const cache=new Map();
// Metadata is best effort. Never block playback or send a room ID, key or cookie.
export async function findRecording(query,signal,refresh=false,submit=true){
  const known=releaseFor(query);
  if(known)return known;
  const key=wordsOf(query).join(" ");
  if(key.length<3||key.length>120||category(key)||signal?.aborted)return null;
  const previous=cache.get(key);
  if(!refresh&&previous?.until>Date.now())return previous.ref;
  if(!submit)await new Promise(done=>setTimeout(done,420));
  if(signal?.aborted)return null;
  const controller=new AbortController(),cancel=()=>controller.abort();
  signal?.addEventListener("abort",cancel,{once:true});
  const timer=setTimeout(cancel,2700);
  try{
    const url=new URL("https://itunes.apple.com/search");
    url.search=new URLSearchParams({term:query,entity:"song",country:"us",limit:"25"});
    const res=await fetch(url,{credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",signal:controller.signal});
    if(!res.ok)return null;
    const ref=recordingFromCatalog(query,(await res.json()).results);
    if(controller.signal.aborted)return null;
    if(cache.size>=64)cache.delete(cache.keys().next().value);
    cache.set(key,{ref,until:Date.now()+(ref?1800000:60000)});
    return ref;
  }catch{return null;}
  finally{clearTimeout(timer);signal?.removeEventListener("abort",cancel);}
}
