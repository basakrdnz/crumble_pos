-- Yardım çağrısı (2026-11-28, kullanıcı isteği): in a rush the cashier presses
-- "Yardım çağır" on the POS (quick sale), confirms, and every partner phone
-- gets a push with its own sound (assets/sounds/yardim.wav in the app). On the
-- phone one picks who is coming (Nalan, Başak, Sevinç); the POS shows
-- "Başak geliyor" and the other phones get a plain "Başak geliyor" push.
--
-- The POS calls help_call() directly, not through the outbox: a call that
-- reaches the cloud hours later (offline) would be useless, so the POS shows
-- "Gönderilemedi" instead and nothing is queued.

create table public.help_calls (
  id uuid primary key,
  created_at timestamptz not null default now(),
  responder text check (responder in ('Nalan', 'Başak', 'Sevinç')),
  responded_at timestamptz,
  constraint help_calls_response check ((responder is null) = (responded_at is null))
);
alter table public.help_calls enable row level security;
revoke all on public.help_calls from anon;
revoke insert, update, delete, truncate on public.help_calls from authenticated;
create policy help_calls_select on public.help_calls
  for select to authenticated using (private.is_device() or private.is_partner());
grant select on public.help_calls to authenticated;

-- Nothing is deleted; the answer is written once and then frozen.
create function private.help_calls_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'Yardım çağrısı silinemez.' using errcode = '42501';
  end if;
  if new is not distinct from old then
    return new;
  end if;
  if new.id <> old.id or new.created_at <> old.created_at or old.responder is not null then
    raise exception 'Yardım çağrısı değiştirilemez.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger help_calls_guard before update or delete on public.help_calls
  for each row execute function private.help_calls_guard();
create trigger help_calls_no_truncate before truncate on public.help_calls
  for each statement execute function private.help_calls_guard();

-- push_log gets the two new kinds; they are not once a day.
alter table public.push_log drop constraint push_log_kind_check;
alter table public.push_log add constraint push_log_kind_check
  check (kind in ('day_open', 'day_end', 'above_average', 'month_record', 'help_call', 'help_coming'));
drop index public.push_log_once_a_day_idx;
create unique index push_log_once_a_day_idx on public.push_log (kind, day)
  where kind in ('day_open', 'above_average', 'month_record');

-- One push to every enabled phone except p_skip_token (the phone that
-- answered), with extra Expo fields (sound, data, ...). Logged; errors are
-- swallowed like private.push().
create function private.push_to_phones(p_kind text, p_title text, p_body text, p_extra jsonb, p_skip_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  messages jsonb;
  n integer;
begin
  select jsonb_agg(jsonb_build_object('to', token, 'title', p_title, 'body', p_body, 'sound', 'default') || p_extra), count(*)
    into messages, n
    from public.push_tokens where enabled and token is distinct from p_skip_token;
  insert into public.push_log (kind, day, title, body, recipients)
  values (p_kind, private.istanbul_now()::date, p_title, p_body, n);
  if n > 0 then
    perform net.http_post(
      url := 'https://exp.host/--/api/v2/push/send',
      body := messages,
      headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb
    );
  end if;
exception when others then
  raise warning 'push % failed: %', p_kind, sqlerrm;
end;
$$;

-- POS: call for help. The id comes from the POS, so a retried call is harmless.
create function public.help_call(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_device() then
    raise exception 'Yardımı sadece kasa çağırabilir.' using errcode = '42501';
  end if;
  insert into public.help_calls (id) values (p_id) on conflict (id) do nothing;
  if found then
    perform private.push_to_phones(
      'help_call',
      'Kasada yardım lazım',
      to_char(now() at time zone 'Europe/Istanbul', 'HH24:MI') || ' · Kim geliyor? Dokun ve seç.',
      jsonb_build_object(
        'sound', 'yardim.wav',
        'priority', 'high',
        'interruptionLevel', 'time-sensitive',
        'data', jsonb_build_object('type', 'help_call', 'id', p_id)
      ),
      null
    );
  end if;
end;
$$;
revoke all on function public.help_call(uuid) from public, anon;
grant execute on function public.help_call(uuid) to authenticated;

-- Phone: "Başak geliyor". The first answer wins; returns who is coming (maybe
-- someone who answered a moment earlier). p_token: this phone, left out of the
-- "geliyor" push.
create function public.help_respond(p_id uuid, p_name text, p_token text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  call public.help_calls%rowtype;
begin
  if not private.is_partner() then
    raise exception 'Sadece ortaklar yardım çağrısına cevap verebilir.' using errcode = '42501';
  end if;
  if p_name is null or p_name not in ('Nalan', 'Başak', 'Sevinç') then
    raise exception 'Bilinmeyen isim.' using errcode = '22023';
  end if;
  update public.help_calls set responder = p_name, responded_at = now()
  where id = p_id and responder is null
  returning * into call;
  if found then
    perform private.push_to_phones(
      'help_coming',
      p_name || ' geliyor',
      'Kasadaki yardım çağrısına (' || to_char(call.created_at at time zone 'Europe/Istanbul', 'HH24:MI') || ') ' || p_name || ' gidiyor.',
      jsonb_build_object('data', jsonb_build_object('type', 'help_coming', 'id', p_id)),
      p_token
    );
    return p_name;
  end if;
  select * into call from public.help_calls where id = p_id;
  if not found then
    raise exception 'Yardım çağrısı bulunamadı.' using errcode = 'P0002';
  end if;
  return call.responder;
end;
$$;
revoke all on function public.help_respond(uuid, text, text) from public, anon;
grant execute on function public.help_respond(uuid, text, text) to authenticated;

-- The phone sees a new call (and the answer) without waiting for its poll.
alter publication supabase_realtime add table public.help_calls;
