// GET /api/trips/search?from=Bengaluru&to=Tirupati&date=2026-12-30
// Public and read-only. Returns trips with which seats are already taken.
import { z } from "zod";
import { db, handler, json } from "../_lib/server";

const Q = z.object({
  from: z.string().min(2).max(40),
  to: z.string().min(2).max(40),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const GET = handler(async (req) => {
  const q = Q.parse(Object.fromEntries(new URL(req.url).searchParams));
  const start = new Date(`${q.date}T00:00:00+05:30`);
  const end = new Date(start.getTime() + 86_400_000);

  const { data: trips, error } = await db()
    .from("trips")
    .select("id, coach_type, departs_at, arrives_at, base_fare_paise, seat_layout, routes!inner(from_city,to_city), operators(name)")
    .eq("routes.from_city", q.from).eq("routes.to_city", q.to)
    .eq("status", "scheduled")
    .gte("departs_at", start.toISOString()).lt("departs_at", end.toISOString())
    .order("departs_at");
  if (error) throw error;

  const ids = (trips ?? []).map((t) => t.id);
  const { data: taken } = ids.length
    ? await db().from("seat_inventory").select("trip_id, seat_no").in("trip_id", ids).in("status", ["held", "booked"])
    : { data: [] as { trip_id: string; seat_no: string }[] };

  const res = json({
    trips: (trips ?? []).map((t) => ({
      ...t,
      taken: (taken ?? []).filter((s) => s.trip_id === t.id).map((s) => s.seat_no),
    })),
  });
  res.headers.set("cache-control", "public, s-maxage=15, stale-while-revalidate=30");
  return res;
});
