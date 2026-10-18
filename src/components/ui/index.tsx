import type { ReactNode, InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react'
import { useId } from 'react'
import { formatMoney } from '@/lib/format'

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 py-16 text-earth-500">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-earth-300 border-t-burgundy-700" aria-hidden />
      <span className="text-sm">{label}…</span>
    </div>
  )
}
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-md rounded-sm border border-burgundy-100 bg-burgundy-50 p-6 text-center">
      <p className="text-sm text-burgundy-800">{message}</p>
      {onRetry && <button className="btn-secondary mt-4" onClick={onRetry}>Try again</button>}
    </div>
  )
}
export function EmptyState({ title, text, action }: { title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <div className="ornament mb-6" />
      <h2 className="text-2xl">{title}</h2>
      {text && <p className="mt-2 text-sm text-earth-700">{text}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  )
}
export function Alert({ kind = 'error', children }: { kind?: 'error' | 'success' | 'info'; children: ReactNode }) {
  const c = { error: 'border-burgundy-100 bg-burgundy-50 text-burgundy-800', success: 'border-green-200 bg-green-50 text-green-900', info: 'border-gold-300 bg-ivory-100 text-earth-900' }
  return <div role={kind === 'error' ? 'alert' : 'status'} className={`rounded-sm border px-4 py-3 text-sm ${c[kind]}`}>{children}</div>
}
export function Stars({ value, count }: { value: number; count?: number }) {
  const full = Math.round(value)
  return (
    <span className="inline-flex items-center gap-1 text-xs text-earth-700" aria-label={`Rated ${value.toFixed(1)} out of 5${count !== undefined ? ` from ${count} reviews` : ''}`}>
      <span aria-hidden className="text-gold-500 tracking-tight">{'★'.repeat(full)}<span className="text-earth-100">{'★'.repeat(5 - full)}</span></span>
      {count !== undefined && <span>({count})</span>}
    </span>
  )
}
export function Price({ amount, from = false, className = '' }: { amount: number; from?: boolean; className?: string }) {
  return <span className={className}>{from && <span className="mr-1 text-xs font-normal text-earth-500">From</span>}{formatMoney(amount)}</span>
}
export function SampleBadge() {
  return <span className="rounded-sm bg-ivory-200 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-earth-700" title="Demo product, not real inventory">Sample</span>
}
export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'good' | 'warn' | 'bad' }) {
  const c = { neutral: 'bg-ivory-200 text-earth-700', good: 'bg-green-100 text-green-900', warn: 'bg-gold-300/50 text-earth-900', bad: 'bg-burgundy-100 text-burgundy-800' }
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${c[tone]}`}>{children}</span>
}

interface FieldProps { label: string; error?: string; hint?: string }
export function Field({ label, error, hint, ...rest }: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <input id={id} className="input" aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined} {...rest} />
      {hint && !error && <p id={`${id}-h`} className="mt-1 text-xs text-earth-500">{hint}</p>}
      {error && <p id={`${id}-e`} className="mt-1 text-xs text-burgundy-600">{error}</p>}
    </div>
  )
}
export function SelectField({ label, error, children, ...rest }: FieldProps & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <select id={id} className="input" aria-invalid={Boolean(error)} {...rest}>{children}</select>
      {error && <p className="mt-1 text-xs text-burgundy-600">{error}</p>}
    </div>
  )
}
export function TextArea({ label, error, ...rest }: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <textarea id={id} className="input min-h-28" aria-invalid={Boolean(error)} {...rest} />
      {error && <p className="mt-1 text-xs text-burgundy-600">{error}</p>}
    </div>
  )
}
export function Pagination({ page, pageSize, total, onChange }: { page: number; pageSize: number; total: number; onChange: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (pages <= 1) return null
  return (
    <nav aria-label="Pagination" className="mt-10 flex items-center justify-center gap-3">
      <button className="btn-secondary" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</button>
      <span className="text-sm text-earth-700">Page {page} of {pages}</span>
      <button className="btn-secondary" disabled={page >= pages} onClick={() => onChange(page + 1)}>Next</button>
    </nav>
  )
}
export function SectionHeading({ eyebrow, title, children }: { eyebrow?: string; title: string; children?: ReactNode }) {
  return (
    <div className="mb-10 text-center">
      {eyebrow && <p className="eyebrow mb-2">{eyebrow}</p>}
      <h2 className="text-3xl sm:text-4xl">{title}</h2>
      <div className="ornament mt-4" />
      {children && <p className="mx-auto mt-4 max-w-xl text-sm text-earth-700">{children}</p>}
    </div>
  )
}
