import {clearDevice} from "./privacy.js";
import {films,filmIndex,sets,artists,moods,forMood,credited,normalize,coupleMix,queueLimit} from "./films.js";
import {lookupLines,parseLrc} from "./lyrics.js";
import {recommend,dayKey,rollingStats} from "./discovery.js";
import {titleKey,queueOnce} from "./matching.js";
import {extraOn,recentFilmSongs,freshSongs} from "./extra.js";
import {resetSearch} from "./search.js";
import {isLab,labOn,labArt} from "./lab.js";
import {isAudio,sourceOf} from "./audius.js";
import qr from "./qr.js";
import {icon} from "./icons.js";
const $=id=>document.getElementById(id);
function el(tag,cls="",text=""){
  const n=document.createElement(tag);n.className=cls;n.textContent=text;return n;
}
function btn(label,fn,cls="pill",symbol){
  const b=el("button",cls,label);
  if(symbol)b.insertAdjacentHTML("afterbegin",icon(symbol));
  b.onclick=fn;return b;
}
function art(t){
  const i=new Image();i.alt="";i.loading="lazy";
  i.decoding="async";i.src=isLab(t.id)?labArt(t.id):filmIndex.has(t.id)&&!extraOn()?"/art/0.webp":t.thumbnail||t.image||"/art/0.webp";i.onerror=()=>{i.onerror=null;i.src="/art/0.webp";};return i;
}
function field(hint,value="",limit=40){
  const n=el("input","field");n.placeholder=hint;n.setAttribute("aria-label",hint);n.value=value;n.maxLength=limit;return n;
}
function line(...nodes){const r=el("div","chips");r.append(...nodes);return r;}
const note=s=>el("p","note",s);
const heading=s=>el("h3","subhead",s);
const local=id=>!isLab(id)&&String(id).startsWith("local:");
const valid=id=>Number.isInteger(id)&&id>=0&&id<6||isAudio(id);
const format=n=>Math.floor(n/60)+":"+String(Math.floor(n%60)).padStart(2,"0");

const compact=({id,title,artist,duration})=>local(id)?{id,title:"Device audio",artist:"",duration}:{id,title,artist,duration};
export function setupStudio(api){
  const {read,save,randomKey,notify,state,details,tracks,songs,liked,rememberSong,playList,editQueue,toggleFavorite,expand}=api;
  const panel=$("panel"),sheet=$("sheet"),home=$("shelves"),intro=$("intro");
  const originals=tracks.map(t=>details(t.id));
  const signal=document.querySelector(".signal-line");
  for(const height of [10,16,29,15,12,23,36,55,28,15,24,45,66,37,22,13,26,40,21,14,8]){
    const bar=el("i");bar.style.height=height+"%";bar.style.animationDelay=-height*.03+"s";signal.append(bar);
  }
  let historyOn=false;
  const stored=read("duet-user",{});
  // Save only explicitly submitted profile fields. Never persist the session object.
  const profile=read("duet-profile-v1",{});
  const migrated=read("duet-previous-titles",[]);
  const legacyTitles=new Set(Array.isArray(migrated)?migrated:[]);
  const legacyCache=read("duet-catalog",[]);
  const previousLikes=read("duet-saved-songs",[]);
  for(const t of [...(Array.isArray(legacyCache)?legacyCache:[]),...(Array.isArray(previousLikes)?previousLikes.map(entry=>({...entry?.[1],id:entry?.[0]})):[])]){
    if(String(t?.id).startsWith("yt:")&&typeof t.title==="string")legacyTitles.add(t.title);
  }
  if(legacyTitles.size)save("duet-previous-titles",[...legacyTitles]);
  const array=value=>Array.isArray(value)?value:[];
  const strings=value=>array(value).filter(v=>typeof v==="string"&&v.trim());
  const data={
    lists:array(stored.lists).filter(l=>typeof l?.name==="string").map(l=>({name:l.name,ids:[...new Set(array(l.ids).filter(valid))].slice(0,queueLimit)})),
    artists:strings(stored.artists),queries:strings(stored.queries).slice(0,6),
    rooms:strings(stored.rooms).filter(v=>/^[A-HJ-NP-Z2-9]{6}$/.test(v)).slice(0,6),
    recent:array(stored.recent).filter(t=>valid(t?.id)).map(t=>({id:t.id,pos:Number.isFinite(t.pos)?Math.max(0,t.pos):0})).slice(0,40),
    seconds:Number.isFinite(stored.seconds)?Math.max(0,stored.seconds):0,
    name:strings([profile.name])[0]?.trim().slice(0,24)||"Guest "+Math.floor(Math.random()*900+100),
    photo:typeof profile.photo==="string"&&/^data:image\/jpeg;base64,[a-zA-Z0-9+/=]{1,5000}$/.test(profile.photo)?profile.photo:""
  };
  const store=()=>save("duet-user",data);
  let tab="home",discover={picks:[],india:[],archive:[]},sharing=false,view="",oldTrack,oldRoom;
  const cache=read("duet-catalog",[]);
  function remember(t){
    if(!valid(t?.id)||typeof t.id==="number")return;
    const prev=songs.get(t.id);
    if(prev&&!prev.needsLookup&&!t.image)return;
    rememberSong({...t,title:String(t.title||"Untitled"),artist:String(t.artist||"Unknown"),
      image:t.image||prev?.image||"/art/0.webp",needsLookup:!t.image,genre:sourceOf(t.id),source:sourceOf(t.id)});
  }
  array(cache).forEach(remember);
  store();
  function persist(){
    store();
    const ids=new Set([...liked,...data.recent.map(t=>t.id),...data.lists.flatMap(l=>l.ids)]);
    save("duet-catalog",[...ids].filter(id=>valid(id)&&typeof id==="string"&&!filmIndex.has(id)).map(details));
  }
  let panelSession=new AbortController();
  function clearPanel(){
    panelSession.abort();panelSession=new AbortController();
    panel.querySelector(".load-films")?.cleanup?.();
  }
  function open(title,type=""){
    clearPanel();
    sheet.classList.toggle("chat-sheet",type==="chat");
    sheet.classList.toggle("film-sheet",type==="collection");
    sheet.classList.toggle("preferences",type==="settings");
    $("pref-back")?.remove();
    $("options").close();view=type;$("panel-title").textContent=title;panel.replaceChildren();
    if(!sheet.open)sheet.showModal();
    sheet.scrollTop=0;
  }
  function close(){sheet.close();view="";}
  $("dismiss").onclick=close;
  sheet.onclose=()=>{if(!sheet.open){view="";clearPanel();if($("messages"))panel.replaceChildren();sheet.classList.remove("chat-sheet");}};
  function toast(msg){
    if(sheet.open){let n=$("feedback");if(!n){n=el("div","note");n.id="feedback";panel.prepend(n);}n.textContent=msg;}
    else notify(msg);
  }
  function search(q=""){
    go("search");
    if(q){$("query").value=q;$("music-form").requestSubmit();}
  }
  function play(t,rows=[t],position=0){
    close();resetSearch();playList(t.id,rows,position);
  }
  function row(t,items,extra,activate){
    const r=el("div","pick"),b=btn("",activate||(()=>play(t,items)),"pick-main");
    const text=el("span");text.append(el("strong","",t.title),el("small","",t.artist));
    b.append(art(t),text);b.title=t.title+" · "+t.artist;r.append(b);
    if(extra)r.append(extra);
    else if(!local(t.id)){const more=btn("",()=>actions(t),"mini","more");more.setAttribute("aria-label","Options for "+t.title);r.append(more);}
    return r;
  }
  function shelf(title,items,root=home,handler=null){
    if(!items.length)return;
    const box=el("section","shelf"),strip=el("div","strip");
    const h=heading(title);box.append(h,strip);
    const arrows=el("div","arrows");
    for(const d of [-1,1]){
      const a=btn("",()=>strip.scrollBy({left:strip.clientWidth*.85*d,behavior:"smooth"}),"mini","down");
      a.setAttribute("aria-label",d>0?"More "+title:"Previous "+title);arrows.append(a);
    }
    if(items.length>4)h.append(arrows);
    for(const t of items){
      const b=btn("",()=>handler?handler(t):play(t,items),"tile");
      const cover=el("div","tile-cover");cover.append(art(t));
      cover.insertAdjacentHTML("beforeend",icon("play"));
      b.append(cover,el("strong","",t.title),el("small","",t.artist));b.title=t.title+" · "+t.artist;strip.append(b);
    }
    root.append(box);
  }
  function coupleSongs(){
    const shared=state().room?.members.flatMap(m=>m.picks.map(t=>t.id))||[];
    return coupleMix([...shared,...[...liked].slice(-25),...data.recent.slice(0,12).map(t=>t.id)]);
  }
  function collection(title,items,subtitle,color=1,options={}){
    open(title,"collection");
    const hero=el("div","film-hero"),mosaic=el("div","film-covers"),meta=el("div","film-meta");
    hero.dataset.tone=color;
    const covers=[...new Map(items.map(t=>[t.image,t])).values()].slice(0,4);
    for(const t of covers)mosaic.append(art(extraOn()?{image:t.thumbnail||t.image}:originals[color]));
    const count=el("b"),about=el("span","",subtitle);
    meta.append(count,about);
    hero.append(mosaic,meta);
    const controls=el("div","film-controls"),tools=el("div","film-tools");
    const input=field("Filter by song, artist, film or year","",100);
    input.type="search";input.classList.add("film-filter");
    const list=el("div","film-list");
    let filtered=items,visible=0;
    function start(song,shuffle=false,invite=false){
      if(!song)return;
      if(!extraOn()&&String(song.id).startsWith("js:")){api.changeSource();return;}
      const r=state().room;
      if(r?.controls&&!r.isHost)return toast("Only the host can change playback.");
      const queue=filtered.slice();
      if(shuffle)for(let i=queue.length-1;i>0;i--){
        const j=Math.floor(Math.random()*(i+1));
        [queue[i],queue[j]]=[queue[j],queue[i]];
      }
      play(shuffle?queue[0]:song,queue);
      if(invite)$("room-primary").click();
    }
    const all=btn(state().room?"Play in room":"Play all",()=>start(filtered[0]),"pill chosen","play");
    const random=btn("Shuffle",()=>start(filtered[0],true),"pill","shuffle");
    const together=btn(state().room?"Invite":"Listen together",()=>state().room?(close(),$("room-primary").click()):start(filtered[0],false,true),"pill","users");
    controls.append(all,random,together);
    if(options.artist){
      const has=data.artists.includes(title);
      tools.append(btn(has?"Following":"Follow",()=>{
        data.artists=has?data.artists.filter(a=>a!==title):[title,...data.artists];store();render();artist(title);
      },"pill",has?"check":"plus"),btn("Search artist",()=>search(title),"pill","search"));
    }
    if(options.saved){
      tools.append(btn("Add songs",()=>search(),"pill","plus"),btn("Delete playlist",e=>{
        if(e.currentTarget.textContent!=="Confirm delete"){e.currentTarget.textContent="Confirm delete";return;}
        data.lists=data.lists.filter(l=>l!==options.saved);persist();render();close();
      }));
    }
    const stats=el("small","film-count");
    function page(){
      const end=Math.min(filtered.length,visible+48),frag=document.createDocumentFragment();
      list.querySelector(".load-films")?.remove();
      for(;visible<end;visible++){
        const t=filtered[visible];
        const remove=options.saved?btn("",()=>{
          options.saved.ids=options.saved.ids.filter(id=>id!==t.id);persist();render();playlist(options.saved);
        },"mini","close"):null;
        if(remove)remove.setAttribute("aria-label","Remove "+t.title);
        const r=row(t,filtered,remove,()=>start(t));
        r.dataset.id=t.id;
        const label=r.querySelector("small");
        label.textContent=t.artist;
        label.after(el("small","film-album",[t.album,t.year].filter(Boolean).join(" · ")));
        r.querySelector(".mini").before(el("small","film-time",format(t.duration)));
        frag.append(r);
      }
      list.append(frag);
      if(visible<filtered.length){
        const more=btn("More songs",page,"pill load-films","down");
        list.append(more);
        if("IntersectionObserver" in window){
          const observer=new IntersectionObserver(entries=>{
            if(entries.some(e=>e.isIntersecting)&&more.isConnected){
              observer.disconnect();page();
            }
          },{root:sheet,rootMargin:"240px"});
          observer.observe(more);
          more.onclick=()=>{observer.disconnect();page();};
          more.cleanup=()=>observer.disconnect();
        }
      }
    }
    function filter(){
      const terms=normalize(input.value).split(" ").filter(Boolean);
      filtered=terms.length?items.filter(t=>{
        const text=normalize([t.title,t.artist,t.album,t.year].join(" "));
        return terms.every(w=>text.includes(w));
      }):items;
      count.textContent=items.length.toLocaleString("en-IN")+" songs";
      stats.textContent=terms.length?filtered.length+" matches":"";
      all.disabled=random.disabled=!filtered.length;
      together.disabled=!filtered.length&&!state().room;
      visible=0;list.querySelector(".load-films")?.cleanup?.();list.replaceChildren();
      if(filtered.length)page();else list.append(note("No matches in this collection. Try a different spelling."));
    }
    input.oninput=filter;
    input.onkeydown=e=>{if(e.key==="Enter")input.blur();};
    panel.append(hero,controls);
    if(!extraOn())panel.append(btn("Enable music source",()=>api.changeSource(),"pill","plus"));
    if(tools.children.length)panel.append(tools);
    panel.append(input,stats,list);filter();
    $("catalog-dialog").addEventListener("close",()=>{
      if(hero.isConnected&&sheet.open&&extraOn())collection(title,items,subtitle,color,options);
    },{once:true,signal:panelSession.signal});
    if(options.fresh&&extraOn())recentFilmSongs().then(rows=>{
      if(!hero.isConnected||input.value||!rows.length||!extraOn())return;
      const songKey=t=>titleKey(t.title)+"|"+normalize(t.artist);
      const seen=new Set(items.map(songKey));
      const fresh=rows.filter(t=>!seen.has(songKey(t))&&seen.add(songKey(t)));
      if(fresh.length){
        const update=btn("Show "+fresh.length+" new releases",()=>{
          items=[...fresh,...items];update.remove();filter();
        },"pill","plus");
        controls.after(update);
      }
    }).catch(()=>{});
  }
  function discoverMix(){
    const strip=el("div","station-strip");
    for(const [title,subtitle,i,items] of sets){
      const card=btn("",()=>collection(title,items,subtitle,i,{fresh:title==="New Bollywood"}),"station");
      card.append(art(extraOn()?items[0]:originals[i]),el("strong","",title),el("small","",items.length.toLocaleString("en-IN")+" songs"));
      strip.append(card);
    }
    const couple=btn("",()=>collection("Couple Mix",coupleSongs(),"Romance picks from your taste and shared room likes",1),"station");
    couple.append(art(originals[1]),el("strong","","Couple Mix"),el("small","","Made for two"));
    strip.insertBefore(couple,strip.children[2]);
    home.append(heading("Bollywood collections"),strip);
  }
  function artistShelf(){
    const rail=el("div","station-strip artist-rail");
    for(const name of artists){
      const tracks=films.filter(t=>credited(t,name));
      if(!tracks.length)continue;
      const card=btn("",()=>artist(name),"artist-card");
      card.append(art(extraOn()?tracks[0]:originals[0]),el("strong","",name),el("small","",tracks.length+" songs"));
      rail.append(card);
    }
    for(const name of ["Atif Aslam"]){
      const profile=btn("",()=>artist(name),"artist-card");
      profile.append(art(originals[4]),el("strong","",name),el("small","","Search artist"));rail.append(profile);
    }
    home.append(heading("Featured artists"),rail);
  }
  function otherStations(){
    const groups=[
      ["Punjabi","On repeat",3,["Lover Diljit Dosanjh","Excuses AP Dhillon","Brown Munde","Softly Karan Aujla","Kina Chir"]],
      ["English pop","Big choruses",0,["Shape of You","Blinding Lights","Perfect Ed Sheeran","Levitating","As It Was"]],
      ["Late night","After hours",4,["Pal Pal","Husn Anuv Jain","Kasoor Prateek Kuhad","Ocean Eyes","Night Changes"]]
    ];
    const strip=el("div","station-strip");
    for(const [label,subtitle,i,titles] of groups){
      const card=btn("",()=>{
        open(label);
        panel.append(note("Choose a title to find playable versions across your enabled sources."));
        for(const q of titles)panel.append(btn(q,()=>search(q),"song-query","search"));
      },"station");
      card.append(art(originals[i]),el("strong","",label),el("small","",subtitle));
      strip.append(card);
    }
    home.append(heading("Explore by sound"),strip);
  }
  let dailyDate="",dailyCache=null;
  const dailySeed=read("mix-seed","")||randomKey();
  save("mix-seed",dailySeed);
  function daily(){
    const day=dailyDate=dayKey(),signature=day+"-"+extraOn()+"-"+labOn();
    const box=el("section","daily-zone");home.append(box);
    const saved=read("daily-mix",null);
    const previous=saved?.day===day?saved.previous:saved?.ids;
    function refresh(fresh=[]){
      if(!box.isConnected||signature!==dayKey()+"-"+extraOn()+"-"+labOn())return;
      const existing=dailyCache?.signature===signature?dailyCache:saved?.signature===signature?saved:null;
      if(existing?.tracks)existing.tracks.forEach(remember);
      let rows=existing?.ids?.map(details);
      if(!rows?.length||fresh.length&&!existing.fresh){
        rows=recommend({day,seed:dailySeed,films,fresh,picks:[...discover.india,...discover.picks,...originals],
          liked:[...liked].map(details),recent:data.recent.map(t=>details(t.id)),followed:data.artists,
          extra:extraOn(),lab:labOn(),previous:previous||[]});
        if(!rows.length)return;
        rows.forEach(remember);
        dailyCache={day,signature,previous:previous||[],ids:rows.map(t=>t.id),fresh:!!fresh.length,
          tracks:rows.filter(t=>typeof t.id==="string"&&!filmIndex.has(t.id)).map(t=>({
            id:t.id,title:t.title,artist:t.artist,duration:t.duration,image:t.image,album:t.album}))};
        save("daily-mix",dailyCache);
      }
      const card=btn("",()=>play(rows[0],rows),"daily");
      card.setAttribute("aria-label","Play Daily Mix");
      const covers=el("span","daily-art");
      rows.slice(0,4).forEach(t=>covers.append(art(t)));
      const title=el("span");
      title.append(el("small","",new Date().toLocaleDateString("en-IN",{weekday:"short",day:"numeric",month:"short"})+" · For you"),
        el("strong","","Daily Mix"),el("span","",rows.length+" songs · "+(liked.size||data.recent.length?"Inspired by your listening":"New picks every day")));
      card.append(covers,title);card.insertAdjacentHTML("beforeend",icon("play"));
      box.replaceChildren(card);
      shelf("Today’s picks",rows.slice(0,8),box,t=>play(t,rows));
      const all=btn("See all",()=>{
        open("Today’s picks","daily");
        panel.append(note("A fresh selection each day, based on your likes, recent plays and followed artists."),
          line(btn("Play mix",()=>play(rows[0],rows),"pill chosen","play"),btn("Save playlist",()=>saveList(rows.map(t=>t.id)),"pill","plus")));
        for(const t of rows)panel.append(row(t,rows));
      },"text-link");
      box.querySelector(".subhead").append(all);
    }
    refresh();
    if(extraOn()&&!((dailyCache?.signature===signature&&dailyCache.fresh)||(saved?.signature===signature&&saved.fresh))){
      freshSongs().then(rows=>{if(rows.length&&!box.matches(":active")&&!box.contains(document.activeElement))refresh(rows);}).catch(()=>{});
    }
  }
  function updateDay(){
    if(!document.hidden&&tab==="home"&&dailyDate&&dailyDate!==dayKey())render();
  }
  setInterval(updateDay,30000);
  document.addEventListener("visibilitychange",updateDay);
  function listeningStats(days=7){
    open("Your listening","stats");
    if(!historyOn){panel.append(note("Listening stats are off. You can allow them for this session."),btn("Privacy & data",privacy));return;}
    let log={};
    try{log=JSON.parse(window.prompt("duet-stats","read"))||{};}catch{}
    const stats=rollingStats(log,days);
    const duration=ms=>ms<60000?Math.floor(ms/1000)+" sec":ms<3600000?Math.floor(ms/60000)+" min":Math.floor(ms/3600000)+" h "+Math.floor(ms/60000)%60+" min";
    const tabs=line(...[7,30].map(n=>btn("Last "+n+" days",()=>listeningStats(n),"pill"+(days===n?" chosen":""))));
    const graph=el("div","listen-graph");
    const peak=Math.max(1,...stats.days.map(d=>d.ms));
    for(const day of stats.days){
      const bar=el("i");bar.style.height=Math.max(3,day.ms/peak*100)+"%";
      bar.title=day.key+" · "+duration(day.ms);bar.setAttribute("aria-label",bar.title);graph.append(bar);
    }
    const card=el("section","listen-card");
    card.append(el("strong","",duration(stats.total)),note(stats.tracks.length+" different songs · "+stats.days.filter(d=>d.ms).length+" active days"),
      graph,el("small","",stats.days[0].key+"  —  Today"));
    panel.append(tabs,card,heading("Most listened"));
    if(!stats.tracks.length)panel.append(note("Play a song to start your chart. It includes screen-off listening from this version onwards."));
    stats.tracks.slice(0,6).forEach((t,i)=>{
      const item=el("div","listen-song"),label=el("span");
      label.append(el("strong","",t.title),el("small","",t.artist));
      item.append(el("b","",String(i+1)),label,el("small","",duration(t.ms)));panel.append(item);
    });
    panel.append(note("Listening time stays in memory for this session."));
    if(stats.total)panel.append(btn("Clear listening stats",()=>{
      if(window.confirm("Clear listening stats on this phone?")){window.prompt("duet-stats","clear");listeningStats(days);}
    },"pill"));
  }
  function releaseShelf(){
    if(!extraOn())return;
    const section=el("section","latest-songs");
    const display=el("div");
    const show=btn("View all",()=>search("Latest songs"),"text-link");
    const h=heading("New releases");
    h.append(show);
    section.append(h,display);home.append(section);
    display.append(note("Checking for new music…"));
    function unavailable(){
      if(!section.isConnected||!extraOn())return;
      display.replaceChildren(note("New releases unavailable right now. Song search is still available."));
      show.textContent="Retry";
      show.onclick=()=>loadFresh(true);
    }
    async function loadFresh(refresh=false){
      show.disabled=refresh;
      try{
        const songs=await freshSongs(refresh);
        if(!section.isConnected)return;
        if(!extraOn()){section.remove();return;}
        if(!songs.length)return unavailable();
        display.replaceChildren();
        show.textContent="View all";show.onclick=()=>search("Latest songs");
        shelf("New releases",songs.slice(0,12),display,t=>play(t,songs.slice(0,50)));
        const inner=display.querySelector(".subhead");
        const arrows=inner?.querySelector(".arrows");
        if(arrows)h.append(arrows);
        inner?.remove();
      }catch{unavailable();}finally{show.disabled=false;}
    }
    loadFresh();
  }
  function renderMoods(){
    home.append(heading("Pick a mood"));
    const grid=el("div","moods");
    for(const [name,code,i,description] of moods){
      const items=forMood(code);
      const b=btn("",()=>collection(name,items,description,i),"mood");
      b.append(el("strong","",name),el("small","",items.length+" songs"),art(originals[i]));grid.append(b);
    }
    home.append(grid);
  }
  function recent(){
    if(!data.recent.length)return;
    const items=data.recent.map(x=>details(x.id));
    shelf("Jump back in",items,home,t=>play(t,items,data.recent.find(x=>x.id===t.id).pos||0));
  }
  function suggestions(){
    const favorites=[...liked].map(details);
    const source=[...discover.picks,...discover.india,...originals];
    const artists=[...data.artists,...favorites.map(t=>t.artist),...data.recent.slice(0,5).map(t=>details(t.id).artist)];
    return source.filter(t=>!liked.has(t.id)).sort((a,b)=>Number(artists.includes(b.artist))-Number(artists.includes(a.artist)));
  }
  function shortcut(title,detail,symbol,action){
    const b=btn("",action,"shortcut",symbol);
    const meta=el("span");meta.append(el("strong","",title),el("small","",detail));b.append(meta);
    return b;
  }
  function shortcuts(...buttons){
    const list=el("div","quick-links");list.append(...buttons);return list;
  }
  function render(){
    const room=state().room,card=$("room-card");
    if(tab!=="rooms"&&card.parentNode!==$("rail"))$("rail").prepend(card);
    intro.replaceChildren();home.replaceChildren();
    document.body.dataset.tab=tab;
    $("page-name").textContent={home:"Made for you",search:"Search",rooms:"Listening rooms",library:"Your library"}[tab];
    for(const [i,key] of ["home","search","rooms","library"].entries()){
      const n=document.querySelectorAll("nav .nav")[i];n.classList.toggle("active",key===tab);n.setAttribute("aria-pressed",String(key===tab));
    }
    $("profile").replaceChildren(avatar(data),el("span","",data.name));
    $("collection").hidden=tab!=="home";
    const likedLink=shortcut("Liked tracks",liked.size+" saved","heart",likes);
    const historyLink=shortcut("History","Recently played","clock",historyView);
    const queueLink=shortcut(room?"Shared queue":"Queue","Up next","queue",fullQueue);
    if(tab==="home"){
      home.append(shortcuts(likedLink,historyLink,queueLink,shortcut(room?"Room chat":"Listen together",room?room.code:"Create or join","headphones",()=>room?chat():go("rooms"))));
      const last=data.recent[0];
      if(last&&last.pos>5){
        const t=details(last.id);
        const resume=btn("Resume "+t.title+" · "+format(last.pos),()=>play(t,data.recent.map(x=>details(x.id)),last.pos),"resume","play");home.append(resume);
      }
      daily();
      recent();
      discoverMix();renderMoods();artistShelf();otherStations();
      shelf("Hindi & Punjabi picks",discover.india);
      shelf(discover.trending?"Trending on Audius":"Duet originals",discover.picks.length?discover.picks:originals);
      if(data.recent.length||liked.size)shelf("More for you",suggestions().slice(0,8));
      shelf("From the archives",discover.archive);
    }else if(tab==="search"){
      if(data.queries.length){
        const recentTitle=heading("Recent searches");
        recentTitle.append(btn("Clear",()=>{data.queries=[];store();render();},"clear-recent"));
        home.append(recentTitle,line(...data.queries.map(q=>btn(q,()=>search(q),"pill","clock"))));
      }
      releaseShelf();
      discoverMix();
      renderMoods();artistShelf();otherStations();
      home.append(heading("Popular searches"),line(...["Hindi","Punjabi","Arijit Singh","Kishore Kumar","English pop","Lo-fi","Old songs"].map(q=>btn(q,()=>search(q)))));
      shelf("Try these",discover.picks.length?discover.picks:originals);shelf("From the archives",discover.archive);
    }else if(tab==="rooms"){
      intro.append(card);
      if(room){
        home.append(heading("In this room"),shortcuts(shortcut("Room chat","Send a message","chat",chat),queueLink,
          shortcut("Duo Mix","Shared favorites","heart",duo),shortcut("Room playlist","Pick songs together","stack",roomPlaylist)));
      }else{
        const steps=el("div","room-steps");
        for(const [symbol,title,detail] of [["link","Share your invite","Create a room, then send its link or six-character code."],["headphones","Play in sync","Friends can pause, skip and add tracks to the same queue."]]){
          const step=el("div");step.innerHTML=icon(symbol);
          const copy=el("div");copy.append(el("strong","",title),note(detail));step.append(copy);steps.append(step);
        }
        home.append(steps);
        if(data.rooms.length)home.append(heading("Recent rooms"),line(...data.rooms.map(code=>btn(code,()=>{
          $("room-secondary").click();$("code").value=code;$("code").dispatchEvent(new Event("input"));
        },"pill","radio"))));
      }
      home.append(heading("Listen from your devices"),note("Pick the same audio file on both devices to play it in sync."),btn("Choose from Library",()=>go("library"),"pill","stack"));
    }else{
      const stats=el("div","library-stats");
      for(const [n,label] of [[Math.floor(data.seconds/60),"Minutes"],[liked.size,"Liked"],[data.lists.length,"Playlists"]]){
        const col=el("div");col.append(el("strong","",String(n)),el("small","",label));stats.append(col);
      }
      intro.append(stats);
      home.append(btn("Listening stats · 7 & 30 days",()=>listeningStats(),"list-link","wave"));
      home.append(shortcuts(likedLink,historyLink,queueLink,shortcut("Settings","Profile & sound","settings",prefs)));
      const lists=heading("Playlists");lists.append(btn("New playlist",()=>saveList([]),"pill","plus"));home.append(lists);
      for(const list of data.lists)home.append(btn(list.name+" · "+list.ids.length+(list.ids.length===1?" track":" tracks"),()=>playlist(list),"list-link","stack"));
      if(!data.lists.length)home.append(note("Start a playlist from scratch or save your current queue."));
      home.append(btn("Save queue",()=>saveList(queueIds()),"pill","queue"));
      if(data.artists.length)home.append(heading("Following"),line(...data.artists.map(a=>btn(a,()=>artist(a)))));
      deviceFiles();recent();
      if(legacyTitles.size)home.append(heading("Find audio for previous titles"),note("Tap a saved title to search for an available recording."),line(...[...legacyTitles].map(title=>btn(title,()=>search(title.slice(0,120))))));
    }
  }
  $("mix-list").onclick=()=>{
    open("After Hours");
    panel.append(note("Duet FM Originals · 6 tracks"),btn("Play mix",()=>play(originals[0],originals),"pill chosen","play"),...originals.map(t=>row(t,originals)));
  };
  function go(key){
    $("options").close();close();expand(false);resetSearch();
    tab=key;render();window.scrollTo(0,0);
  }
  for(const [id,key] of Object.entries({discover:"home","search-tab":"search","rooms-tab":"rooms","library-tab":"library"}))$(id).onclick=()=>go(key);
  document.querySelector(".brand").onclick=e=>{e.preventDefault();go("home");};
  $("likes").onclick=likes;$("history").onclick=historyView;$("prefs").onclick=$("profile").onclick=prefs;
  $("queue-nav").onclick=$("queue-button").onclick=fullQueue;
  $("queue-button").setAttribute("aria-haspopup","dialog");
  $("queue-button").setAttribute("aria-controls","sheet");
  $("queue-button").removeAttribute("aria-expanded");
  $("play-settings").onclick=prefs;$("open-chat").onclick=chat;
  $("to-list").onclick=()=>chooseList(details(state().track));
  $("artist").onclick=()=>artist(details(state().track).artist);
  $("artist").style.cursor="pointer";
  $("listen").onclick=()=>state().room?chat():$("room-primary").click();
  $("find").onclick=()=>search();
  function likes(){
    open("Liked tracks","likes");
    const rows=Array.from(liked,details).reverse();
    panel.append(...rows.map(t=>row(t,rows)));
    if(!rows.length)panel.append(note("Tap the heart in Now Playing to save a song here."));
  }
  function historyView(){
    open("Listening history");
    if(!historyOn){panel.append(note("History is off. You can allow it for this session."),btn("Privacy & data",privacy));return;}
    const items=data.recent.map(t=>details(t.id));
    if(items.length)panel.append(btn("Clear history",()=>{data.recent=[];persist();render();historyView();}));
    else panel.append(note("Songs you play will appear here."));
    panel.append(...items.map(t=>row(t,items)));
  }
  function artist(name){
    const catalog=films.filter(t=>credited(t,name));
    if(catalog.length)return collection(name,catalog,"Artist collection",3,{artist:true});
    open(name);
    const credits=name.split(", ").filter(a=>films.some(t=>credited(t,a)));
    if(credits.length)panel.append(line(...credits.map(a=>btn(a,()=>artist(a)))));
    const has=data.artists.includes(name);
    panel.append(line(btn(has?"Following":"Follow artist",()=>{
      data.artists=has?data.artists.filter(n=>n!==name):[name,...data.artists];store();render();artist(name);
    }),btn("Search artist",()=>search(name.slice(0,120)))));
    const rows=[...originals,...Array.from(songs.keys(),details)].filter(t=>t.artist===name);
    if(!rows.length)panel.append(note("No matching recordings saved yet. Search your enabled sources for this artist."));
    panel.append(...rows.map(t=>row(t,rows)));
  }
  function saveList(ids){
    if(ids.some(local))return toast("Device files are available only for this session.");
    open("Save playlist");const input=field("Playlist name",state().room?"Room "+state().room.code:"");
    panel.append(input,btn("Save",()=>{
      if(!input.value.trim())return toast("Enter a name.");
      const list={name:input.value.trim(),ids:[...new Set(ids)]};
      data.lists.unshift(list);persist();render();playlist(list);
    },"pill chosen"));
    input.onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing)input.nextElementSibling.click();};
  }
  function chooseList(t){
    if(local(t.id))return toast("Device tracks are temporary.");
    remember(t);open("Add to playlist");
    panel.append(btn("New playlist",()=>saveList([t.id]),"pill","plus"));
    for(const list of data.lists)panel.append(btn(list.name,()=>{
      if(list.ids.includes(t.id))return toast("Already in this playlist.");
      if(list.ids.length>=queueLimit||!filmIndex.has(t.id)&&list.ids.filter(id=>!filmIndex.has(id)).length>=50)return toast("Playlist full. Start another playlist.");
      list.ids.push(t.id);persist();render();playlist(list);
    },"list-link","stack"));
  }
  function playlist(list){
    open(list.name);
    const rows=list.ids.map(details);
    if(rows.length>50)return collection(list.name,rows,"Saved playlist",2,{saved:list});
    if(rows.length)panel.append(btn(state().room?"Play in room":"Play all",()=>play(rows[0],rows),"pill chosen","play"));
    panel.append(btn("Add songs",()=>search()),note("Use + next to a search result and choose Add to playlist."));
    for(const t of rows)panel.append(row(t,rows,btn("",()=>{list.ids=list.ids.filter(id=>id!==t.id);persist();render();playlist(list);},"mini","close")));
    panel.append(btn("Delete playlist",e=>{
      if(e.currentTarget.textContent!=="Confirm delete"){e.currentTarget.textContent="Confirm delete";return;}
      data.lists=data.lists.filter(l=>l!==list);persist();render();close();
    }));
  }
  function queueIds(){
    const {track,order}=state(),index=order.indexOf(track);
    return index<0?[]:order.slice(index);
  }
  async function enqueue(t,next){
    remember(t);
    const ids=queueIds().filter(id=>id!==t.id);
    if(next)ids.splice(1,0,t.id);else ids.push(t.id);
    close();if(await editQueue(ids))notify(next?"Playing next":"Added to queue");
  }
  function actions(t){
    remember(t);open(t.title);
    panel.append(note(t.artist||"Unknown artist"));
    if(state().room)panel.append(btn("Add to room playlist",async()=>{
      if(await social("add",compact(t)))roomPlaylist();
    },"pill","stack"));
    if(t.id!==state().track)panel.append(line(btn("Play next",()=>enqueue(t,true),"pill chosen"),btn("Add to queue",()=>enqueue(t,false),"pill","plus")));
    panel.append(line(btn(liked.has(t.id)?"Unlike":"Like",()=>{toggleFavorite(t.id);persist();actions(t);},"pill","heart"),
      btn("Add to playlist",()=>chooseList(t)),btn("View artist",()=>artist(t.artist)),btn("Similar songs",()=>search(t.artist.split(/ · |,| & /)[0].slice(0,120)))));
  }
  function queue(){
    const ids=queueIds();if(!ids.length)return;
    const box=$("rail-queue"),rows=ids.map(details);
    box.replaceChildren(heading("Up next"),btn("Edit queue",fullQueue,"text-link"));
    for(const t of rows.slice(1,7))box.append(row(t,rows));
    if(ids.length<2)box.append(note("Use + in Search to add music."));
    if(view==="queue")fullQueue();
  }
  function fullQueue(){
    const ids=queueIds(),rows=ids.map(details);
    open(state().room?"Shared queue":"Your queue","queue");
    panel.append(line(btn("Add songs",()=>search(),"pill chosen","plus"),btn("Save playlist",()=>saveList(ids))));
    if(state().room)panel.append(note("Edits are live for everyone. Save a copy to keep this mix in your library."));
    let cursor=0;
    function moreQueue(){
      const end=Math.min(cursor+50,rows.length);
      rows.slice(cursor,end).forEach((t,offset)=>{
      const i=cursor+offset;
      const controls=el("div","edits");
      const change=async j=>{
        const copy=ids.slice();copy.splice(i,1);if(j!==null)copy.splice(j,0,t.id);
        if(!await editQueue(copy))toast("Couldn't edit. Check host controls and try again.");
      };
      if(!i)panel.append(heading("Now playing"));
      if(i===1)panel.append(heading("Up next"));
      if(i>1)controls.append(btn("",()=>change(i-1),"mini up","down"));
      if(i&&i<rows.length-1)controls.append(btn("",()=>change(i+1),"mini","down"));
      if(i)controls.append(btn("",()=>change(null),"mini","close"));
      for(const b of controls.children)b.setAttribute("aria-label",b.classList.contains("up")?"Move up":b===controls.lastChild?"Remove":"Move down");
      panel.append(row(t,rows,controls,()=>{if(i)play(t,rows);else{close();expand();}}));
      });
      cursor=end;
      if(cursor<rows.length)panel.append(btn("More · "+(rows.length-cursor)+" remaining",e=>{e.currentTarget.remove();moreQueue();}));
    }
    moreQueue();
  }

  function avatar(m){
    const a=el("b","avatar",Array.from(m.name.trim())[0]?.toUpperCase()||"");
    if(m.photo)a.replaceChildren(art({image:m.photo}));return a;
  }
  function invite(url){
    const code=qr(0,"M");code.addData(url);code.make();
    const img=new Image();img.src=code.createDataURL(4,16);img.alt="Scan to join";
    $("qr").replaceChildren(img);
    $("whatsapp").href="https://wa.me/?text="+encodeURIComponent("Listen together on Duet FM · "+url.split("#")[0]);
    $("whatsapp").textContent="Share music-only link on WhatsApp";
  }
  async function social(op="hello",value){
    try{
      await api.social({op,value,picks:sharing?[...liked].filter(valid).slice(-3).map(id=>compact(details(id))):[]});
      return true;
    }catch(e){if(op!=="hello"&&op!=="leave"&&state().room)roomAlert(e.message);return false;}
  }
  let legacyStart=0;
  let seenPeople=null,entries=new Map(),latest=0,unread=0,draft="",moreHistory=false,chatSession="",alertTimer;
  function roomAlert(message,openChat=false){
    clearTimeout(alertTimer);
    $("room-alert")?.remove();
    const alert=el(openChat?"button":"div",openChat?"room-alert chat-alert":"room-alert",message);
    alert.id="room-alert";
    if(openChat){
      alert.type="button";alert.onclick=chat;alert.setAttribute("aria-live","polite");
      alert.setAttribute("aria-label",message+". Open room chat");
    }else alert.setAttribute("role","status");
    (document.querySelector("dialog[open]")||document.body).append(alert);
    alertTimer=setTimeout(()=>alert.remove(),4200);
  }
  function clearConversation(){
    legacyStart=0;entries.clear();seenPeople=null;latest=unread=0;draft="";moreHistory=false;chatSession="";
    clearTimeout(alertTimer);$("room-alert")?.remove();$("room-chat")?.remove();
    chatBadge();
    if(["chat","duo","collab"].includes(view)||$("messages")){
      close();panel.replaceChildren();sheet.classList.remove("chat-sheet");
    }
  }
  function chatBadge(){
    const text=$("room-chat")?.querySelector("span");
    if(text)text.textContent=unread?"Room chat · "+unread+" unread":"Room chat · "+(state().room?.members.length||1)+" listening";
    for(const id of ["open-chat","rooms-tab"]){
      const button=$(id);
      if(unread)button.dataset.count=unread>99?"99+":String(unread);
      else button.removeAttribute("data-count");
      button.setAttribute("aria-label",(id==="rooms-tab"?"Rooms":"Room & chat")+(unread?", "+unread+" unread":""));
    }
  }
  function markRead(){
    const r=state().room;
    if(!r||document.hidden||!sheet.open||view!=="chat")return;
    unread=0;chatBadge();
    document.querySelector("#room-alert.chat-alert")?.remove();
    if(window.duetNative)window.prompt("duet-chat-read",JSON.stringify({code:r.code,through:latest}));
  }
  function roomChanged(first){
    const r=state().room;
    if(!r||oldRoom!==r.code)clearConversation();
    if(first&&r){
      // Older deployments return the last messages even to the join preview.
      if(!r.chatSession)legacyStart=r.serverTime||Date.now();
      social();
    }
    if(oldRoom!==r?.code){oldRoom=r?.code;if(tab!=="search")render();}
    if(!r){sharing=false;return;}
    const self=r.members.find(m=>m.id===r.me);
    if(self&&chatSession&&self.joined&&chatSession!==self.joined){
      entries.clear();latest=unread=0;draft="";moreHistory=false;
      if(view==="chat")chat();
    }
    if(self?.joined)chatSession=self.joined;
    const people=new Map(r.members.map(m=>[m.id,m.joined||m.id]));
    let joined=seenPeople?r.members.filter(m=>m.id!==r.me&&seenPeople.get(m.id)!==people.get(m.id)):[];
    seenPeople=people;
    if(!$("room-chat")){
      const button=btn("",chat,"pill room-chat","chat");
      button.id="room-chat";button.append(el("span"));$("room-card").append(button);
    }
    const active=view==="chat"&&sheet.open&&!document.hidden;
    const now=(r.chat||[]).filter(m=>r.chatSession||m.at>legacyStart),newMessages=[];
    if(!entries.size)moreHistory=!!r.hasEarlier;
    const before=latest;
    for(const m of now){
      const seq=m.seq||m.at;
      if(!first&&seq>before&&m.id!==r.me&&!entries.has(seq))newMessages.push(m);
      entries.set(seq,m);latest=Math.max(latest,seq);
    }
    let fresh=newMessages.length;
    let nativeCount;
    if(window.duetNative){
      try{
        // The service deduplicates foreground and screen-off events. No plaintext crosses this bridge.
        const events=JSON.parse(window.prompt("duet-members",JSON.stringify({code:r.code,me:r.me,version:r.version,together:!!r.together,
          members:r.members.map(({id,name,joined})=>({id,name,joined})),privateChat:api.canChat()?1:0,
          chatVisible:active,chat:now.map(({id,seq})=>({id,seq}))})));
        const names=Array.isArray(events)?events:events?.names;
        if(Array.isArray(names))joined=names.map(name=>({name}));
        if(Number.isInteger(events?.unread)&&Number.isInteger(events.fresh)){
          nativeCount=events.unread;fresh=events.fresh;
        }
      }catch{}
    }
    unread=active?0:nativeCount??(unread+fresh);
    chatBadge();
    if(view==="chat")updateChat();
    if(view==="collab")roomPlaylist();
    if(view==="duo")duo();
    if(joined.length)roomAlert(joined.length===1?joined[0].name+" joined the room":joined.length+" listeners joined the room");
    if(!active&&!document.hidden&&fresh&&unread){
      const count=unread+(unread===1?" new message":" new messages");
      roomAlert((newMessages.at(-1)?.name||"Room chat")+" · "+count,true);
    }
  }
  function updateChat(){
    const r=state().room;if(!r||view!=="chat")return;
    const people=$("people"),messages=$("messages"),tools=$("room-tools");
    if(!messages)return;
    const members=[...r.members].sort((a,b)=>Number(b.host)-Number(a.host)||a.id.localeCompare(b.id));
    const roster=JSON.stringify(members.map(m=>[m.id,m.name,m.photo,m.host]));
    if(people.roster!==roster){
      people.roster=roster;people.replaceChildren();
      for(const m of members){
        const person=el("span","person");
        person.append(avatar(m),el("span","",(m.id===r.me?"You":m.name)+(m.host?" · Host":"")));people.append(person);
      }
    }
    const rows=[...entries.values()].sort((a,b)=>(a.seq||a.at)-(b.seq||b.at));
    const key=[chatSession,rows.length,rows[0]?.seq,rows.at(-1)?.at,moreHistory,roster].join("/");
    if(messages.snapshot!==key){
      const atEnd=messages.scrollHeight-messages.scrollTop-messages.clientHeight<60;
      const first=!messages.snapshot;
      const oldTop=messages.scrollTop,oldHeight=messages.scrollHeight;
      messages.snapshot=key;messages.replaceChildren();
      if(moreHistory&&rows.length){
        const earlier=btn("Earlier messages",async()=>{
          earlier.disabled=true;
          try{
            const reply=await api.history(rows[0].seq);
            if(!reply||!earlier.isConnected||reply.members.find(m=>m.id===r.me)?.joined!==chatSession)return;
            reply.chat.forEach(m=>entries.set(m.seq,m));moreHistory=reply.hasEarlier;
            messages.prepending=true;updateChat();
          }catch{roomAlert("Could not load earlier messages.");}finally{earlier.disabled=false;}
        },"older-chat");messages.append(earlier);
      }
      if(!rows.length){
        const empty=el("div","chat-empty");empty.insertAdjacentHTML("afterbegin",icon("chat"));
        empty.append(el("strong","","Start the conversation"),el("span","","Say hi or send a reaction while you listen."));messages.append(empty);
      }
      let previous="";
      for(const m of rows){
        const mine=m.id===r.me,grouped=previous===m.id;
        const msg=el("article","chat-line"+(mine?" mine":"")+(grouped?" grouped":""));
        if(!mine&&!grouped)msg.append(avatar(members.find(p=>p.id===m.id)||m));
        const bubble=el("div","bubble");
        if(!mine&&!grouped)bubble.append(el("strong","",m.name));
        bubble.append(el("span","",m.text),el("time","",new Date(m.at).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})));
        msg.append(bubble);messages.append(msg);previous=m.id;
      }
      if(messages.prepending)messages.scrollTop=oldTop+messages.scrollHeight-oldHeight;
      else if(first||atEnd||rows.at(-1)?.id===r.me)messages.scrollTop=messages.scrollHeight;
      else messages.scrollTop=oldTop;
      messages.prepending=false;
    }
    const toolsKey=[r.votes.length,r.members.length,r.controls,r.locked,r.isHost,r.canEnd].join("/");
    if(tools.snapshot===toolsKey)return;
    tools.snapshot=toolsKey;
    const menu=el("details","chat-menu"),summary=el("summary","pill","•••");
    summary.setAttribute("aria-label","Room controls");
    const choices=el("div","chat-choices");menu.append(summary,choices);
    tools.replaceChildren(btn("Room playlist",roomPlaylist),btn("Queue",fullQueue),btn("Invite",()=>{close();$("room-primary").click();}),menu);
    choices.append(btn("Duo Mix",duo),btn("Vote skip · "+r.votes.length+"/"+(Math.floor(r.members.length/2)+1),()=>social("vote")));
    if(r.isHost)choices.append(btn(r.locked?"Unlock room":"Lock room",()=>social("lock",!r.locked)),
      btn(r.controls?"Allow everyone":"Host controls only",()=>social("controls",!r.controls)));
    choices.append(btn("Leave",()=>api.leave()));
    if(r.isHost&&r.controls)choices.append(note("Leaving lets everyone control playback."));
    if(r.canEnd)choices.append(btn("End room",()=>{
      menu.open=false;
      const confirm=el("div","end-confirm");
      confirm.append(el("strong","","End this room for everyone?"),note("The room code will stop working and all chat messages will be deleted."),
        line(btn("Cancel",()=>confirm.remove()),btn("End and delete chat",async()=>{
          if(!await api.endRoom())roomAlert("Could not close the room. Try again.");
        },"pill danger")));
      panel.append(confirm);
    },"pill danger"));
  }
  function chat(){
    const r=state().room;
    if(!r){go("rooms");return;}
    for(const dialog of document.querySelectorAll("dialog[open]"))if(dialog!==sheet)dialog.close();
    open("Room chat","chat");markRead();
    const small=el("small","chat-code",r.code);$("panel-title").append(small);
    const people=el("div");people.id="people";people.setAttribute("aria-label","Listening together");
    const messages=el("div");messages.id="messages";messages.setAttribute("role","log");messages.setAttribute("aria-live","polite");
    const input=field("Write a message",draft,240),form=el("form","composer");
    input.setAttribute("aria-label","Message");input.enterKeyHint="send";input.autocomplete="off";input.spellcheck=false;input.setAttribute("autocorrect","off");
    input.oninput=()=>{draft=input.value;};
    const send=el("button","chat-send","Send");send.type="submit";form.append(input,send);
    form.onsubmit=async e=>{
      e.preventDefault();const value=input.value.trim();if(!value||send.disabled)return;
      input.value=draft="";send.disabled=true;
      const ok=await social("chat",value);
      if(!ok&&input.isConnected&&!input.value)input.value=draft=value;
      send.disabled=false;
    };
    const tools=line();tools.id="room-tools";
    const reactions=line(...["💜","🔥","🙌","😍","🎧","😂"].map(t=>btn(t,()=>social("chat",t),"reaction")));
    reactions.classList.add("chat-reactions");
    const enabled=api.canChat();
    if(!enabled){
      input.disabled=send.disabled=true;
      input.placeholder="Private link required";
      for(const b of reactions.querySelectorAll("button"))b.disabled=true;
    }
    panel.append(people,tools,messages,reactions,form,el("small","chat-info",enabled?"End-to-end encrypted · Only share your invite link with trusted friends.":"Music only · Rejoin with the host’s full private link to chat."));
    updateChat();
    requestAnimationFrame(()=>{if(messages.isConnected)messages.scrollTop=messages.scrollHeight;});
  }
  document.addEventListener("visibilitychange",markRead);
  function roomPlaylist(){
    const r=state().room;if(!r)return;
    open("Room playlist","collab");
    const rows=(r.playlist||[]).map(t=>{remember(t);return details(t.id);});
    panel.append(note("Build a playlist together without interrupting playback. Use + in Search to add tracks. Everyone in this room can edit it."),
      line(btn("Find songs",()=>search(),"pill","search"),btn("Add current song",()=>social("add",compact(details(state().track))),"pill","plus")));
    if(rows.length)panel.append(line(btn("Play together",()=>play(rows[0],rows),"pill chosen","play"),
      btn("Save a copy",()=>saveList(rows.map(t=>t.id)))));
    for(const t of rows){
      const remove=btn("",()=>social("remove",compact(t)),"mini","close");
      remove.setAttribute("aria-label","Remove "+t.title);panel.append(row(t,rows,remove));
    }
  }
  function duo(){
    open("Duo Mix","duo");
    const r=state().room;if(!r)return;
    const groups=r.members.filter(m=>m.picks.length).sort((a,b)=>Number(b.host)-Number(a.host)||a.id.localeCompare(b.id));
    panel.append(note("Each person can share their last three likes with this room. Start the mix to replace the shared queue."),
      btn(sharing?"Stop sharing likes":"Share my last 3 likes",async()=>{
        sharing=!sharing;if(!await social())sharing=!sharing;if(state().room)duo();
      }),btn("Refresh mix",duo));
    const mixed=[];
    for(let i=0;i<3;i++)for(const m of groups){
      const t=m.picks[i];if(t&&!mixed.some(x=>x.id===t.id)){remember(t);mixed.push(details(t.id));}
    }
    if(groups.length>1)panel.append(btn("Play mix",()=>play(mixed[0],mixed),"pill chosen","play"));
    else panel.append(note("Two listeners need to share likes to start a Duo Mix."));
    panel.append(...mixed.map(t=>row(t,mixed)));
  }
  function fileButton(title,accept,use,multiple=false){
    const input=el("input");input.type="file";input.accept=accept;input.multiple=multiple;input.hidden=true;
    input.onchange=async()=>{try{for(const f of input.files)await use(f);}catch{toast("Couldn't read this file.");}};
    return btn(title,()=>input.click(),"pill","plus");
  }
  const files=[];
  function registerFile(row){
    if(!local(row.id))return;
    const t={...row,onDevice:true,image:"/art/4.webp",genre:"Device",artist:"On this device"};
    const index=files.findIndex(f=>f.id===t.id);
    if(index<0)files.push(t);else files[index]=t;
    const match=state().track===t.id;
    songs.set(t.id,t);
    if(match)api.fileLoaded(t.id);
    if(tab==="library")render();
  }
  function reportMatch(ids){
    const {room,track}=state();
    if(room&&local(track))notify(ids.includes(track)?"Matched · Synced with room":"Different file. Choose the exact same copy as your friend.");
  }
  if(state().native)window.nativeFiles=rows=>{
    rows.forEach(registerFile);reportMatch(rows.map(r=>r.id));
  };
  function pickFile(){
    if(state().native){
      if(window.prompt("duet-pick","{}")!=="ok")notify("Could not open the audio picker.");
      return;
    }
    const input=el("input");input.type="file";input.accept="audio/*,.flac,.mp3,.m4a";input.multiple=true;
    input.onchange=async()=>{
      const ids=[];
      for(const f of Array.from(input.files).slice(0,50)){
        try{
          if(!crypto.subtle)throw Error();
          const fingerprint=await crypto.subtle.digest("SHA-256",await f.arrayBuffer());
          const id="local:"+Array.from(new Uint8Array(fingerprint),b=>b.toString(16).padStart(2,"0")).join("");
          ids.push(id);
          if(songs.get(id)?.onDevice)continue;
          const file=URL.createObjectURL(f);
          const probe=new Audio(file);
          const t={id,file,title:f.name.replace(/\.[^.]*$/,""),duration:0};
          registerFile(t);
          probe.onloadedmetadata=()=>{if(Number.isFinite(probe.duration))songs.get(id).duration=probe.duration;};
        }catch{notify("Could not read this file. Open Duet FM over HTTPS and try again.");}
      }
      if(ids.length)reportMatch(ids);
    };
    input.click();
  }
  function deviceFiles(){
    home.append(heading("On this device"),note("Open your own music here. To listen together, pick the same file on both devices. Only the file name, length and fingerprint are shared."),
      btn("Open audio",pickFile,"pill chosen","plus"),...files.map(t=>row(t,files)));
  }
  let context,filters;
  const attached=new WeakSet();
  function attachTone(element){
    if(!context||attached.has(element))return;
    context.createMediaElementSource(element).connect(filters[0]);
    attached.add(element);
  }
  function setTone(key,value){
    try{
      if(!state().native){
        if(typeof state().track!=="number"&&!local(state().track))return toast("Web EQ works on originals and your files.");
        if(!context){
          context=new AudioContext();
          filters=["lowshelf","peaking","highshelf"].map((type,i)=>{
            const node=context.createBiquadFilter();node.type=type;node.frequency.value=[160,1600,4500][i];return node;
          });
          filters[0].connect(filters[1]).connect(filters[2]).connect(context.destination);
          attachTone($("audio"));
        }
        context.resume();
        const preset=key==="tone"?value:state().tone;
        const gains={Flat:[0,0,0],Warm:[2,0,-2],Vocal:[-1,3,-1],Bright:[0,0,3]}[preset].slice();
        gains[0]+=key==="bass"?value:state().bass;
        filters.forEach((f,i)=>f.gain.setTargetAtTime(gains[i],context.currentTime,.03));
      }
      api.setSound(key,value);
    }catch{toast("Audio effects unavailable on this device.");}
  }
  function settingsPage(title,section){
    open(title,"settings");
    const feedback=el("div","note");feedback.id="feedback";feedback.setAttribute("role","status");
    panel.append(feedback);
    sheet.dataset.section=section;
    if(section!=="main"){
      const back=btn("",()=>{prefs();$(section+"-row")?.focus();},"icon","down");
      back.id="pref-back";back.setAttribute("aria-label","Back to settings");
      $("panel-title").before(back);
    }
    $("panel-title").focus({preventScroll:true});
  }
  function prefRow(section,symbol,title,sub,action,toggle){
    const b=btn("",action,"pref-row",symbol);
    b.id=section+"-row";
    const text=el("span"),caption=el("small","",sub);
    text.append(el("strong","",title),caption);b.append(text);
    if(toggle!==undefined){
      b.setAttribute("role","switch");b.setAttribute("aria-checked",String(toggle));
      b.append(el("i","pref-switch"));
    }else b.insertAdjacentHTML("beforeend",icon("down"));
    return b;
  }
  function updateTimer(){
    const node=$("timer-status"),{until}=state();
    const left=Math.ceil((until-Date.now())/1000);
    const message=left>0?format(left)+" left · Ends at "+new Date(until).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}):"Off";
    if(node.textContent!==message)node.textContent=message;
    if($("cancel-timer"))$("cancel-timer").hidden=left<=0;
  }
  function prefs(){
    settingsPage("Profile & settings","main");
    const identity=btn("",editProfile,"pref-identity");
    identity.id="edit-row";identity.setAttribute("aria-label","Edit profile");
    const summary=el("span","pref-summary"),bars=el("span","pref-wave");
    bars.setAttribute("aria-hidden","true");
    for(const h of [8,16,24,12,34,50,30,56,78,44,24,40,18,32,60,84,52,34,66,46,24,16]){
      const bar=el("i");bar.style.height=h+"%";bars.append(bar);
    }
    summary.append(el("strong","",data.name),el("small","",liked.size+" liked · "+data.lists.length+(data.lists.length===1?" playlist":" playlists")));
    const edit=el("span","pref-edit");edit.innerHTML=icon("pencil");
    identity.append(bars,avatar(data),summary,edit);
    const sound=el("div","pref-group"),general=el("div","pref-group");
    const source=prefRow("source","disc","JioSaavn","Sends searches and song IDs to a community provider.",()=>{
      const refresh=()=>source.setAttribute("aria-checked",String(extraOn()));
      api.changeSource();
      if($("catalog-dialog").open)$("catalog-dialog").addEventListener("close",refresh,{once:true});
      else refresh();
    },extraOn());
    const timer=prefRow("timer","clock","Sleep timer","",timerPage);
    timer.querySelector("small").id="timer-status";
    const {quality,bass,native}=state();
    const labSource=prefRow("lab","disc","YouTube","Sends searches and track requests to YouTube via NewPipe.",()=>{
      const refresh=()=>labSource.setAttribute("aria-checked",String(labOn()));
      api.changeLab();
      if($("lab-dialog").open)$("lab-dialog").addEventListener("close",refresh,{once:true});
      else refresh();
    },labOn());
    sound.append(source,labSource,prefRow("audio","wave","Sound & transitions",(native?"Offline FLAC":quality==="Saver"?"Saver · AAC":"Lossless · FLAC")+" · "+(bass?"Bass +"+bass+" dB":"Bass off"),soundPage),timer);
    const theme=prefRow("theme","moon","Black theme","Use a pure black background",()=>{
      const black=document.body.classList.toggle("black");
      save("black",black);theme.setAttribute("aria-checked",String(black));
    },document.body.classList.contains("black"));
    general.append(theme,prefRow("privacy","lock","Privacy & data","Private session · No cloud backup",privacy));
    panel.append(identity,heading("Playback"),sound,heading("App & library"),general,note("Duet FM · Version "+api.version));
    updateTimer();
  }
  function editProfile(){
    settingsPage("Edit profile","edit");
    let photo=data.photo,busy=false;
    const form=el("form","pref-form"),preview=el("div","pref-preview");
    const name=field("Display name",data.name,24);name.id="display-name";name.autocomplete="off";name.required=true;
    const label=el("label","","Display name");label.htmlFor=name.id;
    const count=el("small");label.append(count);
    const picker=el("input");picker.type="file";picker.accept="image/*";picker.hidden=true;
    const choose=btn("",()=>picker.click()),remove=btn("Remove photo",()=>{photo="";refresh();});
    choose.type=remove.type="button";
    const submit=el("button","primary lilac","Save changes");submit.type="submit";
    const status=el("div","pref-status");status.setAttribute("role","status");
    function refresh(){
      preview.replaceChildren(avatar({photo,name:name.value.trim()||data.name}));
      count.textContent=name.value.length+" / 24";
      choose.textContent=photo?"Change photo":"Add photo";remove.hidden=!photo;
      choose.disabled=remove.disabled=busy;
      submit.disabled=busy||!name.value.trim()||(name.value.trim()===data.name&&photo===data.photo);
      status.textContent=busy?"Preparing photo…":name.value.trim()?"":"Enter a display name.";
    }
    name.oninput=refresh;
    picker.onchange=async()=>{
      const file=picker.files[0];if(!file)return;
      picker.value="";busy=true;refresh();
      let bitmap,error="";
      try{
        bitmap=await createImageBitmap(file);
        const c=el("canvas"),side=Math.min(bitmap.width,bitmap.height);
        // Keep the image inside the room's 5,000-character JPEG budget.
        for(const size of [112,80,56,40]){
          c.width=c.height=size;
          c.getContext("2d").drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,size,size);
          const encoded=c.toDataURL("image/jpeg",.76);
          if(encoded.startsWith("data:image/jpeg;base64,")&&encoded.length<=5023){photo=encoded;break;}
          if(size===40)throw Error();
        }
      }catch{error="Couldn’t open that photo. Try a JPG or PNG.";}
      finally{bitmap?.close();busy=false;refresh();if(error)status.textContent=error;}
    };
    form.onsubmit=e=>{
      e.preventDefault();if(submit.disabled)return;
      const updated={name:name.value.trim(),photo};
      if(!save("duet-profile-v1",updated)){status.textContent="Storage full or unavailable. Free some space and try again.";return;}
      Object.assign(data,updated);render();
      prefs();$("edit-row").focus();toast("Profile saved on this device");
      const feedback=$("feedback");setTimeout(()=>{feedback.textContent="";},2200);
    };
    form.append(preview,picker,line(choose,remove),label,name,note("Your name and photo stay on this device. Rooms use a temporary guest name."),status,submit);
    panel.append(form);refresh();
  }
  function timerPage(){
    settingsPage("Sleep timer","timer");
    const countdown=el("strong","timer-readout");countdown.id="timer-status";
    const options=el("div","timer-grid");
    const setTimer=n=>{
      api.setSound("timer",n?Date.now()+60000*n:0);updateTimer();
      if(!n)options.firstChild.focus();
    };
    for(const n of [15,30,45,60])options.append(btn(n+" min",()=>setTimer(n),"pill"));
    const cancel=btn("Cancel timer",()=>setTimer(0),"pill");cancel.id="cancel-timer";
    panel.append(countdown,note("When time runs out, this device stops playing and leaves the room. Friends keep listening."),options,cancel);
    updateTimer();
  }
  function soundPage(){
    settingsPage("Sound & transitions","audio");
    function options(title,hint,items,current,change){
      const group=el("div","pref-choice");group.setAttribute("role","group");group.setAttribute("aria-label",title);
      const refresh=()=>items.forEach(([v],i)=>group.children[i].setAttribute("aria-pressed",String(v===current())));
      for(const [v,label] of items)group.append(btn(label,()=>{
        if(current()!==v)change(v);refresh();
      },"pill"));
      panel.append(heading(title),note(hint),group);refresh();
    }
    if(state().native)panel.append(heading("Automatic quality"),note("Starts with the best available audio. A failed stream can retry at a lower bitrate for this song."));
    else if(extraOn())options("JioSaavn quality","High requests up to 320 kbps. Auto starts at 160 kbps. Changes apply to the next track.",[["Auto","Auto"],["High","High"],["Saver","Saver"]],()=>state().streamQuality,k=>api.setSound("streamQuality",k));
    if(state().native){
      const current=el("div","current-audio",state().outputLabel||"Play a song to see its format");
      current.id="active-audio";
      const sync=el("div","bt-sync"),bar=el("div","bt-bar");
      const slider=el("input"),value=el("output");
      slider.type="range";slider.min="-250";slider.max="400";slider.step="25";
      slider.id="bt-offset";slider.setAttribute("aria-label","Bluetooth room offset in milliseconds");
      slider.value=state().btOffset;
      value.id="bt-value";value.setAttribute("for",slider.id);
      function renderOffset(){
        const ms=Number(slider.value);
        value.textContent=(ms>0?"+":"")+ms+" ms";
        slider.style.setProperty("--fill",(ms+250)/650*100+"%");
        slider.setAttribute("aria-valuetext",value.textContent);
      }
      function commit(){
        renderOffset();
        if(Number(slider.value)!==state().btOffset)api.setSound("btOffset",Number(slider.value));
      }
      slider.oninput=renderOffset;slider.onchange=commit;renderOffset();
      const step=n=>{slider.value=Number(slider.value)+n;commit();};
      bar.append(btn("−25",()=>step(-25),"pill"),value,btn("+25",()=>step(25),"pill"),btn("Reset",()=>{slider.value=0;commit();},"pill"));
      sync.append(slider,bar);
      panel.append(heading("Current audio"),current,heading("Bluetooth room sync"),
        note("Leave at 0 for automatic Bluetooth timing. Use a manual offset only if the beat still sounds early or late."),sync);
    }
    options("Solo transitions","Preload the next song for gapless playback or blend the last few seconds. Rooms always stay in sync mode.",[[-1,"Off"],[0,"Gapless"],[2,"2 sec"],[4,"4 sec"]],()=>state().fade,k=>api.setSound("fade",k));
    options("Equalizer",state().native?"Uses your Android audio effects when supported.":"For originals and device files in this tab.",(state().native?["Flat","Clear","Warm","Vocal","Bright"]:["Flat","Warm","Vocal","Bright"]).map(v=>[v,v]),()=>state().tone,k=>setTone("tone",k));
    if(state().native)panel.append(heading("Duet Originals"),note("Six tracks play offline in lossless FLAC · 44.1 kHz, 16-bit stereo. Online tracks use the format supplied by each source."));
    else options("Duet Originals","Lossless uses more data. Saver uses less.",[["Lossless","Lossless · FLAC"],["Saver","Saver · AAC"]],()=>state().quality,k=>api.setSound("quality",k));
    options("Bass boost",state().native?"Available on supported Android audio sessions.":"For Duet Originals and files on this device during this session.",[[0,"Off"],[3,"+3 dB"],[6,"+6 dB"]],()=>state().bass,k=>setTone("bass",k));
  }
  function privacy(){
    settingsPage("Privacy & data","privacy");
    const controls=el("div","pref-group");
    controls.append(prefRow("history-opt","clock","Session history","Recent searches, plays and listening time. Off on every new session.",()=>{
      historyOn=!historyOn;
      if(!historyOn){data.queries=[];data.recent=[];data.seconds=0;}
      if(state().native)window.prompt("duet-stats",historyOn?"on":"off");
      render();privacy();
    },historyOn));
    panel.append(heading("Private by default"),note("Your saved name, photo and preferences stay on this device. Likes and playlists last for this session. Cloud backup is off."),controls,
      heading("Music rooms"),note("Rooms show a temporary guest name. Share the private link only with people you trust. It contains the chat key. A room code alone allows music controls. End room or the last leave deletes the room and encrypted chat from the active database."),
      note("Inactive rooms expire after 3 minutes and are cleaned up when the server next checks. Music and lyrics providers receive requests. They have their own retention policies."),
      heading("Start fresh"),note("Clear this device’s Duet data and leave the room. This also removes old local library data and backup keys. Other devices and backups on older sites are separate."));
    const remove=btn("Delete my data on this device",()=>{
      if(!window.confirm("Clear local Duet data, library and settings? This cannot be undone. Old server backups are separate."))return;
      if(state().room)api.leave();
      try{
        clearDevice();
        if(state().native&&window.prompt("duet-erase","confirm")!=="ok")throw Error();
        location.replace(location.pathname);
      }catch{toast("Could not finish clearing data. Check device storage settings.");}
    },"pill chosen");
    remove.id="erase-data";panel.append(remove);
  }
  const lyrics=new Map();
  let lyricId,lyricIndex=-2;
  $("lyrics").onclick=()=>{
    open("Synced lyrics","lyrics");
    const id=lyricId=state().track,t=details(id),signal=panelSession.signal;
    lyricIndex=-2;
    const status=note(""),stage=el("div","lyrics-stage");
    stage.id="lyric-line";
    const display=(lines,msg)=>{
      if(signal.aborted||id!==state().track)return;
      if(lyrics.size>=24)lyrics.delete(lyrics.keys().next().value);
      lyrics.set(id,{lines,msg});status.textContent=msg;lyricIndex=-2;showLyrics();
    };
    panel.append(heading(t.title),status,stage,
      fileButton("Open LRC",".lrc,text/plain",async f=>{
        if(f.size>500000)throw Error();
        const lines=parseLrc(await f.text());
        if(!lines.length)return toast("No timed lines found.");
        display(lines,"From your file · This session");
      }));
    if(lyrics.has(id)){
      const saved=lyrics.get(id);display(saved.lines,saved.msg);
    }else if(isAudio(id)&&(!isLab(id)||labOn())&&(!String(id).startsWith("js:")||extraOn())){
      status.textContent="Finding synced lyrics on LRCLIB…";
      lookupLines(t,signal).then(lines=>{
        if(signal.aborted||lyrics.has(id))return;
        if(lines.length)display(lines,"Synced lyrics · LRCLIB");
        else status.textContent="No timed match for this version. You can open an LRC file.";
      }).catch(()=>{if(!signal.aborted&&!lyrics.has(id))status.textContent="Lyrics unavailable. Try again or open an LRC file.";});
    }else status.textContent="Open a timed LRC file. It stays on this phone for this session.";
  };
  function showLyrics(){
    const {track,position}=state(),stage=$("lyric-line");
    if(track!==lyricId){$("lyrics").click();return;}
    const lines=lyrics.get(track)?.lines;if(!lines||!stage)return;
    let index=-1;
    while(index+1<lines.length&&lines[index+1][0]<=position)index++;
    if(index===lyricIndex)return;
    lyricIndex=index;stage.replaceChildren();
    for(let i=Math.max(0,index-1);i<=Math.min(lines.length-1,index+2);i++){
      const line=btn(lines[i][1],()=>api.seek(lines[i][0]),"lyric-row");
      if(i===index)line.setAttribute("aria-current","true");
      stage.append(line);
    }
  }
  let touch,previous=0;
  $("cover").addEventListener("touchstart",e=>{touch=e.touches.length===1?e.touches[0]:null;},{passive:true});
  $("cover").addEventListener("touchcancel",()=>{touch=null;previous=0;});
  $("cover").addEventListener("touchend",e=>{
    if(!touch)return;
    const {clientX:x,clientY:y}=e.changedTouches[0];
    const dx=x-touch.clientX,dy=y-touch.clientY;touch=null;
    if(Math.abs(dy)>40){previous=0;return;}
    if(Math.abs(dx)>65){previous=0;$(dx<0?"next":"prev").click();}
    else if(Math.abs(dx)<15&&Math.abs(dy)<15){
      if(Date.now()-previous<330&&!liked.has(state().track))toggleFavorite(state().track);
      previous=Date.now();
    }
  });
  $("cover").ondblclick=()=>{if(!liked.has(state().track))toggleFavorite(state().track);};
  const load=async()=>{
    try{
      const r=await fetch("/api/search?mode=discover");if(!r.ok)return;
      const result=await r.json();if(!result.picks)return;
      discover={india:[],picks:[],archive:[],trending:!!result.trending};
      for(const k of ["india","picks","archive"]){
        discover[k]=(result[k]||[]).filter(t=>valid(t.id));discover[k].forEach(remember);
      }
      if(tab==="home"||tab==="search")render();
    }catch{}
  };
  function mix(id,rows){
    if(!rows.length)return rows;
    const selected=rows.find(t=>t.id===id);
    return queueOnce([selected,...rows,...suggestions()].filter(t=>valid(t?.id)),id).slice(0,12);
  }
  document.body.classList.toggle("black",read("black",false));document.body.classList.toggle("native",state().native);
  render();load();
  setInterval(()=>{if(state().room&&(!state().native||!document.hidden))social();},12000);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden&&state().room)social();});
  window.addEventListener("pagehide",store);
  setInterval(()=>{if(view==="lyrics"&&!document.hidden)showLyrics();},250);
  setInterval(()=>{
    const s=state();

    if(view==="settings"&&$("timer-status"))updateTimer();
    if(s.until&&Date.now()>=s.until){api.stop();api.setSound("timer",0);notify("Sleep timer finished");}
    if(!historyOn||!s.wantPlay||$("play").getAttribute("aria-label")!=="Pause"||!valid(s.track)||s.position<=0||s.position===previousPosition)return;
    previousPosition=s.position;data.seconds++;
    if(oldTrack!==s.track||data.recent[0]?.id!==s.track){
      data.recent=[{id:s.track,pos:0},...data.recent.filter(t=>t.id!==s.track)].slice(0,40);oldTrack=s.track;persist();
    }
    data.recent[0].pos=details(s.track).duration-s.position<4?0:s.position;
    if(data.seconds%5===0)store();
  },1000);
  let previousPosition=-1;
  return {openChat:chat,actions,queue,pickFile,attachTone,refresh:()=>{persist();render();},mix,invite,depart:()=>social("leave"),roomChanged,
    searched:q=>{if(!historyOn)return;data.queries=[q,...data.queries.filter(a=>a!==q)].slice(0,6);store();if(tab==="search")render();}};
}
