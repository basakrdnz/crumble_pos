-- Tests for schema, immutability triggers and RLS. Run with run_local.sh.
-- Each check raises on failure; the script stops at the first error.

\set ON_ERROR_STOP on
\pset tuples_only on
\pset format unaligned
set client_min_messages = warning;

-- expect_error(sql): the statement must fail.
create function pg_temp.expect_error(stmt text, label text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    raise notice 'ok (rejected): %', label;
    return;
  end;
  raise exception 'FAIL: expected error: %', label;
end;
$$;

create function pg_temp.expect_ok(stmt text, label text) returns void language plpgsql as $$
begin
  execute stmt;
  raise notice 'ok: %', label;
end;
$$;

create function pg_temp.expect_count(stmt text, expected bigint, label text) returns void language plpgsql as $$
declare
  n bigint;
begin
  execute stmt into n;
  if n is distinct from expected then
    raise exception 'FAIL: % (expected %, got %)', label, expected, n;
  end if;
  raise notice 'ok: % = %', label, n;
end;
$$;

grant execute on all functions in schema pg_temp to public;
set client_min_messages = notice;

-- Fixed ids
\set device_user '''00000000-0000-0000-0000-00000000d001'''
\set partner_user '''00000000-0000-0000-0000-00000000a001'''
\set stranger_user '''00000000-0000-0000-0000-00000000e001'''

insert into auth.users values (:device_user), (:partner_user), (:stranger_user);
insert into public.partners (user_id, email) values (:partner_user, 'ortak@example.com');

-- ===== As device =====
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000d001","app_metadata":{"role":"device"}}', true);

insert into public.categories (id, name) values ('10000000-0000-0000-0000-000000000001', 'Kahveler');
insert into public.products (id, category_id, name, price)
  values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Latte', 12000);
insert into public.shifts (id, opened_at, opening_cash)
  values ('30000000-0000-0000-0000-000000000001', now(), 50000);
select pg_temp.expect_error($$insert into public.shifts (id, opened_at, opening_cash)
  values ('30000000-0000-0000-0000-000000000002', now(), 0)$$, 'second open shift');

-- Quick sale: open tab, item, payment, close.
insert into public.tabs (id, opened_shift_id, kind, opened_at)
  values ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'quick', now());
insert into public.tab_items (id, tab_id, product_id, name_snapshot, list_price, unit_price, quantity)
  values ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001',
          '20000000-0000-0000-0000-000000000001', 'Latte', 12000, 12000, 1);
select pg_temp.expect_ok($$update public.tab_items set quantity = 2
  where id = '50000000-0000-0000-0000-000000000001'$$, 'change quantity on open tab');
select pg_temp.expect_ok($$update public.tab_items set unit_price = 11000
  where id = '50000000-0000-0000-0000-000000000001'$$, 'change line price (Fiyatı değiştir) on open tab');
select pg_temp.expect_error($$update public.tab_items set list_price = 1
  where id = '50000000-0000-0000-0000-000000000001'$$, 'change list_price snapshot');
select pg_temp.expect_error($$update public.tab_items set name_snapshot = 'X'
  where id = '50000000-0000-0000-0000-000000000001'$$, 'change name_snapshot');
select pg_temp.expect_ok($$update public.tab_items set discount_percent = 15
  where id = '50000000-0000-0000-0000-000000000001'$$, 'line discount 15%');
select pg_temp.expect_error($$update public.tab_items set discount_percent = 0
  where id = '50000000-0000-0000-0000-000000000001'$$, 'discount 0% rejected (use null)');
select pg_temp.expect_error($$update public.tab_items set discount_percent = 101
  where id = '50000000-0000-0000-0000-000000000001'$$, 'discount over 100% rejected');
select pg_temp.expect_ok($$update public.tabs set discount_percent = 10
  where id = '40000000-0000-0000-0000-000000000001'$$, 'cart discount 10%');
insert into public.payments (id, tab_id, shift_id, method, amount, paid_at)
  values ('60000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001',
          '30000000-0000-0000-0000-000000000001', 'cash', 24000, now());
select pg_temp.expect_ok($$update public.tabs set status = 'paid', closed_at = now(),
  closed_shift_id = '30000000-0000-0000-0000-000000000001', total = 24000
  where id = '40000000-0000-0000-0000-000000000001'$$, 'close tab');

-- Closed tab is frozen.
select pg_temp.expect_error($$update public.tabs set customer_name = 'X'
  where id = '40000000-0000-0000-0000-000000000001'$$, 'update closed tab');
select pg_temp.expect_ok($$update public.tabs set status = status
  where id = '40000000-0000-0000-0000-000000000001'$$, 'no-op update on closed tab (idempotent sync)');
select pg_temp.expect_error($$update public.tab_items set note = 'x'
  where id = '50000000-0000-0000-0000-000000000001'$$, 'update item of closed tab');
select pg_temp.expect_error($$insert into public.tab_items (id, tab_id, product_id, name_snapshot, list_price, unit_price, quantity)
  values ('50000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000001',
          '20000000-0000-0000-0000-000000000001', 'Latte', 12000, 12000, 1)$$, 'add item to closed tab');
select pg_temp.expect_ok($$insert into public.tab_items (id, tab_id, product_id, name_snapshot, list_price, unit_price, quantity)
  values ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001',
          '20000000-0000-0000-0000-000000000001', 'Latte', 12000, 12000, 2)
  on conflict (id) do nothing$$, 're-sent item insert is idempotent');

-- Payments/refunds are insert-only, nothing is deleted.
select pg_temp.expect_error($$update public.payments set amount = 1
  where id = '60000000-0000-0000-0000-000000000001'$$, 'update payment');
select pg_temp.expect_error($$delete from public.payments$$, 'delete payment');
select pg_temp.expect_error($$delete from public.products$$, 'delete product');
select pg_temp.expect_error($$truncate public.payments cascade$$, 'truncate payments');
select pg_temp.expect_ok($$insert into public.payments (id, tab_id, shift_id, method, amount, paid_at)
  values ('60000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001',
          '30000000-0000-0000-0000-000000000001', 'cash', 24000, now())
  on conflict (id) do nothing$$, 're-sent payment insert is idempotent');
select pg_temp.expect_count($$select count(*) from public.payments where id = '60000000-0000-0000-0000-000000000001'$$, 1, 'payments after re-send');

-- Refund must point at an item of the same tab.
insert into public.refunds (id, tab_id, tab_item_id, shift_id, amount, method)
  values ('70000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001',
          '50000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 12000, 'cash');
select pg_temp.expect_error($$update public.refunds set reason = 'x'$$, 'update refund');

-- A tab with money can be voided only after a refund.
insert into public.tabs (id, opened_shift_id, kind, opened_at)
  values ('40000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'quick', now());
insert into public.payments (id, tab_id, shift_id, method, amount, paid_at)
  values ('60000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000002',
          '30000000-0000-0000-0000-000000000001', 'cash', 5000, now());
select pg_temp.expect_error($$update public.tabs set status = 'void', closed_at = now(),
  closed_shift_id = '30000000-0000-0000-0000-000000000001'
  where id = '40000000-0000-0000-0000-000000000002'$$, 'void a tab that took money');
insert into public.refunds (id, tab_id, shift_id, amount, method)
  values ('70000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000002',
          '30000000-0000-0000-0000-000000000001', 5000, 'cash');
select pg_temp.expect_ok($$update public.tabs set status = 'void', closed_at = now(),
  closed_shift_id = '30000000-0000-0000-0000-000000000001'
  where id = '40000000-0000-0000-0000-000000000002'$$, 'void after full refund');

-- Tab kind rules.
select pg_temp.expect_error($$insert into public.tabs (id, opened_shift_id, kind, opened_at)
  values ('40000000-0000-0000-0000-000000000009', '30000000-0000-0000-0000-000000000001', 'named', now())$$,
  'named tab without customer_name');
select pg_temp.expect_error($$insert into public.tabs (id, opened_shift_id, kind, opened_at)
  values ('40000000-0000-0000-0000-000000000009', '30000000-0000-0000-0000-000000000001', 'table', now())$$,
  'table tab without table_id');
-- Quick sale to a named tab while open (migration 0014); nothing else may change kind.
insert into public.tabs (id, opened_shift_id, kind, opened_at)
  values ('40000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-000000000001', 'quick', now());
select pg_temp.expect_error($$update public.tabs set kind = 'named'
  where id = '40000000-0000-0000-0000-00000000000a'$$, 'quick to named without a name');
select pg_temp.expect_ok($$update public.tabs set kind = 'named', customer_name = 'Ayşe'
  where id = '40000000-0000-0000-0000-00000000000a'$$, 'open quick sale becomes a named tab');
select pg_temp.expect_error($$update public.tabs set kind = 'quick'
  where id = '40000000-0000-0000-0000-00000000000a'$$, 'named tab back to quick');

-- Catalog: updates and soft delete are fine, history is insert-only.
select pg_temp.expect_ok($$update public.products set price = 13000, updated_at = now()
  where id = '20000000-0000-0000-0000-000000000001'$$, 'change product price');
select pg_temp.expect_ok($$update public.products set deleted_at = now()
  where id = '20000000-0000-0000-0000-000000000001'$$, 'soft delete product');
insert into public.catalog_changes (id, entity_type, entity_id, action, field, old_value, new_value, changed_at)
  values ('80000000-0000-0000-0000-000000000001', 'product', '20000000-0000-0000-0000-000000000001',
          'update', 'price', '12000', '13000', now());
select pg_temp.expect_error($$update public.catalog_changes set new_value = '1'$$, 'update catalog history');

-- Shift close: only close fields, then frozen.
select pg_temp.expect_error($$update public.shifts set opening_cash = 1$$, 'change opening cash');
select pg_temp.expect_error($$update public.shifts set closed_at = now(), counted_cash = 62000,
  expected_cash = 62000, cash_difference = 5$$, 'inconsistent cash_difference');
select pg_temp.expect_ok($$update public.shifts set closed_at = now(), counted_cash = 62500,
  expected_cash = 62000, cash_difference = 500$$, 'close shift');
select pg_temp.expect_error($$update public.shifts set notes = 'x'$$, 'update closed shift');
-- Since 2026-10-29 a shift closes without a cash count (migration 0007).
insert into public.shifts (id, opened_at, opening_cash)
  values ('30000000-0000-0000-0000-0000000000a2', now() + interval '1 hour', 0);
select pg_temp.expect_error($$update public.shifts set closed_at = now() + interval '2 hours'
  where id = '30000000-0000-0000-0000-0000000000a2'$$, 'close without expected cash');
select pg_temp.expect_error($$update public.shifts set closed_at = now() + interval '2 hours', expected_cash = 0, counted_cash = 10
  where id = '30000000-0000-0000-0000-0000000000a2'$$, 'counted cash without difference');
select pg_temp.expect_ok($$update public.shifts set closed_at = now() + interval '2 hours', expected_cash = 0
  where id = '30000000-0000-0000-0000-0000000000a2'$$, 'close shift without count');
-- One shift per day (migration 0010): the latest closed shift may be opened
-- again (closing fields back to empty); an earlier one may not.
select pg_temp.expect_error($$update public.shifts set closed_at = null, counted_cash = null, expected_cash = null,
  cash_difference = null where id = '30000000-0000-0000-0000-000000000001'$$, 'reopen an earlier shift');
select pg_temp.expect_error($$update public.shifts set closed_at = null, expected_cash = null, notes = 'x', opening_cash = 5
  where id = '30000000-0000-0000-0000-0000000000a2'$$, 'reopen and change opening cash');
select pg_temp.expect_ok($$update public.shifts set closed_at = null, expected_cash = null
  where id = '30000000-0000-0000-0000-0000000000a2'$$, 'reopen the latest shift');
select pg_temp.expect_ok($$update public.shifts set closed_at = now() + interval '2 hours', expected_cash = 0
  where id = '30000000-0000-0000-0000-0000000000a2'$$, 'close it again');

select pg_temp.expect_count($$select count(*) from public.partners$$, 0, 'device cannot read partners');
commit;

-- ===== As partner: read everything, write nothing =====
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a001"}', true);
select pg_temp.expect_count($$select count(*) from public.payments$$, 2, 'partner reads payments');
select pg_temp.expect_count($$select count(*) from public.partners$$, 1, 'partner reads partners');
select pg_temp.expect_error($$insert into public.categories (id, name)
  values ('10000000-0000-0000-0000-000000000002', 'X')$$, 'partner insert');
select pg_temp.expect_count($$with u as (update public.categories set name = 'X' returning 1) select count(*) from u$$,
  0, 'partner update affects no rows');
commit;

-- ===== Telefondan menü (migration 0008): price, add, delete via functions =====
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000d001","app_metadata":{"role":"device"}}', true);
insert into public.products (id, category_id, name, price, updated_at)
  values ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'Americano', 10000, now() - interval '1 day');
select pg_temp.expect_error($$select public.menu_set_price('20000000-0000-0000-0000-000000000002', 1)$$, 'device cannot use menu functions');
commit;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a001"}', true);
select pg_temp.expect_ok($$select public.menu_set_price('20000000-0000-0000-0000-000000000002', 11000)$$, 'partner sets a price');
select pg_temp.expect_count($$select count(*) from public.products where id = '20000000-0000-0000-0000-000000000002' and price = 11000$$, 1, 'price changed');
select pg_temp.expect_count($$select count(*) from public.catalog_changes where entity_id = '20000000-0000-0000-0000-000000000002'
  and source = 'mobile' and field = 'price' and old_value = '10000' and new_value = '11000'$$, 1, 'price change logged as mobile');
select pg_temp.expect_error($$select public.menu_set_price('20000000-0000-0000-0000-000000000002', -1)$$, 'negative price');
select pg_temp.expect_ok($$select public.menu_add_product('20000000-0000-0000-0000-000000000003',
  '10000000-0000-0000-0000-000000000001', '  Mocha  ', 15000)$$, 'partner adds a product');
select pg_temp.expect_count($$select count(*) from public.products where id = '20000000-0000-0000-0000-000000000003'
  and name = 'Mocha' and is_active and deleted_at is null$$, 1, 'added product is active');
select pg_temp.expect_error($$select public.menu_add_product('20000000-0000-0000-0000-000000000004',
  '10000000-0000-0000-0000-000000000099', 'X', 100)$$, 'unknown category');
select pg_temp.expect_ok($$select public.menu_delete_product('20000000-0000-0000-0000-000000000003')$$, 'partner deletes a product');
select pg_temp.expect_count($$select count(*) from public.products where id = '20000000-0000-0000-0000-000000000003' and deleted_at is not null$$,
  1, 'delete is soft');
select pg_temp.expect_error($$select public.menu_set_price('20000000-0000-0000-0000-000000000003', 100)$$, 'price of a deleted product');
select pg_temp.expect_count($$with u as (update public.products set name = 'X' returning 1) select count(*) from u$$,
  0, 'partner still cannot update tables directly');
commit;

-- Last writer wins: an older POS row does not overwrite the phone's change.
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000d001","app_metadata":{"role":"device"}}', true);
insert into public.products (id, category_id, name, price, updated_at)
  values ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'Americano', 9000, now() - interval '1 hour')
  on conflict (id) do update set price = excluded.price, updated_at = excluded.updated_at;
select pg_temp.expect_count($$select count(*) from public.products where id = '20000000-0000-0000-0000-000000000002' and price = 11000$$,
  1, 'older upsert ignored');
insert into public.products (id, category_id, name, price, updated_at)
  values ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'Americano', 12000, now() + interval '1 minute')
  on conflict (id) do update set price = excluded.price, updated_at = excluded.updated_at;
select pg_temp.expect_count($$select count(*) from public.products where id = '20000000-0000-0000-0000-000000000002' and price = 12000$$,
  1, 'newer upsert applied');
commit;

-- ===== As a stranger claiming device in user_metadata (user-editable) =====
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000e001","user_metadata":{"role":"device"}}', true);
select pg_temp.expect_count($$select count(*) from public.payments$$, 0, 'stranger reads nothing');
select pg_temp.expect_error($$insert into public.categories (id, name)
  values ('10000000-0000-0000-0000-000000000002', 'X')$$, 'stranger insert (user_metadata is not trusted)');
select pg_temp.expect_error($$select public.menu_delete_product('20000000-0000-0000-0000-000000000002')$$, 'stranger cannot use menu functions');
commit;

-- ===== As anon =====
begin;
set local role anon;
select pg_temp.expect_error($$select count(*) from public.payments$$, 'anon has no table access');
commit;

-- ===== As service_role (bypasses RLS): triggers still hold =====
begin;
set local role service_role;
select pg_temp.expect_error($$delete from public.payments$$, 'service_role delete payment');
select pg_temp.expect_error($$update public.payments set amount = 1$$, 'service_role update payment');
select pg_temp.expect_error($$update public.tabs set total = 1$$, 'service_role update closed tab');
select pg_temp.expect_error($$update public.shifts set notes = 'x'$$, 'service_role update closed shift');
select pg_temp.expect_error($$delete from public.partners$$, 'service_role delete partner');
commit;

-- ===== Table shapes: 'hearth' (şömine önü masa) is allowed =====
begin;
insert into public.floor_plans (id, name, created_at, updated_at)
  values ('00000000-0000-0000-0000-0000000f0001', 'Salon', now(), now());
insert into public.tables (id, floor_plan_id, label, shape, x, y, width, height, color, created_at, updated_at)
  values ('00000000-0000-0000-0000-0000000f0002', '00000000-0000-0000-0000-0000000f0001', '2', 'hearth', 0, 0, 220, 110, '#ffffff', now(), now());
select pg_temp.expect_error($$insert into public.tables (id, floor_plan_id, label, shape, x, y, width, height, color, created_at, updated_at)
  values ('00000000-0000-0000-0000-0000000f0003', '00000000-0000-0000-0000-0000000f0001', '9', 'star', 0, 0, 10, 10, '#ffffff', now(), now())$$, 'unknown table shape');
rollback;

-- ===== Push notifications (gün açıldı, ay rekoru, gün sonu) =====
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a001"}', true);
select pg_temp.expect_ok($$select public.set_push_token('ExponentPushToken[partner-phone]', true)$$, 'partner registers push token');
select pg_temp.expect_ok($$select public.set_push_token('ExponentPushToken[partner-phone]', true)$$, 'registering twice is fine');
select pg_temp.expect_error($$select public.set_push_token('not-a-token', true)$$, 'invalid push token');
select pg_temp.expect_error($$select count(*) from public.push_tokens$$, 'push tokens are not readable');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000e001"}', true);
select pg_temp.expect_error($$select public.set_push_token('ExponentPushToken[stranger]', true)$$, 'stranger cannot register');

-- Device: six earlier days in June 2030, 100 TL each (late rows: nothing sent).
-- Ciro is what was taken in the day (migration 0015), so each day has a line.
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000d001","app_metadata":{"role":"device"}}', true);
select set_config('crumble.test_now', '2030-06-20 12:00:00+03', true);
do $$
declare
  i integer;
  d timestamptz;
  sid uuid;
  tid uuid;
begin
  for i in 14..19 loop
    d := ('2030-06-' || i || ' 10:00:00+03')::timestamptz;
    sid := md5('push-shift' || i)::uuid;
    tid := md5('push-tab' || i)::uuid;
    insert into public.shifts (id, opened_at, opening_cash)
      values (sid, d, 0);
    insert into public.tabs (id, opened_shift_id, kind, opened_at)
      values (tid, sid, 'quick', d);
    insert into public.tab_items (id, tab_id, product_id, name_snapshot, list_price, unit_price, quantity, created_at)
      values (md5('push-item' || i)::uuid, tid, '20000000-0000-0000-0000-000000000001', 'Latte', 10000, 10000, 1, d + interval '30 minutes');
    insert into public.payments (id, tab_id, shift_id, method, amount, paid_at)
      values (md5('push-pay' || i)::uuid, tid, sid, 'cash', 10000, d + interval '1 hour');
    update public.tabs set status = 'paid', closed_shift_id = sid, total = 10000, closed_at = d + interval '1 hour' where id = tid;
    update public.shifts set closed_at = d + interval '8 hours', expected_cash = 10000 where id = sid;
  end loop;
end;
$$;

-- Today: open at 11:00; Ali's tab takes 50 + 60 + 10 TL, paid 50 cash + 60 card
-- + 10 cash, close at 11:55. Ciro is the money taken (migration 0016).
insert into public.shifts (id, opened_at, opening_cash)
  values ('30000000-0000-0000-0000-0000000000f1', '2030-06-20 11:00:00+03', 0);
insert into public.tabs (id, opened_shift_id, kind, customer_name, opened_at)
  values ('40000000-0000-0000-0000-0000000000f1', '30000000-0000-0000-0000-0000000000f1', 'named', 'Ali', '2030-06-20 11:05:00+03');
insert into public.tab_items (id, tab_id, product_id, name_snapshot, list_price, unit_price, quantity, created_at)
  values ('50000000-0000-0000-0000-0000000000f1', '40000000-0000-0000-0000-0000000000f1',
          '20000000-0000-0000-0000-000000000001', 'Latte', 5000, 5000, 1, '2030-06-20 11:05:00+03');
reset role;
select pg_temp.expect_count($$select count(*) from net.calls where body->0->'data'->>'type' is distinct from 'widget_refresh'$$, 1, 'day open sent, 50 TL is below the average');
select pg_temp.expect_count($$select count(*) from net.calls where body->0->>'title' = 'Gün açıldı'
  and body->0->>'to' = 'ExponentPushToken[partner-phone]' and url like 'https://exp.host/%'$$, 1, 'day open message to the phone');
set local role authenticated;
insert into public.tab_items (id, tab_id, product_id, name_snapshot, list_price, unit_price, quantity, created_at)
  values ('50000000-0000-0000-0000-0000000000f2', '40000000-0000-0000-0000-0000000000f1',
          '20000000-0000-0000-0000-000000000001', 'Latte', 6000, 6000, 1, '2030-06-20 11:20:00+03');
insert into public.tab_items (id, tab_id, product_id, name_snapshot, list_price, unit_price, quantity, created_at)
  values ('50000000-0000-0000-0000-0000000000f3', '40000000-0000-0000-0000-0000000000f1',
          '20000000-0000-0000-0000-000000000001', 'Latte', 1000, 1000, 1, '2030-06-20 11:30:00+03');
reset role;
select pg_temp.expect_count($$select count(*) from net.calls where body->0->'data'->>'type' is distinct from 'widget_refresh'$$, 1, 'nothing for lines on an unpaid tab');
set local role authenticated;
-- One payment per statement: an after-insert trigger sees its whole statement.
insert into public.payments (id, tab_id, shift_id, method, amount, paid_at) values
  ('60000000-0000-0000-0000-0000000000f1', '40000000-0000-0000-0000-0000000000f1', '30000000-0000-0000-0000-0000000000f1', 'cash', 5000, '2030-06-20 11:40:00+03');
insert into public.payments (id, tab_id, shift_id, method, amount, paid_at) values
  ('60000000-0000-0000-0000-0000000000f2', '40000000-0000-0000-0000-0000000000f1', '30000000-0000-0000-0000-0000000000f1', 'card', 6000, '2030-06-20 11:41:00+03');
insert into public.payments (id, tab_id, shift_id, method, amount, paid_at) values
  ('60000000-0000-0000-0000-0000000000f3', '40000000-0000-0000-0000-0000000000f1', '30000000-0000-0000-0000-0000000000f1', 'cash', 1000, '2030-06-20 11:42:00+03');
reset role;
select pg_temp.expect_count($$select count(*) from net.calls where body->0->>'title' = 'Bu ayın rekoru'
  and body->0->>'body' like '%110,00 ₺%önceki en iyi 100,00 ₺%'$$, 1, 'month record sent once, when the money came in');
select pg_temp.expect_count($$select count(*) from net.calls where body->0->'data'->>'type' is distinct from 'widget_refresh'$$, 2, 'no separate above-average push after the record');
set local role authenticated;
update public.tabs set status = 'paid', closed_shift_id = '30000000-0000-0000-0000-0000000000f1', total = 12000,
  closed_at = '2030-06-20 11:50:00+03' where id = '40000000-0000-0000-0000-0000000000f1';
update public.shifts set closed_at = '2030-06-20 11:55:00+03', expected_cash = 6000
  where id = '30000000-0000-0000-0000-0000000000f1';
reset role;
select pg_temp.expect_count($$select count(*) from net.calls where body->0->>'title' = 'Gün sonu'
  and body->0->>'body' = 'Ciro 120,00 ₺ · 1 satış · kasada nakit 60,00 ₺.'$$, 1, 'day end summary');
select pg_temp.expect_count($$select count(*) from public.push_log where day = '2030-06-20'$$, 4, 'push log rows of the day');

-- Reopened and closed again with nothing new: no second day end (migration 0013).
set local role authenticated;
update public.shifts set closed_at = null, expected_cash = null where id = '30000000-0000-0000-0000-0000000000f1';
update public.shifts set closed_at = '2030-06-20 11:57:00+03', expected_cash = 6000 where id = '30000000-0000-0000-0000-0000000000f1';
update public.shifts set closed_at = null, expected_cash = null where id = '30000000-0000-0000-0000-0000000000f1';
update public.shifts set closed_at = '2030-06-20 11:58:00+03', expected_cash = 6000 where id = '30000000-0000-0000-0000-0000000000f1';
reset role;
select pg_temp.expect_count($$select count(*) from net.calls where body->0->>'title' = 'Gün sonu'$$, 1, 'same day end not sent again');
-- Reopened, one more quick sale, closed: the new numbers go out.
set local role authenticated;
update public.shifts set closed_at = null, expected_cash = null where id = '30000000-0000-0000-0000-0000000000f1';
insert into public.tabs (id, opened_shift_id, kind, opened_at)
  values ('40000000-0000-0000-0000-0000000000f2', '30000000-0000-0000-0000-0000000000f1', 'quick', '2030-06-20 11:59:00+03');
insert into public.tab_items (id, tab_id, product_id, name_snapshot, list_price, unit_price, quantity, created_at)
  values ('50000000-0000-0000-0000-0000000000f4', '40000000-0000-0000-0000-0000000000f2',
          '20000000-0000-0000-0000-000000000001', 'Latte', 2000, 2000, 1, '2030-06-20 11:59:00+03');
insert into public.payments (id, tab_id, shift_id, method, amount, paid_at)
  values ('60000000-0000-0000-0000-0000000000f4', '40000000-0000-0000-0000-0000000000f2',
          '30000000-0000-0000-0000-0000000000f1', 'cash', 2000, '2030-06-20 11:59:00+03');
update public.tabs set status = 'paid', closed_shift_id = '30000000-0000-0000-0000-0000000000f1', total = 2000,
  closed_at = '2030-06-20 11:59:30+03' where id = '40000000-0000-0000-0000-0000000000f2';
update public.shifts set closed_at = '2030-06-20 11:59:40+03', expected_cash = 8000 where id = '30000000-0000-0000-0000-0000000000f1';
reset role;
select pg_temp.expect_count($$select count(*) from net.calls where body->0->>'title' = 'Gün sonu'
  and body->0->>'body' = 'Ciro 140,00 ₺ · 2 satış · kasada nakit 80,00 ₺.'$$, 1, 'changed day end sent again');

-- An unpaid tab with lines on the 19th and today is in no day's ciro yet (migration 0016).
set local role authenticated;
insert into public.tabs (id, opened_shift_id, kind, customer_name, discount_percent, opened_at)
  values ('40000000-0000-0000-0000-0000000000f3', md5('push-shift19')::uuid, 'named', 'Veli', 10, '2030-06-19 12:00:00+03');
insert into public.tab_items (id, tab_id, product_id, name_snapshot, list_price, unit_price, quantity, created_at) values
  ('50000000-0000-0000-0000-0000000000f5', '40000000-0000-0000-0000-0000000000f3', '20000000-0000-0000-0000-000000000001', 'Latte', 15000, 15000, 1, '2030-06-19 12:00:00+03'),
  ('50000000-0000-0000-0000-0000000000f6', '40000000-0000-0000-0000-0000000000f3', '20000000-0000-0000-0000-000000000001', 'Latte', 10000, 10000, 1, '2030-06-20 11:30:00+03');
reset role;
select pg_temp.expect_count($$select private.day_revenue('2030-06-19')$$, 10000, 'an unpaid open tab adds nothing to the 19th');
select pg_temp.expect_count($$select private.day_revenue('2030-06-20')$$, 14000, 'nor to today: ciro is the money taken');

-- A broken push never blocks the POS write.
create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}',
                                         headers jsonb default '{}', timeout_milliseconds integer default 5000)
returns bigint language plpgsql as $$ begin raise exception 'network down'; end; $$;
set local role authenticated;
select set_config('crumble.test_now', '2030-06-21 12:00:00+03', true);
select pg_temp.expect_ok($$insert into public.shifts (id, opened_at, opening_cash)
  values ('30000000-0000-0000-0000-0000000000f2', '2030-06-21 11:30:00+03', 0)$$, 'shift opens although the push fails');
rollback;

-- ===== Açık hesap istekleri telefondan (migration 0012) =====
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000d001","app_metadata":{"role":"device"}}', true);
insert into public.shifts (id, opened_at, opening_cash) values ('30000000-0000-0000-0000-0000000000e1', now(), 0);
insert into public.tabs (id, opened_shift_id, kind, customer_name, opened_at)
  values ('40000000-0000-0000-0000-0000000000e1', '30000000-0000-0000-0000-0000000000e1', 'named', 'Ayşe', now());
select pg_temp.expect_error($$select public.tab_request('70000000-0000-0000-0000-000000000001',
  '40000000-0000-0000-0000-0000000000e1', 'void')$$, 'device cannot leave a phone request');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a001"}', true);
select pg_temp.expect_ok($$select public.tab_request('70000000-0000-0000-0000-000000000001',
  '40000000-0000-0000-0000-0000000000e1', 'pay', 30000, 'cash')$$, 'partner asks for a payment');
select pg_temp.expect_ok($$select public.tab_request('70000000-0000-0000-0000-000000000001',
  '40000000-0000-0000-0000-0000000000e1', 'pay', 30000, 'cash')$$, 'retrying the same request is harmless');
select pg_temp.expect_ok($$select public.tab_request('70000000-0000-0000-0000-000000000002',
  '40000000-0000-0000-0000-0000000000e1', 'rename', null, null, '  Ayşe Hanım ')$$, 'partner asks for a rename');
select pg_temp.expect_error($$select public.tab_request('70000000-0000-0000-0000-000000000003',
  '40000000-0000-0000-0000-0000000000e1', 'pay', 0, 'cash')$$, 'payment needs an amount');
select pg_temp.expect_error($$select public.tab_request('70000000-0000-0000-0000-000000000003',
  '40000000-0000-0000-0000-0000000000e1', 'pay', 100, 'cheque')$$, 'payment needs cash or card');
select pg_temp.expect_count($$select count(*) from public.tab_requests where status = 'pending'$$, 2, 'partner sees its requests');
select pg_temp.expect_count($$select count(*) from public.tab_requests where customer_name = 'Ayşe Hanım'$$, 1, 'name is trimmed');
select pg_temp.expect_error($$update public.tab_requests set status = 'done'$$, 'partner cannot mark requests done');
select pg_temp.expect_error($$select public.tab_request_result('70000000-0000-0000-0000-000000000001', true)$$, 'partner cannot report results');

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000d001","app_metadata":{"role":"device"}}', true);
select pg_temp.expect_ok($$select public.tab_request_result('70000000-0000-0000-0000-000000000001', true)$$, 'device marks done');
select pg_temp.expect_ok($$select public.tab_request_result('70000000-0000-0000-0000-000000000002', false, 'Vardiya kapalı.')$$, 'device rejects');
select pg_temp.expect_ok($$select public.tab_request_result('70000000-0000-0000-0000-000000000002', true)$$, 'a finished request stays as it is');
select pg_temp.expect_count($$select count(*) from public.tab_requests where status = 'rejected' and error = 'Vardiya kapalı.'$$, 1, 'rejection kept with reason');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000e001"}', true);
select pg_temp.expect_error($$select public.tab_request('70000000-0000-0000-0000-000000000004',
  '40000000-0000-0000-0000-0000000000e1', 'void')$$, 'stranger cannot leave a request');
select pg_temp.expect_count($$select count(*) from public.tab_requests$$, 0, 'stranger sees no requests');
rollback;

-- ===== Yardım çağrısı (migration 0017) =====
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a001"}', true);
select pg_temp.expect_ok($$select public.set_push_token('ExponentPushToken[nalan]', true)$$, 'phone 1 registers');
select pg_temp.expect_ok($$select public.set_push_token('ExponentPushToken[basak]', true)$$, 'phone 2 registers');
select pg_temp.expect_error($$select public.help_call('80000000-0000-0000-0000-000000000001')$$, 'partner cannot call for help');

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000d001","app_metadata":{"role":"device"}}', true);
select pg_temp.expect_ok($$select public.help_call('80000000-0000-0000-0000-000000000001')$$, 'POS calls for help');
select pg_temp.expect_ok($$select public.help_call('80000000-0000-0000-0000-000000000001')$$, 'a retried call is harmless');
select pg_temp.expect_ok($$select public.help_call('80000000-0000-0000-0000-000000000002')$$, 'a second call the same day');
select pg_temp.expect_count($$select count(*) from public.help_calls where responder is null$$, 2, 'POS reads its calls');
select pg_temp.expect_error($$select public.help_respond('80000000-0000-0000-0000-000000000001', 'Başak')$$, 'POS cannot answer');
select pg_temp.expect_error($$update public.help_calls set responder = 'Nalan', responded_at = now()$$, 'no direct writes');
reset role;
select pg_temp.expect_count($$select count(*) from net.calls where body->0->>'title' = 'Kasada yardım lazım'$$, 2, 'one push per call');
select pg_temp.expect_count($$select count(*) from net.calls where body->0->>'title' = 'Kasada yardım lazım'
  and jsonb_array_length(body) = 2 and body->0->>'sound' = 'yardim.wav' and body->1->>'sound' = 'yardim.wav'
  and body->0->>'interruptionLevel' = 'time-sensitive' and body->0->'data'->>'type' = 'help_call'$$, 2, 'help push has its own sound');
select pg_temp.expect_count($$select count(*) from public.push_log where kind = 'help_call'$$, 2, 'help calls logged, not once a day');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a001"}', true);
select pg_temp.expect_error($$select public.help_respond('80000000-0000-0000-0000-000000000001', 'Ali')$$, 'unknown name');
select pg_temp.expect_error($$select public.help_respond('80000000-0000-0000-0000-000000000009', 'Başak')$$, 'unknown call');
select pg_temp.expect_count($$select count(*) from public.help_calls h
  where public.help_respond('80000000-0000-0000-0000-000000000001', 'Başak', 'ExponentPushToken[basak]') = 'Başak'
  and h.id = '80000000-0000-0000-0000-000000000001'$$, 1, 'Başak answers');
select pg_temp.expect_count($$select count(*) from public.help_calls h
  where public.help_respond('80000000-0000-0000-0000-000000000001', 'Nalan', 'ExponentPushToken[nalan]') = 'Başak'
  and h.id = '80000000-0000-0000-0000-000000000001'$$, 1, 'a later answer gets the first one');
select pg_temp.expect_count($$select count(*) from public.help_calls where responder = 'Başak' and responded_at is not null$$, 1, 'answer stored');
reset role;
select pg_temp.expect_count($$select count(*) from net.calls where body->0->>'title' = 'Başak geliyor'$$, 1, 'one "geliyor" push');
select pg_temp.expect_count($$select count(*) from net.calls where body->0->>'title' = 'Başak geliyor'
  and jsonb_array_length(body) = 1 and body->0->>'to' = 'ExponentPushToken[nalan]' and body->0->>'sound' = 'default'$$, 1,
  'the answering phone is left out, the others get a plain push');
select pg_temp.expect_error($$update public.help_calls set responder = 'Nalan'
  where id = '80000000-0000-0000-0000-000000000001'$$, 'answer is frozen, for the owner too');
select pg_temp.expect_error($$delete from public.help_calls$$, 'help calls are not deleted');
select pg_temp.expect_error($$truncate public.help_calls$$, 'help calls are not truncated');

-- A phone that turned help calls off (migration 0018) gets no help push, but
-- still the other notifications.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a001"}', true);
select pg_temp.expect_ok($$select public.set_push_token('ExponentPushToken[anne]', true)$$, 'third phone registers');
select pg_temp.expect_ok($$select public.set_help_push('ExponentPushToken[anne]', false)$$, 'third phone turns help calls off');
select pg_temp.expect_error($$select public.set_help_push('ExponentPushToken[yok]', false)$$, 'unknown phone');
select pg_temp.expect_ok($$select public.set_push_token('ExponentPushToken[anne]', true)$$, 'registering again keeps the choice');
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000d001","app_metadata":{"role":"device"}}', true);
select pg_temp.expect_error($$select public.set_help_push('ExponentPushToken[nalan]', false)$$, 'POS cannot change a phone');
select pg_temp.expect_ok($$select public.help_call('80000000-0000-0000-0000-000000000004')$$, 'a call after the choice');
reset role;
select pg_temp.expect_count($$select count(*) from net.calls where body->0->'data'->>'id' = '80000000-0000-0000-0000-000000000004'
  and jsonb_array_length(body) = 2 and not body @> '[{"to": "ExponentPushToken[anne]"}]'$$, 1, 'help call skips the phone that turned it off');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a001"}', true);
select pg_temp.expect_count($$select count(*) from (select public.help_respond('80000000-0000-0000-0000-000000000004', 'Sevinç', 'ExponentPushToken[nalan]')) x$$, 1, 'Sevinç answers');
reset role;
select pg_temp.expect_count($$select count(*) from net.calls where body->0->>'title' = 'Sevinç geliyor'
  and jsonb_array_length(body) = 1 and body->0->>'to' = 'ExponentPushToken[basak]'$$, 1, '"geliyor" skips it too');
select pg_temp.expect_ok($$select private.push('day_open', '2030-01-01', 'Gün açıldı', 'test')$$, 'other notifications still go');
select pg_temp.expect_count($$select count(*) from net.calls where body->0->>'title' = 'Gün açıldı'
  and body @> '[{"to": "ExponentPushToken[anne]"}]'$$, 1, 'the phone still gets the day notifications');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000e001"}', true);
select pg_temp.expect_error($$select public.help_respond('80000000-0000-0000-0000-000000000002', 'Sevinç')$$, 'stranger cannot answer');
select pg_temp.expect_count($$select count(*) from public.help_calls$$, 0, 'stranger sees no calls');
reset role;

-- Widget refresh (migration 0019): a silent push to every phone when the
-- numbers change, at most one per 5 minutes, the rest by the 5-minute job.
select pg_temp.expect_count($$select count(*) from cron.job where jobname = 'crumble-widget-refresh'
  and schedule = '*/5 * * * *'$$, 1, 'widget job every 5 minutes');
update private.widget_ping set changed_at = null, sent_at = null;
delete from net.calls;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000d001","app_metadata":{"role":"device"}}', true);
set local role authenticated;
select pg_temp.expect_ok($$update public.shifts set notes = 'widget' where closed_at is null$$, 'POS writes');
reset role;
select pg_temp.expect_count($$select count(*) from net.calls where body->0->'data'->>'type' = 'widget_refresh'
  and body->0->>'_contentAvailable' = 'true' and body->0->>'title' is null and body->0->>'sound' is null
  and jsonb_array_length(body) = (select count(*) from public.push_tokens where enabled)$$, 1,
  'first change: one silent push to every phone');
select pg_temp.expect_count($$select count(*) from public.push_log where kind like 'widget%'$$, 0, 'not in the notification list');
set local role authenticated;
select pg_temp.expect_ok($$update public.shifts set notes = 'widget 2' where closed_at is null$$, 'POS writes again');
reset role;
select pg_temp.expect_count($$select count(*) from net.calls$$, 1, 'within 5 minutes: held back');
select private.widget_flush();
select pg_temp.expect_count($$select count(*) from net.calls$$, 1, 'job: nothing newer than the last push yet');
update private.widget_ping set sent_at = now() - interval '1 minute';
select private.widget_flush();
select pg_temp.expect_count($$select count(*) from net.calls$$, 2, 'job sends the held-back change');
select private.widget_flush();
select pg_temp.expect_count($$select count(*) from net.calls$$, 2, 'job: no change, no push');
update private.widget_ping set sent_at = now() - interval '6 minutes', changed_at = now() - interval '6 minutes';
set local role authenticated;
select pg_temp.expect_ok($$update public.shifts set notes = 'widget 3' where closed_at is null$$, 'POS writes after a quiet spell');
reset role;
select pg_temp.expect_count($$select count(*) from net.calls$$, 3, 'after 5 quiet minutes: sent at once');
rollback;

\echo 'ALL DATABASE TESTS PASSED'
