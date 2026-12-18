import {filmMatches,filmIndex} from "./films.js";
import {matchScore,ranked,searchTerm,releaseFor,releaseMatch,titleKey,wordsOf,editionOf} from "./matching.js";
import {extraOn,searchExtra,freshSongs,freshMatches,releaseQuery,feedLanguage} from "./extra.js";
import {searchLab,labOn,knownRecording,lyricsRecording} from "./lab.js";
import {isAudio} from "./audius.js";
const $=id=>document.getElementById(id);
const input=$("query"),matches=$("matches"),status=$("search-status");
let pending,debounce,active;
const recent=new Map();
const reference=document.createElement("aside");
reference.className="release-note";
reference.hidden=true;
$("filters").before(reference);
function showReference(ref,checking,failed){
  reference.hidden=!ref;
  if(!ref)return;
  const title=document.createElement("b"),info=document.createElement("span");
  title.textContent=ref.title+" · "+ref.artists.join(" & ");
  info.textContent=checking?"Checking for the original recording…":failed?
    "Original not found in available sources.":"Original audio unavailable in Duet FM.";
  const outside=document.createElement("a");
  outside.href="https://music.apple.com/us/"+ref.path;
  if(!window.duetNative)outside.target="_blank";
  outside.rel="noopener noreferrer";
  outside.textContent="Original on Apple Music ↗";
  const note=document.createElement("small");
  note.textContent="Opens outside the room";
  reference.replaceChildren(title,info,outside,note);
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
  reference.hidden=true;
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
  artist.textContent=song.artist||"Unknown artist";
  label.append(title,artist);
  const mode=document.createElement("span");mode.className="action";
  mode.textContent=(!song.alternateUpload&&song.version)||Math.floor(song.duration/60)+":"+String(Math.floor(song.duration%60)).padStart(2,"0");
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
    if(submit&&!refresh&&active?.value===value&&active.extra===extraOn()&&performance.now()-active.started<1500)return;
    clear();
    if(!value)return;
    $("results").hidden=false;
    if(raw.length>120||/^https?:/i.test(value)){
      status.textContent="Enter a song or artist name to find audio.";return;
    }
    if(!submit&&value.length<3){status.textContent="Keep typing or press Search.";return;}
    status.textContent="Finding audio…";
    const controller=pending=new AbortController();
    async function find(){
      if(controller.signal.aborted)return;
      active={value,extra:extraOn(),started:performance.now()};
      let selected="All audio",shown=false,previousRows="",preview=[];
      const ref=releaseFor(value);
      const local=releases?[]:localMatches(value,originals());
      const stored=!releases&&extraOn()?filmMatches(value):[];
      if(releases&&!extraOn()){status.textContent="Check music sources in Settings to see new releases.";active=null;return;}
      const known=releases?null:knownRecording(ref),lyrics=releases?null:lyricsRecording(ref);
      if(!known)showReference(ref,true,false);
      const results={};
      // Show a fast source independently. Cancel both requests on navigation or a new query.
      const requests=new AbortController();
      const cancel=()=>requests.abort();
      controller.signal.addEventListener("abort",cancel,{once:true});
      const count=releases?1:labOn()?4:3;
      let finished=false,redraw,holdUntil=0;
      // WebView interception can outlive an aborted fetch. Resolve the UI independently.
      const stopped=new Promise(resolve=>requests.signal.addEventListener("abort",()=>resolve(null),{once:true}));
      const deadline=setTimeout(cancel,labOn()?7000:5200);
      async function readSource(name,request){
        let value;
        try{value=await Promise.race([request,stopped]);}catch{value=null;}
        if(finished||controller.signal.aborted)return;
        results[name]=value;
        if(!releases&&Object.keys(results).length<count&&(name==="extra"||value?.items?.length))draw(true);
      }
      try{
        const signal=requests.signal;
        if(releases){
          await readSource("extra",freshSongs(refresh,feedLanguage(value)));
          finished=true;draw(false);
          return;
        }
        draw(true);
        freshSongs().then(()=>{
          if(!finished&&!controller.signal.aborted&&freshMatches(value).length)draw(true);
        }).catch(()=>{});
        await Promise.all([
          ...(labOn()?[readSource("lab",searchLab(value,signal,refresh,submit))]:[]),
          readSource("audius",catalog(value,"audius",signal,refresh)),
          readSource("jamendo",catalog(value,"jamendo",signal,refresh)),
          readSource("extra",searchExtra(value,signal,refresh,rows=>{if(!finished&&!signal.aborted){preview=rows;draw(true);}}))
        ]);
        finished=true;draw(false);
      }catch{
        if(!controller.signal.aborted){
          status.textContent="Search unavailable. Try again or play an offline original.";
          $("retry-search").hidden=false;
        }
      }finally{
        finished=true;
        if(controller===pending)active=null;
        clearTimeout(deadline);controller.signal.removeEventListener("abort",cancel);
      }
      function draw(partial){
        if(controller.signal.aborted)return;
        const incomplete=Object.values(results).some(r=>r===null||r?.unavailable?.length);
        const combined=[...(known&&labOn()?[known,lyrics].filter(Boolean):[]),...(results.lab?.items||[]),...(results.audius?.items||[]),...(results.jamendo?.items||[])];
        combined.push(...local);
        const normal=Array.from(new Map(combined.filter(t=>Number.isInteger(t?.id)||isAudio(t?.id)||t?.onDevice).map(t=>[t.id,t])).values());
        const fresh=releases?[]:freshMatches(value);
        const optional=extraOn()?[...new Map([...stored,...(results.extra||preview),...fresh].map(t=>[t.id,t])).values()]:[];
        let nonJio=0;
        const items=releases?optional:ranked(value,[...optional,...normal]).filter(t=>String(t.id).startsWith("js:")||++nonJio<=36);
        // A tested alternate has its own duration and room ID. Keep the long studio
        // version selectable, but don't queue both when playing the shorter upload.
        if(lyrics&&known&&items[0]?.id===known.id){
          const i=items.findIndex(t=>t.id===lyrics.id);
          if(i>0)items.unshift(...items.splice(i,1));
        }
        if(partial&&!items.length)return;
        // A late provider must not move a result out from under a finger.
        clearTimeout(redraw);
        if(matches.querySelector("button:active")||reference.querySelector("a:active")||$("filters").querySelector("button:active")){
          if(!holdUntil)holdUntil=performance.now()+450;
          if(performance.now()<holdUntil){
            redraw=setTimeout(()=>draw(!finished),80);
            return;
          }
        }else holdUntil=0;
        if(items.length&&!shown){remember(value);shown=true;}
        $("retry-search").hidden=partial||!incomplete;
        const tabs=$("filters");
        tabs.replaceChildren();tabs.hidden=false;
        const modes={"All audio":()=>true,"Verified artists":t=>!!t.verified||t.source==="Duet FM","Other versions":t=>!!t.version};
        const filter=key=>{
          selected=key;
          $("results").querySelector(".match-hint")?.remove();
          for(const tab of tabs.children){
            tab.classList.toggle("chosen",tab.textContent===key);
            tab.setAttribute("aria-pressed",String(tab.textContent===key));
          }
          const rows=items.filter(modes[key]);
          const fingerprint=JSON.stringify(rows.map(t=>[t.id,!!t.fresh]));
          if(fingerprint!==previousRows){
            matches.replaceChildren(...rows.map((t,i)=>resultRow(t,id=>{
              const queue=releases?[...rows.slice(i),...rows.slice(0,i)].slice(0,50):rows;
              play(id,id===lyrics?.id?queue.filter(t=>t.id!==known?.id):queue,releases);
            },add)));
            previousRows=fingerprint;
          }
          const unavailable=incomplete&&rows.length?" · Some results are unavailable":"";
          const first=rows[0];
          const hasRelease=releaseMatch(ref,first);
          const exact=first&&titleKey(first.title)===wordsOf(value).join(" ");
          const close=ref?hasRelease:first&&!editionOf(first)&&(first.fresh||first.onDevice||first.verified||filmIndex.has(first.id)||
            (String(first.id).startsWith("js:")&&first.playCount>=100000&&
              (exact||matchScore(value,first.title+" "+first.artist)===1)));
          const other=ref&&!items.some(t=>releaseMatch(ref,t));
          showReference(other?ref:null,partial,incomplete);
          const offline=results.audius===null&&window.duetNative&&rows.length&&rows.every(t=>Number.isInteger(t.id));
          const description=first?.alternateUpload?"Lyrics upload":first?.labMatch?"Top match":releases?"Latest releases":other?"Other matches":offline?"Included in the app":close?"":"Original not confirmed";
          status.textContent=(rows.length?(rows.length+(rows.length===1?" song":" songs")+(description?" · "+description:"")):incomplete?"Search incomplete":"No matching audio")+unavailable;
          if(partial&&!close)status.textContent+=" · Checking more sources…";
          if(!close&&!first?.labMatch&&!partial&&!releases&&(!ref||other)){
            const hint=document.createElement("p");hint.className="match-hint";
            hint.textContent="Looking for the original? Play the same file together from ";
            const go=document.createElement("button");go.type="button";go.textContent="Library";
            go.onclick=()=>{clear();$("library-tab").click();};
            hint.append(go);
            matches.after(hint);
          }
          if(!rows.length){
            matches.textContent=releases?"No new releases loaded. You can still search by title.":items.length?"Try All audio.":incomplete?"Retry when connected or open a file from your library.":"Try a shorter title or artist name. If both friends have the song, choose the same file in Library.";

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
        tabs.hidden=tabs.children.length<2;
        filter(items.some(modes[selected])?selected:"All audio");
      }
    }
    function run(){
      find().catch(()=>{
        if(controller.signal.aborted)return;
        active=null;
        status.textContent="Search unavailable. Try again.";
        $("retry-search").hidden=false;
      });
    }
    if(submit)run();else debounce=setTimeout(run,225);
  }
  // Android keyboards may leave the last word in composition until the user blurs.
  input.oninput=()=>search(false);
  input.onkeydown=e=>{if(e.key==="Escape")resetSearch();};
  $("clear-search").onclick=resetSearch;
  $("retry-search").onclick=()=>search(true,true);
  $("music-form").onsubmit=e=>{e.preventDefault();input.blur();search(true);};
}
