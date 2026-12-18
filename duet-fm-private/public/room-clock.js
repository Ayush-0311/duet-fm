// Estimate the server clock in the monotonic time domain of this device.
// The round trip excludes time spent in the room database and long poll.
export function roomClock(){
  let samples=[];
  return {
    reset(){samples=[];},
    note(state,sent,received){
      if(!Number.isFinite(state.serverTime))return;
      const work=state.processingMs??state.heldMs??0;
      const rtt=Math.max(0,received-sent-work);
      const offset=state.serverTime-received+rtt/2;
      samples=samples.filter(s=>received-s.at<45000&&Math.abs(s.offset-offset)<3000);
      samples.push({rtt,offset,at:received});
      if(samples.length>32)samples.shift();
    },
    time(now){
      if(!samples.length)return undefined;
      const best=Math.min(...samples.map(s=>s.rtt));
      const offsets=samples.filter(s=>s.rtt<=best+24).map(s=>s.offset).sort((a,b)=>a-b);
      const mid=offsets.length>>1;
      const offset=(offsets[mid]+offsets[(offsets.length-1)>>1])/2;
      return now+offset;
    },
    wait(state,now){
      return state?.playing&&state.startAt?Math.max(0,state.startAt-(this.time(now)??state.serverTime)):0;
    },
    position(state,now){
      if(!state.playing||!samples.length)return state.position;
      return state.position+Math.max(0,this.time(now)-Math.max(state.serverTime,state.startAt||0))/1000;
    }
  };
}

// A jump is reserved for startup and large discontinuities. Smaller errors
// fade out with pitch-preserving rate changes, without a second seek.
export function correction(error,starting,canSeek,streaming=false){
  const gap=Math.abs(error);
  if(gap<.015)return {rate:1};
  // Buffered audio can catch up once without refetching a stream.
  // For a small lead, slow down instead of replaying a beat.
  const threshold=streaming?(starting ? .24:.37):(starting ? .105:.16);
  if(canSeek&&(error>threshold||error<-.65))return {rate:1,seek:true};
  const limit=gap>.125 ? .035:.02;
  return {rate:1+Math.max(-limit,Math.min(limit,error*.4))};
}
// Only a Web Audio routed element has an observable output clock. Reject
// frozen timestamps and route changes until fresh samples agree again.
export function outputClock(){
  let last=-1,delay=0,count=0;
  return (context,now)=>{
    let stamp,latency;
    try{
      if(context?.state==="running"){
        stamp=context.getOutputTimestamp?.();
        latency=context.outputLatency;
      }
    }catch{}
    if(!Number.isFinite(stamp?.contextTime)||stamp.contextTime<=last||
       !(Math.abs(now-stamp.performanceTime)<500)||!(latency>=.018&&latency<=.35)){
      last=stamp?.contextTime??-1;count=0;delay=0;return 0;
    }
    last=stamp.contextTime;
    if(Math.abs(delay-latency)>.018)count=0;
    delay=count?(delay*2+latency)/3:latency;
    return ++count>=3?delay:0;
  };
}
