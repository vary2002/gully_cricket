import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { CloudOff, RefreshCw } from 'lucide-react'
import { RECONNECTED_EVENT, RECONNECT_GRACE_MS, useConnection } from '../../lib/connection'

/** Bottom bar while the connection is down. You stay logged in; pages re-sync on reconnect. */
export function ConnectionBanner() {
  const { online, offlineSince, savedDataFrom } = useConnection()
  const [, tick] = useState(0)

  useEffect(() => {
    const onBack = () => toast.success('Back online — everything is up to date', { id: 'reconnected' })
    window.addEventListener(RECONNECTED_EVENT, onBack)
    return () => window.removeEventListener(RECONNECTED_EVENT, onBack)
  }, [])

  // Re-render every few seconds so "reconnecting" turns into "still offline" after the grace minute.
  useEffect(() => {
    if (online) return
    const t = window.setInterval(() => tick((n) => n + 1), 5000)
    return () => window.clearInterval(t)
  }, [online])

  if (online) return null
  const longOutage = offlineSince !== null && Date.now() - offlineSince > RECONNECT_GRACE_MS
  const savedTime = savedDataFrom
    ? new Date(savedDataFrom).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : null

  return (
    <div role="status" className="fixed bottom-0 inset-x-0 z-[90] bg-ink-900/95 backdrop-blur border-t border-amber-400/30 text-amber-100">
      <div className="max-w-6xl mx-auto px-4 py-2.5 flex items-center gap-3 text-sm">
        {longOutage ? <CloudOff className="w-4 h-4 shrink-0" /> : <RefreshCw className="w-4 h-4 shrink-0 animate-spin" />}
        <span className="flex-1">
          {longOutage ? 'Still offline.' : 'Connection lost — reconnecting…'} You're still logged in
          {savedTime ? `; showing what was saved at ${savedTime}.` : ' and this page will catch up automatically.'}
        </span>
        <button onClick={() => window.location.reload()} className="underline shrink-0 hover:text-white">Retry now</button>
      </div>
    </div>
  )
}
