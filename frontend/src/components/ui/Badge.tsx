const statusMap: Record<string, { label: string; className: string }> = {
  SETUP: { label: 'Registering teams', className: 'bg-indigo-500/10 text-indigo-300 border-indigo-500/20' },
  POOL_STAGE: { label: 'Pool stage', className: 'bg-amber-500/10 text-amber-300 border-amber-500/20' },
  KNOCKOUTS: { label: 'Knockouts', className: 'bg-orange-500/10 text-orange-300 border-orange-500/20' },
  COMPLETED: { label: 'Finished', className: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20' },
  SCHEDULED: { label: 'Upcoming', className: 'bg-blue-500/10 text-blue-300 border-blue-500/20' },
  TOSS: { label: 'Toss done', className: 'bg-violet-500/10 text-violet-300 border-violet-500/20' },
  IN_PROGRESS: { label: '● Live', className: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  INNINGS_BREAK: { label: 'Innings break', className: 'bg-amber-500/15 text-amber-200 border-amber-500/30' },
  FORFEITED: { label: 'Forfeit', className: 'bg-rose-900/30 text-rose-300 border-rose-900/50' },
  ABANDONED: { label: 'No result', className: 'bg-slate-800/50 text-slate-300 border-slate-700/50' },
}

export function Badge({ status, className = '' }: { status: string; className?: string }) {
  const s = statusMap[status] || {
    label: status.replace(/_/g, ' ').toLowerCase(),
    className: 'bg-white/5 text-ink-400 border-white/10',
  }
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap ${s.className} ${className}`}>
      {s.label}
    </span>
  )
}
