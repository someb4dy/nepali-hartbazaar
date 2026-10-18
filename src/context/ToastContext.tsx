import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'

type Kind = 'success' | 'error' | 'info'
interface Toast { id: number; kind: Kind; text: string }
interface ToastApi { show: (text: string, kind?: Kind) => void }
const Ctx = createContext<ToastApi>({ show: () => undefined })
export const useToast = () => useContext(Ctx)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const show = useCallback((text: string, kind: Kind = 'info') => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, kind, text }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000)
  }, [])
  const api = useMemo(() => ({ show }), [show])
  const color = { success: 'border-green-700 bg-green-50 text-green-900', error: 'border-burgundy-600 bg-burgundy-50 text-burgundy-900', info: 'border-earth-300 bg-white text-earth-900' }
  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[100] flex flex-col items-center gap-2 px-4" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`pointer-events-auto max-w-md animate-fade-up rounded-sm border px-4 py-3 text-sm shadow-card ${color[t.kind]}`}>{t.text}</div>
        ))}
      </div>
    </Ctx.Provider>
  )
}
