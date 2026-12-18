// Volatile by design. A room code permits music control but never derives a chat key.
const encoder=new TextEncoder();
const encode=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const decode=text=>Uint8Array.from(atob(text.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
const valid=/^[a-zA-Z0-9_-]{43}$/;
const marker="g1.";
const codePattern=/^[A-HJ-NP-Z2-9]{6}$/;
export function inviteParts(input){
  const raw=input.trim();
  if(codePattern.test(raw.toUpperCase()))return {code:raw.toUpperCase(),secret:""};
  try{
    const url=new URL(raw);
    const code=(url.protocol==="duetlab:"?url.pathname.slice(1):url.searchParams.get("room")||"").toUpperCase();
    const secret=new URLSearchParams(url.hash.slice(1)).get("k")||"";
    if(codePattern.test(code)&&(!secret||valid.test(secret)))return {code,secret};
  }catch{}
  return {code:"",secret:""};
}
export function privateChat(){
  let code="",secret="",key=null;
  const cache=new Map();
  function clear(){code=secret="";key=null;cache.clear();}
  function attach(room,value){
    clear();code=room;
    if(!crypto.subtle||!valid.test(value))return;
    secret=value;
    key=crypto.subtle.importKey("raw",decode(value),"AES-GCM",false,["encrypt","decrypt"]);
  }
  const params=(room,sender,iv)=>({name:"AES-GCM",iv,additionalData:encoder.encode("duet/v1/"+room+"/"+sender)});
  return {
    clear,attach,
    create(room){attach(room,encode(crypto.getRandomValues(new Uint8Array(32))));},
    fragment(room){return room===code&&key?"#k="+secret:"";},
    ready(room){return !!(key&&room?.privateChat===1&&room.code===code);},
    async seal(room,text){
      if(!this.ready(room)||!room.me)throw Error("Open the private invite link to chat.");
      const active=key,iv=crypto.getRandomValues(new Uint8Array(12));
      const bytes=await crypto.subtle.encrypt(params(room.code,room.me,iv),await active,encoder.encode(text.slice(0,240)));
      if(active!==key)throw Error("Room changed.");
      return marker+encode(iv)+"."+encode(new Uint8Array(bytes));
    },
    async open(room){
      if(!room?.chat?.length)return;
      const rows=room.chat;
      room.chat=[];
      if(!this.ready(room))return;
      const active=key;
      const result=await Promise.all(rows.map(async m=>{
        try{
          const id=m.id+"/"+m.text;
          if(cache.has(id))return {...m,text:cache.get(id)};
          const [tag,iv,payload]=m.text.split(".");
          if(tag!=="g1"||iv.length!==16||payload.length>1024)return;
          const bytes=await crypto.subtle.decrypt(params(room.code,m.id,decode(iv)),await active,decode(payload));
          if(key!==active)return;
          const text=new TextDecoder().decode(bytes);
          if(cache.size>=80)cache.delete(cache.keys().next().value);
          cache.set(id,text);
          return {...m,text};
        }catch{return;}
      }));
      if(key===active)room.chat=result.filter(Boolean);
    }
  };
}
// Only app-owned keys are touched. A delete never clears other sites or shared cookies.
export function clearDevice(){
  const keys=["duet-user","duet-key","duet-previous-titles","duet-catalog","duet-likes","duet-saved-songs",
    "duet-volume","mix-seed","daily-mix","backup-key","backup-rev","lab-results","black","quality",
    "tone","timer","bass","streamQuality","fade","duet-extra"];
  for(const key of keys)localStorage.removeItem(key);
}
