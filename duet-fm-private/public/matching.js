import {releases} from "./releases.js";
// Count each occurrence once. A repeated word in a title needs two tokens.
export const wordsOf=s=>String(s||"").normalize("NFC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)||[];
const alias=w=>({he:"hi",hee:"hi",too:"tu",hain:"hai",naa:"na",mein:"main",nahi:"nahin",haii:"hai"}[w]||w);
function near(a,b){
  if(a.length<4||b.length<4||Math.abs(a.length-b.length)>1)return false;
  if(b.startsWith(a))return true;
  if(a.length>b.length)[a,b]=[b,a];
  let i=0;
  while(a[i]===b[i]&&i<a.length)i++;
  return a.slice(i+(a.length===b.length?1:0))===b.slice(i+1)||
    (a[i]===b[i+1]&&a[i+1]===b[i]&&a.slice(i+2)===b.slice(i+2));
}
export function relevance(query,text){
  const words=wordsOf(query),tokens=wordsOf(text);
  if(!words.length)return 0;
  let score=0;
  function take(word,check){
    const i=tokens.findIndex(t=>check(word,t));
    if(i===-1)return false;
    tokens.splice(i,1);return true;
  }
  const rest=words.filter(w=>!take(w,(a,b)=>a===b));
  const exact=words.length-rest.length;
  score=exact;
  for(const w of rest){
    if(take(w,(a,b)=>alias(a)===alias(b)||near(a,b)))score+=.8;
  }
  if(!exact&&words.length>1)return 0;
  return score/words.length;
}
export function matchScore(query,text){
  const ratio=relevance(query,text);
  return ratio>=.75?ratio:0;
}
const normalize=s=>wordsOf(s).join(" ");
// Users often append these words to ask for the standard release.
export function searchTerm(q){
  return q.replace(/^latest\s+(?=\S)/i,"").replace(/\s+(?:original(?: song| version| audio)?|official (?:audio|video|song)|full song)$/i,"").trim()||q;
}
const references=new Map();
for(const ref of releases){
  const title=normalize(ref.title);
  references.set(title,ref);
  for(const name of [...ref.artists,...(ref.aliases||[]),ref.artists.join(" "),[...ref.artists].reverse().join(" ")]){
    references.set(title+" "+normalize(name),ref);
    references.set(normalize(name)+" "+title,ref);
  }
}
export function releaseFor(q){
  const term=normalize(searchTerm(q));
  return references.get(term)||references.get(term.replace(/\s+by\s+/g," ").replace(/ (?:song|lyrics)$/,""));
}
const contains=(field,phrase)=>!!phrase&&(" "+field+" ").includes(" "+phrase+" ");
export function releaseMatch(ref,t){
  if(!ref||!t||editionOf(t)||!t.duration||Math.abs(t.duration-ref.duration)>3||
    titleKey(t.title)!==normalize(ref.title))return false;
  const artist=normalize(t.artist);
  const credits=String(t.artist||"").split(/,\s*|\s+(?:&|and)\s+/i).map(normalize);
  return ref.artists.some(name=>credits.includes(normalize(name))||artist===normalize(name))&&
    (String(t.id).startsWith("js:")||t.verified||t.onDevice);
}
// Do not count a repeated album title as an extra occurrence of a word.
export function songMatch(q,t){
  const fields=normalize(t.title)+" "+normalize(t.artist);
  const album=normalize(t.album),title=normalize(t.title);
  const distinct=album&&!contains(album,title)&&!contains(title,album);
  return Math.max(matchScore(q,fields),matchScore(q,album),matchScore(q,t.tags),
    distinct?matchScore(q,fields+" "+album):0);
}
const editions=[
  ["Ringtone",/\b(ring ?tone|caller ?tune|ringback|notification tone)\b|रिंगटोन/],
  ["Preview",/\b(teaser|trailer|preview|snippet|shorts?|verse|promo clip|status video|30 sec)\b/],
  ["Mashup",/\b(mash ?up|medley|megamix)\b|\s+x\s+/],
  ["Karaoke",/\b(karaoke|backing track|in the style of|originally performed by|sing along)\b/],
  ["Instrumental",/\b(instrumentals?|piano version|piano cover|flute version|guitar version|fingerstyle|without vocals|minus one)\b/],
  ["Lo-fi",/\blo ?fi\b/],
  ["Slowed",/\b(slowed|reverb|slow version)\b/],
  ["Sped up",/\b(sped ?up|speed up|nightcore)\b/],
  ["Remix",/\b(jhankaar|jhankar|remixes|remix|rmx|rework|bootleg|flip|mix|bass boosted|8d|dj edit|radio edit|remake)\b/],
  ["Cover",/\b(covers?|tribute|rendition|recreated|fan version|coverversion|recreation|piano tribute|inspired by)\b/],
  ["Acoustic",/\b(acoustic|unplugged)\b/],
  ["Live",/\b(live (version|at|from|in concert)|mtv unplugged|concert version)\b|(?:^| )live$/],
  ["Reprise",/\b(reprise|reimagined|revisited|redux|encore|re recording|vocals only|sad version|new version|alternate version|alternate take|reprise version|female version|male version)\b/],
  ["Collection",/\b(jukebox|non stop)\b/]
];
export function category(value){
  const text=normalize(value);
  return editions.find(([,pattern])=>pattern.test(text))?.[0]||"";
}
export function editionOf(t){
  // A karaoke or instrumental album may supply a bare title for every track.
  return category(t.title)||category(t.album)||t.version||
    (/\b(karaoke|tribute band|backing business|cover band)\b/.test(normalize(t.artist))?"Cover":"")||
    (t.duration>0&&t.duration<60&&t.source!=="Duet FM"&&!t.onDevice?"Under 1 min":"");
}
export function titleKey(title){
  return normalize(String(title||"").replace(/\s*(?:\(|\[)(?:from|feat\.?|featuring|ft\.?|with)\s+.*$/i,"")
    .replace(/\s*\(duet(?: version)?\)$/i,"")
    .replace(/\s+from\s+["“].*$/i,"").replace(/\s*[-(]\s*(?:official (audio|video)|original (song|version)|lyrics?)\)?$/i,""));
}
// Metadata only. Never put an external catalogue ID or a preview URL in a room.
export function recordingFromCatalog(query,rows){
  const term=normalize(searchTerm(query)).replace(/\s+by\s+/g," ");
  if(!term||category(term)||!Array.isArray(rows))return null;
  const lead=rows[0];
  const leadTitle=String(lead?.trackName||"");
  const leadArtist=normalize(String(lead?.artistName||"").split(/,\s*|\s+&\s+/)[0]);
  const leadIsEdition=!!category(leadTitle)&&normalize(leadTitle.replace(/\s*[(\[].*$/,""))===term;
  for(const r of rows.slice(0,25)){
    const title=String(r?.trackName||"").trim().slice(0,140);
    const credit=String(r?.artistName||"").trim().slice(0,180);
    const duration=Math.round(Number(r?.trackTimeMillis)/1000);
    if(!title||!credit||!Number.isSafeInteger(r?.trackId)||r.trackId<1||!duration||duration<60||duration>1200)continue;
    if(editionOf({title,artist:credit,album:r.collectionName,duration})||
       /\b(feat|ft|with|version|edit|sessions|live)\b/.test(normalize(title).slice(titleKey(title).length)))continue;
    const name=titleKey(title),artist=normalize(credit);
    const suffix=term.startsWith(name+" ")?term.slice(name.length+1):term.endsWith(" "+name)?term.slice(0,-name.length-1):"";
    if(!name||term!==name&&(!suffix||!contains(artist,suffix)))continue;
    // A title-only search can return a remix first, then a different singer's
    // cover. The next bare title is not enough evidence to override the player.
    if(term===name&&r!==lead&&!(leadIsEdition&&leadArtist&&contains(artist,leadArtist)))continue;
    const artists=credit.split(/,\s*|\s+&\s+/).map(a=>a.trim()).filter(Boolean);
    if(!artists.length)continue;
    return {title:title.replace(/\s*[(\[]from\s+.*$/i,""),artists,duration,path:"song/"+r.trackId,catalog:true};
  }
  return null;
}

export function supportedReference(query,ref,tracks){
  if(!ref?.catalog||normalize(query)!==titleKey(ref.title))return ref;
  const plausible=tracks.filter(t=>titleKey(t.title)===titleKey(ref.title)&&!editionOf(t));
  // An uploader's account badge does not establish who recorded a song.
  const proven=plausible.filter(t=>String(t.id).startsWith("js:")&&t.playCount>=1000000);
  if(!proven.length)return ref;
  const best=ranked(query,proven,null)[0];
  if(releaseMatch(ref,best))return ref;
  // Avoid promoting a weak same-title catalogue result above an established
  // recording. Artist-qualified requests and curated releases take precedence.
  return proven.some(t=>releaseMatch(ref,t)&&t.playCount>=best.playCount*.1)?ref:null;
}
const labels=/\b(t series|sony music|yrf music|zee music|saregama|tips industries|universal music|ume global clearing house|atlantic records|warner music|speed records|desi music factory|geet mp3|white hill music|republic records)\b/;
const compilation=/\b(best of|greatest hits|chartbusters|blockbusters|collection|playlist|bollywood actress|carvaan select|bollywood hits|hot hits|top hits|love songs|the highlights)\b/;
// A common sung refrain is sometimes absent from the official track title.
export function refrainMatch(q,t){
  const tokens=wordsOf(q).map(alias),title=wordsOf(titleKey(t.title)).map(alias);
  return title.length>=3&&tokens.length===title.length+2&&tokens.at(-1)===tokens.at(-2)
    &&title.every((w,i)=>w===tokens[i]);
}
export function priority(q,t,reference=releaseFor(q)){
  const term=normalize(q),title=normalize(t.title),base=titleKey(t.title);
  const artist=normalize(t.artist),album=normalize(t.album);
  const version=editionOf(t),requested=category(term);
  const exact=title===term||base===term;
  const suffix=base&&term.startsWith(base+" ")?term.slice(base.length+1):
    base&&term.endsWith(" "+base)?term.slice(0,-base.length-1):"";
  // A named artist or film outranks a much more popular song with the same name.
  const credit=suffix&&(" "+artist+" ").includes(" "+suffix+" ");
  const film=suffix&&(" "+album+" ").includes(" "+suffix+" ");
  const ratio=relevance(term,title+" "+artist);
  let score=exact?170:credit?205:film?180:artist===term?145:
    suffix&&ratio===1?135:title.startsWith(term+" ")?72:ratio>=.75?55:0;
  score+=Math.round(60*ratio);
  if(reference){
    // An artist-qualified search may return a longer unrelated title sharing a prefix.
    if(releaseMatch(reference,t))score+=350;
    else if(base===normalize(reference.title))score+=160;
    else if(title.startsWith(normalize(reference.title)+" ")&&version)score+=75;
  }
  // Penalise missing artist words even on very popular title-only hits.
  if(credit)score+=90;
  // Prefer the named recording over versions with another guest artist
  // or an alternate mix that retains the underlying song title.
  if(!requested&&exact&&title!==term&&/\b(with|recreation|rework|tribute)\b/.test(title))score-=60;
  if(!requested&&exact&&t.onDevice&&artist==="unknown artist")score-=45;
  if(!requested&&!version&&!reference){
    // A new release with a matching title should not need years of streams to surface.
    if(exact&&t.fresh)score+=100;
    else if(exact&&t.providerTop){
      const age=Date.now()-Date.parse(t.releaseDate);
      score+=t.firstResult&&age>=0&&age<90*86400000?67:23;
    }
    if(refrainMatch(term,t)&&t.providerTop&&!compilation.test(album)){
      score=Math.max(score,233);
      if(/\(duet(?: version)?\)/i.test(t.title))score+=16;
    }
  }
  if(suffix&&!credit&&!film&&ratio<1)score-=85;
  if(!exact&&ratio<1&&contains(term,base)&&!film&&!credit)score-=25;
  if(!requested&&!version&&exact&&/\bwith\b/.test(title)&&title!==term)score-=4;
  if(t.verified||t.source==="Duet FM"||t.onDevice)score+=40;
  if(String(t.id).startsWith("js:"))score+=32;
  if(labels.test(normalize(t.label)))score+=10;
  // Bound popularity so it breaks ties without drowning out a better title.
  const plays=Number(t.playCount);
  if(Number.isFinite(plays)&&plays>0)score+=Math.round(10*Math.log10(Math.min(plays,1e9)));
  if(compilation.test(album)&&!film)score-=22;
  if(exact&&title!==term&&/\bfrom\b/.test(title))score-=3;
  if(t.duration>900)score-=28;
  if(version){
    if(requested===version)score+=175;
    else score-=version==="Preview"||version==="Ringtone"||version==="Under 1 min"?340:265;
  }
  return score;
}

// Compute expensive normalization and word matching once per result.
export function ranked(query,rows,reference=releaseFor(query)){
  return rows.map(song=>({song,score:priority(query,song,reference)}))
    .sort((a,b)=>b.score-a.score).map(hit=>hit.song);
}

// Consolidate equivalent catalogue entries in the queue only. Keep every
// search result selectable and prefer the ID the listener actually chose.
const credits=t=>String(t.artist).split(/,| & | and | feat\.? | featuring | x | ft\.? /i)
  .map(part=>normalize(part.replace(/ - Topic$/i,""))).filter(Boolean);
function recordingKey(t){
  if(!t?.artist||!t?.title||t.onDevice||typeof t.id!=="string"||!t.duration)return "";
  const [by]=credits(t);
  if(!by||by==="unknown artist"||by==="duet fm originals")return "";
  let title=normalize(t.title.replace(/\s*[(\[]?(?:official (?:music )?(?:audio|video|song)|lyrics?)\b.*$/i,"")
    .replace(/\s*[(\[]from\s+.*$/i,""));
  if(title.startsWith(by+" "))title=title.slice(by.length+1);
  else if(title.endsWith(" "+by))title=title.slice(0,-by.length-1);
  return title?by+"|"+title+"|"+(t.version==="Lyrics"?"":editionOf(t)):"";
}
const singers=t=>credits(t).slice(1).filter(n=>!/^(?:sony music(?: india)?|t series|zee music company|universal music(?: india)?)$/.test(n)).sort();
function compatibleCredits(a,b){
  const left=singers(a),right=singers(b);
  return !left.length||!right.length||left.join("|")===right.join("|");
}
export function sameRecording(a,b){
  if(!a||!b)return false;
  if(a.id===b.id)return true;
  const key=recordingKey(a);
  return !!key&&key===recordingKey(b)&&Math.abs(a.duration-b.duration)<=2&&compatibleCredits(a,b);
}
export function queueOnce(rows,selected){
  const keep=rows.find(t=>t.id===selected), seen=new Map(),ids=new Set(),out=[];
  function include(t){
    if(ids.has(t.id))return;
    const key=recordingKey(t);
    if(key){
      const groups=seen.get(key)||[];
      const match=groups.find(g=>Math.abs(g.duration-t.duration)<=2&&compatibleCredits(g.credit,t));
      if(match){
        // A label-only upload must not merge two conflicting guest singers.
        if(singers(t).length&&!singers(match.credit).length)match.credit=t;
        return;
      }
      groups.push({duration:t.duration,credit:t});seen.set(key,groups);
    }
    ids.add(t.id);
  }
  if(keep)include(keep);
  for(const row of rows)include(row);
  for(const row of rows)if(ids.delete(row.id))out.push(row);
  return out;
}
