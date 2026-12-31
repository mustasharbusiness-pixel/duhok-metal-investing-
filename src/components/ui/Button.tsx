'use client'

import { ButtonHTMLAttributes, forwardRef } from 'react'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-brand-gold text-brand-navy font-semibold hover:bg-brand-gold-hover disabled:opacity-50',
  secondary:
    'border border-brand-gold-dark/40 text-brand-gold hover:bg-brand-surface-hover disabled:opacity-50',
  ghost:
    'border border-hairline-strong text-ink-soft hover:border-brand-gold-dark/60 hover:text-brand-gold disabled:opacity-50',
  danger:
    'border border-status-danger/40 text-status-danger hover:bg-status-danger-bg disabled:opacity-50',
}

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-xs',
  md: 'px-4 py-2 text-sm',
  lg: 'px-5 py-3 text-sm',
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
}

/** Shared button: replaces the copy-pasted gold/ghost/danger button classes that used to be
 *  hand-written on every page. Keep variants limited to what the app actually uses. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, disabled, className = '', children, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-lg transition ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
      {...props}
    >
      {loading && (
        <span
          aria-hidden="true"
          className="dmex-spinner h-3.5 w-3.5 rounded-full border-2 border-current border-t-transparent"
        />
      )}
      {children}
    </button>
  )
})
