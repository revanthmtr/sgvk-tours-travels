// Runs every minute on a Vercel Schedule. Frees seats from abandoned checkouts.
// Protected by a shared secret so the public cannot trigger it.
import { db, json } from "../_lib/server";

export async function GET(req: Request): Promise<Response> {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) return json({ error: "forbidden" }, 403);
  const { data, error } = await db().rpc("release_expired_holds");
  if (error) throw error;
  return json({ released: data });
}
