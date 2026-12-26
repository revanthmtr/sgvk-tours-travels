// Customer and travel-desk messages over WhatsApp (Twilio). Failures never break a booking.
import { db } from "./server";

async function whatsapp(to: string, text: string) {
  const sid = process.env.TWILIO_ACCOUNT_SID!, token = process.env.TWILIO_AUTH_TOKEN!;
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: { authorization: "Basic " + Buffer.from(`${sid}:${token}`).toString("base64"),
      "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ From: `whatsapp:${process.env.TWILIO_WHATSAPP_FROM}`, To: `whatsapp:+${to}`, Body: text }),
  });
  if (!res.ok) throw new Error(`Twilio ${res.status}`);
}

export async function sendTicket(bookingId: string) {
  try {
    const { data: b } = await db().from("bookings")
      .select("ref, date, amount_paise, user_id, booking_passengers(seat_no,name)").eq("id", bookingId).single();
    const { data: u } = await db().auth.admin.getUserById(b!.user_id);
    const seats = (b!.booking_passengers as { seat_no: string }[]).map((p) => p.seat_no).join(", ");
    await whatsapp(u.user!.phone!, `VK Ride ticket ${b!.ref}\nDate: ${b!.date}\nSeats: ${seats}\nPaid: ₹${b!.amount_paise / 100}\nHappy journey!`);
  } catch (e) { console.error("ticket message failed", bookingId, e); }
}

export async function alertDesk(text: string) {
  try { await whatsapp(process.env.DESK_WHATSAPP!, text); } catch (e) { console.error("desk alert failed", e); }
}
