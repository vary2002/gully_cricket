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
  const [form, setForm] = useState({ name: '', username: '', email: '', password: '' })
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
        <Input label="Your name" name="name" autoComplete="name" value={form.name}
          onChange={handleChange} required maxLength={150} placeholder="e.g. Rahul Sharma" />
        <Input label="Username" name="username" autoComplete="username" value={form.username}
          onChange={handleChange} required maxLength={150} pattern="[\w.@+\-]+" placeholder="e.g. rahul_07"
          title="Letters, numbers and . _ - @ + only, no spaces" hint="Unique, no spaces" />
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
