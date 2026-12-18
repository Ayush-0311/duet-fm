import {editionOf,sameRecording} from "./matching.js";
import {isAudio,stream} from "./audius.js";
import {isExtra,extraOn,resolveExtra} from "./extra.js";

// A pause cancels the deadline. Repeated waiting events cannot postpone it.
export function stallTimer(retry,delay=15000){
  let timer;
  function clear(){clearTimeout(timer);timer=undefined;}
  return {clear,arm(){
    if(timer===undefined)timer=setTimeout(()=>{clear();retry();},delay);
  }};
}
export function candidates(song,rows,failed){
  if(!isAudio(song.id)||song.duration<60||song.duration>1200||editionOf(song)&&editionOf(song)!=="Lyrics")return [];
  const excluded=new Set([song.id,...failed]),matches=[];
  if(failed.length>=3)return matches;
  for(const t of rows){
    if(excluded.has(t.id)||!isAudio(t.id)||isExtra(t.id)&&!extraOn()||!sameRecording(song,t))continue;
    excluded.add(t.id);matches.push(t);
    if(matches.length===3)break;
  }
  return matches;
}

// Never play a private substitute. Check the actual media length silently
// before submitting an ID to the room. URLs remain on this device.
export async function canLoad(item,seconds,cancel){
  const signal=AbortSignal.any([cancel,AbortSignal.timeout(5500)]);
  try{
    const url=isExtra(item.id)?(await resolveExtra(item.id,signal)).url:stream(item.id);
    if(signal.aborted)return false;
    return await new Promise(resolve=>{
      const probe=new Audio();
      function done(ok){
        signal.removeEventListener("abort",stop);
        probe.oncanplay=probe.onerror=null;
        probe.removeAttribute("src");probe.load();resolve(ok);
      }
      const stop=()=>done(false);
      signal.addEventListener("abort",stop,{once:true});
      probe.oncanplay=()=>done(Number.isFinite(probe.duration)&&Math.abs(probe.duration-seconds)<=2.5);
      probe.onerror=stop;probe.muted=true;probe.preload="auto";probe.src=url;
    });
  }catch{return false;}
}
