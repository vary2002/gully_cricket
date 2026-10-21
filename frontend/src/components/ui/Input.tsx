import { type InputHTMLAttributes } from 'react'

interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className'> {
  label: string
  hint?: string
  className?: string
}

export function Input({ label, hint, className = '', id, name, ...props }: InputProps) {
  const inputId = id ?? name ?? label.toLowerCase().replace(/\s+/g, '-')
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between items-baseline">
        <label htmlFor={inputId} className="block text-sm font-medium text-ink-300">
          {label}
        </label>
        {hint && <span className="text-xs text-ink-500">{hint}</span>}
      </div>
      <input
        id={inputId}
        name={name}
        {...props}
        className={`w-full bg-white/[.04] border border-white/[.10] rounded-xl px-4 py-3 text-base text-white focus:outline-none focus:ring-2 focus:ring-neon-cyan/40 focus:border-neon-cyan/40 placeholder:text-ink-600 transition ${className}`}
      />
    </div>
  )
}

export function Select({
  label, value, onChange, children, hint,
}: {
  label: string
  value: string | number
  onChange: (value: string) => void
  children: React.ReactNode
  hint?: string
}) {
  const id = label.toLowerCase().replace(/\s+/g, '-')
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-ink-300">{label}</label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full bg-ink-900 border border-white/[.10] rounded-xl px-4 py-3 text-base text-white focus:outline-none focus:ring-2 focus:ring-neon-cyan/40"
      >
        {children}
      </select>
      {hint && <p className="text-xs text-ink-500">{hint}</p>}
    </div>
  )
}
