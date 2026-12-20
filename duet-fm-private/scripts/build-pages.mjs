import {copyFileSync,cpSync,mkdirSync,existsSync} from "node:fs";
import {resolve} from "node:path";
import {writeAudioParts} from "./audio-parts.mjs";
const target=resolve("dist/pages");
if(existsSync(target))throw Error("Choose a clean dist/pages output before building.");
mkdirSync(target,{recursive:true});
cpSync("public",target,{recursive:true});
writeAudioParts(target);
for(const file of ["_worker.js","_routes.json","_headers"])
  copyFileSync(resolve("cloudflare",file),resolve(target,file));
