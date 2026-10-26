import { useState } from 'react'
import toast from 'react-hot-toast'
import { MailWarning } from 'lucide-react'
import api, { apiError } from '../../services/api'
import { useAuthStore } from '../../store/authStore'
import { inboxLink } from '../../lib/mailbox'

/** Shown on organizer pages until the account's email is confirmed. */
export function VerifyEmailBanner() {
  const { user, setUser } = useAuthStore()
  const [sending, setSending] = useState(false)
  if (!user || user.email_verified) return null
  const inbox = inboxLink(user.email)

  async function resend() {
    setSending(true)
    try {
      toast.success((await api.post('/auth/verify-email/resend/')).data.detail)
    } catch (err) {
      toast.error(apiError(err))
    } finally {
      setSending(false)
    }
  }

  async function recheck() {
    try {
      const me = (await api.get('/auth/me/')).data
      setUser(me)
      if (!me.email_verified) toast('Not confirmed yet — check your inbox and spam folder.')
    } catch (err) {
      toast.error(apiError(err))
    }
  }

  return (
    <div className="bg-amber-500/10 border-b border-amber-500/20 text-amber-100">
      <div className="max-w-6xl mx-auto px-4 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <MailWarning className="w-4 h-4 shrink-0" />
        <span className="flex-1 min-w-[200px]">
          Confirm{' '}
          <a href={inbox.href} {...(inbox.newTab && { target: '_blank', rel: 'noopener noreferrer' })}
            title="Open your inbox" className="font-semibold underline decoration-dotted hover:text-white">
            {user.email}
          </a>{' '}
          to create tournaments — we emailed you a link.
        </span>
        <button onClick={resend} disabled={sending} className="underline hover:text-white disabled:opacity-50">Resend link</button>
        <button onClick={recheck} className="underline hover:text-white">I've confirmed it</button>
      </div>
    </div>
  )
}
