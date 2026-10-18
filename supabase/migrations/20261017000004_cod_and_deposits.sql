-- Nepali HartBazaar: cash on delivery (COD) and deposit orders.
--
-- Rules (set in store_settings 'cod', editable in SQL until an admin screen exists):
--   * COD is offered to every country, only for orders under max_total_usd AND under max_total_npr (NPR equivalent).
--   * Above those limits the customer pays shipping + deposit_pct% of the total online upfront; the rest is due on delivery.
--   * online_due = what the customer pays online; cod_balance = what the courier collects. Always online_due + cod_balance = total.
--   * amount_paid = what has actually been received online or collected in cash. Refunds are capped by amount_paid.

-- ---------------------------------------------------------------------------
-- Enum values (plain ADD VALUE; nothing in this file uses them at migration time)
-- ---------------------------------------------------------------------------
alter type public.payment_provider add value if not exists 'cod';
alter type public.payment_status add value if not exists 'partially_paid' after 'pending';

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------
alter table public.orders add column if not exists online_due numeric(12, 2);
alter table public.orders add column if not exists cod_balance numeric(12, 2) not null default 0 check (cod_balance >= 0);
alter table public.orders add column if not exists amount_paid numeric(12, 2) not null default 0 check (amount_paid >= 0);
alter table public.orders add column if not exists cod_collected_at timestamptz;

update public.orders set online_due = total where online_due is null;
update public.orders set amount_paid = total where payment_status in ('paid', 'partially_refunded', 'refunded');

-- New orders default to "everything online" until set_order_payment_plan decides otherwise.
create or replace function public.trg_order_plan_default()
returns trigger language plpgsql as $$
begin
  if new.online_due is null then new.online_due := new.total; end if;
  return new;
end;
$$;
create trigger orders_plan_default before insert on public.orders
  for each row execute function public.trg_order_plan_default();

alter table public.orders alter column online_due set not null;
alter table public.orders add constraint orders_payment_plan check (
  online_due >= 0 and online_due <= total and online_due + cod_balance = total);

-- Settings (public, so checkout can show the limits)
insert into public.store_settings (key, value, is_public) values
  ('cod', jsonb_build_object(
      'enabled', true,
      'max_total_usd', 50,
      'max_total_npr', 6000,
      'deposit_pct', 10,
      'notes', 'Cash on delivery for orders under the limits. Above them: shipping plus the deposit percentage is paid online upfront, the rest on delivery.'), true)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- SERVICE ONLY: decide how an unpaid order is paid. Returns ok=false (and releases stock) when COD is not allowed.
-- ---------------------------------------------------------------------------
create or replace function public.set_order_payment_plan(p_order uuid, p_provider text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  cfg jsonb := coalesce(public.get_setting('cod'), '{}'::jsonb);
  fx numeric := coalesce((public.get_setting('fx') ->> 'usd_to_npr')::numeric, 0);
  v_max_usd numeric := coalesce((cfg ->> 'max_total_usd')::numeric, 50);
  v_max_npr numeric := coalesce((cfg ->> 'max_total_npr')::numeric, 6000);
  v_pct numeric := coalesce((cfg ->> 'deposit_pct')::numeric, 10);
  v_eligible boolean;
  v_online numeric(12, 2);
  v_mode text;
begin
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if o.status <> 'pending_payment' then raise exception 'ORDER_NOT_PAYABLE'; end if;
  if p_provider not in ('paypal', 'esewa', 'khalti', 'cod') then raise exception 'INVALID_REQUEST'; end if;

  v_eligible := o.total < v_max_usd and (fx <= 0 or o.total * fx < v_max_npr);

  if p_provider = 'cod' then
    if not coalesce((cfg ->> 'enabled')::boolean, true) or not v_eligible then
      update public.orders set status = 'canceled', payment_status = 'canceled' where id = o.id;
      perform public.release_order_stock(o.id, 'cod_not_available');
      perform public.log_order_event(o.id, 'canceled', 'Order not placed',
        'Cash on delivery was not available for this order.');
      return jsonb_build_object('ok', false, 'code', 'COD_NOT_AVAILABLE');
    end if;

    update public.orders
       set online_due = 0, cod_balance = o.total, payment_provider = 'cod',
           status = 'order_placed', payment_status = 'pending', payment_expires_at = null
     where id = o.id;

    update public.products pr set sales_count = pr.sales_count + s.q
      from (select product_id, sum(quantity)::int as q from public.order_items
             where order_id = o.id and product_id is not null group by product_id) s
     where pr.id = s.product_id;

    perform public.log_order_event(o.id, 'order_placed', 'Order placed (cash on delivery)',
      'Pay the courier in cash when your order arrives.');
    return jsonb_build_object('ok', true, 'mode', 'cod', 'online_due', 0, 'cod_balance', o.total);
  end if;

  -- the deposit rule only exists alongside COD: with COD switched off every order is paid in full online
  if v_eligible or not coalesce((cfg ->> 'enabled')::boolean, true) then
    v_mode := 'prepaid';
    v_online := o.total;
  else
    v_mode := 'deposit';
    v_online := least(o.total, round(o.shipping_cost + o.total * v_pct / 100, 2));
  end if;

  update public.orders set online_due = v_online, cod_balance = o.total - v_online where id = o.id;
  return jsonb_build_object('ok', true, 'mode', v_mode, 'online_due', v_online, 'cod_balance', o.total - v_online);
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin: the courier collected the cash balance
-- ---------------------------------------------------------------------------
create or replace function public.admin_mark_cod_collected(p_order uuid, p_note text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if o.cod_balance <= 0 or o.cod_collected_at is not null then raise exception 'NO_COD_BALANCE'; end if;
  if o.status not in ('shipped', 'out_for_delivery', 'delivered') then raise exception 'NOT_ELIGIBLE_STATUS'; end if;

  update public.orders
     set amount_paid = amount_paid + cod_balance, cod_collected_at = now(), payment_status = 'paid'
   where id = o.id;
  perform public.log_order_event(o.id, null, 'Cash collected',
    format('%s %s collected on delivery.%s', o.cod_balance, o.currency, coalesce(' ' || p_note, '')), auth.uid());
  return public.order_summary(o.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin: cancel a cash-on-delivery order before anything was paid or shipped
-- ---------------------------------------------------------------------------
create or replace function public.admin_cancel_cod_order(p_order uuid, p_note text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'REASON_REQUIRED'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if o.payment_provider is distinct from 'cod' or o.amount_paid > 0
     or o.status not in ('order_placed', 'processing') then
    raise exception 'NOT_ELIGIBLE_STATUS';
  end if;

  update public.orders set status = 'canceled', payment_status = 'canceled' where id = o.id;
  perform public.release_order_stock(o.id, 'cod_order_canceled');
  perform public.log_order_event(o.id, 'canceled', 'Cash on delivery order canceled', p_note, auth.uid());
  return public.order_summary(o.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Functions that used the order total for money maths are rebuilt below.
-- Changes vs. the original: refunds are capped by amount_paid (not total); deposit orders are
-- 'partially_paid'; duplicate charges refund the online amount; revenue counts money received.
-- ---------------------------------------------------------------------------
create or replace function public.order_summary(_order uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'status', o.status,
    'payment_status', o.payment_status, 'subtotal', o.subtotal,
    'shipping_cost', o.shipping_cost, 'tax_amount', o.tax_amount, 'total', o.total,
    'currency', o.currency, 'payment_expires_at', o.payment_expires_at,
    'online_due', o.online_due, 'amount_paid', o.amount_paid, 'cod_balance', o.cod_balance, 'payment_provider', o.payment_provider, 'cod_collected_at', o.cod_collected_at)
  from public.orders o where o.id = _order;
$$;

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
  if o.payment_status in ('paid', 'partially_paid', 'partially_refunded', 'refunded') then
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
      values (o.id, pay.id, o.online_due, o.currency,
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
     set status = 'order_placed',
         payment_status = case when o.cod_balance > 0 then 'partially_paid'::public.payment_status else 'paid'::public.payment_status end,
         payment_provider = p_provider, payment_expires_at = null,
         amount_paid = o.online_due
   where id = o.id;

  update public.products pr set sales_count = pr.sales_count + s.q
    from (select product_id, sum(quantity)::int as q from public.order_items
           where order_id = o.id and product_id is not null group by product_id) s
   where pr.id = s.product_id;

  perform public.log_order_event(o.id, 'order_placed', 'Payment confirmed',
    case when o.cod_balance > 0
      then format('Deposit of %s %s paid via %s. Balance of %s %s is due on delivery.', o.online_due, o.currency, p_provider, o.cod_balance, o.currency)
      else format('Paid via %s. Your order has been placed.', p_provider) end);

  return jsonb_build_object('order_id', o.id, 'already_paid', false, 'status', 'order_placed');
end;
$$;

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
    if o.payment_status not in ('paid', 'partially_paid') then raise exception 'NOT_ELIGIBLE_STATUS'; end if;
    if o.status in ('order_placed', 'processing') then
      v_pct := coalesce((pol ->> 'pre_shipping_refund_pct')::numeric, 100);
      v_refund := round(o.amount_paid * v_pct / 100, 2);
      v_fee := o.amount_paid - v_refund;
    elsif o.status in ('shipped', 'out_for_delivery') then
      if p_item_used and coalesce((pol ->> 'exclude_used_products')::boolean, true) then
        raise exception 'USED_PRODUCT_NOT_ELIGIBLE';
      end if;
      v_pct := coalesce((pol ->> 'post_shipping_fee_pct')::numeric, 30);
      v_fee := round(o.amount_paid * v_pct / 100, 2);
      v_refund := o.amount_paid - v_fee;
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
  if v_amount + v_committed > o.amount_paid then raise exception 'REFUND_EXCEEDS_TOTAL'; end if;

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
    if p_amount <> o.online_due then raise exception 'DUPLICATE_REFUND_MUST_BE_FULL'; end if;
    if exists (select 1 from public.refunds where payment_id = pay.id and status in ('pending', 'processing', 'completed')) then
      raise exception 'REFUND_EXCEEDS_TOTAL';
    end if;
  else
    select coalesce(sum(r.amount), 0) into v_committed
      from public.refunds r
      left join public.payments p on p.id = r.payment_id
     where r.order_id = o.id and r.status in ('pending', 'processing', 'completed')
       and coalesce(p.is_duplicate, false) = false;
    if p_amount + v_committed > o.amount_paid then raise exception 'REFUND_EXCEEDS_TOTAL'; end if;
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
  v_full := v_done >= o.amount_paid;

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

create or replace function public.admin_dashboard_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  select jsonb_build_object(
    'gross_revenue', coalesce((select sum(total) from public.orders
        where payment_status in ('paid', 'partially_paid', 'partially_refunded', 'refunded')), 0),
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
                      where payment_status in ('paid', 'partially_paid', 'partially_refunded', 'refunded')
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
           count(o.id) filter (where o.payment_status in ('paid', 'partially_paid', 'partially_refunded', 'refunded')),
           coalesce(sum(o.amount_paid) filter (where o.payment_status in ('paid', 'partially_paid', 'partially_refunded', 'refunded')), 0)
      from public.profiles p
      left join public.orders o on o.user_id = p.id
     where p_search is null or p.email ilike '%' || p_search || '%' or p.full_name ilike '%' || p_search || '%'
     group by p.id
     order by p.created_at desc
     limit least(p_limit, 500) offset p_offset;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke execute on function public.set_order_payment_plan(uuid, text) from public, anon, authenticated;
revoke execute on function public.trg_order_plan_default() from public, anon, authenticated;
grant execute on function public.set_order_payment_plan(uuid, text) to service_role;
grant execute on function public.admin_mark_cod_collected(uuid, text) to authenticated;
grant execute on function public.admin_cancel_cod_order(uuid, text) to authenticated;
