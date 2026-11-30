-- Extra email inboxes that are only read for job-alert emails (LinkedIn, Indeed, a11yjobs…).
-- Applications are still sent from the one main account in mail_accounts.
create table public.alert_inboxes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  email text not null,
  secret_ciphertext text not null,
  secret_iv text not null,
  secret_tag text not null,
  last_uid bigint,
  connected_at timestamptz not null default now(),
  last_checked_at timestamptz,
  last_found int not null default 0,
  last_error text,
  unique (user_id, email)
);

alter table public.alert_inboxes enable row level security;
create policy alert_inboxes_read on public.alert_inboxes for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.alert_inboxes from authenticated, anon;
grant select (id, user_id, email, connected_at, last_checked_at, last_found, last_error) on public.alert_inboxes to authenticated;
