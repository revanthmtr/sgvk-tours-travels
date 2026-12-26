// POST /api/bookings  { holdId, passengers[], offerCode?, idempotencyKey }
// The server works out the price. Whatever amount the browser might send is ignored.
import { z } from "zod";
import { audit, body, db, handler, HttpError, json, requireUser } from "./_lib/server";

const Passenger = z.object({
  seatNo: z.string().regex(/^[A-Z0-9]{1,4}$/),
  name: z.string().trim().min(2).max(60),
  age: z.number().int().min(1).max(110),
  gender: z.enum(["M", "F", "O"]),
}).strict();

const Body = z.object({
  holdId: z.string().uuid(),
  passengers: z.array(Passenger).min(1).max(6),
  offerCode: z.string().max(20).optional(),
  idempotencyKey: z.string().min(16).max(64),
}).strict();

const OFFERS: Record<string, (fare: number) => number> = {
  // Prefer a table for offers; kept inline in the skeleton.
  FIRSTRIDE: (fare) => (fare >= 50_000 ? 15_000 : 0), // ₹150 off on ₹500+
};

export const POST = handler(async (req) => {
  const user = await requireUser(req);
  const b = await body(req, Body);

  // Same request sent twice (double tap, flaky network) returns the same booking.
  const { data: existing } = await db().from("bookings")
    .select("id, ref, amount_paise, razorpay_order_id").eq("user_id", user.id).eq("idempotency_key", b.idempotencyKey).maybeSingle();
  if (existing) return json(existing);

  const { data: seats, error } = await db().from("seat_inventory")
    .select("trip_id, seat_no, expires_at").eq("hold_id", b.holdId).eq("user_id", user.id).eq("status", "held");
  if (error) throw error;
  if (!seats?.length || seats.some((s) => new Date(s.expires_at!) < new Date()))
    throw new HttpError(410, "Your seat hold expired. Please choose seats again.");

  const held = new Set(seats.map((s) => s.seat_no));
  if (b.passengers.length !== held.size || !b.passengers.every((p) => held.has(p.seatNo)))
    throw new HttpError(400, "Passengers must match the seats you picked.");

  const { data: trip } = await db().from("trips")
    .select("id, base_fare_paise, seat_layout, routes(from_city,to_city), departs_at").eq("id", seats[0].trip_id).single();
  if (!trip) throw new HttpError(404, "Trip not found");

  const layout = trip.seat_layout as { fares?: Record<string, number> };
  const fare = seats.reduce((sum, s) => sum + (layout.fares?.[s.seat_no] ?? trip.base_fare_paise), 0);
  const discount = b.offerCode ? (OFFERS[b.offerCode.toUpperCase()]?.(fare) ?? 0) : 0;
  const gst = Math.round((fare - discount) * 0.05);
  const amount = fare - discount + gst;

  const ref = "VK" + Math.random().toString(36).slice(2, 8).toUpperCase();
  const { data: booking, error: bErr } = await db().from("bookings").insert({
    user_id: user.id, ref, kind: "bus", trip_id: trip.id, hold_id: b.holdId, date: trip.departs_at.slice(0, 10),
    status: "pending_payment", amount_paise: amount, total: Math.round(amount / 100), idempotency_key: b.idempotencyKey,
  }).select("id").single();
  if (bErr) throw bErr;

  await db().from("booking_passengers").insert(
    b.passengers.map((p) => ({ booking_id: booking.id, seat_no: p.seatNo, name: p.name, age: p.age, gender: p.gender })),
  );

  // Razorpay order for exactly the amount computed above.
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64");
  const rp = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: { authorization: `Basic ${auth}`, "content-type": "application/json" },
    body: JSON.stringify({ amount, currency: "INR", receipt: ref, notes: { booking_id: booking.id } }),
  });
  if (!rp.ok) throw new HttpError(502, "Payment service is busy. Please try again.");
  const order = (await rp.json()) as { id: string };

  await db().from("bookings").update({ razorpay_order_id: order.id }).eq("id", booking.id);
  await audit(user.id, "booking.created", "booking", booking.id, { amount, discount });

  return json({ bookingId: booking.id, ref, amountPaise: amount, razorpayOrderId: order.id, razorpayKeyId: process.env.RAZORPAY_KEY_ID }, 201);
});
