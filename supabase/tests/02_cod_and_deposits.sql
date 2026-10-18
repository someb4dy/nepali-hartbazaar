-- Cash on delivery and deposit orders. Runs after 01 on the same empty schema.
\set ON_ERROR_STOP on
begin;

create or replace function pg_temp.act_as(_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(_uid::text, ''), true);
  execute 'reset role';
  if _uid is null then execute 'set local role anon'; else execute 'set local role authenticated'; end if;
end $$;
create or replace function pg_temp.as_service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  execute 'reset role';
end $$;
create or replace function pg_temp.expect_error(_sql text, _like text) returns void language plpgsql as $$
begin
  begin
    execute _sql;
  exception when others then
    if sqlerrm like _like then return; end if;
    raise exception 'wrong error for [%]: got "%", wanted like "%"', _sql, sqlerrm, _like;
  end;
  raise exception 'expected error like "%" but statement succeeded: %', _like, _sql;
end $$;
create or replace function pg_temp.ok(_cond boolean, _msg text) returns void language plpgsql as $$
begin if not coalesce(_cond, false) then raise exception 'ASSERT FAILED: %', _msg; end if; end $$;

-- fixtures -----------------------------------------------------------------
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'cod-buyer@test.dev'),
  ('00000000-0000-0000-0000-0000000000ad', 'admin@test.dev');
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000ad', 'admin')
  on conflict do nothing;
insert into public.categories (id, slug, name) values ('11000000-0000-0000-0000-000000000001', 'cod-cat', 'COD cat');
insert into public.products (id, slug, name, sku, category_id, base_price, is_published) values
  ('21000000-0000-0000-0000-000000000001', 'cod-cheap', 'Cheap Scarf', 'C-CHEAP', '11000000-0000-0000-0000-000000000001', 30.00, true),
  ('21000000-0000-0000-0000-000000000002', 'cod-dear', 'Dear Shawl', 'C-DEAR', '11000000-0000-0000-0000-000000000001', 100.00, true);
insert into public.product_variants (id, product_id, sku, color, price, stock_quantity) values
  ('31000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', 'C-CHEAP-1', 'Red', null, 10),
  ('31000000-0000-0000-0000-000000000002', '21000000-0000-0000-0000-000000000002', 'C-DEAR-1', 'Blue', null, 10);
insert into public.shipping_rates (name, country_codes, base_price, per_additional_item, free_over) values
  ('US', '{US}', 10.00, 2.00, null), ('Worldwide', '{}', 20.00, 5.00, null);

create temp table t_ids (name text primary key, id uuid);
grant all on t_ids to public;

create temp table t_plan (name text primary key, val jsonb);
grant all on t_plan to public;

-- address + cart helpers reused below
-- cheap order: 30 + 10 shipping = 40 USD (under $50 and NPR 6000 at 133) -> COD allowed
select pg_temp.as_service();
insert into t_ids select 'cheap', (public.create_order('00000000-0000-0000-0000-0000000000c1',
  '[{"variant_id":"31000000-0000-0000-0000-000000000001","quantity":1}]',
  '{"full_name":"Buyer","phone":"+14155550123","line1":"1 Main St","city":"SF","postal_code":"94105","country_code":"US"}',
  'cod-buyer@test.dev','+14155550123','cod-key-cheap-0001')->>'id')::uuid;

-- COD placement is server-decided -------------------------------------------
insert into t_plan select 'cheap', public.set_order_payment_plan((select id from t_ids where name='cheap'), 'cod');
select pg_temp.ok((select (val->>'ok')::boolean from t_plan where name='cheap'), 'COD allowed under the limit');
select pg_temp.ok((select status from public.orders where id = (select id from t_ids where name='cheap')) = 'order_placed', 'COD order is placed immediately');
select pg_temp.ok((select cod_balance from public.orders where id = (select id from t_ids where name='cheap')) = 40.00, 'COD balance equals the full total');
select pg_temp.ok((select online_due from public.orders where id = (select id from t_ids where name='cheap')) = 0, 'nothing is charged online for COD');
select pg_temp.ok((select payment_provider::text from public.orders where id = (select id from t_ids where name='cheap')) = 'cod', 'provider recorded as cod');

-- customers cannot collect cash or cancel COD orders ------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect_error($$select public.admin_mark_cod_collected((select id from t_ids where name='cheap'), null)$$, '%FORBIDDEN%');
select pg_temp.expect_error($$select public.admin_cancel_cod_order((select id from t_ids where name='cheap'), 'x')$$, '%FORBIDDEN%');
select pg_temp.expect_error($$update public.orders set cod_balance = 0$$, '%permission denied%');

-- admin: cash only counts once the order is on its way --------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000ad');
select pg_temp.expect_error($$select public.admin_mark_cod_collected((select id from t_ids where name='cheap'), null)$$, '%NOT_ELIGIBLE_STATUS%');

select pg_temp.as_service();
update public.orders set status = 'delivered', delivered_at = now() where id = (select id from t_ids where name='cheap');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000ad');
select pg_temp.ok((select (public.admin_mark_cod_collected((select id from t_ids where name='cheap'), 'Courier: Ramesh')->>'amount_paid')::numeric) = 40.00, 'cash collected counts as paid');
select pg_temp.ok((select cod_collected_at from public.orders where id = (select id from t_ids where name='cheap')) is not null, 'collection is recorded');
select pg_temp.expect_error($$select public.admin_mark_cod_collected((select id from t_ids where name='cheap'), null)$$, '%NO_COD_BALANCE%');

-- over the limit: deposit = shipping + 10% of total, balance on delivery -----
-- 100 + 10 shipping = 110 USD -> over the limit
select pg_temp.as_service();
insert into t_ids select 'dear', (public.create_order('00000000-0000-0000-0000-0000000000c1',
  '[{"variant_id":"31000000-0000-0000-0000-000000000002","quantity":1}]',
  '{"full_name":"Buyer","phone":"+14155550123","line1":"1 Main St","city":"SF","postal_code":"94105","country_code":"US"}',
  'cod-buyer@test.dev','+14155550123','cod-key-dear-0001')->>'id')::uuid;
insert into t_plan select 'dear', public.set_order_payment_plan((select id from t_ids where name='dear'), 'paypal');
select pg_temp.ok((select val->>'mode' from t_plan where name='dear') = 'deposit', 'over-limit order uses a deposit');
select pg_temp.ok((select online_due from public.orders where id = (select id from t_ids where name='dear')) = 21.00, 'deposit is shipping 10 + 10% of 110 = 21');
select pg_temp.ok((select cod_balance from public.orders where id = (select id from t_ids where name='dear')) = 89.00, 'balance on delivery is 89');

-- the deposit is recorded as a payment; the balance stays due -------------
insert into public.payments (order_id, provider, provider_reference, amount, currency)
  values ((select id from t_ids where name='dear'), 'paypal', 'PP-DEP-1', 21.00, 'USD');
select public.mark_order_paid((select id from t_ids where name='dear'), 'paypal', 'PP-DEP-1', 'cap-dep-1', 21.00, 'USD', '{}');
select pg_temp.ok((select status from public.orders where id = (select id from t_ids where name='dear')) = 'order_placed', 'deposit placed the order');
select pg_temp.ok((select payment_status::text from public.orders where id = (select id from t_ids where name='dear')) = 'partially_paid', 'deposit gives partially_paid');
select pg_temp.ok((select amount_paid from public.orders where id = (select id from t_ids where name='dear')) = 21.00, 'amount_paid is the deposit only');

-- refunds can never exceed what was actually paid --------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000ad');
select pg_temp.expect_error($$select public.admin_create_refund((select id from t_ids where name='dear'), 50, 'too much')$$, '%REFUND_EXCEEDS_TOTAL%');

-- customer cancels before shipping: refund is the deposit, not the 110 total
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select pg_temp.ok((select (public.submit_order_request((select id from t_ids where name='dear'), 'cancellation', 'changed_mind', 'Changed my mind', false, null)->>'refund_amount')::numeric) = 21.00, 'cancellation refunds the deposit only');

-- over the limit cannot be cash on delivery: order is canceled and stock returned
select pg_temp.as_service();
insert into t_ids select 'dear-cod', (public.create_order('00000000-0000-0000-0000-0000000000c1',
  '[{"variant_id":"31000000-0000-0000-0000-000000000002","quantity":1}]',
  '{"full_name":"Buyer","phone":"+14155550123","line1":"1 Main St","city":"SF","postal_code":"94105","country_code":"US"}',
  'cod-buyer@test.dev','+14155550123','cod-key-dear-0002')->>'id')::uuid;
select pg_temp.ok((select public.set_order_payment_plan((select id from t_ids where name='dear-cod'), 'cod')->>'ok')::boolean = false, 'COD refused over the limit');
select pg_temp.ok((select status from public.orders where id = (select id from t_ids where name='dear-cod')) = 'canceled', 'refused COD order is canceled');

-- admin can cancel an unpaid COD order and the stock comes back -------------
select pg_temp.as_service();
insert into t_ids select 'cheap2', (public.create_order('00000000-0000-0000-0000-0000000000c1',
  '[{"variant_id":"31000000-0000-0000-0000-000000000001","quantity":1}]',
  '{"full_name":"Buyer","phone":"+14155550123","line1":"1 Main St","city":"SF","postal_code":"94105","country_code":"US"}',
  'cod-buyer@test.dev','+14155550123','cod-key-cheap-0002')->>'id')::uuid;
select pg_temp.ok((select stock_quantity from public.product_variants where id = '31000000-0000-0000-0000-000000000001') = 8, 'one scarf reserved (10 - 1 earlier - 1 = 8)');
select pg_temp.as_service();
select public.set_order_payment_plan((select id from t_ids where name='cheap2'), 'cod');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000ad');
select pg_temp.ok((public.admin_cancel_cod_order((select id from t_ids where name='cheap2'), 'Buyer unreachable')->>'status') = 'canceled', 'admin cancels COD order');
select pg_temp.ok((select stock_quantity from public.product_variants where id = '31000000-0000-0000-0000-000000000001') = 9, 'stock released back to 9');

-- switching COD off makes over-limit orders fully prepaid again --------------
select pg_temp.as_service();
update public.store_settings set value = jsonb_set(value, '{enabled}', 'false'::jsonb) where key = 'cod';
insert into t_ids select 'dear-off', (public.create_order('00000000-0000-0000-0000-0000000000c1',
  '[{"variant_id":"31000000-0000-0000-0000-000000000002","quantity":1}]',
  '{"full_name":"Buyer","phone":"+14155550123","line1":"1 Main St","city":"SF","postal_code":"94105","country_code":"US"}',
  'cod-buyer@test.dev','+14155550123','cod-key-dear-0003')->>'id')::uuid;
select public.set_order_payment_plan((select id from t_ids where name='dear-off'), 'paypal');
select pg_temp.ok((select online_due from public.orders where id = (select id from t_ids where name='dear-off')) = 110.00, 'with COD off the whole total is paid online');
update public.store_settings set value = jsonb_set(value, '{enabled}', 'true'::jsonb) where key = 'cod';

-- the public settings expose the rules to the checkout page -----------------
select pg_temp.act_as(null);
select pg_temp.ok((select value->>'max_total_usd' from public.store_settings where key = 'cod') = '50', 'COD limit visible to shoppers');

select 'COD TESTS PASSED' as result;
rollback;
