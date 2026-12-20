import {readFileSync, mkdirSync, writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";

// Serve smaller pieces alongside the original tracks for browsers without a service worker.
export function writeAudioParts(root) {
  const catalog = JSON.parse(readFileSync(resolve(root, "tracks.json"), "utf8"));
  const partSize = 262144;
  const sizes = [];
  for (const track of catalog) {
    const file = readFileSync(resolve(root, "." + track.file));
    sizes.push(file.length);
    const directory = resolve(root, "parts", String(track.id));
    mkdirSync(directory, {recursive:true});
    for (let offset = 0; offset < file.length; offset += partSize) {
      writeFileSync(resolve(directory, offset / partSize + ".bin"), file.subarray(offset, offset + partSize));
    }
  }
  const sw = resolve(root, "audio-range.js");
  const script = readFileSync(sw, "utf8")
    .replace(/const sizes = \[.*?\];/, "const sizes = " + JSON.stringify(sizes) + ";");
  writeFileSync(sw, script);
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  writeAudioParts(resolve("dist/client"));

