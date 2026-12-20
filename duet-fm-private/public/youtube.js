// Keep off-site links independent of the playable list and all room controls.
function link(href,label){
  const a=document.createElement("a");
  a.href=href;
  a.target="_blank";
  a.rel="noopener noreferrer";
  a.textContent=label;
  return a;
}
function label(tag,text){
  const el=document.createElement(tag);
  const entities={quot:'"',amp:"&",apos:"'",lt:"<",gt:">","#39":"'","#039":"'"};
  el.textContent=text.replace(/&(quot|amp|apos|lt|gt|#39|#039);/g,(_,k)=>entities[k]);
  return el;
}
let disabled=false;
export async function searchYoutube(panel,value,submit,signal){
  if(disabled)return;
  // One lookup after typing settles. Abandon stale responses even after parsing.
  if(!submit)await new Promise(done=>setTimeout(done,900));
  if(signal.aborted)return;
  const query=encodeURIComponent(value);
  const more=link("https://music.youtube.com/search?q="+query,"Search YouTube Music");
  let items=[],message="";
  try{
    const response=await fetch("/api/search?mode=youtube&q="+query,{
      signal:AbortSignal.any([signal,AbortSignal.timeout(6000)]),credentials:"omit"
    });
    if(!response.ok)throw Error();
    const result=await response.json();
    if(result.disabled){disabled=true;panel.hidden=true;return;}
    items=result.items;
    if(!items.length)message="No music matches on YouTube.";
  }catch{
    message="YouTube results unavailable right now.";
  }
  if(signal.aborted)return;
  if(message){
    panel.replaceChildren(label("span",message),more);
  }else{
    const header=document.createElement("div");
    header.className="yt-heading";
    header.append(link("https://www.youtube.com/","YouTube"),label("span","Opens in YouTube Music outside the room"));
    const list=document.createElement("div");
    list.className="yt-list";
    for(const item of items){
      const row=link("https://music.youtube.com/watch?v="+item.id,"");
      if(item.image){
        const img=new Image();
        img.alt="";
        img.loading="lazy";
        img.referrerPolicy="no-referrer";
        img.onerror=()=>img.remove();
        img.src=item.image;
        row.append(img);
      }
      const info=document.createElement("span");
      info.append(label("b",item.title),label("small",item.channel));
      row.append(info);
      list.append(row);
    }
    panel.replaceChildren(header,list);
  }
  panel.hidden=false;
}
