-- Widget kendi kendine yenilensin (2026-12-19, kullanıcı: "en azından 5 dakikada
-- 1 yenileme"): the home-screen widget cannot fetch anything itself, only the
-- app can hand it numbers. So when the POS writes something that changes the
-- widget's numbers, the phones get a silent push (no text, no sound); iOS wakes
-- the app in the background for a few seconds and it refreshes the widget.
--
-- At most one silent push every 5 minutes: the first change after a quiet
-- spell goes at once, later changes wait for the 5-minute pg_cron job, which
-- sends only if something changed since the last push. iOS may still drop
-- some silent pushes (Low Power Mode, an app swiped away); that is iOS's call.
--
-- Not in push_log (it is not a notification people see). Failures are
-- swallowed like the other pushes: the POS sync never fails because of this.

do $$
begin
  if not exists (select 1 from pg_namespace where nspname = 'cron') then
    create extension pg_cron;
  end if;
end;
$$;

-- One row: when the numbers last changed and when the phones were last told.
create table private.widget_ping (
  id boolean primary key default true check (id),
  changed_at timestamptz,
  sent_at timestamptz
);
insert into private.widget_ping (id) values (true);

create function private.widget_push()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  messages jsonb;
  n integer;
begin
  update private.widget_ping set sent_at = now();
  select jsonb_agg(jsonb_build_object(
           'to', token,
           '_contentAvailable', true,
           'priority', 'normal',
           'data', jsonb_build_object('type', 'widget_refresh'))),
         count(*)
    into messages, n
    from public.push_tokens
    where enabled;
  if n > 0 then
    perform net.http_post(
      url := 'https://exp.host/--/api/v2/push/send',
      body := messages,
      headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb
    );
  end if;
exception when others then
  raise warning 'widget push failed: %', sqlerrm;
end;
$$;
revoke all on function private.widget_push() from public;

-- Statement trigger on the tables the widget reads.
create function private.widget_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  last_sent timestamptz;
begin
  update private.widget_ping set changed_at = now() returning sent_at into last_sent;
  if last_sent is null or last_sent <= now() - interval '5 minutes' then
    perform private.widget_push();
  end if;
  return null;
exception when others then
  raise warning 'widget ping failed: %', sqlerrm;
  return null;
end;
$$;

create trigger widget_changed after insert or update on public.payments
  for each statement execute function private.widget_changed();
create trigger widget_changed after insert or update on public.refunds
  for each statement execute function private.widget_changed();
create trigger widget_changed after insert or update on public.shifts
  for each statement execute function private.widget_changed();
create trigger widget_changed after insert or update on public.tabs
  for each statement execute function private.widget_changed();
create trigger widget_changed after insert or update on public.tab_items
  for each statement execute function private.widget_changed();

-- Every 5 minutes: tell the phones about changes the throttle held back.
create function private.widget_flush()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from private.widget_ping
             where changed_at is not null and (sent_at is null or changed_at > sent_at)) then
    perform private.widget_push();
  end if;
end;
$$;
revoke all on function private.widget_flush() from public;

select cron.schedule('crumble-widget-refresh', '*/5 * * * *', 'select private.widget_flush()');
