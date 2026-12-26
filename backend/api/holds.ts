// POST /api/holds  { tripId, seats: ["14","15"] }   (signed-in customers only)
// Locks the seats for 10 minutes. The database guarantees no seat is held twice.
import { z } from "zod";
import { body, db, handler, HttpError, json, requireUser } from "./_lib/server";

const Body = z.object({
  tripId: z.string().uuid(),
  seats: z.array(z.string().regex(/^[A-Z0-9]{1,4}$/)).min(1).max(6),
}).strict();

export const POST = handler(async (req) => {
  const user = await requireUser(req);
  const { tripId, seats } = await body(req, Body);

  const { data: holdId, error } = await db().rpc("hold_seats", {
    p_trip: tripId, p_seats: [...new Set(seats)], p_user: user.id, p_minutes: 10,
  });
  if (error?.code === "23505") throw new HttpError(409, "One of those seats was just taken. Please pick another.");
  if (error?.code === "22023") throw new HttpError(400, error.message);
  if (error) throw error;

  return json({ holdId, expiresInSeconds: 600 }, 201);
});
