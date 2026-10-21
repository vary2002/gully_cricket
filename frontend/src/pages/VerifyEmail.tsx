import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CheckCircle2, XCircle } from 'lucide-react'
import api, { apiError } from '../services/api'
import { useAuthStore } from '../store/authStore'
import { AuthLayout } from '../components/layout/AuthLayout'

export default function VerifyEmail() {
  const [params] = useSearchParams()
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)
  const { isAuthenticated, user, setUser } = useAuthStore()
  const sent = useRef(false)

  useEffect(() => {
    if (sent.current) return // StrictMode runs effects twice; the link is single-use
    sent.current = true
    api.post('/auth/verify-email/', { uid: params.get('uid'), token: params.get('token') })
      .then((res) => {
        setResult({ ok: true, message: res.data.detail })
        if (user && res.data.user?.id === user.id) setUser(res.data.user)
      })
      .catch((err) => setResult({ ok: false, message: apiError(err, 'This link is invalid or has expired.') }))
  }, [params, user, setUser])

  return (
    <AuthLayout title="Confirm your email">
      {!result ? (
        <p className="text-ink-300">Checking your link…</p>
      ) : (
        <div className={`rounded-2xl border p-5 flex gap-3 ${result.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/30 bg-rose-500/10 text-rose-200'}`}>
          {result.ok ? <CheckCircle2 className="w-6 h-6 shrink-0" /> : <XCircle className="w-6 h-6 shrink-0" />}
          <div className="space-y-2">
            <p>{result.message}</p>
            {!result.ok && isAuthenticated && <p className="text-sm">You can ask for a new link from the banner on your dashboard.</p>}
          </div>
        </div>
      )}
      <Link to={isAuthenticated ? '/dashboard' : '/login'} className="inline-block mt-8 bg-white text-ink-950 px-5 py-3 rounded-xl font-semibold">
        {isAuthenticated ? 'Go to my tournaments' : 'Log in'}
      </Link>
    </AuthLayout>
  )
}
