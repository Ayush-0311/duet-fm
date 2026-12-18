// Only handle the player's virtual audio URL. The static host serves whole
// files, so translate the browser's byte ranges into small, cacheable parts.
const partSize = 262144;
const sizes = [4582474, 3980142, 4117599, 4307916, 2568618, 4534503];
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  const match = /^\/listen\/(\d+)\.flac$/.exec(url.pathname);
  if (url.origin !== self.location.origin || !match || !sizes[match[1]]) return;
  event.respondWith(serve(event.request, Number(match[1])));
});

function serve(request, track) {
  const size = sizes[track];
  const range = request.headers.get("Range")?.match(/^bytes=(\d+)-(\d*)$/);
  const start = range ? Number(range[1]) : 0;
  const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end) return new Response(null, {status:416, headers:{"Content-Range":"bytes */" + size}});
  const headers = new Headers({
    "Content-Type": "audio/flac", "Accept-Ranges": "bytes",
    "Content-Length": String(end - start + 1), "Cache-Control": "no-store"
  });
  if (range) headers.set("Content-Range", "bytes " + start + "-" + end + "/" + size);
  let offset = start;
  const controller = new AbortController();
  const stream = new ReadableStream({
    async pull(output) {
      const index = Math.floor(offset / partSize);
      const response = await fetch("/parts/" + track + "/" + index + ".bin", {
        signal:controller.signal, cache:"force-cache"
      });
      if (!response.ok) throw Error("Audio segment unavailable");
      const bytes = new Uint8Array(await response.arrayBuffer());
      const from = offset % partSize;
      const count = Math.min(bytes.length - from, end - offset + 1);
      if (count <= 0) throw Error("Incomplete audio segment");
      output.enqueue(bytes.subarray(from, from + count));
      offset += count;
      if (offset > end) output.close();
    },
    cancel() { controller.abort(); }
  });
  return new Response(request.method === "HEAD" ? null : stream, {status:range ? 206 : 200, headers});
}
