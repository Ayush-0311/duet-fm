import {roomApi} from "../lib/room-api.mjs";
import {musicSearch} from "../lib/music-search.mjs";
import tracks from "../public/tracks.json";

const durations=tracks.map(t=>t.duration);
const fail=(error,status)=>Response.json({error},{status,headers:{"Cache-Control":"no-store"}});
const maxRoomBytes=524288;

// Only the Pages Function can access the room binding and provider secrets.
export default {
  async fetch(request,env){
    const url=new URL(request.url);
    const path=url.pathname;
    if(!path.startsWith("/api/"))return env.ASSETS.fetch(request);
    try{
      let reply;
      if(path==="/api/rooms"){
        if(!env.DB)return fail("Room storage is unavailable.",503);
        if(request.method==="POST"){
          const size=request.headers.get("Content-Length");
          if(size!==null&&Number(size)>maxRoomBytes)return fail("Room update too large.",413);
          if(size===null&&request.body){
            const reader=request.body.getReader(),chunks=[];
            let bytes=0;
            while(true){
              const {value,done}=await reader.read();
              if(done)break;
              bytes+=value.byteLength;
              if(bytes>maxRoomBytes){await reader.cancel();return fail("Room update too large.",413);}
              chunks.push(value);
            }
            request=new Request(url.href,{method:"POST",headers:request.headers,signal:request.signal,body:new Blob(chunks)});
          }
        }
        const db={first:(sql,args)=>env.DB.prepare(sql).bind(...args).first()};
        reply=await roomApi(request,db,durations);
      }else if(path==="/api/search"){
        if(request.method!=="GET")return fail("GET required.",405);
        reply=url.searchParams.get("mode")==="youtube"&&!env.YOUTUBE_API_KEY
          ?Response.json({items:[],disabled:true})
          :await musicSearch(url.href,env.JAMENDO_CLIENT_ID,tracks,env.YOUTUBE_API_KEY);
      }else return fail("Unknown route.",404);
      const response=new Response(reply.body,reply);
      response.headers.set("Cache-Control","no-store");
      response.headers.set("X-Duet-Backend","cloudflare-d1");
      response.headers.set("Referrer-Policy","no-referrer");
      response.headers.set("X-Content-Type-Options","nosniff");
      return response;
    }catch{
      return fail("Duet FM is temporarily unavailable.",503);
    }
  }
};
