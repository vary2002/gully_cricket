import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { useAuthStore } from '../store/authStore'
import api, { apiError } from '../services/api'
import { Input } from '../components/ui/Input'
import { Button } from '../components/ui/Button'
import { AuthLayout } from '../components/layout/AuthLayout'
import { GoogleButton } from '../components/auth/GoogleButton'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const setSession = useAuthStore((s) => s.setSession)
  const navigate = useNavigate()
  const requested = useSearchParams()[0].get('next') || ''
  // Only same-site paths: "/x" but not "//evil.com".
  const next = requested.startsWith('/') && !requested.startsWith('//') ? requested : '/dashboard'

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    try {
      const res = await api.post('/auth/login/', { email, password })
      setSession(res.data.access, res.data.user)
      navigate(next)
    } catch (err) {
      toast.error(apiError(err, 'Wrong email or password.'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthLayout title="Log in" subtitle="Manage your tournaments and score matches.">
      <GoogleButton redirectTo={next} />
      <form onSubmit={handleSubmit} className="space-y-5 mt-6">
        <Input label="Email" type="email" autoComplete="email" value={email}
          onChange={(e) => setEmail(e.target.value)} required placeholder="you@example.com" />
        <Input label="Password" type="password" autoComplete="current-password" value={password}
          onChange={(e) => setPassword(e.target.value)} required />
        <div className="flex justify-end -mt-2">
          <Link to="/forgot-password" className="text-sm text-neon-cyan hover:underline">Forgot password?</Link>
        </div>
        <Button type="submit" loading={loading} size="lg" className="w-full">Log in</Button>
      </form>
      <p className="text-center text-ink-400 mt-8">
        New here? <Link to="/register" className="text-neon-cyan hover:underline">Create an account</Link>
      </p>
      <p className="text-center text-ink-500 text-sm mt-3">
        Just watching? <Link to="/" className="hover:text-white underline">See live scores</Link> — no account needed.
      </p>
    </AuthLayout>
  )
}
