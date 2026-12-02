-- Work your research assistant (Clicky) made: offers, report templates, laws, posts, study guides,
-- prospect and partner lists. Private to you. Loaded by scripts/clicky-sync.mjs from your own Mac.

insert into storage.buckets (id, name, public, file_size_limit)
values ('clicky', 'clicky', false, 26214400)
on conflict (id) do nothing;

create policy clicky_files_read on storage.objects for select to authenticated
  using (bucket_id = 'clicky' and (storage.foldername(name))[1] = (select auth.uid())::text);

create table public.clicky_outputs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  job text not null check (char_length(job) between 1 and 200),
  job_title text not null check (char_length(job_title) between 1 and 300),
  source_file text not null check (char_length(source_file) between 1 and 300),
  category text not null check (category in ('offer', 'report', 'laws', 'linkedin', 'study', 'prospects', 'partners', 'outreach')),
  title text not null check (char_length(title) between 1 and 300),
  kind text not null check (kind in ('markdown', 'table', 'file')),
  body text check (char_length(body) <= 200000),
  rows jsonb check (rows is null or jsonb_typeof(rows) = 'array'),
  path text check (char_length(path) <= 500),
  mime text check (char_length(mime) <= 200),
  size_bytes integer check (size_bytes >= 0),
  made_at timestamptz,
  synced_at timestamptz not null default now(),
  unique (user_id, job, source_file)
);
create index clicky_outputs_user_category on public.clicky_outputs (user_id, category);
alter table public.clicky_outputs enable row level security;
create policy clicky_outputs_read on public.clicky_outputs for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.clicky_outputs from anon;
revoke insert, update, delete on public.clicky_outputs from authenticated;
