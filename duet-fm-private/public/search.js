import {searchYoutube} from "./youtube.js";
import {findRecording} from "./recordings.js";
import {filmMatches,filmIndex} from "./films.js";
import {matchScore,ranked,supportedReference,searchTerm,releaseFor,releaseMatch,titleKey,wordsOf,editionOf} from "./matching.js";
import {extraOn,searchExtra,creditedMatches,freshSongs,freshMatches,releaseQuery,feedLanguage} from "./extra.js";
import {isAudio} from "./audius.js";
const $=id=>document.getElementById(id);
const input=$("query"),matches=$("matches"),status=$("search-status");
let pending,debounce,active;
const recent=new Map();
// An external release is never passed to play() or added to a room queue.
function recordingCard(ref,checking,alternatives){
  const wrap=document.createElement("section");
  wrap.className="recording-card";
  const name=document.createElement("b"),by=document.createElement("small");
  name.textContent=ref.title;
  by.textContent=ref.artists.join(" & ");
  const details=document.createElement("div");
  details.className="song-text";
  const badge=document.createElement("span");
  badge.className="recording-tag";
  badge.textContent=ref.catalog?"Catalogue match":"Original recording";
  details.append(badge,name,by);
  const actions=document.createElement("div");
  actions.className="recording-links";
  function link(label,url){
    const a=document.createElement("a");
    a.href=url;a.target="_blank";a.rel="noopener noreferrer";
    a.textContent=label;actions.append(a);
  }
  if(ref.youtube)link("YouTube Music","https://music.youtube.com/watch?v="+ref.youtube);
  link("Apple Music","https://music.apple.com/us/"+ref.path);
  const note=document.createElement("span");
  note.className="outside-note";
  note.textContent=checking?"Checking room audio…":"Opens outside your room";
  wrap.append(details,actions,note);
  if(alternatives){
    const other=document.createElement("strong");
    other.textContent="Other matches you can play in the room";
    other.className="alternatives";
    wrap.append(other);
  }
  return wrap;
}
async function catalog(value,provider,signal,refresh){
  const key=provider+" "+value.toLowerCase().replace(/\s+/g," ");
  const cached=recent.get(key);
  if(!refresh&&cached?.until>Date.now())return cached.data;
  const r=await fetch("/api/search?mode=unified&q="+encodeURIComponent(value)+"&provider="+provider,{signal,cache:"no-store"});
  if(!r.ok)throw Error();
  const data=await r.json();
  if(!Array.isArray(data?.items))throw Error();
  if(!signal.aborted&&!data.unavailable?.length){
    if(recent.size>=72)recent.delete(recent.keys().next().value);
    recent.set(key,{data,until:Date.now()+(data.items.length?360000:20000)});
  }
  return data;
}
function clear(){
  $("yt-results").hidden=true;
  $("yt-results").replaceChildren();
  matches.scrollTop=0;
  $("results").querySelector(".match-hint")?.remove();
  clearTimeout(debounce);pending?.abort();active=null;
  $("retry-search").hidden=true;
  $("results").hidden=true;
  matches.replaceChildren();$("filters").replaceChildren();
}
export function resetSearch(){
  clear();
  input.blur();
  input.value="";
}
function resultRow(song,choose,add){
  const wrap=document.createElement("div"),row=document.createElement("button");
  row.type="button";
  const picture=new Image();
  picture.alt="";picture.loading="lazy";picture.decoding="async";picture.fetchPriority="low";picture.src=song.thumbnail||song.image;
  picture.onerror=()=>{picture.onerror=null;picture.src="/art/0.webp";};
  const label=document.createElement("span");label.className="song-text";
  const title=document.createElement("b");title.textContent=song.title;
  const artist=document.createElement("small");
  artist.textContent=song.artist;
  if(song.label)row.title=song.label;
  label.append(title,artist);
  const mode=document.createElement("span");mode.className="action";
  mode.textContent=song.version||Math.floor(song.duration/60)+":"+String(Math.floor(song.duration%60)).padStart(2,"0");
  row.append(picture,label,mode);row.onclick=()=>{resetSearch();choose(song.id);};
  const plus=document.createElement("button");plus.textContent="+";plus.title="Queue or save "+song.title;
  plus.setAttribute("aria-label",plus.title);plus.onclick=()=>add(song);
  wrap.append(row);if(!song.onDevice)wrap.append(plus);return wrap;
}
function localMatches(value,originals){
  const words=value.toLowerCase().match(/[\p{L}\p{N}]+/gu);
  if(!words)return [];
  return originals.filter(t=>{
    const fields=[t.title,t.artist,t.genre].join(" ").toLowerCase();
    return matchScore(value,fields)>0;
  });
}
export function setupSearch(play,add,remember,originals){
  function search(submit,refresh=false){
    const raw=input.value.trim(),releases=releaseQuery(raw),value=releases?raw:searchTerm(raw);
    if(submit&&!refresh&&active?.value===value&&active.extra===extraOn())return;
    clear();
    if(!value)return;
    $("results").hidden=false;
    if(raw.length>120||/^https?:/i.test(value)){
      status.textContent="Enter a song or artist name to find audio.";return;
    }
    if(!submit&&value.length<3){status.textContent="Keep typing or press Search.";return;}
    status.textContent="Finding audio…";
    const controller=pending=new AbortController();
    if(!releases&&value.length>=2)searchYoutube($("yt-results"),value,submit,controller.signal);
    async function find(){
      if(controller.signal.aborted)return;
      active={value,extra:extraOn()};
      let selected="All audio",shown=false,previousRows="",preview=[];
      let ref=releaseFor(value);
      const checkRecording=!releases&&!ref&&value.length>=3;
      const count=checkRecording?4:3;
      const local=releases?[]:localMatches(value,originals());
      const stored=!releases&&extraOn()?filmMatches(value):[];
      if(releases&&!extraOn()){status.textContent="Enable the extended catalogue in Settings for new releases.";active=null;return;}
      const results={};
      // Show a fast source independently. Cancel both requests on navigation or a new query.
      const requests=new AbortController();
      const cancel=()=>requests.abort();
      controller.signal.addEventListener("abort",cancel,{once:true});
      const deadline=setTimeout(cancel,5200);
      async function readSource(name,request){
        try{results[name]=await request;}
        catch{results[name]=null;}
        if(!releases&&Object.keys(results).length<count&&(name==="extra"||name==="recording"||(results[name]?.items||[]).length))draw(true);
      }
      try{
        const signal=requests.signal;
        if(releases){
          await readSource("extra",freshSongs(refresh,feedLanguage(value)));
          draw(false);
          return;
        }
        draw(true);
        freshSongs().then(()=>{
          if(!controller.signal.aborted&&freshMatches(value).length)draw(Object.keys(results).length<count);
        }).catch(()=>{});
        await Promise.all([
          ...(checkRecording?[readSource("recording",findRecording(value,signal,refresh,submit).then(found=>{
            if(found&&!signal.aborted)ref=found;
            return found;
          }))]:[]),
          readSource("audius",catalog(value,"audius",signal,refresh)),
          readSource("jamendo",catalog(value,"jamendo",signal,refresh)),
          readSource("extra",searchExtra(value,signal,refresh,rows=>{preview=rows;draw(true);}))
        ]);
        // Only widen an unresolved exact title, never a version-specific search.
        if(ref?.catalog&&extraOn()&&!signal.aborted&&wordsOf(value).join(" ")===titleKey(ref.title)&&
           ![...stored,...(results.extra||[])].some(t=>releaseMatch(ref,t))){
          draw(true);
          const additional=await creditedMatches(ref,signal,refresh).catch(()=>[]);
          if(additional.length)results.extra=[...additional,...(results.extra||[])];
        }
        draw(false);
      }catch{
        if(!controller.signal.aborted){
          status.textContent="Search unavailable. Try again or play an offline original.";
          $("retry-search").hidden=false;
        }
      }finally{
        if(controller===pending)active=null;
        clearTimeout(deadline);controller.signal.removeEventListener("abort",cancel);
      }
      function draw(partial,candidate=ref){
        if(controller.signal.aborted)return;
        const failed=[...new Set([...(results.audius?.unavailable||[]),...(results.jamendo?.unavailable||[])])];
        if(results.audius===null||results.jamendo===null)failed.push("Duet FM search");
        if(results.extra===null)failed.push("Extended catalogue");
        const combined=[...(results.audius?.items||[]),...(results.jamendo?.items||[])];
        combined.push(...local);
        const normal=Array.from(new Map(combined.filter(t=>Number.isInteger(t?.id)||isAudio(t?.id)||t?.onDevice).map(t=>[t.id,t])).values());
        const fresh=releases?[]:freshMatches(value);
        const optional=extraOn()?[...new Map([...stored,...(results.extra||preview),...fresh].map(t=>[t.id,t])).values()]:[];
        let nonJio=0;
        const all=[...optional,...normal];
        const ref=supportedReference(value,candidate,all);
        const items=releases?optional:ranked(value,all,ref).filter(t=>String(t.id).startsWith("js:")||++nonJio<=36);
        if(partial&&!items.length&&!ref)return;
        // A late provider must not move a result out from under a finger.
        if(matches.matches(":active")||$("filters").matches(":active")){
          setTimeout(()=>draw(!releases&&Object.keys(results).length<count),100);
          return;
        }
        if(items.length&&!shown){remember(value);shown=true;}
        $("retry-search").hidden=partial||!failed.length;
        const tabs=$("filters");
        tabs.replaceChildren();
        const modes={"All audio":()=>true,"Verified artists":t=>!!t.verified||t.source==="Duet FM","Other versions":t=>!!t.version};
        const filter=key=>{
          selected=key;
          $("results").querySelector(".match-hint")?.remove();
          for(const tab of tabs.children){
            tab.classList.toggle("chosen",tab.textContent===key);
            tab.setAttribute("aria-pressed",String(tab.textContent===key));
          }
          const rows=items.filter(modes[key]);
          const other=key==="All audio"&&ref&&!items.some(t=>releaseMatch(ref,t));
          const fingerprint=JSON.stringify([other?[ref.path,partial]:null,rows.map(t=>[t.id,!!t.fresh])]);
          if(fingerprint!==previousRows){
            matches.replaceChildren(...rows.map((t,i)=>resultRow(t,id=>{
              const queue=releases?[...rows.slice(i),...rows.slice(0,i)].slice(0,50):rows;
              play(id,queue,releases);
            },add)));
            if(other)matches.prepend(recordingCard(ref,partial,rows.length>0));
            previousRows=fingerprint;
          }
          const unavailable=failed.length?" · "+failed.join(" and ")+" temporarily unavailable":"";
          const first=rows[0];
          const hasRelease=releaseMatch(ref,first);
          const exact=first&&titleKey(first.title)===wordsOf(value).join(" ");
          const close=ref?hasRelease:first&&!editionOf(first)&&(first.fresh||first.onDevice||first.verified||filmIndex.has(first.id)||
            (String(first.id).startsWith("js:")&&first.playCount>=100000&&
              (exact||matchScore(value,first.title+" "+first.artist)===1)));
          const offline=results.audius===null&&window.duetNative&&rows.length&&rows.every(t=>Number.isInteger(t.id));
          const description=releases?"Latest releases":other?"Other room tracks":hasRelease?"Top match":offline?"Included in the app":close?"Screen-off playback":"Original not confirmed";
          status.textContent=(rows.length?(rows.length+(rows.length===1?" audio track · ":" audio tracks · ")+description):failed.length?"Search incomplete":"No matching audio")+unavailable;
          if(partial&&!close)status.textContent+=" · Checking more sources…";
          if(other)status.textContent=partial?"Checking room audio…":(ref.catalog?"Catalogue match":"Original found")+" · External playback"+unavailable;
          if(!rows.length&&!partial&&!releases&&!ref&&!items.length){
            const hint=document.createElement("p");hint.className="match-hint";
            hint.textContent="Have the same file? Play together from ";
            const go=document.createElement("button");go.type="button";go.textContent="Library";
            go.onclick=()=>{clear();$("library-tab").click();};
            hint.append(go);
            matches.after(hint);
          }
          if(!rows.length&&!other){
            matches.textContent=releases?"No new releases loaded. You can still search by title.":items.length?"Try All audio.":failed.length?"Retry when connected or open a file from your library.":"Try a shorter title or add the artist name.";

          }
        };
        if(releases){
          const language=feedLanguage(value);
          for(const name of ["Hindi","English","Punjabi"]){
            const chip=document.createElement("button");
            chip.type="button";
            chip.textContent=name==="Hindi"?name:name+" indie";
            chip.dataset.lang=name.toLowerCase();
            chip.onclick=()=>{input.value="Latest "+name+" songs";search(true);};
            tabs.append(chip);
          }
          filter("All audio");
          for(const tab of tabs.children){
            tab.classList.toggle("chosen",tab.dataset.lang===language);
            tab.setAttribute("aria-pressed",String(tab.dataset.lang===language));
          }
          return;
        }
        for(const key of Object.keys(modes)){
          if(key!=="All audio"&&!items.some(modes[key]))continue;
          const b=document.createElement("button");b.textContent=key;b.onclick=()=>filter(key);tabs.append(b);
        }
        if(tabs.childElementCount===1)tabs.replaceChildren();
        filter(items.some(modes[selected])?selected:"All audio");
      }
    }
    if(submit)find();else debounce=setTimeout(find,145);
  }
  input.oninput=e=>{if(!e.isComposing)search(false);};
  input.onkeydown=e=>{if(e.key==="Escape")resetSearch();};
  $("clear-search").onclick=resetSearch;
  $("retry-search").onclick=()=>search(true,true);
  $("music-form").onsubmit=e=>{e.preventDefault();input.blur();search(true);};
}
