// A single spare decoder for solo playback. Room timing always wins.
export function transitions(state,source){
  let slot,volume,serial=0;
  function clear(promote=false){
    serial++;
    if(!slot)return;
    const {next,current}=slot;slot=null;
    current.volume=volume;
    next.oncanplay=next.onerror=null;
    if(promote){
      next.volume=volume;
      return next;
    }
    next.pause();next.removeAttribute("src");next.load();
  }
  function tick(){
    const {current,id,fade,active}=state();
    if(!active||fade<0||id==null||current.paused||current.seeking||!Number.isFinite(current.duration)){
      if(slot)clear();
      return;
    }
    if(slot&&(slot.current!==current||id!==slot.id))clear();
    const left=current.duration-current.currentTime;
    if(left>12){if(slot)clear();return;}
    if(!slot){
      const next=document.createElement("audio");
      volume=current.volume;next.muted=current.muted;
      slot={current,next,id};
      const token=++serial;
      source(id).then(src=>{
        if(token!==serial||!src)return;
        next.onerror=()=>{if(token===serial)slot.failed=true;};
        next.preload="auto";next.src=src;
      }).catch(()=>{});
    }
    if(!fade||left>fade||slot.failed||slot.next.readyState<3)return;
    const {next}=slot, mix=Math.max(0,Math.min(1,left/fade));
    next.volume=volume*(1-mix);
    if(!slot.started){
      slot.started=true;
      const token=serial;
      next.play().catch(()=>{if(token===serial){slot.failed=true;current.volume=volume;}});
    }
    if(!next.paused)current.volume=volume*mix;
  }
  function take(id){
    if(!slot)return;
    return clear(id===slot.id&&!slot.failed&&slot.next.readyState>=3);
  }
  return {tick,take,cancel:()=>clear()};
}
