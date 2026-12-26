// POST /api/payments/webhook   (called by Razorpay, not by customers)
// Only a correctly signed event can confirm a booking. Safe to receive twice.
import { createHmac, timingSafeEqual } from "node:crypto";
import { audit, db, json } from "../_lib/server";
import { sendTicket } from "../_lib/notify";

function validSignature(raw: string, signature: string | null): boolean {
  if (!signature) return false;
  const expected = createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET!).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request): Promise<Response> {
  const raw = await req.text();
  if (!validSignature(raw, req.headers.get("x-razorpay-signature"))) return json({ error: "bad signature" }, 401);

  const event = JSON.parse(raw);
  const eventId = req.headers.get("x-razorpay-event-id") ?? event.id;
  if (event.event !== "payment.captured") return json({ ignored: true });

  const p = event.payload.payment.entity as { id: string; order_id: string; amount: number; currency: string };
  const { data: booking } = await db().from("bookings")
    .select("id, user_id, hold_id, amount_paise, status").eq("razorpay_order_id", p.order_id).maybeSingle();
  if (!booking) return json({ error: "unknown order" }, 404);

  // Record the payment once. A repeated event hits the unique key and stops here.
  const { error: dup } = await db().from("payments").insert({
    booking_id: booking.id, provider_payment_id: p.id, provider_event_id: eventId,
    amount_paise: p.amount, status: "captured", raw: event,
  });
  if (dup?.code === "23505") return json({ duplicate: true });
  if (dup) throw dup;

  if (p.amount !== booking.amount_paise || p.currency !== "INR") {
    await audit(null, "payment.amount_mismatch", "booking", booking.id, { paid: p.amount, expected: booking.amount_paise });
    return json({ error: "amount mismatch" }, 409);           // refund flow handled by staff
  }

  await db().from("seat_inventory").update({ status: "booked", expires_at: null })
    .eq("hold_id", booking.hold_id).eq("status", "held");
  await db().from("bookings").update({ status: "confirmed", confirmed_at: new Date().toISOString() }).eq("id", booking.id);
  await audit(null, "booking.confirmed", "booking", booking.id, { payment: p.id });

  await sendTicket(booking.id);    // move to Vercel Queues in phase 3 for automatic retries
  return json({ ok: true });
}
