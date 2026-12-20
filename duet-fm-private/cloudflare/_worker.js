// Keep existing rooms usable by older Android clients. Only these two API
// routes may reach the shared service. Never forward cookies or credentials.
const origin="https://duet-fm-together.marvelousverbena512.chatgpt.site";
export default {
  async fetch(request,env){
    const {pathname,search}=new URL(request.url);
    if(!pathname.startsWith("/api/"))return env.ASSETS.fetch(request);
    const rooms=pathname==="/api/rooms";
    if(!rooms&&pathname!=="/api/search")return new Response(null,{status:404});
    const post=request.method==="POST";
    if(request.method!=="GET"&&!(rooms&&post))return new Response(null,{status:405});
    const headers=new Headers();
    if(rooms){
      const key=request.headers.get("x-duet-key");
      if(key)headers.set("X-Duet-Key",key);
      if(post){
        if(request.headers.get("content-type")?.split(";")[0]!=="application/json")
          return new Response(null,{status:415});
        headers.set("Content-Type","application/json");
      }
    }else if(request.headers.has("range"))headers.set("Range",request.headers.get("range"));
    try{
      const result=await fetch(origin+pathname+search,{
        method:request.method,headers,body:post?request.body:undefined,redirect:"manual",
        cache:"no-store",signal:request.signal
      });
      if(result.status>=300&&result.status<400){
        if(rooms||new URL(request.url).searchParams.get("mode")!=="stream")
          throw Error("Unexpected redirect");
        const media=new URL(result.headers.get("location"));
        if(media.protocol!=="https:"||media.username||media.password||media.port||
           !(media.hostname==="upload.wikimedia.org"||media.hostname==="jamendo.com"||
             media.hostname.endsWith(".jamendo.com")))throw Error("Unknown media host");
        return new Response(null,{status:302,headers:{Location:media.href,
          "Referrer-Policy":"no-referrer","Cache-Control":"no-store"}});
      }
      const out=new Headers({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
      for(const name of ["Content-Type","Content-Range","Accept-Ranges","Retry-After"]){
        if(result.headers.has(name))out.set(name,result.headers.get(name));
      }
      return new Response(result.body,{status:result.status,headers:out});
    }catch{
      return Response.json({error:"Duet FM is temporarily unavailable."},{status:502,headers:{"Cache-Control":"no-store"}});
    }
  }
};
