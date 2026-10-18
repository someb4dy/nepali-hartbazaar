-- ---------------------------------------------------------------------------
-- Promotions: flash sales (percentage off a product for a time window) and coupon codes.
-- Prices are still decided by the database: the browser only ever sends variant ids, quantities and a coupon code.
-- ---------------------------------------------------------------------------

-- 1. Flash sales on products ------------------------------------------------
alter table public.products
  add column if not exists sale_percent int check (sale_percent is null or sale_percent between 1 and 90),
  add column if not exists sale_ends_at timestamptz;
alter table public.products drop constraint if exists products_sale_consistent;
alter table public.products add constraint products_sale_consistent
  check ((sale_percent is null) = (sale_ends_at is null));

-- The sale price of a unit while a sale is running; otherwise the price unchanged. Rounded to cents.
create or replace function public.effective_unit_price(_price numeric, _pct int, _ends timestamptz)
returns numeric language sql stable set search_path = public as $$
  select case
    when _pct is not null and _ends is not null and _ends > now()
      then round(_price * (100 - _pct) / 100, 2)
    else _price
  end;
$$;

-- 2. Orders carry the discount and the code used ----------------------------
alter table public.orders
  add column if not exists discount_total numeric(12, 2) not null default 0 check (discount_total >= 0),
  add column if not exists coupon_code text;
alter table public.orders drop constraint if exists orders_total_matches;
alter table public.orders add constraint orders_total_matches
  check (total = subtotal - discount_total + shipping_cost + tax_amount);
alter table public.orders drop constraint if exists orders_discount_within_subtotal;
alter table public.orders add constraint orders_discount_within_subtotal
  check (discount_total <= subtotal);

-- 3. Coupons (admin manages them; customers can only check a code through preview_coupon) ----
create table if not exists public.coupons (
  code text primary key check (code ~ '^[A-Z0-9_-]{3,32}$'),
  percent_off int check (percent_off is null or percent_off between 1 and 90),
  amount_off numeric(12, 2) check (amount_off is null or amount_off > 0),
  min_subtotal numeric(12, 2) not null default 0 check (min_subtotal >= 0),
  max_uses int check (max_uses is null or max_uses > 0),
  used_count int not null default 0 check (used_count >= 0),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint coupons_one_kind check ((percent_off is null) <> (amount_off is null)),
  constraint coupons_window check (ends_at is null or ends_at > starts_at)
);
alter table public.coupons enable row level security;
drop policy if exists coupons_admin on public.coupons;
create policy coupons_admin on public.coupons for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.coupons to authenticated;

-- Validates a coupon against a subtotal and returns the discount. Raises a coded error when it cannot be used.
create or replace function public.coupon_discount_for(_c public.coupons, _subtotal numeric)
returns numeric language plpgsql stable set search_path = public as $$
begin
  if not _c.is_active then raise exception 'COUPON_INVALID'; end if;
  if now() < _c.starts_at then raise exception 'COUPON_NOT_STARTED'; end if;
  if _c.ends_at is not null and now() >= _c.ends_at then raise exception 'COUPON_EXPIRED'; end if;
  if _c.max_uses is not null and _c.used_count >= _c.max_uses then raise exception 'COUPON_USED_UP'; end if;
  if _subtotal < _c.min_subtotal then raise exception 'COUPON_MIN_SUBTOTAL'; end if;
  if _c.percent_off is not null then
    return least(round(_subtotal * _c.percent_off / 100, 2), _subtotal);
  end if;
  return least(_c.amount_off, _subtotal);
end;
$$;

-- Lets a signed-in customer check a code before paying. It never reveals the coupon table itself.
create or replace function public.preview_coupon(p_code text, p_subtotal numeric)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  c public.coupons;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_subtotal is null or p_subtotal < 0 then raise exception 'INVALID_REQUEST'; end if;
  select * into c from public.coupons where code = upper(btrim(coalesce(p_code, '')));
  if not found then raise exception 'COUPON_NOT_FOUND'; end if;
  return jsonb_build_object('code', c.code, 'discount', public.coupon_discount_for(c, p_subtotal));
end;
$$;
revoke all on function public.preview_coupon(text, numeric) from public;
grant execute on function public.preview_coupon(text, numeric) to authenticated;

-- 4. order_summary also returns the discount -------------------------------
create or replace function public.order_summary(_order uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'status', o.status,
    'payment_status', o.payment_status, 'subtotal', o.subtotal,
    'discount_total', o.discount_total, 'coupon_code', o.coupon_code,
    'shipping_cost', o.shipping_cost, 'tax_amount', o.tax_amount, 'total', o.total,
    'currency', o.currency, 'payment_expires_at', o.payment_expires_at,
    'online_due', o.online_due, 'amount_paid', o.amount_paid, 'cod_balance', o.cod_balance, 'payment_provider', o.payment_provider, 'cod_collected_at', o.cod_collected_at)
  from public.orders o where o.id = _order;
$$;

-- 5. Releasing stock also gives a coupon use back (unpaid expiry or cancellation) ----
create or replace function public.release_order_stock(_order uuid, _reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  it record;
begin
  select * into o from public.orders where id = _order for update;
  if not found or o.stock_released then
    return;
  end if;
  for it in
    select variant_id, quantity from public.order_items
    where order_id = _order and variant_id is not null order by variant_id
  loop
    update public.product_variants set stock_quantity = stock_quantity + it.quantity where id = it.variant_id;
    insert into public.inventory_movements (variant_id, delta, reason, order_id)
    values (it.variant_id, it.quantity, _reason, _order);
  end loop;
  if o.coupon_code is not null then
    update public.coupons set used_count = greatest(used_count - 1, 0) where code = o.coupon_code;
  end if;
  update public.orders set stock_released = true where id = _order;
end;
$$;

-- 6. create_order: sale prices, optional coupon, tax on the discounted subtotal ----
-- The old 6-argument version is dropped so PostgREST does not see two overloads.
drop function if exists public.create_order(uuid, jsonb, jsonb, text, text, text);

create or replace function public.create_order(
  p_user uuid,
  p_items jsonb,
  p_address jsonb,
  p_email text,
  p_phone text,
  p_idempotency_key text,
  p_coupon text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_existing public.orders;
  v_order public.orders;
  v_country text := upper(coalesce(p_address ->> 'country_code', ''));
  r record;
  v record;
  v_line jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_subtotal numeric(12, 2) := 0;
  v_discount numeric(12, 2) := 0;
  v_coupon public.coupons;
  v_coupon_code text := null;
  v_count int := 0;
  v_price numeric(12, 2);
  v_label text;
  v_image text;
  v_rate public.shipping_rates;
  v_shipping numeric(12, 2);
  v_tax_rate numeric(6, 4);
  v_tax numeric(12, 2);
begin
  if p_user is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) < 8 then
    raise exception 'INVALID_IDEMPOTENCY_KEY';
  end if;

  -- serialise concurrent submissions of the same checkout
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':' || p_idempotency_key, 0));

  select * into v_existing from public.orders where user_id = p_user and idempotency_key = p_idempotency_key;
  if found then
    return public.order_summary(v_existing.id);
  end if;

  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 50 then
    raise exception 'EMPTY_CART';
  end if;

  if v_country !~ '^[A-Z]{2}$'
     or coalesce(btrim(p_address ->> 'full_name'), '') = ''
     or coalesce(btrim(p_address ->> 'line1'), '') = ''
     or coalesce(btrim(p_address ->> 'city'), '') = ''
     or coalesce(btrim(p_address ->> 'postal_code'), '') = ''
     or coalesce(btrim(p_address ->> 'phone'), '') = '' then
    raise exception 'INVALID_ADDRESS';
  end if;

  for r in
    select (e ->> 'variant_id')::uuid as vid, sum((e ->> 'quantity')::int) as qty
    from jsonb_array_elements(p_items) e
    group by 1 order by 1
  loop
    if r.qty < 1 or r.qty > 20 then raise exception 'INVALID_QUANTITY'; end if;

    select pv.id, pv.sku, pv.color, pv.size, pv.material, pv.stock_quantity, pv.is_active, pv.price,
           p.id as product_id, p.name, p.base_price, p.is_published, p.sale_percent, p.sale_ends_at
      into v
      from public.product_variants pv
      join public.products p on p.id = pv.product_id
     where pv.id = r.vid
       for update of pv;

    if not found or not v.is_active or not v.is_published then
      raise exception 'ITEM_UNAVAILABLE:%', r.vid;
    end if;
    if v.stock_quantity < r.qty then
      raise exception 'INSUFFICIENT_STOCK:%', r.vid;
    end if;

    v_price := public.effective_unit_price(coalesce(v.price, v.base_price), v.sale_percent, v.sale_ends_at);
    v_label := nullif(concat_ws(' / ', v.color, v.size, v.material), '');

    select pi.url into v_image
      from public.product_images pi
     where pi.product_id = v.product_id
       and (pi.variant_color is null or pi.variant_color is not distinct from v.color)
     order by (pi.variant_color is null), pi.sort_order
     limit 1;

    v_subtotal := v_subtotal + v_price * r.qty;
    v_count := v_count + r.qty;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'variant_id', v.id, 'product_id', v.product_id, 'product_name', v.name,
      'variant_label', v_label, 'sku', v.sku, 'image_url', v_image,
      'unit_price', v_price, 'quantity', r.qty));
  end loop;

  -- coupon (optional): validated and redeemed under a row lock, so the usage limit cannot be overrun
  if coalesce(btrim(p_coupon), '') <> '' then
    v_coupon_code := upper(btrim(p_coupon));
    select * into v_coupon from public.coupons where code = v_coupon_code for update;
    if not found then raise exception 'COUPON_NOT_FOUND'; end if;
    v_discount := public.coupon_discount_for(v_coupon, v_subtotal);
    update public.coupons set used_count = used_count + 1 where code = v_coupon_code;
  end if;

  -- shipping (free-over threshold uses the merchandise subtotal, before the coupon)
  select * into v_rate from public.shipping_rates
   where is_active and v_country = any (country_codes)
   order by base_price limit 1;
  if not found then
    select * into v_rate from public.shipping_rates
     where is_active and cardinality(country_codes) = 0
     order by base_price limit 1;
  end if;
  if not found then raise exception 'NOT_SHIPPABLE'; end if;

  v_shipping := v_rate.base_price + v_rate.per_additional_item * greatest(v_count - 1, 0);
  if v_rate.free_over is not null and v_subtotal >= v_rate.free_over then
    v_shipping := 0;
  end if;

  -- tax is charged on the merchandise after any discount; catalog prices are tax-exclusive
  select rate into v_tax_rate from public.tax_rates where country_code = v_country and is_active;
  v_tax := round((v_subtotal - v_discount) * coalesce(v_tax_rate, 0), 2);

  insert into public.orders (
    user_id, email, phone, subtotal, discount_total, coupon_code, shipping_cost, tax_amount, total,
    shipping_address, idempotency_key, payment_expires_at)
  values (
    p_user, p_email, p_phone, v_subtotal, v_discount, v_coupon_code, v_shipping, v_tax,
    v_subtotal - v_discount + v_shipping + v_tax,
    p_address, p_idempotency_key, now() + interval '30 minutes')
  returning * into v_order;

  for v_line in select value from jsonb_array_elements(v_lines)
  loop
    insert into public.order_items (
      order_id, variant_id, product_id, product_name, variant_label, sku, image_url,
      unit_price, quantity, line_total)
    values (
      v_order.id, (v_line ->> 'variant_id')::uuid, (v_line ->> 'product_id')::uuid,
      v_line ->> 'product_name', v_line ->> 'variant_label', v_line ->> 'sku', v_line ->> 'image_url',
      (v_line ->> 'unit_price')::numeric, (v_line ->> 'quantity')::int,
      (v_line ->> 'unit_price')::numeric * (v_line ->> 'quantity')::int);

    update public.product_variants
       set stock_quantity = stock_quantity - (v_line ->> 'quantity')::int
     where id = (v_line ->> 'variant_id')::uuid;

    insert into public.inventory_movements (variant_id, delta, reason, order_id)
    values ((v_line ->> 'variant_id')::uuid, -(v_line ->> 'quantity')::int, 'order_reserved', v_order.id);
  end loop;

  perform public.log_order_event(v_order.id, 'pending_payment', 'Order created',
    case when v_coupon_code is null then 'Stock reserved for 30 minutes while payment is completed.'
         else 'Coupon ' || v_coupon_code || ' applied. Stock reserved for 30 minutes while payment is completed.' end,
    p_user);

  return public.order_summary(v_order.id);
end;
$$;

-- Grants: the recreated functions must stay callable by the Edge Functions (service role only).
grant execute on function public.create_order(uuid, jsonb, jsonb, text, text, text, text) to service_role;
grant execute on function public.effective_unit_price(numeric, int, timestamptz) to service_role;
grant execute on function public.coupon_discount_for(public.coupons, numeric) to service_role;

-- Revoke by name too: a recreated function does not inherit the earlier revokes.
revoke all on function public.create_order(uuid, jsonb, jsonb, text, text, text, text) from public, anon, authenticated;
revoke all on function public.effective_unit_price(numeric, int, timestamptz) from public, anon, authenticated;
revoke all on function public.coupon_discount_for(public.coupons, numeric) from public, anon, authenticated;
revoke all on function public.preview_coupon(text, numeric) from anon;
