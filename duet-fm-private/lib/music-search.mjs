import {unified,discover,jamendo,archiveTrack} from "./unified-search.mjs";
import {youtubeResults} from "./youtube-results.mjs";

export async function musicSearch(url,key,catalog=[],youtubeKey){
  const p=new URL(url).searchParams;
  const q=p.get("q")?.trim().replace(/\s+/g," "), mode=p.get("mode"), id=p.get("id")||"";
  const problem=(error,status=400)=>Response.json({error},{status});
  if(mode==="discover")return Response.json(await discover(catalog));
  if(mode==="stream"||mode==="track"){
    try{
      const t=archiveTrack(id)||(key&&/^jm:\d{1,12}$/.test(id)?(await jamendo(key,"",id.slice(3))).find(x=>x.id===id):null);
      if(!t)return problem("Audio unavailable",404);
      if(mode==="stream")return Response.redirect(t.file||t.audio,302);
      const {audio,...info}=t;return Response.json(info);
    }catch{return problem("Catalogue unavailable",503);}
  }
  if(!q||q.length>120)return problem("Enter a song or artist name.");
  if(mode==="youtube")return youtubeResults(q,youtubeKey);
  if(mode!=="unified")return Response.json([]);
  const provider=p.get("provider");
  return Response.json(await unified(q,key,catalog,["audius","jamendo"].includes(provider)?provider:null));
}
