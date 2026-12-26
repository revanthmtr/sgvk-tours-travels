# VK Ride backend plan

How to turn the VK Ride website into a real, secure booking system, built the way
large booking companies (redBus, AbhiBus, airlines) structure theirs.
A working skeleton sits in `backend/`.

---

## 1. The one rule big companies follow

**The browser is never trusted.** It shows things and collects input. Everything that
involves money, seats, prices or another person's data is decided on the server.

Today the site breaks this rule in one place: a signed-in customer's browser inserts
rows into `bookings` directly, including the `total`. Anyone with basic skills could
create a "booking" at any price. The backend below removes that path completely.

---

## 2. Architecture

```
 Customer's phone / browser
        │  HTTPS only (HSTS, strict CSP already on)
        ▼
 ┌──────────────────────────── Vercel ────────────────────────────┐
 │  Firewall + WAF + rate limits + BotID   (blocks bots and abuse)│
 │                                                                │
 │  Static site (today's index.html)                              │
 │                                                                │
 │  /api/*  Vercel Functions (TypeScript, Node, Fluid compute)    │
 │     ├─ trips/search      read-only, cached                     │
 │     ├─ holds             lock seats for 10 minutes             │
 │     ├─ bookings          server computes the fare, opens order │
 │     ├─ payments/webhook  Razorpay tells us "paid" (signed)     │
 │     ├─ enquiries         cab / TTD / tour requests             │
 │     └─ admin/*           staff only, role checked              │
 │                                                                │
 │  Queues      → send WhatsApp ticket, SMS, email (retried)      │
 │  Schedules   → release expired seat holds every minute         │
 └────────────────────────────────────────────────────────────────┘
        │ service key (server only)          │
        ▼                                    ▼
 Supabase (Postgres + Auth)            Razorpay (payments)
   · WhatsApp OTP login (Twilio Verify) Twilio / WhatsApp Business (messages)
   · Row Level Security on every table
   · Seat locking enforced by the database itself
```

### Why these pieces

| Need | Choice | Why |
|---|---|---|
| Login | Supabase Auth, phone OTP over WhatsApp (Twilio Verify) | Already built into the site; no passwords to leak |
| Database | Supabase Postgres (via Vercel Marketplace) | Real SQL, transactions, Row Level Security, daily backups |
| API | Vercel Functions in TypeScript | Same host as the site, scales automatically, no servers to patch |
| Payments | Razorpay (UPI, cards, netbanking) | Indian standard; card data never touches our servers (PCI handled by Razorpay) |
| Background work | Vercel Queues | Tickets and messages retry automatically if Twilio is slow |
| Timers | Vercel Schedules | Frees seats when a customer abandons payment |
| Abuse protection | Vercel Firewall rate limits + BotID | Stops OTP spam and seat-hoarding bots |

---

## 3. How a bus booking works (the core flow)

1. **Search** – `GET /api/trips/search?from=&to=&date=` returns trips and seat maps.
   Read-only and cacheable.
2. **Hold seats** – `POST /api/holds {tripId, seats[]}` (signed-in only).
   A single database function locks the seats for 10 minutes. A unique index makes
   double-booking **physically impossible**, even if two people tap at the same
   millisecond.
3. **Create booking** – `POST /api/bookings {holdId, passengers[], idempotencyKey}`.
   The server looks up the real fare, applies offer codes itself, writes a
   `pending_payment` booking and opens a Razorpay order for that exact amount.
4. **Pay** – the browser opens Razorpay Checkout with the order id. The customer pays
   on Razorpay's page.
5. **Confirm** – Razorpay calls `POST /api/payments/webhook`. The server verifies
   Razorpay's signature, checks the amount matches, marks the booking `confirmed` and
   the seats `booked`. Processing the same event twice does nothing (idempotent).
6. **Ticket** – a queue job sends the e-ticket on WhatsApp and email.
7. **Clean-up** – every minute a schedule releases holds older than 10 minutes.

Nothing the browser says about price or payment status is ever believed.

Cab, TTD and tour **enquiries** stay simple: `POST /api/enquiries` validates input,
saves it, and queues a WhatsApp alert to your travel desk.

---

## 4. Security checklist (what "secured like big companies" means)

**Identity**
- WhatsApp OTP only; OTP sends rate-limited per number and per IP.
- Short-lived access tokens; every API call verifies the Supabase JWT on the server.
- Staff accounts have roles (`agent`, `manager`, `admin`) in a `staff_roles` table;
  admin routes check the role on every request. Staff use 2-step login.

**Data**
- Row Level Security on every table: customers only ever see their own rows.
- Customers can **read** their bookings and payments but can **never write** them.
- The Supabase service key lives only in Vercel environment variables (Secret type),
  never in `config.js` or the browser.
- Aadhaar/ID numbers are not stored. Phone numbers are masked in staff views.
- Every staff action is written to an append-only `audit_log`.

**Money**
- Fare computed on the server from the database, in paise (integers, no rounding errors).
- Razorpay webhook signature verified with a secret; amount and order id cross-checked.
- Idempotency keys on booking creation and payment events.

**Input and transport**
- Every request body validated with a schema (zod); unknown fields rejected.
- HTTPS only, HSTS, strict Content-Security-Policy (already live on the site).
- CORS limited to your own domain.

**Operations**
- Vercel Firewall: rate limits on `/api/holds`, `/api/bookings` and OTP; BotID on checkout.
- Separate environments: Preview (test keys, test database) and Production.
- Daily database backups with point-in-time restore (Supabase Pro).
- Error tracking and logs reviewed; alerts when payments or webhooks fail.
- Dependencies updated monthly; secrets rotated every 90 days.

---

## 5. Rollout plan

| Phase | What ships | Result |
|---|---|---|
| **0. Accounts live** (1–2 days) | Create Supabase project, Twilio Verify for WhatsApp, run `docs/supabase-setup.sql`, add keys to `config.js` | Real logins; enquiries saved for your team |
| **1. Lock down** (2–3 days) | Run `backend/db/001_schema.sql`, remove browser insert on `bookings`, deploy `/api/enquiries` | No more client-written bookings; travel desk alerts |
| **2. Real inventory** (1 week) | Operators, routes, trips and seats in the database; `/api/trips/search` and `/api/holds` | Live seat maps; no double-booking |
| **3. Payments** (1 week) | Razorpay account, `/api/bookings`, webhook, ticket queue | Customers pay online and get WhatsApp tickets |
| **4. Staff console** (1–2 weeks) | `/api/admin/*` and a simple admin page: enquiries, bookings, refunds | Team manages everything in one place |
| **5. Hardening** (ongoing) | Firewall rules, BotID, monitoring, load test before festival seasons | Ready for Tirupati rush days |

---

## 6. What you need to set up (accounts and keys)

| Service | Used for | Where the key goes |
|---|---|---|
| Supabase | Database + login | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (server); anon key in `config.js` |
| Twilio Verify + WhatsApp sender | OTP and tickets | Configured inside Supabase Auth; `TWILIO_*` for ticket messages |
| Razorpay | Payments | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` |
| Vercel | Hosting, functions, queues | Project → Settings → Environment Variables |

All server keys are added as **Secret** environment variables in Vercel, never committed.
See `backend/.env.example` for the full list.

**Rough running cost at launch:** Supabase Pro ~$25/month, Vercel Pro ~$20/month,
Twilio WhatsApp ~₹0.3–0.8 per message, Razorpay ~2% per payment.
