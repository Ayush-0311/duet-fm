import {copyFileSync,cpSync,mkdirSync,existsSync,writeFileSync,readFileSync} from "node:fs";
import {resolve} from "node:path";
import {build} from "esbuild";
import {writeAudioParts} from "./audio-parts.mjs";

const root=resolve("dist/duet-cloudflare");
const target=resolve(root,"site");
const configPath=resolve(root,"wrangler.jsonc");
const id=process.env.DUET_D1_ID|| (existsSync(configPath)&&JSON.parse(readFileSync(configPath,"utf8")).d1_databases[0].database_id);
if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))throw Error("Set DUET_D1_ID to your D1 database UUID.");
mkdirSync(target,{recursive:true});
cpSync("public",target,{recursive:true});
writeAudioParts(target);
for(const file of ["_routes.json","_headers"])
  copyFileSync(resolve("cloudflare",file),resolve(target,file));
const options={bundle:true,platform:"browser",format:"esm",target:"es2022",legalComments:"none"};
await build({...options,entryPoints:[resolve("cloudflare/_worker.js")],outfile:resolve(target,"_worker.js")});
await build({...options,entryPoints:[resolve("cloudflare/cleanup.js")],outfile:resolve(root,"cleanup.js")});
const shared={compatibility_date:"2025-09-01",d1_databases:[{binding:"DB",database_name:"duet-fm-rooms",database_id:id}]};
writeFileSync(configPath,JSON.stringify({...shared,name:"duet-fm",pages_build_output_dir:"./site"},null,2));
writeFileSync(resolve(root,"cleanup.jsonc"),JSON.stringify({...shared,name:"duet-fm-cleanup",main:"./cleanup.js",workers_dev:false,preview_urls:false,triggers:{crons:["*/5 * * * *"]}},null,2));
