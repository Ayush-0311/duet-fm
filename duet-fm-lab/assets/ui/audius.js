import {isLab} from "./lab.js";
import {isExtra,resolveExtra} from "./extra.js";
const endpoint = "https://api.audius.co/v1/tracks/";
export const isAudio = id => isLab(id)||typeof id === "string" && /^(js:[\w-]{8}|au:[A-Za-z0-9]{3,16}|wm:(gauhar|meeker)|jm:\d{1,12})$/.test(id);
export const sourceOf=id=>isLab(id)?"YouTube":isExtra(id)?"JioSaavn":String(id).startsWith("wm:")?"Wikimedia Commons":String(id).startsWith("jm:")?"Jamendo":"Audius";
export const stream=id=>isLab(id)?"":id==="wm:gauhar"?"https://upload.wikimedia.org/wikipedia/commons/2/28/Krishna_Madho_Ram_Narayan.ogg":id==="wm:meeker"?"https://upload.wikimedia.org/wikipedia/commons/c/cd/MeekerBallGame.ogg":id.startsWith("au:")?endpoint+id.slice(3)+"/stream?app_name=DuetFM":"/api/search?mode=stream&id="+encodeURIComponent(id);

function track(t) {
  if (!t || !isAudio("au:"+t.id) || t.is_stream_gated || t.access?.stream === false ||
      t.is_available === false || t.is_streamable === false || !t.duration) return null;
  const image = t.artwork?.["480x480"];
  return {
    id:"au:"+t.id, title:t.title, artist:t.user?.name || "Audius", genre:"Audius",
    duration:t.duration, image:image?.startsWith("https://") ? image : "/art/0.webp",
    color:"#8e82ee"
  };
}
async function get(path, signal) {
  const response = await fetch(endpoint + path, {signal});
  if (!response.ok) throw Error("Music unavailable");
  return (await response.json()).data;
}
export async function lookup(id, signal) {
  if(isLab(id))return null;
  if(isExtra(id))return (await resolveExtra(id,signal)).song;
  if(!id.startsWith("au:")){
    const r=await fetch("/api/search?mode=track&id="+encodeURIComponent(id),{signal});
    return r.ok?await r.json():null;
  }
  return track(await get(id.slice(3) + "?app_name=DuetFM",signal));
}
