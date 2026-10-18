-- Flash sales and coupon codes. Runs after 01 and 02 on the same schema.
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
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000d1', 'promo-buyer@test.dev');

insert into public.categories (id, slug, name) values ('11000000-0000-0000-0000-0000000000f3', 'promo-cat', 'Promo cat');
insert into public.shipping_rates (name, country_codes, base_price, per_additional_item) values ('US promo', '{US}', 10.00, 2.00);
insert into public.products (id, slug, name, sku, category_id, base_price, is_published, sale_percent, sale_ends_at) values
  ('23000000-0000-0000-0000-000000000001', 'promo-sale', 'Sale Bag', 'P-SALE', '11000000-0000-0000-0000-0000000000f3', 100.00, true, 25, now() + interval '1 day'),
  ('23000000-0000-0000-0000-000000000002', 'promo-plain', 'Plain Bag', 'P-PLAIN', '11000000-0000-0000-0000-0000000000f3', 50.00, true, null, null);
insert into public.product_variants (id, product_id, sku, color, price, stock_quantity) values
  ('33000000-0000-0000-0000-000000000001', '23000000-0000-0000-0000-000000000001', 'P-SALE-1', 'Green', null, 10),
  ('33000000-0000-0000-0000-000000000002', '23000000-0000-0000-0000-000000000002', 'P-PLAIN-1', 'Green', null, 10);

select pg_temp.as_service();
insert into public.coupons (code, percent_off, min_subtotal, max_uses) values ('SAVE10', 10, 0, 2);
insert into public.coupons (code, amount_off, min_subtotal) values ('BIGSPEND', 5, 60);
insert into public.coupons (code, percent_off, starts_at, ends_at) values ('OLDDEAL', 10, now() - interval '2 days', now() - interval '1 day');
insert into public.coupons (code, percent_off, max_uses) values ('ONCE20', 20, 1);
insert into public.coupons (code, percent_off) values ('WELCOME', 10);

create temp table t_promo (name text primary key, val jsonb);
grant all on t_promo to public;

-- address used by every order below (US has a shipping rate from test 02)
create temp table t_addr (k text primary key, v jsonb);
grant all on t_addr to public;
insert into t_addr values ('us', '{"full_name":"Promo Buyer","phone":"+14155550199","line1":"9 Market St","city":"SF","postal_code":"94105","country_code":"US"}');

-- 1. Flash sale: the database applies the sale price (25% off 100.00 = 75.00) -----
insert into t_promo select 'sale', public.create_order('00000000-0000-0000-0000-0000000000d1',
  '[{"variant_id":"33000000-0000-0000-0000-000000000001","quantity":1}]',
  (select v from t_addr where k = 'us'), 'promo-buyer@test.dev', '+14155550199', 'promo-key-sale-0001')::jsonb;
select pg_temp.ok((select (val->>'subtotal')::numeric from t_promo where name = 'sale') = 75.00, 'sale price should be 75.00');
select pg_temp.ok((select (val->>'discount_total')::numeric from t_promo where name = 'sale') = 0, 'no coupon means no discount');
select pg_temp.ok((select unit_price from public.order_items where order_id = (select (val->>'id')::uuid from t_promo where name = 'sale')) = 75.00,
  'the order line must store the sale unit price');

-- 2. Percentage coupon (case-insensitive, stored upper-case) --------------------
insert into t_promo select 'save', public.create_order('00000000-0000-0000-0000-0000000000d1',
  '[{"variant_id":"33000000-0000-0000-0000-000000000002","quantity":1}]',
  (select v from t_addr where k = 'us'), 'promo-buyer@test.dev', '+14155550199', 'promo-key-save-0001', ' save10 ')::jsonb;
select pg_temp.ok((select (val->>'discount_total')::numeric from t_promo where name = 'save') = 5.00, '10% of 50.00 should be 5.00');
select pg_temp.ok((select val->>'coupon_code' from t_promo where name = 'save') = 'SAVE10', 'coupon code should be stored upper-case');
select pg_temp.ok((select used_count from public.coupons where code = 'SAVE10') = 1, 'first use should count once');

-- 3. Replaying the same checkout does not redeem the coupon twice ---------------
insert into t_promo select 'save_replay', public.create_order('00000000-0000-0000-0000-0000000000d1',
  '[{"variant_id":"33000000-0000-0000-0000-000000000002","quantity":1}]',
  (select v from t_addr where k = 'us'), 'promo-buyer@test.dev', '+14155550199', 'promo-key-save-0001', 'SAVE10')::jsonb;
select pg_temp.ok((select (val->>'id') from t_promo where name = 'save_replay') = (select (val->>'id') from t_promo where name = 'save'),
  'replay must return the same order');
select pg_temp.ok((select used_count from public.coupons where code = 'SAVE10') = 1, 'replay must not add another use');

-- a second, different order uses the second and last allowed use
insert into t_promo select 'save2', public.create_order('00000000-0000-0000-0000-0000000000d1',
  '[{"variant_id":"33000000-0000-0000-0000-000000000002","quantity":1}]',
  (select v from t_addr where k = 'us'), 'promo-buyer@test.dev', '+14155550199', 'promo-key-save-0002', 'SAVE10')::jsonb;
select pg_temp.ok((select used_count from public.coupons where code = 'SAVE10') = 2, 'second use should count');

-- 4. Usage limit is enforced ----------------------------------------------------
select pg_temp.expect_error($q$select public.create_order('00000000-0000-0000-0000-0000000000d1',
  '[{"variant_id":"33000000-0000-0000-0000-000000000002","quantity":1}]',
  '{"full_name":"Promo Buyer","phone":"+14155550199","line1":"9 Market St","city":"SF","postal_code":"94105","country_code":"US"}',
  'promo-buyer@test.dev','+14155550199','promo-key-save-0003','SAVE10')$q$, '%COUPON_USED_UP%');

-- 5. Minimum spend and expiry ---------------------------------------------------
select pg_temp.expect_error($q$select public.create_order('00000000-0000-0000-0000-0000000000d1',
  '[{"variant_id":"33000000-0000-0000-0000-000000000002","quantity":1}]',
  '{"full_name":"Promo Buyer","phone":"+14155550199","line1":"9 Market St","city":"SF","postal_code":"94105","country_code":"US"}',
  'promo-buyer@test.dev','+14155550199','promo-key-big-0001','BIGSPEND')$q$, '%COUPON_MIN_SUBTOTAL%');

select pg_temp.expect_error($q$select public.create_order('00000000-0000-0000-0000-0000000000d1',
  '[{"variant_id":"33000000-0000-0000-0000-000000000002","quantity":1}]',
  '{"full_name":"Promo Buyer","phone":"+14155550199","line1":"9 Market St","city":"SF","postal_code":"94105","country_code":"US"}',
  'promo-buyer@test.dev','+14155550199','promo-key-old-0001','OLDDEAL')$q$, '%COUPON_EXPIRED%');

select pg_temp.expect_error($q$select public.create_order('00000000-0000-0000-0000-0000000000d1',
  '[{"variant_id":"33000000-0000-0000-0000-000000000002","quantity":1}]',
  '{"full_name":"Promo Buyer","phone":"+14155550199","line1":"9 Market St","city":"SF","postal_code":"94105","country_code":"US"}',
  'promo-buyer@test.dev','+14155550199','promo-key-nope-0001','NOSUCHCODE')$q$, '%COUPON_NOT_FOUND%');

-- 6. Releasing an unpaid order gives its coupon use back --------------------------
insert into t_promo select 'once', public.create_order('00000000-0000-0000-0000-0000000000d1',
  '[{"variant_id":"33000000-0000-0000-0000-000000000001","quantity":1}]',
  (select v from t_addr where k = 'us'), 'promo-buyer@test.dev', '+14155550199', 'promo-key-once-0001', 'ONCE20')::jsonb;
select pg_temp.ok((select (val->>'discount_total')::numeric from t_promo where name = 'once') = 15.00, '20% of the 75.00 sale price should be 15.00');
select pg_temp.ok((select used_count from public.coupons where code = 'ONCE20') = 1, 'ONCE20 should now be used up');
select pg_temp.expect_error($q$select public.create_order('00000000-0000-0000-0000-0000000000d1',
  '[{"variant_id":"33000000-0000-0000-0000-000000000002","quantity":1}]',
  '{"full_name":"Promo Buyer","phone":"+14155550199","line1":"9 Market St","city":"SF","postal_code":"94105","country_code":"US"}',
  'promo-buyer@test.dev','+14155550199','promo-key-once-0002','ONCE20')$q$, '%COUPON_USED_UP%');

select public.release_order_stock((select (val->>'id')::uuid from t_promo where name = 'once'), 'customer_canceled_unpaid');
select pg_temp.ok((select used_count from public.coupons where code = 'ONCE20') = 0, 'releasing the order should return the coupon use');
-- started at 10; the sale order took 1 (9), the ONCE20 order took 1 (8), releasing the ONCE20 order gives 1 back (9)
select pg_temp.ok((select stock_quantity from public.product_variants where id = '33000000-0000-0000-0000-000000000001') = 9,
  'stock should be returned on release');

-- 7. Customer preview and privacy --------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select pg_temp.ok((select (public.preview_coupon('welcome', 50)->>'discount')::numeric) = 5.00, 'preview should show the discount');
select pg_temp.expect_error($q$select public.preview_coupon('SAVE10', -1)$q$, '%INVALID_REQUEST%');
select pg_temp.ok((select count(*) from public.coupons) = 0, 'customers must not see the coupon table (row-level security hides rows)');
select pg_temp.expect_error($q$insert into public.coupons (code, percent_off) values ('HACKED', 90)$q$, '%row-level security%');
select pg_temp.as_service();

select pg_temp.act_as(null);
select pg_temp.expect_error($q$select count(*) from public.coupons$q$, '%permission denied%');
select pg_temp.expect_error($q$select public.preview_coupon('SAVE10', 50)$q$, '%permission denied%');
select pg_temp.as_service();

-- 8. Order summary exposes the discount for the customer screen --------------------
select pg_temp.ok((public.order_summary((select (val->>'id')::uuid from t_promo where name = 'save'))->>'coupon_code') = 'SAVE10',
  'order_summary should include the coupon code');

rollback;
