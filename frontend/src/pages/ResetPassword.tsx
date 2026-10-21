import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import api, { apiError } from '../services/api'
import { Input } from '../components/ui/Input'
import { Button } from '../components/ui/Button'
import { AuthLayout } from '../components/layout/AuthLayout'

export default function ResetPassword() {
  const [params] = useSearchParams()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()
  const uid = params.get('uid')
  const token = params.get('token')

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (password !== confirm) {
      toast.error("The two passwords don't match.")
      return
    }
    setLoading(true)
    try {
      await api.post('/auth/password-reset/confirm/', { uid, token, password })
      toast.success('Password updated. Please log in.')
      navigate('/login')
    } catch (err) {
      toast.error(apiError(err))
    } finally {
      setLoading(false)
    }
  }

  if (!uid || !token) {
    return (
      <AuthLayout title="Link not valid">
        <p className="text-ink-300">This reset link is incomplete. <Link to="/forgot-password" className="text-neon-cyan underline">Request a new one</Link>.</p>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout title="Choose a new password">
      <form onSubmit={handleSubmit} className="space-y-5">
        <Input label="New password" type="password" autoComplete="new-password" minLength={8}
          value={password} onChange={(e) => setPassword(e.target.value)} required />
        <Input label="Repeat new password" type="password" autoComplete="new-password" minLength={8}
          value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        <Button type="submit" loading={loading} size="lg" className="w-full">Save password</Button>
      </form>
    </AuthLayout>
  )
}
