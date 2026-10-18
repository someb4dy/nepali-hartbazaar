export type OrderStatus =
  | 'pending_payment' | 'order_placed' | 'processing' | 'shipped' | 'out_for_delivery' | 'delivered'
  | 'cancellation_requested' | 'canceled' | 'refund_pending' | 'partially_refunded' | 'refunded'
  | 'exchange_requested' | 'exchange_in_progress' | 'exchange_completed'
export type PaymentStatus = 'pending' | 'partially_paid' | 'paid' | 'failed' | 'canceled' | 'partially_refunded' | 'refunded'
/** what a shopper can choose at checkout */
export type PlaceProvider = PaymentProvider | 'cod'
export type PaymentProvider = 'paypal' | 'esewa' | 'khalti'

export interface Category { id: string; slug: string; name: string; description: string | null; image_url: string | null; sort_order: number; is_active: boolean }
export interface ProductImage { id: string; product_id: string; variant_color: string | null; url: string; alt: string | null; sort_order: number }
export interface Variant {
  id: string; product_id: string; sku: string; color: string | null; size: string | null; material: string | null
  price: number | null; stock_quantity: number; is_active: boolean
}
export interface Product {
  id: string; slug: string; name: string; description: string; story: string | null; sku: string
  category_id: string | null; base_price: number; is_published: boolean; is_featured: boolean; is_sample: boolean
  sales_count: number; min_price: number; total_stock: number; avg_rating: number; review_count: number; created_at: string
  /** flash sale: percent off until sale_ends_at (both null when no sale) */
  sale_percent?: number | null; sale_ends_at?: string | null
}
export interface ProductDetail extends Product { category: Category | null; variants: Variant[]; images: ProductImage[] }
export interface Review { id: string; product_id: string; author_name: string; rating: number; title: string | null; body: string; verified_purchase: boolean; is_sample: boolean; is_approved: boolean; created_at: string }

export interface ShippingRate {
  id: string; name: string; country_codes: string[]; base_price: number; per_additional_item: number
  free_over: number | null; est_days_min: number | null; est_days_max: number | null; is_active?: boolean
}
export interface TaxRate { country_code: string; label: string; rate: number; is_active?: boolean }

export interface Address {
  id: string; user_id: string; label: string | null; full_name: string; phone: string; line1: string; line2: string | null
  city: string; state: string | null; postal_code: string; country_code: string; is_default: boolean
}
/** What the customer types; is_default / id / user_id are managed separately. */
export type AddressInput = Omit<Address, 'id' | 'user_id' | 'is_default'>

export interface OrderItem { id: string; order_id: string; product_id: string | null; product_name: string; variant_label: string | null; sku: string; image_url: string | null; unit_price: number; quantity: number; line_total: number }
export interface OrderEvent { id: string; order_id: string; status: OrderStatus | null; title: string; note: string | null; created_at: string }
export interface Order {
  id: string; order_number: string; user_id: string; email: string; phone: string | null; status: OrderStatus; payment_status: PaymentStatus
  payment_provider: PlaceProvider | null; currency: string; subtotal: number; shipping_cost: number; tax_amount: number; total: number
  shipping_address: AddressInput; tracking_number: string | null; carrier: string | null; tracking_url: string | null
  shipped_at: string | null; delivered_at: string | null; payment_expires_at: string | null; created_at: string
  online_due: number; cod_balance: number; amount_paid: number; cod_collected_at: string | null
  discount_total?: number; coupon_code?: string | null
}
export interface Coupon {
  id: string; code: string; percent_off: number | null; amount_off: number | null; min_subtotal: number
  max_uses: number | null; used_count: number; starts_at: string | null; ends_at: string | null; is_active: boolean; created_at: string
}
export interface OrderRequest {
  id: string; order_id: string; type: 'cancellation' | 'exchange'; reason_code: string; reason: string; status: 'pending' | 'approved' | 'rejected' | 'completed'
  fee_amount: number; refund_amount: number; admin_note: string | null; created_at: string; evidence_paths: string[]; item_used: boolean
}
export interface Refund { id: string; order_id: string; amount: number; currency: string; status: 'pending' | 'processing' | 'completed' | 'failed'; method: string; created_at: string; completed_at: string | null; failure_reason: string | null }

export interface CartLine { variant_id: string; quantity: number }
export interface RefundPolicy { pre_shipping_refund_pct: number; post_shipping_fee_pct: number; exchange_window_days: number; exclude_used_products: boolean; notes?: string }
