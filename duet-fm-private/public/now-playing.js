import {icon} from "./icons.js";
const $ = id => document.getElementById(id);
const deck = $("deck");
const options = $("options");
const page = document.querySelectorAll(".mast,.music-search,.hero,.room-card,.collection,.terms,.android-download,#rail,#shelves,#intro,#file-needed");

export function expand(open = true) {
  if (open === deck.classList.contains("expanded")) return;
  deck.classList.toggle("expanded", open);
  document.body.classList.toggle("player-open", open);
  $("expand").setAttribute("aria-expanded", String(open));
  for (const node of page) node.inert = open;
  if (open) {
    deck.setAttribute("role", "dialog");
    deck.setAttribute("aria-modal", "true");
    deck.setAttribute("aria-label", "Now playing");
    deck.scrollTop = 0;
  } else {
    deck.removeAttribute("role");
    deck.removeAttribute("aria-modal");
    deck.removeAttribute("aria-label");
  }
  $(open ? "collapse" : "expand").focus({preventScroll:true});
}

$("expand").onclick = () => expand();
$("collapse").onclick = () => expand(false);
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !document.querySelector("dialog[open]")) expand(false);
});
const header = deck.querySelector(".deck-top");
let start;
header.addEventListener("touchstart", e => {start = e.touches[0].clientY;}, {passive:true});
header.addEventListener("touchend", e => {
  if (e.changedTouches[0].clientY - start > 60) expand(false);
});
$("more").onclick = () => options.showModal();
options.querySelector(".close").onclick = () => options.close();
options.onclick = e => { if (e.target === options) options.close(); };
$("find").onclick = () => {
  options.close();
  expand(false);
  $("search-tab").click();
};
$("change-room").onclick = () => {
  options.close();
  $("room-secondary").click();
};
$("invite").onclick = $("listen").onclick = () => $("room-primary").click();

export function roomLabel(room, status) {
  $("listeners").textContent = room ? "Listening together · " + room.code : "Listen with a friend";
  $("connection").textContent = room ? status : "Invite";
  $("change-room").querySelector("span").textContent = room ? "Leave room" : "Join a room";
  $("listen").classList.toggle("live", !!room);
}

export function progress() {
  const seek = $("seek");
  seek.style.setProperty("--played", 100 * seek.value / seek.max + "%");
}

const failedArtwork=new Set();
for(const id of ["cover","now-art"])$(id).onerror=()=>{
  const url=$(id).getAttribute("src");
  if(url&&url!=="/art/0.webp"){failedArtwork.add(url);$(id).src="/art/0.webp";}
};
let lastCover="";
function tint(image,color){
  if(lastCover===image)return;
  lastCover=image;
  const hash=[...image].reduce((n,c)=>(31*n+c.charCodeAt(0))>>>0,0);
  deck.style.setProperty("--tint",color||"hsl("+(hash%360)+" 46% 58%)");
  const cover=$("cover");
  cover.classList.remove("fresh");
  requestAnimationFrame(()=>cover.classList.add("fresh"));
  if(color||!image.startsWith("https://"))return;
  // Keep the cover visible even when its host blocks canvas access.
  const sample=new Image();
  sample.crossOrigin="anonymous";
  sample.onload=()=>{
    if(lastCover!==image)return;
    try{
      const c=document.createElement("canvas");c.width=c.height=8;
      const ctx=c.getContext("2d");ctx.drawImage(sample,0,0,8,8);
      const pixels=ctx.getImageData(0,0,8,8).data;
      let best=0;
      for(let i=0;i<pixels.length;i+=4){
        const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
        const score=Math.max(r,g,b)-Math.min(r,g,b)-Math.abs((r+g+b)/3-128)*.6;
        if(score>best){best=score;deck.style.setProperty("--tint","rgb("+[r,g,b].join(",")+")");}
      }
    }catch{}
  };
  sample.src=image;
}
export function showTrack({title, artist, image, color, liked, genre, source, link}) {
  if(!image||failedArtwork.has(image))image="/art/0.webp";
  const set = (id, value) => {
    if ($(id).textContent !== value) $(id).textContent = value;
  };
  set("now-title", title);
  set("now-genre", artist);
  set("song-name", title);
  set("artist", artist);
  const simple=/^JioSaavn\b/i.test(source||genre);
  $("source-name").hidden=simple;
  set("source-name",simple?"":genre==="Device"?"On this device":source||genre==="Audius"?"Duet FM · "+(source||genre):"After Hours");
  const credit=$("credit");
  credit.hidden=simple||!link||!/^https:\/\/(?:www\.jamendo\.com|audius\.co|commons\.wikimedia\.org)\//.test(link);
  if(credit.hidden){
    credit.removeAttribute("href");
    set("credit","");
  }else{
    if(credit.href!==link)credit.href=link;
    const caption="View on "+source.split(" · ")[0]+" ↗";
    if(credit.textContent!==caption)credit.textContent=caption;
  }
  $("song-name").title = title;
  if ($("now-art").getAttribute("src") !== image) $("now-art").src = image;
  $("cover").hidden = false;
  if ($("cover").getAttribute("src") !== image) $("cover").src = image;
  tint(image,color);
  const like = $("save-song");
  if (like.getAttribute("aria-pressed") !== String(liked)) {
    like.setAttribute("aria-pressed", String(liked));
    like.setAttribute("aria-label", liked ? "Unlike track" : "Like track");
    like.innerHTML = icon(liked ? "check" : "heart");
  }
}

$("show-queue").onclick = $("queue-button").onclick = () => {
  const open = deck.classList.toggle("queue-open");
  $("show-queue").setAttribute("aria-expanded", String(open));
  if (open) $("show-queue").scrollIntoView({block:"nearest"});
};

export function showQueue(items, play) {
  const list = $("queue");
  list.replaceChildren();
  if (!items.length) {
    const search = document.createElement("button");
    search.textContent = "Search for another song";
    search.onclick = ()=>$("find").click();
    list.append(search);
  }
  for (const {id, title, artist, image} of items) {
    const button = document.createElement("button");
    const img = new Image();
    img.alt = "";
    img.loading = "lazy";
    img.src = image;
    img.onerror=()=>{img.onerror=null;img.src="/art/0.webp";};
    const text = document.createElement("span");
    const name = document.createElement("strong");
    const by = document.createElement("small");
    name.textContent = title;
    by.textContent = artist;
    text.append(name, by);
    button.append(img, text);
    button.insertAdjacentHTML("beforeend", icon("play"));
    button.onclick = () => {
      play(id);
      deck.scrollTop = 0;
    };
    list.append(button);
  }
}
