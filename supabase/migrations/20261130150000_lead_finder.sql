-- The lead finder: companies found for you (hiring web roles, or local businesses in your city),
-- queued as 'found' and checked 20 a day. Phone numbers make cold calls possible.
alter table public.audit_prospects
  add column source text check (source in ('manual', 'hiring', 'local')),
  add column phone text check (char_length(phone) <= 60),
  add column platform text check (char_length(platform) <= 40),
  add column kind text check (char_length(kind) <= 80),
  add column note text check (char_length(note) <= 300);

alter table public.audit_prospects drop constraint if exists audit_prospects_status_check;
alter table public.audit_prospects add constraint audit_prospects_status_check
  check (status in ('found', 'checked', 'drafted', 'sent', 'replied', 'won', 'not_now'));

create index audit_prospects_found on public.audit_prospects (user_id, status) where status = 'found';
