// Staff console API.
// GET   /api/admin/enquiries?status=new        (agent+)
// PATCH /api/admin/enquiries  { id, status }   (agent+), every change audited
import { z } from "zod";
import { audit, body, db, handler, json, requireStaff } from "../_lib/server";

const mask = (p: string) => (p ? p.slice(0, 2) + "******" + p.slice(-2) : p);

export const GET = handler(async (req) => {
  const { role } = await requireStaff(req, "agent");
  const status = new URL(req.url).searchParams.get("status") ?? "new";
  const { data, error } = await db().from("enquiries").select("id, kind, ref, status, payload, created_at")
    .eq("status", status).order("created_at", { ascending: false }).limit(100);
  if (error) throw error;
  // Agents see masked numbers; managers and admins see full numbers to call back.
  return json({ enquiries: (data ?? []).map((r) =>
    role === "agent" ? { ...r, payload: { ...r.payload, phone: mask(r.payload.phone) } } : r) });
});

const Patch = z.object({ id: z.string().uuid(), status: z.enum(["called", "verified", "confirmed", "closed"]) }).strict();

export const PATCH = handler(async (req) => {
  const { user } = await requireStaff(req, "agent");
  const p = await body(req, Patch);
  const { error } = await db().from("enquiries").update({ status: p.status }).eq("id", p.id);
  if (error) throw error;
  await audit(user.id, "enquiry.status", "enquiry", p.id, { status: p.status });
  return json({ ok: true });
});
