import rows from "./film-data.js";

export const queueLimit=2200;
export const filmIndex=new Map();
export const films=rows.map(([key,title,artist,album,year,duration,cover,tags,albumId])=>{
  const id="js:"+key,image="https://c.saavncdn.com/"+cover;
  const item={id,title,artist,album,year,duration,image,albumId,tags,
    thumbnail:image.replace("500x500","150x150"),genre:"Hindi film",source:"JioSaavn · Unofficial"};
  filmIndex.set(id,item);
  return item;
});
export const normalize=value=>String(value).toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu," ").trim();
const key=value=>normalize(value).replaceAll(" ","");
export function credited(song,name){
  return song.artist.split(/,| & /).some(part=>key(part)===key(name));
}
export const artists=["Kumar Sanu","Alka Yagnik","Udit Narayan","Lata Mangeshkar","Kishore Kumar","Sonu Nigam","KK","Arijit Singh","Mohit Chauhan","Shreya Ghoshal","A.R. Rahman","Kavita Krishnamurthy","Sukhwinder Singh","Sunidhi Chauhan","Sadhana Sargam"];
export const moods=[
  ["Chill","c",2,"Easy melodies for winding down"],
  ["Romance","r",1,"Love songs across the decades"],
  ["Focus","f",4,"Gentle vocals for quiet work"],
  ["Party","p",3,"Dance floor favourites"],
  ["Workout","w",0,"Big beats and training anthems"],
  ["Sunrise","s",5,"Bright starts and morning drives"]
];
// Provider years sometimes describe a digital reissue. Keep older recordings
// in the complete library but out of the modern decade and fresh-release rails.
const reissue=t=>/Kishore Kumar|Mohammed Rafi|Mukesh, Lata Mangeshkar/.test(t.artist)||
  /^(Julie|Saagar|Saaheb|Zameen Aasman|Love At First Sight|Dal-Pati|Joshila|Amar Akbar Anthony|Shaan|Geraftaar|Jawani Diwani|Mahaan|Yehi Hai Zindagi)$/i.test(t.album);
const nineties=t=>!reissue(t)&&(t.album==="Aa Ab Laut Chalen"||t.year>=1990&&t.year<2000);
const tagged=tag=>t=>t.tags.includes(tag);
export const sets=[
  ["Bollywood","All film songs",1,films],
  ["90s Rewind","1990 – 1999",5,films.filter(nineties)],
  ["90s Romance","Love stories",2,films.filter(t=>nineties(t)&&tagged("r")(t))],
  ["90s Sad Songs","Heartfelt ballads",4,films.filter(t=>nineties(t)&&tagged("h")(t))],
  ["2000s Nostalgia","2000 – 2009",0,films.filter(t=>!reissue(t)&&!nineties(t)&&t.year>=2000&&t.year<2010)],
  ["Bollywood Superhits","Most played",3,films.slice(0,300)],
  ["Heartbreak","Slow and soulful",4,films.filter(tagged("h"))],
  ["Late Night Bollywood","After hours",0,films.filter(tagged("n"))],
  ["Bollywood Party","Dance hits",3,films.filter(tagged("p"))],
  ["New Bollywood","Recent releases",2,films.filter(t=>!reissue(t)&&!nineties(t)&&t.year>=2024).sort((a,b)=>b.year-a.year)],
  ["2010s Replay","2010 – 2019",1,films.filter(t=>!reissue(t)&&!nineties(t)&&t.year>=2010&&t.year<2020)]
];
const firstPicks={
  c:["Hawayein","Zara Sa","Tum Se Hi","Qaafirana","Nazm Nazm","Kabira"],
  r:["Raataan Lambiyan","Pehla Nasha","Tujhe Dekha To","Tum Hi Ho","Ve Maahi","Shayad"],
  f:["Iktara","Saibo","Khaabon Ke Parinday","Sham","Nazm Nazm","Sawaar Loon"],
  p:["Ghungroo","Nashe Si Chadh Gayi","Chaiyya Chaiyya","Garmi","Tip Tip Barsa Paani"],
  w:["Kar Har Maidaan Fateh","Apna Time Aayega","Zinda","Ziddi Dil","Malhari","Dhaakad"],
  s:["Ilahi","Love You Zindagi","Subah Subah","Buddhu Sa Mann","Phir Se Ud Chala","Pehla Nasha"]
};
export function forMood(code){
  const picks=firstPicks[code]||[];
  const rank=t=>picks.includes(t.title)?picks.indexOf(t.title):picks.length;
  return films.filter(tagged(code)).sort((a,b)=>rank(a)-rank(b));
}
export function coupleMix(ids){
  const seeds=ids.map(id=>filmIndex.get(id)).filter(Boolean);
  const singers=new Set(seeds.flatMap(t=>t.artist.split(", ")));
  const score=t=>Number(ids.includes(t.id))*4+Number(t.artist.split(", ").some(a=>singers.has(a)))*2+Number(t.tags.includes("c"));
  return forMood("r").sort((a,b)=>score(b)-score(a)).slice(0,60);
}
const indexed=films.map(t=>[t,normalize(t.title),normalize(t.artist),normalize(t.album)]);
export function filmMatches(q){
  const term=normalize(q);
  if(term.length<3)return [];
  const matches=[];
  for(const [t,title,artist,album] of indexed){
    if(term===title||term===album||term===artist||term===title+" "+album||
        term===album+" "+title||term.startsWith(title+" ")&&credited(t,term.slice(title.length+1))||
        term.endsWith(" "+title)&&credited(t,term.slice(0,-title.length-1)))matches.push(t);
    if(matches.length>=12)break;
  }
  return matches;
}
