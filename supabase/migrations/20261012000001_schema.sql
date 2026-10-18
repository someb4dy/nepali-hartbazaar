-- Nepali HartBazaar: core schema
-- NOTE: written without being executed against a live database. Run `supabase db reset`
-- locally and `supabase test db` before relying on it.

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.app_role as enum ('customer', 'admin');

create type public.order_status as enum (
  'pending_payment', 'order_placed', 'processing', 'shipped', 'out_for_delivery',
  'delivered', 'cancellation_requested', 'canceled', 'refund_pending',
  'partially_refunded', 'refunded', 'exchange_requested', 'exchange_in_progress',
  'exchange_completed'
);

create type public.payment_status as enum (
  'pending', 'paid', 'failed', 'canceled', 'partially_refunded', 'refunded'
);

create type public.payment_provider as enum ('paypal', 'esewa', 'khalti');
create type public.request_type as enum ('cancellation', 'exchange');
create type public.request_status as enum ('pending', 'approved', 'rejected', 'completed');
create type public.refund_status as enum ('pending', 'processing', 'completed', 'failed');

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Profiles and roles (roles live in their own table so users can never edit them)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text,
  email text,
  phone text,
  marketing_opt_in boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_updated before update on public.profiles
  for each row execute function public.set_updated_at();

create table public.user_roles (
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.app_role not null,
  created_at timestamptz not null default now(),
  primary key (user_id, role)
);

create or replace function public.has_role(_user uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user and role = _role);
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role(auth.uid(), 'admin');
$$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, phone, full_name)
  values (new.id, new.email, new.phone, new.raw_user_meta_data ->> 'full_name')
  on conflict (id) do nothing;
  insert into public.user_roles (user_id, role) values (new.id, 'customer')
  on conflict do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Addresses
-- ---------------------------------------------------------------------------
create table public.addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  label text,
  full_name text not null,
  phone text not null,
  line1 text not null,
  line2 text,
  city text not null,
  state text,
  postal_code text not null,
  country_code char(2) not null check (country_code ~ '^[A-Z]{2}$'),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index addresses_user_idx on public.addresses (user_id);
create unique index addresses_one_default on public.addresses (user_id) where is_default;
create trigger addresses_updated before update on public.addresses
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null,
  description text,
  image_url text,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null,
  description text not null default '',
  story text,
  sku text not null unique,
  category_id uuid references public.categories (id) on delete set null,
  base_price numeric(12, 2) not null check (base_price >= 0),
  is_published boolean not null default false,
  is_featured boolean not null default false,
  is_sample boolean not null default false,
  sales_count int not null default 0,
  -- denormalised aggregates maintained by triggers (used for filter/sort)
  min_price numeric(12, 2) not null default 0,
  total_stock int not null default 0,
  avg_rating numeric(3, 2) not null default 0,
  review_count int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index products_category_idx on public.products (category_id);
create index products_published_idx on public.products (is_published, created_at desc);
create index products_name_trgm on public.products using gin (name gin_trgm_ops);
create trigger products_updated before update on public.products
  for each row execute function public.set_updated_at();

create table public.product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  sku text not null unique,
  color text,
  size text,
  material text,
  price numeric(12, 2) check (price is null or price >= 0), -- null = use product base_price
  stock_quantity int not null default 0 check (stock_quantity >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index variants_product_idx on public.product_variants (product_id);
create trigger variants_updated before update on public.product_variants
  for each row execute function public.set_updated_at();

create table public.product_images (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  variant_color text, -- null = shown for every colour
  url text not null,
  alt text,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index product_images_product_idx on public.product_images (product_id, sort_order);

create table public.inventory_movements (
  id bigint generated always as identity primary key,
  variant_id uuid references public.product_variants (id) on delete set null,
  delta int not null,
  reason text not null,
  order_id uuid,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index inventory_movements_variant_idx on public.inventory_movements (variant_id, created_at desc);

-- keep products.min_price / total_stock in sync
create or replace function public.refresh_product_aggregates(_product uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.products p set
    min_price = coalesce((
      select min(coalesce(v.price, p.base_price)) from public.product_variants v
      where v.product_id = p.id and v.is_active), p.base_price),
    total_stock = coalesce((
      select sum(v.stock_quantity) from public.product_variants v
      where v.product_id = p.id and v.is_active), 0)
  where p.id = _product;
end;
$$;

create or replace function public.trg_variant_aggregates()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    perform public.refresh_product_aggregates(old.product_id);
    return old;
  end if;
  perform public.refresh_product_aggregates(new.product_id);
  return new;
end;
$$;
create trigger variants_aggregates after insert or update or delete on public.product_variants
  for each row execute function public.trg_variant_aggregates();

create or replace function public.trg_product_price_aggregates()
returns trigger language plpgsql as $$
begin
  perform public.refresh_product_aggregates(new.id);
  return null;
end;
$$;
create trigger products_price_aggregates after insert or update of base_price on public.products
  for each row execute function public.trg_product_price_aggregates();

-- ---------------------------------------------------------------------------
-- Wishlist, carts
-- ---------------------------------------------------------------------------
create table public.wishlist_items (
  user_id uuid not null references auth.users (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, product_id)
);

create table public.carts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  updated_at timestamptz not null default now()
);

create table public.cart_items (
  id uuid primary key default gen_random_uuid(),
  cart_id uuid not null references public.carts (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id) on delete cascade,
  quantity int not null check (quantity between 1 and 20),
  created_at timestamptz not null default now(),
  unique (cart_id, variant_id)
);

-- ---------------------------------------------------------------------------
-- Shipping, tax, settings, banners
-- ---------------------------------------------------------------------------
create table public.shipping_rates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  country_codes text[] not null default '{}', -- empty array = fallback "rest of world"
  base_price numeric(12, 2) not null check (base_price >= 0),
  per_additional_item numeric(12, 2) not null default 0 check (per_additional_item >= 0),
  free_over numeric(12, 2) check (free_over is null or free_over >= 0),
  est_days_min int,
  est_days_max int,
  is_active boolean not null default true,
  is_sample boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.tax_rates (
  country_code char(2) primary key check (country_code ~ '^[A-Z]{2}$'),
  label text not null,
  rate numeric(6, 4) not null check (rate >= 0 and rate <= 1),
  is_active boolean not null default true
);

create table public.store_settings (
  key text primary key,
  value jsonb not null,
  is_public boolean not null default false,
  updated_at timestamptz not null default now()
);
create trigger store_settings_updated before update on public.store_settings
  for each row execute function public.set_updated_at();

create table public.banners (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  subtitle text,
  image_url text,
  link_url text,
  cta_label text,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------
create sequence public.order_number_seq start 1001;

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique
    default ('NHB-' || to_char(now(), 'YYMM') || '-' || lpad(nextval('public.order_number_seq')::text, 5, '0')),
  user_id uuid not null references auth.users (id) on delete restrict,
  email text not null,
  phone text,
  status public.order_status not null default 'pending_payment',
  payment_status public.payment_status not null default 'pending',
  payment_provider public.payment_provider,
  currency char(3) not null default 'USD',
  subtotal numeric(12, 2) not null check (subtotal >= 0),
  shipping_cost numeric(12, 2) not null check (shipping_cost >= 0),
  tax_amount numeric(12, 2) not null check (tax_amount >= 0),
  total numeric(12, 2) not null check (total >= 0),
  shipping_address jsonb not null,
  idempotency_key text not null,
  -- amount actually charged when the provider cannot take USD (e.g. NPR)
  payable_currency char(3),
  payable_amount numeric(12, 2),
  fx_rate numeric(14, 6),
  tracking_number text,
  carrier text,
  tracking_url text,
  shipped_at timestamptz,
  delivered_at timestamptz,
  payment_expires_at timestamptz,
  stock_released boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint orders_total_matches check (total = subtotal + shipping_cost + tax_amount),
  unique (user_id, idempotency_key)
);
create index orders_user_idx on public.orders (user_id, created_at desc);
create index orders_status_idx on public.orders (status, created_at desc);
create trigger orders_updated before update on public.orders
  for each row execute function public.set_updated_at();

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  variant_id uuid references public.product_variants (id) on delete set null,
  product_id uuid references public.products (id) on delete set null,
  -- immutable snapshot
  product_name text not null,
  variant_label text,
  sku text not null,
  image_url text,
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  quantity int not null check (quantity > 0),
  line_total numeric(12, 2) not null check (line_total >= 0),
  created_at timestamptz not null default now(),
  constraint order_items_line_total check (line_total = unit_price * quantity)
);
create index order_items_order_idx on public.order_items (order_id);

-- snapshot columns can never change after insert
create or replace function public.order_items_immutable()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if new.order_id is distinct from old.order_id
       or new.product_name is distinct from old.product_name
       or new.variant_label is distinct from old.variant_label
       or new.sku is distinct from old.sku
       or new.unit_price is distinct from old.unit_price
       or new.quantity is distinct from old.quantity
       or new.line_total is distinct from old.line_total then
      raise exception 'order_items snapshot is immutable';
    end if;
  end if;
  return new;
end;
$$;
create trigger order_items_immutable_trg before update on public.order_items
  for each row execute function public.order_items_immutable();

create table public.order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  status public.order_status,
  title text not null,
  note text,
  actor uuid,
  created_at timestamptz not null default now()
);
create index order_events_order_idx on public.order_events (order_id, created_at);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  provider public.payment_provider not null,
  provider_reference text not null,   -- PayPal order id / Khalti pidx / eSewa transaction_uuid
  provider_transaction_id text,       -- PayPal capture id / eSewa transaction_code / Khalti transaction_id
  status public.payment_status not null default 'pending',
  amount numeric(12, 2) not null check (amount >= 0),
  currency char(3) not null,
  raw jsonb,                          -- never exposed to customers (column grants in RLS migration)
  is_duplicate boolean not null default false, -- a second successful charge for an already-paid order (needs refund)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_reference)
);
create index payments_order_idx on public.payments (order_id);
-- an order can only ever have ONE primary successful payment
create unique index payments_one_paid_per_order on public.payments (order_id)
  where status = 'paid' and not is_duplicate;
create trigger payments_updated before update on public.payments
  for each row execute function public.set_updated_at();

create table public.webhook_events (
  provider public.payment_provider not null,
  event_id text not null,
  event_type text,
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);

create table public.order_requests (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  type public.request_type not null,
  reason_code text not null default 'other' check (reason_code in ('changed_mind', 'incorrect_item', 'damaged', 'other')),
  reason text not null check (char_length(reason) between 10 and 2000),
  item_used boolean not null default false,
  evidence_paths text[] not null default '{}',
  status public.request_status not null default 'pending',
  order_status_before public.order_status not null,
  fee_amount numeric(12, 2) not null default 0,
  refund_amount numeric(12, 2) not null default 0,
  policy_snapshot jsonb,
  admin_note text,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index order_requests_order_idx on public.order_requests (order_id);
create index order_requests_status_idx on public.order_requests (status, created_at);
create unique index order_requests_one_open on public.order_requests (order_id) where status in ('pending', 'approved');
create trigger order_requests_updated before update on public.order_requests
  for each row execute function public.set_updated_at();

create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  payment_id uuid references public.payments (id) on delete restrict,
  request_id uuid references public.order_requests (id) on delete set null,
  amount numeric(12, 2) not null check (amount > 0),
  currency char(3) not null default 'USD',
  status public.refund_status not null default 'pending',
  method text not null default 'manual' check (method in ('provider_api', 'manual')),
  provider_refund_id text,
  reason text,
  failure_reason text,
  created_by uuid,
  confirmed_by uuid,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);
create index refunds_order_idx on public.refunds (order_id);
create trigger refunds_updated before update on public.refunds
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Reviews, notifications, newsletter, contact
-- ---------------------------------------------------------------------------
create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null, -- null only for labelled sample reviews
  author_name text not null,
  rating int not null check (rating between 1 and 5),
  title text check (title is null or char_length(title) <= 120),
  body text not null check (char_length(body) between 10 and 2000),
  is_approved boolean not null default false,
  verified_purchase boolean not null default false,
  is_sample boolean not null default false,
  created_at timestamptz not null default now()
);
create index reviews_product_idx on public.reviews (product_id, created_at desc);
create unique index reviews_one_per_user on public.reviews (product_id, user_id) where user_id is not null;

create or replace function public.refresh_review_aggregates(_product uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.products p set
    avg_rating = coalesce((select round(avg(rating)::numeric, 2) from public.reviews r where r.product_id = p.id and r.is_approved), 0),
    review_count = (select count(*) from public.reviews r where r.product_id = p.id and r.is_approved)
  where p.id = _product;
end;
$$;

create or replace function public.trg_review_aggregates()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    perform public.refresh_review_aggregates(old.product_id);
    return old;
  end if;
  perform public.refresh_review_aggregates(new.product_id);
  return new;
end;
$$;
create trigger reviews_aggregates after insert or update or delete on public.reviews
  for each row execute function public.trg_review_aggregates();

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  order_id uuid references public.orders (id) on delete set null,
  channel text not null default 'email',
  template text not null,
  recipient text not null,
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'skipped')),
  error text,
  created_at timestamptz not null default now()
);
create index notifications_order_idx on public.notifications (order_id);

create table public.newsletter_subscribers (
  email text primary key check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 254),
  created_at timestamptz not null default now()
);

create table public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 254),
  subject text check (subject is null or char_length(subject) <= 200),
  message text not null check (char_length(message) between 10 and 4000),
  is_resolved boolean not null default false,
  created_at timestamptz not null default now()
);
