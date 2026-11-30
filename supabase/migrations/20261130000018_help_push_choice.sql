-- Yardım çağrısı bildirimi telefon başına (2026-11-30, kullanıcı): the app is
-- also on a family member's phone who is not one of Nalan, Başak, Sevinç, so
-- each phone chooses in Ayarlar whether it gets help calls ("Kasada yardım
-- lazım" and "Başak geliyor"). The other notifications are not affected.
-- Everyone shares one partner account, so the choice is per push token.

alter table public.push_tokens add column help_enabled boolean not null default true;

-- Phone: turn help calls on or off for this phone. Only partners, only a
-- token that is registered (set_push_token first).
create function public.set_help_push(p_token text, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_partner() then
    raise exception 'Sadece ortaklar bildirim alabilir.' using errcode = '42501';
  end if;
  update public.push_tokens set help_enabled = coalesce(p_enabled, true), updated_at = now()
  where token = p_token;
  if not found then
    raise exception 'Bu telefonun bildirimleri açık değil.' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.set_help_push(text, boolean) from public, anon;
grant execute on function public.set_help_push(text, boolean) to authenticated;

-- Help pushes go only to the phones that want them.
create or replace function private.push_to_phones(p_kind text, p_title text, p_body text, p_extra jsonb, p_skip_token text)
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
    from public.push_tokens
    where enabled
      and token is distinct from p_skip_token
      and (help_enabled or p_kind not in ('help_call', 'help_coming'));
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
