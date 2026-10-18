# Nepali HartBazaar

Premium e-commerce site for authentic Nepali handmade crafts. *Crafted in Nepal. Cherished Worldwide.*

React + TypeScript + Vite + Tailwind on the front; Supabase (Postgres, Auth, Storage, Edge Functions) behind it.

## What is verified, and what is not

| Area | Evidence |
|---|---|
| Database: schema, functions, RLS, storage policies | Applied to a real Postgres 16; `npm run db:validate` runs a SQL suite covering server-side pricing, idempotent orders, overselling, RLS isolation, payment/refund state machines |
| Frontend | Typechecks clean, builds, 113 unit tests pass, every route renders in headless Chromium at desktop and mobile widths |
| Payment/Edge Function logic | Unit-tested against fakes (signature checks, amount mismatch, duplicate events, refund rules) |
| **Frontend <-> Supabase end to end** | **Not tested.** No Supabase stack (Docker) was available. Run the checklist below on a real project. |
| **PayPal, eSewa, Khalti** | **Not tested against any provider sandbox.** Treat as "prepared", not "integrated", until you have completed a sandbox payment and refund for each. |
| Email (Resend), SMS OTP | Not tested. Need your credentials. |

Sample products, images, reviews and shipping rates are flagged `is_sample` and labelled in the UI. Remove them before launch:
`delete from products where is_sample; delete from shipping_rates where is_sample;` (reviews cascade).

## Quick start

```bash
npm install
cp .env.example .env.local        # fill VITE_* values
npm run dev                       # http://localhost:5173
```

Without `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` the site shows a "Backend not configured" banner.

### Database
1. Create a Supabase project (or `supabase start` locally).
2. Apply `supabase/migrations/*` in order (`supabase db push`, or `supabase db reset` locally which also runs `seed.sql`).
3. Optional sample catalogue: `DATABASE_URL=... npm run seed`.
4. Create your admin: sign up normally, then in the SQL editor
   `insert into public.user_roles (user_id, role) select id, 'admin' from auth.users where email = 'you@example.com';`
   There is deliberately no UI or API to grant roles. Admin access is checked by the database on every request.

### Real product photos (bulk upload)
The catalogue ships with generated "SAMPLE IMAGE" placeholders. To replace them for all products at once, put your photos in
`photos/<product-slug>/<colour>-<n>.jpg` (use `all-1.jpg` for every colour), then run `npm run photos -- --dry-run`, and
`npm run photos -- --replace-sample`. It signs in as your admin account with the public key only, so normal security rules apply.
See `photos/README.txt`. Not yet tested against a live Supabase project; the name parsing and validation are unit-tested.

### Auth and OTP
Supabase Dashboard -> Authentication:
- **Email**: enable the provider and "Confirm email"; configure an SMTP server for production. Set Site URL and add `SITE_URL/reset-password` to redirect URLs.
- **Phone/SMS**: enable Phone, choose Twilio (or another supported provider), add its credentials. OTP is never simulated by this app.

### Edge Functions
```bash
supabase functions deploy checkout admin-actions paypal-webhook expire-orders
supabase secrets set --env-file .env.functions     # the "Edge Function secrets" block in .env.example
```
`supabase/config.toml` marks `paypal-webhook` and `expire-orders` as JWT-free (they authenticate by PayPal signature and `CRON_SECRET`).
Schedule `expire-orders` every 5 minutes (Supabase cron / pg_cron + pg_net) with header `x-cron-secret: $CRON_SECRET`; it releases stock held by unpaid orders after 30 minutes.

### Payments
| Provider | Required secrets | Notes |
|---|---|---|
| PayPal | `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, `VITE_PAYPAL_CLIENT_ID` | Create a webhook pointing at the `paypal-webhook` URL for `PAYMENT.CAPTURE.*` events. Refunds go through PayPal's API. |
| eSewa | `ESEWA_MERCHANT_CODE`, `ESEWA_SECRET_KEY` | Charges NPR. Rate comes from Admin -> Settings -> currency; the converted amount is shown before payment. |
| Khalti | `KHALTI_SECRET_KEY` | Charges NPR (paisa). Same conversion display. |

A method is hidden at checkout until its secrets are present. A redirect back from a provider is only a hint: the server re-verifies with the provider before an order is marked paid. eSewa and Khalti refunds are recorded as manual and only become *completed* once an admin enters the provider's refund reference.
Use sandbox credentials first (`*_ENV=sandbox`), then switch to `production`.

## Testing
```bash
npm run typecheck
npm test                                  # 156 frontend tests + 55 Edge Function tests (run with `npx vitest run`)
su postgres -c "npm run db:validate"      # needs local Postgres 16 with a `postgres` superuser; applies migrations, SQL tests, seed
```

### End-to-end checklist (do this on a real Supabase project before launch)
1. Register by email, verify the OTP, sign in, sign out, reset the password.
2. Browse, filter by colour (image, price and stock follow the colour), add to cart, reload (cart persists).
3. Checkout with a PayPal sandbox buyer; confirm order `Order placed`, email received.
4. Replay the webhook from PayPal's dashboard; confirm no duplicate payment or stock change.
5. Admin: mark processing -> add tracking -> shipped -> delivered; customer sees the timeline.
6. Customer requests cancellation after shipping; admin approves; refund stays `pending` until the PayPal refund succeeds; order shows `Refunded` only after.
7. Repeat 3 and 6 for eSewa and Khalti sandboxes.
8. As a normal user, confirm `/admin` redirects and that direct API calls to admin RPCs return `FORBIDDEN`.

## Security model
- Browser holds only the anon key. The service-role key exists only inside Edge Functions.
- Clients cannot write orders, payments, refunds, requests or roles. Prices, shipping, tax and totals are recomputed in `create_order`; stock rows are locked; (user, idempotency key) is unique.
- Order items are an immutable snapshot (DB trigger).
- `payments.raw` and staff-only columns are not selectable by clients.
- Image uploads: type and 5 MB limits enforced in the bucket and policies; customer evidence is private and scoped to `<user id>/`.
- Public forms (newsletter, contact) accept inserts from anyone. Add rate limiting/CAPTCHA at your edge before launch.

## Cash on delivery (COD) and deposits
- COD is offered for every country, only for orders **under $50 and under NPR 6,000** (both checked; the stricter one applies).
- Above those limits, the customer pays **shipping + 10% of the total** online now (PayPal, eSewa or Khalti), and the rest in cash on delivery.
- Rules live in `store_settings` key `cod`. Change them in SQL, for example:
  `update store_settings set value = jsonb_set(value, '{max_total_usd}', '60') where key = 'cod';`
  Set `enabled` to `false` to switch COD off (then every order is paid in full online).
- Admin: open an order to record **Mark cash collected** after the courier hands over the money, or **Cancel this COD order** (requires a reason; stock is released).
- Deploying this change: run `supabase/migrations/20261017000004_cod_and_deposits.sql` once (after the earlier three), then
  `supabase functions deploy checkout admin-actions`.
- Not yet tested against a live project. Emails for COD placement are not sent yet.

## Storefront (marketplace-style shopping)
- **Homepage banners:** rotating promotional slides with image, title, subtitle and a button. Add them in **Admin -> Settings -> Homepage banners**. Until you add one, the static hero is shown. Button links must start with `/` (inside the site) or `https://`.
- **Shop by category:** a row of round category tiles on the homepage, plus a category bar under the search box on desktop.
- **Search with suggestions:** type two or more letters in the search box to see matching products with prices. Press Search for the full results page.
- **Account menu:** signed-in customers get a dropdown with My account, My orders, Wishlist and Sign out.
- **Recently viewed:** the last products a shopper opened are remembered in that browser only (not on the server), and shown on the homepage and under each product.
- **Not built yet:** multiple sellers with their own dashboards, discount codes/coupons, timed flash sales, and seller payouts. Each needs database and checkout changes, so they are planned as a separate step.

## Discount codes and flash sales

**Flash sales** are set per product in Admin -> Products (discount in whole percent plus an end time). The sale price applies to every variant and shows on cards, product pages, the cart and checkout. When the end time passes, the normal price returns automatically. The database computes the sale price when an order is placed.

**Coupon codes** are managed in Admin -> Coupons. Each code is either a percentage off or a fixed USD amount, and can have:
- a minimum spend (checked before the discount),
- a total number of uses (each order that uses the code counts once),
- a start and end time, and an on/off switch.

Rules that are enforced by the database (`create_order`, `preview_coupon`):
- Codes are case-insensitive and stored in capitals.
- Tax is charged on the subtotal after the discount. Free-shipping thresholds are judged on the subtotal before the discount.
- Placing the same checkout twice (same idempotency key) returns the original order and does not use the coupon again.
- If an unpaid order is canceled or released, its coupon use is returned, the same as its stock.
- Customers cannot read the coupons table. They can only check a code with `preview_coupon`, which returns the saving and no other details.

The checkout page shows a preview of the saving before the order is placed. The server recalculates everything again when the order is placed, so the browser's numbers are only an estimate.

## Store policies (configurable in Admin -> Settings)
Defaults: full refund before shipping; 30% fee after shipping (70% refunded); exchange within 7 days of delivery for incorrect/damaged items; used items excluded. These never override mandatory consumer rights in the buyer's country; have them reviewed for your markets.

## Project layout
```
src/            React app (pages, components, context, lib)
supabase/migrations   schema, business functions, RLS + storage
supabase/functions    checkout, admin-actions, paypal-webhook, expire-orders (+ _shared, tests)
supabase/tests        SQL assertions
scripts/              local DB validation helpers
```
