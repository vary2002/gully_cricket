import { Link } from 'react-router-dom'
import { PublicNav } from '../components/layout/PublicNav'

export default function NotFound() {
  return (
    <div className="min-h-screen bg-ink-950 text-white flex flex-col">
      <PublicNav />
      <main className="flex-1 flex items-center justify-center px-6 text-center">
        <div>
          <p className="text-6xl font-display font-bold text-ink-700">404</p>
          <h1 className="text-2xl font-display font-bold mt-4">This page doesn't exist</h1>
          <p className="text-ink-400 mt-2">The link may be old or mistyped.</p>
          <Link to="/" className="inline-block mt-8 bg-white text-ink-950 px-5 py-3 rounded-xl font-semibold hover:bg-neon-cyan">
            Go to live scores
          </Link>
        </div>
      </main>
    </div>
  )
}
