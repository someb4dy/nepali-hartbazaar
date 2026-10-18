-- Nepali HartBazaar: business-logic functions.
-- Functions marked SERVICE ONLY are executable solely by the service role (Edge Functions).
-- Functions marked AUTHENTICATED enforce their own authorisation with auth.uid() / is_admin().

create or replace function public.get_setting(_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select value from public.store_settings where key = _key;
$$;

create or replace function public.order_summary(_order uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'status', o.status,
    'payment_status', o.payment_status, 'subtotal', o.subtotal,
    'shipping_cost', o.shipping_cost, 'tax_amount', o.tax_amount, 'total', o.total,
    'currency', o.currency, 'payment_expires_at', o.payment_expires_at)
  from public.orders o where o.id = _order;
$$;

create or replace function public.log_order_event(
  _order uuid, _status public.order_status, _title text, _note text default null, _actor uuid default null)
returns void language sql security definer set search_path = public as $$
  insert into public.order_events (order_id, status, title, note, actor)
  values (_order, _status, _title, _note, _actor);
$$;

-- ---------------------------------------------------------------------------
-- Stock release (SERVICE ONLY / internal)
-- ---------------------------------------------------------------------------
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
  update public.orders set stock_released = true where id = _order;
end;
$$;

-- ---------------------------------------------------------------------------
-- create_order (SERVICE ONLY): authoritative pricing, stock locking, idempotency
-- ---------------------------------------------------------------------------
create or replace function public.create_order(
  p_user uuid,
  p_items jsonb,
  p_address jsonb,
  p_email text,
  p_phone text,
  p_idempotency_key text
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
           p.id as product_id, p.name, p.base_price, p.is_published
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

    v_price := coalesce(v.price, v.base_price);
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

  -- shipping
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

  -- tax is charged on merchandise subtotal only; catalog prices are tax-exclusive
  select rate into v_tax_rate from public.tax_rates where country_code = v_country and is_active;
  v_tax := round(v_subtotal * coalesce(v_tax_rate, 0), 2);

  insert into public.orders (
    user_id, email, phone, subtotal, shipping_cost, tax_amount, total,
    shipping_address, idempotency_key, payment_expires_at)
  values (
    p_user, p_email, p_phone, v_subtotal, v_shipping, v_tax, v_subtotal + v_shipping + v_tax,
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
    'Stock reserved for 30 minutes while payment is completed.', p_user);

  return public.order_summary(v_order.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Unpaid order expiry / cancellation
-- ---------------------------------------------------------------------------
create or replace function public.expire_unpaid_orders()
returns int language plpgsql security definer set search_path = public as $$
declare
  o record;
  n int := 0;
begin
  for o in
    select id from public.orders
     where status = 'pending_payment' and payment_expires_at < now()
     for update skip locked
  loop
    update public.orders set status = 'canceled', payment_status = 'canceled' where id = o.id;
    update public.payments set status = 'canceled' where order_id = o.id and status = 'pending';
    perform public.release_order_stock(o.id, 'order_expired');
    perform public.log_order_event(o.id, 'canceled', 'Order expired', 'Payment was not completed in time.');
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- AUTHENTICATED: customers cancel their own unpaid order
create or replace function public.cancel_unpaid_order(p_order uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into o from public.orders where id = p_order and user_id = auth.uid() for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if o.status <> 'pending_payment' then raise exception 'NOT_ELIGIBLE_STATUS'; end if;
  update public.orders set status = 'canceled', payment_status = 'canceled' where id = o.id;
  update public.payments set status = 'canceled' where order_id = o.id and status = 'pending';
  perform public.release_order_stock(o.id, 'customer_canceled_unpaid');
  perform public.log_order_event(o.id, 'canceled', 'Order canceled by customer', null, auth.uid());
end;
$$;

-- ---------------------------------------------------------------------------
-- mark_order_paid (SERVICE ONLY): idempotent, verifies against the payment row
-- recorded server-side at initiation. Callers must already have verified the
-- payment with the provider's API.
-- ---------------------------------------------------------------------------
create or replace function public.mark_order_paid(
  p_order uuid,
  p_provider public.payment_provider,
  p_reference text,
  p_txn text,
  p_amount numeric,
  p_currency text,
  p_raw jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  pay public.payments;
  it record;
  v_ok boolean := true;
begin
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;

  select * into pay from public.payments
   where provider = p_provider and provider_reference = p_reference and order_id = p_order
   for update;
  if not found then raise exception 'PAYMENT_NOT_FOUND'; end if;

  if pay.currency <> p_currency or pay.amount <> p_amount then
    raise exception 'AMOUNT_MISMATCH';
  end if;

  -- already handled?
  if pay.status = 'paid' then
    return jsonb_build_object('order_id', o.id, 'already_paid', true, 'duplicate', pay.is_duplicate, 'status', o.status);
  end if;

  -- order already paid via another payment: record the extra charge so it can be refunded
  if o.payment_status in ('paid', 'partially_refunded', 'refunded') then
    update public.payments
       set status = 'paid', is_duplicate = true, provider_transaction_id = p_txn, raw = p_raw
     where id = pay.id;
    perform public.log_order_event(o.id, o.status, 'Duplicate payment received',
      format('A second successful %s payment (%s) was received and must be refunded.', p_provider, p_reference));
    return jsonb_build_object('order_id', o.id, 'already_paid', true, 'duplicate', true, 'status', o.status);
  end if;

  if o.status = 'canceled' and o.stock_released then
    -- late payment for an expired order: try to re-reserve stock
    for it in select variant_id, quantity from public.order_items where order_id = o.id order by variant_id
    loop
      perform 1 from public.product_variants where id = it.variant_id and stock_quantity >= it.quantity for update;
      if not found then v_ok := false; exit; end if;
    end loop;

    if v_ok then
      for it in select variant_id, quantity from public.order_items where order_id = o.id
      loop
        update public.product_variants set stock_quantity = stock_quantity - it.quantity where id = it.variant_id;
        insert into public.inventory_movements (variant_id, delta, reason, order_id)
        values (it.variant_id, -it.quantity, 'late_payment_re_reserved', o.id);
      end loop;
      update public.orders set stock_released = false where id = o.id;
    else
      update public.payments set status = 'paid', provider_transaction_id = p_txn, raw = p_raw where id = pay.id;
      update public.orders set payment_status = 'paid', payment_provider = p_provider, status = 'refund_pending' where id = o.id;
      insert into public.refunds (order_id, payment_id, amount, currency, method, reason)
      values (o.id, pay.id, o.total, o.currency,
              case when p_provider = 'paypal' then 'provider_api' else 'manual' end,
              'Payment arrived after the order expired and stock was no longer available.');
      perform public.log_order_event(o.id, 'refund_pending', 'Payment received after expiry',
        'Items are no longer in stock. A full refund has been queued.');
      return jsonb_build_object('order_id', o.id, 'already_paid', false, 'refund_queued', true, 'status', 'refund_pending');
    end if;
  elsif o.status <> 'pending_payment' then
    raise exception 'ORDER_NOT_PAYABLE';
  end if;

  update public.payments set status = 'paid', provider_transaction_id = p_txn, raw = p_raw where id = pay.id;
  update public.orders
     set status = 'order_placed', payment_status = 'paid', payment_provider = p_provider, payment_expires_at = null
   where id = o.id;

  update public.products pr set sales_count = pr.sales_count + s.q
    from (select product_id, sum(quantity)::int as q from public.order_items
           where order_id = o.id and product_id is not null group by product_id) s
   where pr.id = s.product_id;

  perform public.log_order_event(o.id, 'order_placed', 'Payment confirmed',
    format('Paid via %s. Your order has been placed.', p_provider));

  return jsonb_build_object('order_id', o.id, 'already_paid', false, 'status', 'order_placed');
end;
$$;

-- SERVICE ONLY: record failed / canceled attempts
create or replace function public.mark_payment_attempt(
  p_order uuid, p_provider public.payment_provider, p_reference text,
  p_status public.payment_status, p_raw jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('failed', 'canceled', 'pending') then
    raise exception 'INVALID_STATUS';
  end if;
  update public.payments
     set status = p_status, raw = coalesce(p_raw, raw)
   where order_id = p_order and provider = p_provider and provider_reference = p_reference
     and status <> 'paid';
  if p_status in ('failed', 'canceled') then
    perform public.log_order_event(p_order, null, format('Payment attempt %s', p_status),
      format('%s payment was not completed. You can try again before the order expires.', p_provider));
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Customer requests (AUTHENTICATED)
-- ---------------------------------------------------------------------------
create or replace function public.submit_order_request(
  p_order uuid,
  p_type public.request_type,
  p_reason_code text,
  p_reason text,
  p_item_used boolean,
  p_evidence text[]
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  pol jsonb := coalesce(public.get_setting('refund_policy'), '{}'::jsonb);
  v_fee numeric(12, 2) := 0;
  v_refund numeric(12, 2) := 0;
  v_pct numeric;
  v_window int;
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;

  select * into o from public.orders where id = p_order and user_id = auth.uid() for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;

  if coalesce(cardinality(p_evidence), 0) > 5 then raise exception 'TOO_MANY_FILES'; end if;
  if exists (
    select 1 from unnest(coalesce(p_evidence, '{}'::text[])) e
     where e not like auth.uid()::text || '/%' or e like '%..%'
  ) then
    raise exception 'INVALID_EVIDENCE';
  end if;

  if p_type = 'cancellation' then
    if o.payment_status <> 'paid' then raise exception 'NOT_ELIGIBLE_STATUS'; end if;
    if o.status in ('order_placed', 'processing') then
      v_pct := coalesce((pol ->> 'pre_shipping_refund_pct')::numeric, 100);
      v_refund := round(o.total * v_pct / 100, 2);
      v_fee := o.total - v_refund;
    elsif o.status in ('shipped', 'out_for_delivery') then
      if p_item_used and coalesce((pol ->> 'exclude_used_products')::boolean, true) then
        raise exception 'USED_PRODUCT_NOT_ELIGIBLE';
      end if;
      v_pct := coalesce((pol ->> 'post_shipping_fee_pct')::numeric, 30);
      v_fee := round(o.total * v_pct / 100, 2);
      v_refund := o.total - v_fee;
    else
      raise exception 'NOT_ELIGIBLE_STATUS';
    end if;
  else
    if o.status <> 'delivered' then raise exception 'NOT_ELIGIBLE_STATUS'; end if;
    v_window := coalesce((pol ->> 'exchange_window_days')::int, 7);
    if o.delivered_at is null or now() > o.delivered_at + make_interval(days => v_window) then
      raise exception 'EXCHANGE_WINDOW_EXPIRED';
    end if;
    if p_reason_code not in ('incorrect_item', 'damaged') then
      raise exception 'EXCHANGE_REASON_NOT_ELIGIBLE';
    end if;
  end if;

  begin
    insert into public.order_requests (
      order_id, user_id, type, reason_code, reason, item_used, evidence_paths,
      order_status_before, fee_amount, refund_amount, policy_snapshot)
    values (
      o.id, auth.uid(), p_type, p_reason_code, p_reason, coalesce(p_item_used, false),
      coalesce(p_evidence, '{}'::text[]), o.status, v_fee, v_refund, pol)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'REQUEST_ALREADY_OPEN';
  end;

  update public.orders
     set status = case when p_type = 'cancellation' then 'cancellation_requested'::public.order_status
                       else 'exchange_requested'::public.order_status end
   where id = o.id;

  perform public.log_order_event(o.id,
    case when p_type = 'cancellation' then 'cancellation_requested'::public.order_status
         else 'exchange_requested'::public.order_status end,
    case when p_type = 'cancellation' then 'Cancellation requested' else 'Exchange requested' end,
    p_reason, auth.uid());

  return jsonb_build_object('request_id', v_id, 'fee_amount', v_fee, 'refund_amount', v_refund);
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin actions (AUTHENTICATED + is_admin())
-- ---------------------------------------------------------------------------
create or replace function public.admin_update_order(
  p_order uuid,
  p_status public.order_status default null,
  p_note text default null,
  p_carrier text default null,
  p_tracking_number text default null,
  p_tracking_url text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  v_title text;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;

  if p_carrier is not null or p_tracking_number is not null or p_tracking_url is not null then
    update public.orders set
      carrier = coalesce(p_carrier, carrier),
      tracking_number = coalesce(p_tracking_number, tracking_number),
      tracking_url = coalesce(p_tracking_url, tracking_url)
    where id = o.id;
    select * into o from public.orders where id = p_order;
  end if;

  if p_status is null or p_status = o.status then
    if p_carrier is not null or p_tracking_number is not null or p_tracking_url is not null then
      perform public.log_order_event(o.id, o.status, 'Tracking updated', p_note, auth.uid());
    end if;
    return public.order_summary(o.id);
  end if;

  if not (
       (o.status = 'order_placed' and p_status = 'processing')
    or (o.status = 'processing' and p_status = 'shipped')
    or (o.status = 'shipped' and p_status in ('out_for_delivery', 'delivered'))
    or (o.status = 'out_for_delivery' and p_status = 'delivered')
    or (o.status = 'exchange_in_progress' and p_status = 'exchange_completed')
  ) then
    raise exception 'INVALID_TRANSITION:%->%', o.status, p_status;
  end if;

  if p_status = 'shipped' and (coalesce(o.carrier, '') = '' or coalesce(o.tracking_number, '') = '') then
    raise exception 'TRACKING_REQUIRED';
  end if;

  update public.orders set
    status = p_status,
    shipped_at = case when p_status = 'shipped' then now() else shipped_at end,
    delivered_at = case when p_status = 'delivered' then now() else delivered_at end
  where id = o.id;

  if p_status = 'exchange_completed' then
    update public.order_requests set status = 'completed'
     where order_id = o.id and type = 'exchange' and status = 'approved';
  end if;

  v_title := case p_status
    when 'processing' then 'Order is being prepared'
    when 'shipped' then 'Order shipped'
    when 'out_for_delivery' then 'Out for delivery'
    when 'delivered' then 'Order delivered'
    when 'exchange_completed' then 'Exchange completed'
    else p_status::text end;
  perform public.log_order_event(o.id, p_status, v_title, p_note, auth.uid());

  return public.order_summary(o.id);
end;
$$;

create or replace function public.admin_decide_request(
  p_request uuid,
  p_approve boolean,
  p_note text,
  p_refund_amount numeric default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  rq public.order_requests;
  o public.orders;
  pay public.payments;
  v_amount numeric(12, 2);
  v_committed numeric(12, 2);
  v_refund_id uuid;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'DECISION_NOTE_REQUIRED'; end if;

  select * into rq from public.order_requests where id = p_request for update;
  if not found then raise exception 'REQUEST_NOT_FOUND'; end if;
  if rq.status <> 'pending' then raise exception 'REQUEST_ALREADY_DECIDED'; end if;

  select * into o from public.orders where id = rq.order_id for update;

  if not p_approve then
    update public.order_requests
       set status = 'rejected', admin_note = p_note, decided_by = auth.uid(), decided_at = now()
     where id = rq.id;
    update public.orders set status = rq.order_status_before where id = o.id;
    perform public.log_order_event(o.id, rq.order_status_before,
      case when rq.type = 'cancellation' then 'Cancellation request declined' else 'Exchange request declined' end,
      p_note, auth.uid());
    return jsonb_build_object('request_id', rq.id, 'status', 'rejected');
  end if;

  if rq.type = 'exchange' then
    update public.order_requests
       set status = 'approved', admin_note = p_note, decided_by = auth.uid(), decided_at = now()
     where id = rq.id;
    update public.orders set status = 'exchange_in_progress' where id = o.id;
    perform public.log_order_event(o.id, 'exchange_in_progress', 'Exchange approved', p_note, auth.uid());
    return jsonb_build_object('request_id', rq.id, 'status', 'approved');
  end if;

  -- cancellation: create a refund record; it is NOT completed until the provider confirms
  v_amount := coalesce(p_refund_amount, rq.refund_amount);
  if v_amount is null or v_amount <= 0 then raise exception 'INVALID_REFUND_AMOUNT'; end if;

  select * into pay from public.payments
   where order_id = o.id and status = 'paid' and not is_duplicate;
  if not found then raise exception 'NO_PAID_PAYMENT'; end if;

  select coalesce(sum(r.amount), 0) into v_committed
    from public.refunds r
    left join public.payments p on p.id = r.payment_id
   where r.order_id = o.id and r.status in ('pending', 'processing', 'completed')
     and coalesce(p.is_duplicate, false) = false;
  if v_amount + v_committed > o.total then raise exception 'REFUND_EXCEEDS_TOTAL'; end if;

  insert into public.refunds (order_id, payment_id, request_id, amount, currency, method, reason, created_by)
  values (o.id, pay.id, rq.id, v_amount, o.currency,
          case when pay.provider = 'paypal' then 'provider_api' else 'manual' end,
          p_note, auth.uid())
  returning id into v_refund_id;

  update public.order_requests
     set status = 'approved', admin_note = p_note, decided_by = auth.uid(), decided_at = now(),
         refund_amount = v_amount
   where id = rq.id;
  update public.orders set status = 'refund_pending' where id = o.id;
  perform public.log_order_event(o.id, 'refund_pending', 'Cancellation approved',
    format('Refund of %s %s is pending provider confirmation.', v_amount, o.currency), auth.uid());

  return jsonb_build_object('request_id', rq.id, 'status', 'approved', 'refund_id', v_refund_id);
end;
$$;

create or replace function public.admin_create_refund(
  p_order uuid, p_amount numeric, p_reason text, p_payment uuid default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  pay public.payments;
  v_committed numeric(12, 2);
  v_id uuid;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'INVALID_REFUND_AMOUNT'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;

  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;

  if p_payment is null then
    select * into pay from public.payments where order_id = o.id and status = 'paid' and not is_duplicate;
  else
    select * into pay from public.payments where id = p_payment and order_id = o.id and status = 'paid';
  end if;
  if not found then raise exception 'NO_PAID_PAYMENT'; end if;

  if pay.is_duplicate then
    -- a duplicate charge is refunded in full
    if p_amount <> o.total then raise exception 'DUPLICATE_REFUND_MUST_BE_FULL'; end if;
    if exists (select 1 from public.refunds where payment_id = pay.id and status in ('pending', 'processing', 'completed')) then
      raise exception 'REFUND_EXCEEDS_TOTAL';
    end if;
  else
    select coalesce(sum(r.amount), 0) into v_committed
      from public.refunds r
      left join public.payments p on p.id = r.payment_id
     where r.order_id = o.id and r.status in ('pending', 'processing', 'completed')
       and coalesce(p.is_duplicate, false) = false;
    if p_amount + v_committed > o.total then raise exception 'REFUND_EXCEEDS_TOTAL'; end if;
  end if;

  insert into public.refunds (order_id, payment_id, amount, currency, method, reason, created_by)
  values (o.id, pay.id, p_amount, o.currency,
          case when pay.provider = 'paypal' then 'provider_api' else 'manual' end,
          p_reason, auth.uid())
  returning id into v_id;

  if not pay.is_duplicate then
    update public.orders set status = 'refund_pending' where id = o.id and status in
      ('order_placed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'exchange_completed', 'partially_refunded');
  end if;
  perform public.log_order_event(o.id, null, 'Refund created',
    format('Refund of %s %s created: %s', p_amount, o.currency, p_reason), auth.uid());
  return v_id;
end;
$$;

-- SERVICE ONLY: called by the admin-actions Edge Function after the provider confirmed (or an admin
-- attested a manual refund with a provider reference).
create or replace function public.record_refund_result(
  p_refund uuid, p_success boolean, p_provider_refund_id text, p_failure text, p_actor uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  rf public.refunds;
  o public.orders;
  pay public.payments;
  rq public.order_requests;
  v_done numeric(12, 2);
  v_full boolean;
begin
  select * into rf from public.refunds where id = p_refund for update;
  if not found then raise exception 'REFUND_NOT_FOUND'; end if;
  if rf.status = 'completed' then
    return jsonb_build_object('refund_id', rf.id, 'status', 'completed', 'already', true);
  end if;

  select * into o from public.orders where id = rf.order_id for update;
  select * into pay from public.payments where id = rf.payment_id;

  if not p_success then
    update public.refunds set status = 'failed', failure_reason = p_failure where id = rf.id;
    perform public.log_order_event(o.id, null, 'Refund failed', p_failure, p_actor);
    return jsonb_build_object('refund_id', rf.id, 'status', 'failed');
  end if;

  if coalesce(btrim(p_provider_refund_id), '') = '' then
    raise exception 'PROVIDER_REFERENCE_REQUIRED';
  end if;

  update public.refunds
     set status = 'completed', provider_refund_id = p_provider_refund_id,
         completed_at = now(), confirmed_by = p_actor, failure_reason = null
   where id = rf.id;

  if coalesce(pay.is_duplicate, false) then
    perform public.log_order_event(o.id, null, 'Duplicate payment refunded', p_provider_refund_id, p_actor);
    return jsonb_build_object('refund_id', rf.id, 'status', 'completed');
  end if;

  select coalesce(sum(r.amount), 0) into v_done
    from public.refunds r
    left join public.payments p on p.id = r.payment_id
   where r.order_id = o.id and r.status = 'completed' and coalesce(p.is_duplicate, false) = false;
  v_full := v_done >= o.total;

  update public.orders set
    status = case when v_full then 'refunded'::public.order_status else 'partially_refunded'::public.order_status end,
    payment_status = case when v_full then 'refunded'::public.payment_status else 'partially_refunded'::public.payment_status end
  where id = o.id;

  if rf.request_id is not null then
    update public.order_requests set status = 'completed' where id = rf.request_id returning * into rq;
    -- items that never shipped go back on the shelf once fully refunded
    if v_full and rq.order_status_before in ('order_placed', 'processing') then
      perform public.release_order_stock(o.id, 'refund_before_shipping');
    end if;
  end if;

  perform public.log_order_event(o.id,
    case when v_full then 'refunded'::public.order_status else 'partially_refunded'::public.order_status end,
    case when v_full then 'Refund completed' else 'Partial refund completed' end,
    format('%s %s refunded (provider ref %s).', rf.amount, rf.currency, p_provider_refund_id), p_actor);

  return jsonb_build_object('refund_id', rf.id, 'status', 'completed', 'order_status', case when v_full then 'refunded' else 'partially_refunded' end);
end;
$$;

-- ---------------------------------------------------------------------------
-- Reviews: only verified buyers may review; moderation required
-- ---------------------------------------------------------------------------
create or replace function public.has_purchased_product(_product uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.order_items oi
      join public.orders o on o.id = oi.order_id
     where o.user_id = auth.uid() and oi.product_id = _product
       and o.delivered_at is not null
  );
$$;

create or replace function public.trg_review_defaults()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.user_id is not null then
    new.verified_purchase := public.has_purchased_product(new.product_id);
    new.author_name := coalesce(nullif(btrim(new.author_name), ''), 'Verified buyer');
  end if;
  return new;
end;
$$;
create trigger reviews_defaults before insert on public.reviews
  for each row execute function public.trg_review_defaults();

-- ---------------------------------------------------------------------------
-- Admin reporting
-- ---------------------------------------------------------------------------
create or replace function public.admin_dashboard_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  select jsonb_build_object(
    'gross_revenue', coalesce((select sum(total) from public.orders
        where payment_status in ('paid', 'partially_refunded', 'refunded')), 0),
    'refunded_total', coalesce((select sum(r.amount) from public.refunds r
        left join public.payments p on p.id = r.payment_id
        where r.status = 'completed' and coalesce(p.is_duplicate, false) = false), 0),
    'orders_total', (select count(*) from public.orders),
    'orders_by_status', coalesce((select jsonb_object_agg(s.status::text, s.c)
        from (select status, count(*) as c from public.orders group by status) s), '{}'::jsonb),
    'customers_total', (select count(*) from public.profiles),
    'low_stock_variants', (select count(*) from public.product_variants where is_active and stock_quantity between 1 and 5),
    'out_of_stock_variants', (select count(*) from public.product_variants where is_active and stock_quantity = 0),
    'pending_requests', (select count(*) from public.order_requests where status = 'pending'),
    'pending_refunds', (select count(*) from public.refunds where status in ('pending', 'processing', 'failed')),
    'pending_reviews', (select count(*) from public.reviews where not is_approved),
    'daily_revenue', coalesce((
        select jsonb_agg(jsonb_build_object('day', d.day, 'revenue', coalesce(x.rev, 0)) order by d.day)
          from (select (current_date - g)::date as day from generate_series(0, 29) g) d
          left join (select created_at::date as day, sum(total) as rev from public.orders
                      where payment_status in ('paid', 'partially_refunded', 'refunded')
                        and created_at >= current_date - 29
                      group by 1) x on x.day = d.day), '[]'::jsonb)
  ) into res;
  return res;
end;
$$;

create or replace function public.admin_customers(p_search text default null, p_limit int default 100, p_offset int default 0)
returns table (
  id uuid, full_name text, email text, phone text, created_at timestamptz,
  order_count bigint, total_spent numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  return query
    select p.id, p.full_name, p.email, p.phone, p.created_at,
           count(o.id) filter (where o.payment_status in ('paid', 'partially_refunded', 'refunded')),
           coalesce(sum(o.total) filter (where o.payment_status in ('paid', 'partially_refunded', 'refunded')), 0)
      from public.profiles p
      left join public.orders o on o.user_id = p.id
     where p_search is null or p.email ilike '%' || p_search || '%' or p.full_name ilike '%' || p_search || '%'
     group by p.id
     order by p.created_at desc
     limit least(p_limit, 500) offset p_offset;
end;
$$;

-- ---------------------------------------------------------------------------
-- Execute privileges
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;

-- callable by signed-in users (each enforces auth.uid() / is_admin() itself)
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.has_purchased_product(uuid) to authenticated;
grant execute on function public.cancel_unpaid_order(uuid) to authenticated;
grant execute on function public.submit_order_request(uuid, public.request_type, text, text, boolean, text[]) to authenticated;
grant execute on function public.admin_update_order(uuid, public.order_status, text, text, text, text) to authenticated;
grant execute on function public.admin_decide_request(uuid, boolean, text, numeric) to authenticated;
grant execute on function public.admin_create_refund(uuid, numeric, text, uuid) to authenticated;
grant execute on function public.admin_dashboard_stats() to authenticated;
grant execute on function public.admin_customers(text, int, int) to authenticated;

-- service role only
grant execute on all functions in schema public to service_role;
