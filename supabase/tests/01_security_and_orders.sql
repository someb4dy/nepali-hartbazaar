-- Plain-SQL assertions (no pgTAP needed). Any failed assertion aborts with an exception.
-- Runs against a database with all migrations applied.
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
  ('00000000-0000-0000-0000-0000000000a1', 'alice@test.dev'),
  ('00000000-0000-0000-0000-0000000000b2', 'bob@test.dev'),
  ('00000000-0000-0000-0000-0000000000ad', 'admin@test.dev');
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000ad', 'admin');

insert into public.categories (id, slug, name) values ('10000000-0000-0000-0000-000000000001', 'shawls', 'Shawls');
insert into public.products (id, slug, name, sku, category_id, base_price, is_published) values
  ('20000000-0000-0000-0000-000000000001', 'test-shawl', 'Test Shawl', 'T-SHAWL', '10000000-0000-0000-0000-000000000001', 100.00, true),
  ('20000000-0000-0000-0000-000000000002', 'draft-item', 'Draft', 'T-DRAFT', null, 10.00, false);
insert into public.product_variants (id, product_id, sku, color, price, stock_quantity) values
  ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'T-SHAWL-RED', 'Red', null, 5),
  ('30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', 'T-SHAWL-BLUE', 'Blue', 120.00, 1),
  ('30000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000002', 'T-DRAFT-1', 'Grey', null, 5);
insert into public.shipping_rates (name, country_codes, base_price, per_additional_item, free_over) values
  ('Worldwide', '{}', 20.00, 5.00, 500.00), ('US', '{US}', 10.00, 2.00, null);
insert into public.tax_rates (country_code, label, rate) values ('GB', 'VAT', 0.2);

select pg_temp.ok((select min_price from public.products where slug = 'test-shawl') = 100.00, 'min_price aggregate');
select pg_temp.ok((select total_stock from public.products where slug = 'test-shawl') = 6, 'total_stock aggregate');

-- anonymous visibility -----------------------------------------------------
select pg_temp.act_as(null);
select pg_temp.ok((select count(*) from public.products) = 1, 'anon sees only published products');
select pg_temp.ok((select count(*) from public.product_variants) = 2, 'anon sees only variants of published products');
select pg_temp.expect_error($$select * from public.orders$$, '%permission denied%');
select pg_temp.expect_error($$select * from public.user_roles$$, '%permission denied%');
select pg_temp.expect_error($$select * from public.payments$$, '%permission denied%');
select pg_temp.expect_error($$select public.create_order(null,'[]','{}','a','b','k')$$, '%permission denied%');
select pg_temp.expect_error($$select public.mark_order_paid(gen_random_uuid(),'paypal','x','y',1,'USD',null)$$, '%permission denied%');
select pg_temp.expect_error($$update public.products set base_price = 1$$, '%permission denied%');
select pg_temp.expect_error($$insert into public.newsletter_subscribers(email) values ('not-an-email')$$, '%check constraint%');
insert into public.newsletter_subscribers(email) values ('fan@test.dev');
select pg_temp.expect_error($$select * from public.newsletter_subscribers$$, '%permission denied%');

-- checkout: server-side pricing --------------------------------------------
select pg_temp.as_service();
create temp table t_res (name text, val jsonb);
grant all on t_res to public;
insert into t_res select 'o1', public.create_order(
  '00000000-0000-0000-0000-0000000000a1',
  '[{"variant_id":"30000000-0000-0000-0000-000000000001","quantity":2,"unit_price":0.01},
    {"variant_id":"30000000-0000-0000-0000-000000000002","quantity":1}]',
  '{"full_name":"Alice","phone":"1","line1":"1 St","city":"X","postal_code":"1","country_code":"gb"}',
  'alice@test.dev', '1', 'idem-key-0001');
-- subtotal = 2*100 + 120 = 320 (client-sent price ignored); shipping 20+5*2=30; VAT 64
select pg_temp.ok((select (val->>'subtotal')::numeric from t_res where name='o1') = 320.00, 'server computed subtotal');
select pg_temp.ok((select (val->>'shipping_cost')::numeric from t_res where name='o1') = 30.00, 'shipping');
select pg_temp.ok((select (val->>'tax_amount')::numeric from t_res where name='o1') = 64.00, 'tax');
select pg_temp.ok((select (val->>'total')::numeric from t_res where name='o1') = 414.00, 'total');
select pg_temp.ok((select stock_quantity from public.product_variants where sku='T-SHAWL-RED') = 3, 'stock reserved');
select pg_temp.ok((select stock_quantity from public.product_variants where sku='T-SHAWL-BLUE') = 0, 'stock reserved to zero');

-- idempotent replay returns same order, no extra reservation
insert into t_res select 'o1b', public.create_order('00000000-0000-0000-0000-0000000000a1',
  '[{"variant_id":"30000000-0000-0000-0000-000000000001","quantity":2}]',
  '{"full_name":"Alice","phone":"1","line1":"1 St","city":"X","postal_code":"1","country_code":"GB"}',
  'alice@test.dev', '1', 'idem-key-0001');
select pg_temp.ok((select val->>'id' from t_res where name='o1b') = (select val->>'id' from t_res where name='o1'), 'idempotent replay');
select pg_temp.ok((select stock_quantity from public.product_variants where sku='T-SHAWL-RED') = 3, 'replay did not reserve again');
select pg_temp.ok((select count(*) from public.orders) = 1, 'single order');

-- overselling / unavailable / validation
select pg_temp.expect_error($$select public.create_order('00000000-0000-0000-0000-0000000000b2',
  '[{"variant_id":"30000000-0000-0000-0000-000000000002","quantity":1}]',
  '{"full_name":"B","phone":"1","line1":"1","city":"X","postal_code":"1","country_code":"US"}','b@test.dev','1','idem-key-0002')$$, 'INSUFFICIENT_STOCK%');
select pg_temp.expect_error($$select public.create_order('00000000-0000-0000-0000-0000000000b2',
  '[{"variant_id":"30000000-0000-0000-0000-000000000003","quantity":1}]',
  '{"full_name":"B","phone":"1","line1":"1","city":"X","postal_code":"1","country_code":"US"}','b@test.dev','1','idem-key-0003')$$, 'ITEM_UNAVAILABLE%');
select pg_temp.expect_error($$select public.create_order('00000000-0000-0000-0000-0000000000b2',
  '[{"variant_id":"30000000-0000-0000-0000-000000000001","quantity":-1}]',
  '{"full_name":"B","phone":"1","line1":"1","city":"X","postal_code":"1","country_code":"US"}','b@test.dev','1','idem-key-0004')$$, 'INVALID_QUANTITY%');
select pg_temp.expect_error($$select public.create_order('00000000-0000-0000-0000-0000000000b2',
  '[{"variant_id":"30000000-0000-0000-0000-000000000001","quantity":1}]',
  '{"full_name":"B","country_code":"US"}','b@test.dev','1','idem-key-0005')$$, 'INVALID_ADDRESS%');
select pg_temp.expect_error($$select public.create_order('00000000-0000-0000-0000-0000000000b2','[]',
  '{"full_name":"B","phone":"1","line1":"1","city":"X","postal_code":"1","country_code":"US"}','b@test.dev','1','idem-key-0006')$$, 'EMPTY_CART%');

-- RLS isolation ------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select pg_temp.ok((select count(*) from public.orders) = 0, 'bob cannot see alice''s orders');
select pg_temp.ok((select count(*) from public.order_items) = 0, 'bob cannot see alice''s items');
select pg_temp.expect_error($$update public.orders set status = 'delivered'$$, '%permission denied%');
select pg_temp.expect_error($$insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000b2','admin')$$, '%permission denied%');
select pg_temp.expect_error($$select public.admin_dashboard_stats()$$, '%FORBIDDEN%');
select pg_temp.expect_error($$select public.admin_update_order(gen_random_uuid(), 'processing')$$, '%FORBIDDEN%');
select pg_temp.expect_error($$insert into public.products (slug,name,sku,base_price) values ('hack','Hack','H',1)$$, '%row-level security%');
select pg_temp.ok((select count(*) from public.profiles) = 1, 'bob sees only own profile');
select pg_temp.expect_error($$update public.profiles set email = 'x@y.z'$$, '%permission denied%');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select pg_temp.ok((select count(*) from public.orders) = 1, 'alice sees own order');
select pg_temp.ok((select count(*) from public.order_items) = 2, 'alice sees own items');
select pg_temp.expect_error($$select raw from public.payments$$, '%permission denied%');
select pg_temp.expect_error($$update public.order_items set unit_price = 0$$, '%permission denied%');

-- payment: server-side confirmation only ------------------------------------
select pg_temp.as_service();
insert into public.payments (order_id, provider, provider_reference, amount, currency)
  select (val->>'id')::uuid, 'paypal', 'PP-1', 414.00, 'USD' from t_res where name='o1';
select pg_temp.expect_error($$select public.mark_order_paid((select (val->>'id')::uuid from t_res where name='o1'),'paypal','PP-1','cap1',1.00,'USD','{}')$$, 'AMOUNT_MISMATCH%');
select pg_temp.expect_error($$select public.mark_order_paid((select (val->>'id')::uuid from t_res where name='o1'),'paypal','NOPE','cap1',414.00,'USD','{}')$$, 'PAYMENT_NOT_FOUND%');
insert into t_res select 'paid1', public.mark_order_paid((select (val->>'id')::uuid from t_res where name='o1'),'paypal','PP-1','cap1',414.00,'USD','{}') ;
select pg_temp.ok((select status from public.orders) = 'order_placed', 'order placed after verified payment');
select pg_temp.ok((select payment_status from public.orders) = 'paid', 'payment status paid');
insert into t_res select 'paid1b', public.mark_order_paid((select (val->>'id')::uuid from t_res where name='o1'),'paypal','PP-1','cap1',414.00,'USD','{}');
select pg_temp.ok((select (val->>'already_paid')::boolean from t_res where name='paid1b'), 'replay is idempotent');
select pg_temp.ok((select sales_count from public.products where slug='test-shawl') = 3, 'sales_count counted once');

-- duplicate charge via a second payment attempt is flagged, not double-applied
insert into public.payments (order_id, provider, provider_reference, amount, currency)
  select (val->>'id')::uuid, 'khalti', 'PIDX-2', 414.00, 'USD' from t_res where name='o1';
insert into t_res select 'dup', public.mark_order_paid((select (val->>'id')::uuid from t_res where name='o1'),'khalti','PIDX-2','k2',414.00,'USD','{}');
select pg_temp.ok((select is_duplicate from public.payments where provider_reference='PIDX-2'), 'second charge flagged duplicate');
select pg_temp.ok((select sales_count from public.products where slug='test-shawl') = 3, 'duplicate did not double count');

-- cancellation requests ----------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_error($$select public.submit_order_request((select id from public.orders),'cancellation','changed_mind','short',false,'{}')$$, '%check constraint%');
select pg_temp.expect_error($$select public.submit_order_request((select id from public.orders),'exchange','incorrect_item','Wrong item arrived here',false,'{}')$$, 'NOT_ELIGIBLE_STATUS%');
select pg_temp.expect_error($$select public.submit_order_request((select id from public.orders),'cancellation','changed_mind','I changed my mind, sorry',false,'{"someone-else/x.png"}')$$, 'INVALID_EVIDENCE%');
create temp table t_req (val jsonb);
grant all on t_req to public;
insert into t_req select public.submit_order_request((select id from public.orders),'cancellation','changed_mind','I changed my mind, sorry',false,'{}');
select pg_temp.ok((select (val->>'refund_amount')::numeric from t_req) = 414.00, 'pre-shipping cancellation refunds in full');
select pg_temp.ok((select status from public.orders) = 'cancellation_requested', 'order moved to cancellation_requested');
select pg_temp.expect_error($$select public.submit_order_request((select id from public.orders),'cancellation','changed_mind','Trying a second one!!',false,'{}')$$, '%');

-- admin decision: refund created pending, never auto-completed -------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_error($$select public.admin_decide_request((select (val->>'request_id')::uuid from t_req), true, 'ok')$$, '%FORBIDDEN%');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000ad');
select public.admin_decide_request((select (val->>'request_id')::uuid from t_req), true, 'Approved per policy');
select pg_temp.ok((select status from public.orders) = 'refund_pending', 'refund pending after approval');
select pg_temp.ok((select status from public.refunds where amount = 414.00) = 'pending', 'refund not completed before provider confirmation');
select pg_temp.expect_error($$select public.record_refund_result((select id from public.refunds where amount=414.00), true, 'R1', null, null)$$, '%permission denied%');

select pg_temp.as_service();
select public.record_refund_result((select id from public.refunds where amount=414.00), true, null, null, null) where false;
select pg_temp.expect_error($$select public.record_refund_result((select id from public.refunds where amount=414.00), true, '', null, null)$$, 'PROVIDER_REFERENCE_REQUIRED%');
select public.record_refund_result((select id from public.refunds where amount=414.00), true, 'PP-REFUND-1', null, null);
select pg_temp.ok((select status from public.orders) = 'refunded', 'order refunded after provider confirmation');
select pg_temp.ok((select stock_quantity from public.product_variants where sku='T-SHAWL-RED') = 5, 'unshipped stock restocked after full refund');

-- admin can manage catalog through RLS (exercises aggregate triggers under role) --
select pg_temp.act_as('00000000-0000-0000-0000-0000000000ad');
update public.product_variants set stock_quantity = 9 where sku = 'T-SHAWL-RED';
select pg_temp.ok((select total_stock from public.products where slug='test-shawl') = 10, 'aggregate trigger works under admin role');
insert into public.products (slug,name,sku,base_price) values ('admin-made','Admin Made','AM-1',5);
select pg_temp.ok((select (public.admin_dashboard_stats()->>'orders_total')::int) = 1, 'admin stats');

-- reviews: only buyers, moderation required -----------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select pg_temp.expect_error($$insert into public.reviews (product_id, user_id, author_name, rating, body) values ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000b2','Bob',5,'Great shawl, loved it!')$$, '%row-level security%');
select pg_temp.expect_error($$insert into public.reviews (product_id, user_id, author_name, rating, body, is_approved) values ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000b2','Bob',5,'Great shawl, loved it!', true)$$, '%permission denied%');

-- storage policy sanity ----------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select pg_temp.expect_error($$insert into storage.objects (bucket_id, name) values ('product-images','x.png')$$, '%row-level security%');
select pg_temp.expect_error($$insert into storage.objects (bucket_id, name) values ('order-evidence','00000000-0000-0000-0000-0000000000a1/x.png')$$, '%row-level security%');
insert into storage.objects (bucket_id, name) values ('order-evidence','00000000-0000-0000-0000-0000000000b2/x.png');

rollback;
\echo 'ALL SQL TESTS PASSED'
