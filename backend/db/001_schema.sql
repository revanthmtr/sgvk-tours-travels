-- VK Ride: production booking schema (run after docs/supabase-setup.sql).
-- Principle: customers may READ their own data; only the server (service key) writes
-- bookings, seats and payments. Amounts are stored in paise (integers).

-- ---------- 1. Close the old hole: browsers can no longer insert bookings ----------
drop policy if exists "own bookings add" on public.bookings;

-- ---------- 2. Staff and roles ----------
create table if not exists public.staff_roles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('agent','manager','admin')),
  created_at timestamptz default now()
);
alter table public.staff_roles enable row level security;   -- no policies: server only

create or replace function public.has_role(min_role text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from staff_roles s where s.user_id = auth.uid()
      and array_position(array['agent','manager','admin'], s.role)
       >= array_position(array['agent','manager','admin'], min_role));
$$;

-- ---------- 3. Inventory ----------
create table if not exists public.operators (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  active boolean not null default true
);

create table if not exists public.routes (
  id uuid primary key default gen_random_uuid(),
  from_city text not null,
  to_city text not null,
  distance_km int not null check (distance_km > 0),
  unique (from_city, to_city)
);

create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  route_id uuid not null references public.routes (id),
  operator_id uuid not null references public.operators (id),
  coach_type text not null,                     -- 'VK Signature', 'VK Express', ...
  departs_at timestamptz not null,
  arrives_at timestamptz not null,
  base_fare_paise int not null check (base_fare_paise > 0),
  seat_layout jsonb not null,                   -- seat ids, deck, sleeper/seater, fare overrides
  status text not null default 'scheduled' check (status in ('scheduled','cancelled','departed')),
  check (arrives_at > departs_at)
);
create index if not exists trips_search on public.trips (route_id, departs_at);

-- One row per seat that is held or sold. The partial unique index is what makes
-- double-booking impossible: two transactions cannot both hold seat 14 on a trip.
create table if not exists public.seat_inventory (
  id bigint generated always as identity primary key,
  trip_id uuid not null references public.trips (id) on delete cascade,
  seat_no text not null,
  status text not null check (status in ('held','booked','released')),
  hold_id uuid not null,
  user_id uuid not null references auth.users (id),
  expires_at timestamptz,
  created_at timestamptz default now()
);
create unique index if not exists seat_once
  on public.seat_inventory (trip_id, seat_no) where status in ('held','booked');
create index if not exists seat_hold on public.seat_inventory (hold_id);
create index if not exists seat_expiry on public.seat_inventory (expires_at) where status = 'held';

-- ---------- 4. Bookings, passengers, payments ----------
alter table public.bookings
  add column if not exists trip_id uuid references public.trips (id),
  add column if not exists hold_id uuid,
  add column if not exists amount_paise int,
  add column if not exists idempotency_key text,
  add column if not exists razorpay_order_id text unique,
  add column if not exists confirmed_at timestamptz;
create unique index if not exists bookings_idem on public.bookings (user_id, idempotency_key)
  where idempotency_key is not null;

create table if not exists public.booking_passengers (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  seat_no text not null,
  name text not null check (char_length(name) between 2 and 60),
  age int not null check (age between 1 and 110),
  gender text not null check (gender in ('M','F','O'))
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id),
  provider text not null default 'razorpay',
  provider_payment_id text unique,
  provider_event_id text unique,               -- idempotency for webhooks
  amount_paise int not null,
  status text not null check (status in ('captured','failed','refunded')),
  raw jsonb,
  created_at timestamptz default now()
);

-- ---------- 5. Audit log (append-only) ----------
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  actor uuid,
  action text not null,
  entity text not null,
  entity_id text,
  details jsonb,
  at timestamptz default now()
);
revoke update, delete on public.audit_log from anon, authenticated;

-- ---------- 6. Row Level Security ----------
alter table public.operators          enable row level security;
alter table public.routes             enable row level security;
alter table public.trips              enable row level security;
alter table public.seat_inventory     enable row level security;
alter table public.booking_passengers enable row level security;
alter table public.payments           enable row level security;
alter table public.audit_log          enable row level security;

create policy "public read operators" on public.operators for select using (active);
create policy "public read routes"    on public.routes    for select using (true);
create policy "public read trips"     on public.trips     for select using (status = 'scheduled');
create policy "own passengers read"   on public.booking_passengers for select
  using (exists (select 1 from bookings b where b.id = booking_id and b.user_id = auth.uid()));
create policy "own payments read"     on public.payments for select
  using (exists (select 1 from bookings b where b.id = booking_id and b.user_id = auth.uid()));
create policy "staff read audit"      on public.audit_log for select using (has_role('manager'));
-- seat_inventory: no policies. Seat maps are served by the API, never read directly.

-- ---------- 7. Atomic seat hold (called by the API with the service key) ----------
create or replace function public.hold_seats(p_trip uuid, p_seats text[], p_user uuid, p_minutes int default 10)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_hold uuid := gen_random_uuid(); s text;
begin
  if array_length(p_seats,1) is null or array_length(p_seats,1) > 6 then
    raise exception 'between 1 and 6 seats' using errcode = '22023';
  end if;
  if not exists (select 1 from trips where id = p_trip and status = 'scheduled' and departs_at > now()) then
    raise exception 'trip not bookable' using errcode = '22023';
  end if;
  -- one active hold per customer per trip
  update seat_inventory set status = 'released'
   where trip_id = p_trip and user_id = p_user and status = 'held';
  foreach s in array p_seats loop
    insert into seat_inventory (trip_id, seat_no, status, hold_id, user_id, expires_at)
    values (p_trip, s, 'held', v_hold, p_user, now() + make_interval(mins => p_minutes));
  end loop;                       -- a taken seat raises unique_violation and rolls back all
  return v_hold;
end $$;

create or replace function public.release_expired_holds() returns int
language sql security definer set search_path = public as $$
  with r as (update seat_inventory set status = 'released'
             where status = 'held' and expires_at < now() returning 1)
  select count(*)::int from r;
$$;

revoke execute on function public.hold_seats(uuid, text[], uuid, int) from anon, authenticated;
revoke execute on function public.release_expired_holds() from anon, authenticated;
