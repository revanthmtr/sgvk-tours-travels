// POST /api/enquiries  { kind: "cab"|"ttd"|"pkg", name, phone, details }  (signed-in)
import { z } from "zod";
import { body, db, handler, json, requireUser } from "./_lib/server";
import { alertDesk } from "./_lib/notify";

const Body = z.object({
  kind: z.enum(["cab", "ttd", "pkg"]),
  name: z.string().trim().min(2).max(60),
  phone: z.string().regex(/^[6-9]\d{9}$/),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  details: z.record(z.string().max(40), z.union([z.string().max(300), z.number(), z.boolean()])).default({}),
}).strict();

export const POST = handler(async (req) => {
  const user = await requireUser(req);
  const e = await body(req, Body);
  const ref = `VK-${e.kind.toUpperCase()}-` + Math.random().toString(36).slice(2, 7).toUpperCase();

  const { error } = await db().from("enquiries").insert({ user_id: user.id, kind: e.kind, ref, status: "new", payload: e });
  if (error) throw error;

  await alertDesk(`New ${e.kind.toUpperCase()} enquiry ${ref}\n${e.name} · +91 ${e.phone}${e.date ? "\nDate: " + e.date : ""}`);
  return json({ ref }, 201);
});
