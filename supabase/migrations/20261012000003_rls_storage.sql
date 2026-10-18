-- Nepali HartBazaar: Row Level Security, table privileges, storage buckets and policies.
--
-- Model:
--   * Browser clients use the anon / authenticated roles and can only do what is granted here.
--   * Orders, payments, refunds and requests are NEVER written directly by clients: they change only through
--     the SECURITY DEFINER functions in the previous migration (service role or self-authorising RPCs).
--   * Admin = a row in public.user_roles. is_admin() is evaluated in the database on every request.

-- ---------------------------------------------------------------------------
-- Trigger functions that call revoked helpers must run as their owner
-- ---------------------------------------------------------------------------
alter function public.trg_variant_aggregates() security definer set search_path = public;
alter function public.trg_product_price_aggregates() security definer set search_path = public;
alter function public.trg_review_aggregates() security definer set search_path = public;

-- ---------------------------------------------------------------------------
-- Only one default address per user: promote the new one, demote the rest
-- ---------------------------------------------------------------------------
create or replace function public.trg_address_default()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.is_default then
    update public.addresses set is_default = false
     where user_id = new.user_id and id <> new.id and is_default;
  end if;
  return new;
end;
$$;
create trigger addresses_default before insert or update of is_default on public.addresses
  for each row execute function public.trg_address_default();

-- ---------------------------------------------------------------------------
-- Baseline privileges: nothing by default, then explicit grants
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

-- public catalog reads (RLS narrows to published / active rows)
grant select on public.categories, public.products, public.product_variants, public.product_images,
  public.banners, public.shipping_rates, public.tax_rates, public.reviews to anon, authenticated;
grant select (key, value, is_public) on public.store_settings to anon, authenticated;

-- signed-in customers
grant select on public.profiles, public.user_roles, public.orders, public.order_items, public.order_events,
  public.order_requests, public.inventory_movements, public.notifications,
  public.newsletter_subscribers, public.contact_messages to authenticated;
grant select (id, order_id, provider, provider_reference, provider_transaction_id, status, amount, currency,
              is_duplicate, created_at, updated_at) on public.payments to authenticated;
grant select (id, order_id, payment_id, request_id, amount, currency, status, method, reason, failure_reason,
              created_at, completed_at) on public.refunds to authenticated;

grant update (full_name, phone, marketing_opt_in) on public.profiles to authenticated;
grant select, insert, update, delete on public.addresses, public.wishlist_items, public.carts, public.cart_items
  to authenticated;
grant insert (product_id, user_id, author_name, rating, title, body) on public.reviews to authenticated;
grant delete on public.reviews to authenticated;
grant update (is_approved) on public.reviews to authenticated;           -- admin only via policy

-- admin writes (policies below restrict to is_admin())
grant insert, update, delete on public.categories, public.products, public.product_variants,
  public.product_images, public.banners, public.shipping_rates, public.tax_rates, public.store_settings
  to authenticated;
grant update (is_resolved) on public.contact_messages to authenticated;
grant delete on public.contact_messages, public.newsletter_subscribers to authenticated;
grant select on public.store_settings to authenticated; -- full column select; policy limits non-admins to public rows

-- public forms (insert only; table CHECK constraints validate content)
grant insert on public.newsletter_subscribers, public.contact_messages to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Policies
-- ---------------------------------------------------------------------------
-- profiles / roles
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
create policy user_roles_select on public.user_roles for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
-- no insert/update/delete policy on user_roles: roles are granted only with the service role / SQL

-- addresses, wishlist, cart
create policy addresses_own on public.addresses for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy wishlist_own on public.wishlist_items for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy carts_own on public.carts for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy cart_items_own on public.cart_items for all to authenticated
  using (exists (select 1 from public.carts c where c.id = cart_id and c.user_id = auth.uid()))
  with check (exists (select 1 from public.carts c where c.id = cart_id and c.user_id = auth.uid()));

-- catalog
create policy categories_read on public.categories for select to anon, authenticated
  using (is_active or public.is_admin());
create policy categories_admin on public.categories for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy products_read on public.products for select to anon, authenticated
  using (is_published or public.is_admin());
create policy products_admin on public.products for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy variants_read on public.product_variants for select to anon, authenticated
  using (public.is_admin() or (is_active and exists (
    select 1 from public.products p where p.id = product_id and p.is_published)));
create policy variants_admin on public.product_variants for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy images_read on public.product_images for select to anon, authenticated
  using (public.is_admin() or exists (
    select 1 from public.products p where p.id = product_id and p.is_published));
create policy images_admin on public.product_images for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy banners_read on public.banners for select to anon, authenticated
  using (is_active or public.is_admin());
create policy banners_admin on public.banners for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy shipping_read on public.shipping_rates for select to anon, authenticated
  using (is_active or public.is_admin());
create policy shipping_admin on public.shipping_rates for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy tax_read on public.tax_rates for select to anon, authenticated
  using (is_active or public.is_admin());
create policy tax_admin on public.tax_rates for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy settings_read on public.store_settings for select to anon, authenticated
  using (is_public or public.is_admin());
create policy settings_admin on public.store_settings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy inventory_admin_read on public.inventory_movements for select to authenticated
  using (public.is_admin());

-- orders & everything hanging off them: read-only for owners and admins
create policy orders_read on public.orders for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy order_items_read on public.order_items for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and (o.user_id = auth.uid() or public.is_admin())));
create policy order_events_read on public.order_events for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and (o.user_id = auth.uid() or public.is_admin())));
create policy payments_read on public.payments for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and (o.user_id = auth.uid() or public.is_admin())));
create policy refunds_read on public.refunds for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and (o.user_id = auth.uid() or public.is_admin())));
create policy requests_read on public.order_requests for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy notifications_admin_read on public.notifications for select to authenticated
  using (public.is_admin());
-- webhook_events: RLS on, no policies => service role only

-- reviews
create policy reviews_read on public.reviews for select to anon, authenticated
  using (is_approved or user_id = auth.uid() or public.is_admin());
create policy reviews_insert on public.reviews for insert to authenticated
  with check (user_id = auth.uid() and public.has_purchased_product(product_id));
create policy reviews_delete on public.reviews for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy reviews_moderate on public.reviews for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- public forms
create policy newsletter_insert on public.newsletter_subscribers for insert to anon, authenticated
  with check (true);
create policy newsletter_admin on public.newsletter_subscribers for select to authenticated
  using (public.is_admin());
create policy newsletter_admin_delete on public.newsletter_subscribers for delete to authenticated
  using (public.is_admin());
create policy contact_insert on public.contact_messages for insert to anon, authenticated
  with check (is_resolved = false);
create policy contact_admin_read on public.contact_messages for select to authenticated
  using (public.is_admin());
create policy contact_admin_update on public.contact_messages for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy contact_admin_delete on public.contact_messages for delete to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------------
-- Storage buckets
--   product-images : public read, admin write, images only, 5 MB
--   order-evidence : private, customers write into their own <uid>/ folder, admins read
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('product-images', 'product-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/avif']),
  ('order-evidence', 'order-evidence', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy product_images_public_read on storage.objects for select to anon, authenticated
  using (bucket_id = 'product-images');
create policy product_images_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'product-images' and public.is_admin());
create policy product_images_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'product-images' and public.is_admin())
  with check (bucket_id = 'product-images' and public.is_admin());
create policy product_images_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'product-images' and public.is_admin());

create policy evidence_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'order-evidence' and (storage.foldername(name))[1] = auth.uid()::text);
create policy evidence_read_own on storage.objects for select to authenticated
  using (bucket_id = 'order-evidence' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
create policy evidence_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'order-evidence' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------------
-- Default store settings (configuration, not sample data)
-- ---------------------------------------------------------------------------
insert into public.store_settings (key, value, is_public) values
  ('refund_policy', jsonb_build_object(
      'pre_shipping_refund_pct', 100,
      'post_shipping_fee_pct', 30,
      'exchange_window_days', 7,
      'exclude_used_products', true,
      'notes', 'Store defaults. They never override mandatory consumer rights in your country.'), true),
  ('store_info', jsonb_build_object(
      'name', 'Nepali HartBazaar',
      'tagline', 'Crafted in Nepal. Cherished Worldwide.',
      'support_email', 'support@example.com',
      'currency', 'USD'), true),
  ('fx', jsonb_build_object('usd_to_npr', 133.0, 'note', 'Update before enabling eSewa/Khalti. Shown to customers before payment.'), true),
  ('payment_methods', jsonb_build_object('paypal', true, 'esewa', true, 'khalti', true), false)
on conflict (key) do nothing;
