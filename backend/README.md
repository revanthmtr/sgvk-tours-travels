# VK Ride backend skeleton

Server-side code for real bookings and payments. The full plan, security model and
rollout phases are in [`docs/BACKEND-PLAN.md`](../docs/BACKEND-PLAN.md).

**Not live yet.** This folder is not deployed: Vercel only runs functions from a root
`api/` folder. It goes live in phases, once the accounts and keys below exist.

```
backend/
├── db/001_schema.sql          inventory, seat locking, payments, audit log, RLS
├── api/_lib/server.ts         auth check, staff roles, errors, validation, audit
├── api/_lib/notify.ts         WhatsApp ticket + travel-desk alerts (Twilio)
├── api/trips/search.ts        GET   search trips and taken seats
├── api/holds.ts               POST  lock seats for 10 minutes
├── api/bookings.ts            POST  server-priced booking + Razorpay order
├── api/payments/webhook.ts    POST  signed Razorpay confirmation (idempotent)
├── api/enquiries.ts           POST  cab / TTD / tour enquiries
├── api/admin/enquiries.ts     GET/PATCH staff console, role-checked, audited
├── api/jobs/release-holds.ts  GET   scheduled clean-up of expired holds
└── .env.example               every secret the server needs
```

## Going live (phase by phase)

1. In Supabase SQL Editor run `docs/supabase-setup.sql`, then `backend/db/001_schema.sql`.
2. Add the variables from `.env.example` in Vercel as **Secret** values
   (test keys for Preview, live keys for Production).
3. Move `backend/api` to the repository root as `api/`, and merge `package.json`
   dependencies into a root `package.json`.
4. Add the schedule and firewall rate limits to `vercel.json` / the Vercel dashboard:
   - schedule: `GET /api/jobs/release-holds` every minute
   - rate limit: 20 requests/minute per IP on `/api/holds` and `/api/bookings`
5. Point the website at the API: seat selection calls `/api/holds`, checkout calls
   `/api/bookings` and opens Razorpay Checkout, enquiries call `/api/enquiries`.
6. In Razorpay, add the webhook `https://<your-domain>/api/payments/webhook` for
   `payment.captured`, with the same `RAZORPAY_WEBHOOK_SECRET`.
7. Test end to end in Preview with Razorpay test cards before switching to live keys.
