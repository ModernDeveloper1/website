-- NearT4sk bookings and SMS delivery records
-- Apply after 001_initial_schema.sql in Supabase SQL Editor.

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs(id) on delete cascade,
  booked_by uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'cancelled', 'completed')),
  message text check (message is null or char_length(message) <= 1200),
  scheduled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint booking_not_job_owner check (booked_by <> created_by)
);

-- Keep the requester and job owner from seeing unrelated bookings.
alter table public.bookings enable row level security;

drop policy if exists "bookings_read_participants" on public.bookings;
create policy "bookings_read_participants" on public.bookings
  for select to authenticated
  using (
    auth.uid() = booked_by
    or auth.uid() = (select jobs.created_by from public.jobs where jobs.id = bookings.job_id)
  );

drop policy if exists "bookings_requester_create" on public.bookings;
create policy "bookings_requester_create" on public.bookings
  for insert to authenticated
  with check (
    auth.uid() = booked_by
    and booked_by <> (select jobs.created_by from public.jobs where jobs.id = bookings.job_id)
    and status = 'pending'
  );

drop policy if exists "bookings_requester_cancel" on public.bookings;
create policy "bookings_requester_cancel" on public.bookings
  for update to authenticated
  using (auth.uid() = booked_by)
  with check (auth.uid() = booked_by and status = 'cancelled');

drop policy if exists "bookings_job_owner_update" on public.bookings;
create policy "bookings_job_owner_update" on public.bookings
  for update to authenticated
  using (auth.uid() = (select jobs.created_by from public.jobs where jobs.id = bookings.job_id))
  with check (
    auth.uid() = (select jobs.created_by from public.jobs where jobs.id = bookings.job_id)
    and status in ('pending', 'accepted', 'declined', 'completed')
  );

create index if not exists bookings_job_id_idx on public.bookings (job_id);
create index if not exists bookings_booked_by_idx on public.bookings (booked_by);
create index if not exists bookings_status_idx on public.bookings (status);

-- Store delivery metadata only; do not store SMS body or recipient phone number here.
create table if not exists public.sms_notifications (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid references public.bookings(id) on delete set null,
  recipient_user_id uuid references auth.users(id) on delete set null,
  provider text not null check (provider in ('dataflows', 'twilio')),
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed')),
  provider_message_id text,
  failure_code text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

alter table public.sms_notifications enable row level security;

drop policy if exists "sms_notifications_recipient_read" on public.sms_notifications;
create policy "sms_notifications_recipient_read" on public.sms_notifications
  for select to authenticated
  using (auth.uid() = recipient_user_id);

create index if not exists sms_notifications_booking_id_idx on public.sms_notifications (booking_id);
create index if not exists sms_notifications_recipient_idx on public.sms_notifications (recipient_user_id);
create index if not exists sms_notifications_created_at_idx on public.sms_notifications (created_at desc);
