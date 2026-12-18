import tracks from "../../../public/tracks.json";
import { env } from "cloudflare:workers";
import { musicSearch } from "../../../lib/music-search.mjs";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return musicSearch(request.url, (env as unknown as {JAMENDO_CLIENT_ID?:string}).JAMENDO_CLIENT_ID, tracks, env.YOUTUBE_API_KEY);
}
