export const env = {
  supabaseUrl: (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '',
  supabaseAnonKey: (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? '',
  paypalClientId: (import.meta.env.VITE_PAYPAL_CLIENT_ID as string | undefined) ?? '',
}
export const isSupabaseConfigured = Boolean(env.supabaseUrl && env.supabaseAnonKey)
