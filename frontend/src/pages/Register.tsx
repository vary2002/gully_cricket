import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { useAuthStore } from '../store/authStore'
import api, { apiError } from '../services/api'
import { Input } from '../components/ui/Input'
import { Button } from '../components/ui/Button'
import { AuthLayout } from '../components/layout/AuthLayout'
import { GoogleButton } from '../components/auth/GoogleButton'

export default function Register() {
  const [form, setForm] = useState({ username: '', email: '', password: '' })
  const [loading, setLoading] = useState(false)
  const setSession = useAuthStore((s) => s.setSession)
  const navigate = useNavigate()

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    setForm((f) => ({ ...f, [e.target.name]: e.target.value }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    try {
      const res = await api.post('/auth/register/', form)
      setSession(res.data.access, res.data.user)
      toast.success('Account created. Check your email to confirm it.')
      navigate('/dashboard')
    } catch (err) {
      toast.error(apiError(err, 'Could not create the account.'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthLayout title="Create an organizer account" subtitle="Free. Takes a minute. Spectators don't need an account.">
      <GoogleButton />
      <form onSubmit={handleSubmit} className="space-y-5 mt-6">
        <Input label="Your name" name="username" autoComplete="nickname" value={form.username}
          onChange={handleChange} required placeholder="e.g. Rahul" />
        <Input label="Email" name="email" type="email" autoComplete="email" value={form.email}
          onChange={handleChange} required placeholder="you@example.com" />
        <Input label="Password" name="password" type="password" autoComplete="new-password" value={form.password}
          onChange={handleChange} required minLength={8} hint="At least 8 characters, not too common" />
        <Button type="submit" loading={loading} size="lg" className="w-full">Create account</Button>
      </form>
      <p className="text-center text-ink-400 mt-8">
        Already have an account? <Link to="/login" className="text-neon-cyan hover:underline">Log in</Link>
      </p>
    </AuthLayout>
  )
}
