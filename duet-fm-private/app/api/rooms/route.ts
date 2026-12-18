import { env } from "cloudflare:workers";
import { roomApi } from "../../../lib/room-api.mjs";
import tracks from "../../../public/tracks.json";

export const dynamic = "force-dynamic";
const durations = tracks.map(track => track.duration);

async function handle(request: Request) {
  const db = env.DB;
  if (!db) return Response.json({ error: "Room storage is unavailable." }, { status: 503 });
  return roomApi(request, {
    first: (sql: string, params: (string | number)[]) => db.prepare(sql).bind(...params).first(),
  }, durations);
}

export { handle as GET, handle as POST };
