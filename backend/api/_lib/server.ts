// Shared server helpers. Runs only on Vercel Functions, never in the browser.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

// Service-role client: bypasses Row Level Security, so it is used only after the
// caller has been authenticated and authorised in code.
let admin: SupabaseClient | null = null;
export function db(): SupabaseClient {
  admin ??= createClient(need("SUPABASE_URL"), need("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return admin;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN ?? "https://vkride.com";

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": ALLOWED_ORIGIN,
      "x-content-type-options": "nosniff",
    },
  });
}

// Wrap every handler: uniform errors, no stack traces leaked to the client.
export function handler(fn: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    try {
      const origin = req.headers.get("origin");
      if (origin && origin !== ALLOWED_ORIGIN && req.method !== "GET") throw new HttpError(403, "Origin not allowed");
      return await fn(req);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      if (e instanceof z.ZodError) return json({ error: "Invalid request", fields: e.flatten().fieldErrors }, 400);
      console.error(e);
      return json({ error: "Something went wrong. Please try again." }, 500);
    }
  };
}

// Verify the Supabase access token the browser sends as "Authorization: Bearer ...".
export async function requireUser(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Please sign in");
  const { data, error } = await db().auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Session expired. Please sign in again");
  return data.user;
}

const RANK = { agent: 1, manager: 2, admin: 3 } as const;
export async function requireStaff(req: Request, min: keyof typeof RANK) {
  const user = await requireUser(req);
  const { data } = await db().from("staff_roles").select("role").eq("user_id", user.id).maybeSingle();
  if (!data || RANK[data.role as keyof typeof RANK] < RANK[min]) throw new HttpError(403, "Not allowed");
  return { user, role: data.role as keyof typeof RANK };
}

export async function audit(actor: string | null, action: string, entity: string, entityId: string, details?: unknown) {
  await db().from("audit_log").insert({ actor, action, entity, entity_id: entityId, details });
}

export async function body<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  const raw = await req.text();
  if (raw.length > 20_000) throw new HttpError(413, "Request too large");
  return schema.parse(JSON.parse(raw || "{}"));
}
