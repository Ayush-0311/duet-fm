// Search metadata only. YouTube IDs never enter the audio resolver or room queue.
const results=new Map();
let backoffUntil=0;
export async function youtubeResults(q,key){
  const fail=(error,status=503)=>Response.json({error},{status,headers:{"Cache-Control":"no-store"}});
  if(!key)return fail("Search not configured");
  if(q.length<2||!/[\p{L}\p{N}]/u.test(q))return fail("Enter a song or artist",400);
  const term=q.toLowerCase(),now=Date.now();
  const cached=results.get(term);
  const send=items=>Response.json({items},{headers:{"Cache-Control":"private, max-age=600"}});
  if(cached?.until>now)return send(cached.items);
  if(now<backoffUntil)return fail("Search temporarily unavailable",429);
  try{
    const url=new URL("https://www.googleapis.com/youtube/v3/search");
    url.search=new URLSearchParams({q,part:"snippet",type:"video",videoCategoryId:"10",
      maxResults:"3",fields:"items(id/videoId,snippet(title,channelTitle,thumbnails/medium/url))"});
    // Workers only supports manual or follow. Reject 3xx without forwarding the API key.
    const response=await fetch(url,{headers:{"X-Goog-Api-Key":key},redirect:"manual",signal:AbortSignal.timeout(4000)});
    if(!response.ok){
      const problem=await response.json().catch(()=>null);
      const quota=response.status===429||/quota|rateLimit|dailyLimit/i.test(problem?.error?.errors?.[0]?.reason||"");
      if(quota)backoffUntil=now+60000;
      return fail(quota?"Search limit reached":"Search provider unavailable",quota?429:503);
    }
    const data=await response.json();
    const items=(data.items||[]).flatMap(({id,snippet})=>{
      if(!/^[\w-]{11}$/.test(id?.videoId)||!snippet?.title||!snippet.channelTitle)return [];
      const thumb=snippet.thumbnails?.medium?.url||"";
      return [{id:id.videoId,title:snippet.title,channel:snippet.channelTitle,
        image:/^https:\/\/i\.ytimg\.com\//.test(thumb)?thumb:""}];
    });
    for(const [k,r] of results)if(r.until<=now)results.delete(k);
    if(results.size>=128)results.delete(results.keys().next().value);
    results.set(term,{items,until:now+600000});
    return send(items);
  }catch{return fail("Search provider unavailable");}
}
