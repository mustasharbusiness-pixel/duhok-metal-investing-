'use client'

import { useEffect, useSyncExternalStore } from 'react'

export type Theme = 'dark' | 'light'

const STORAGE_KEY = 'dmex.theme'

let activeTheme: Theme = 'dark'
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): Theme {
  return activeTheme
}

function getServerSnapshot(): Theme {
  return 'dark'
}

export function setTheme(next: Theme) {
  if (activeTheme === next) return
  activeTheme = next
  try {
    window.localStorage.setItem(STORAGE_KEY, next)
  } catch {
    // localStorage unavailable
  }
  listeners.forEach((listener) => listener())
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
  return { theme, setTheme }
}

/** Applies the active theme to <html data-theme="..."> so every brand/ink/hairline/status
 *  token in globals.css resolves to its light or dark value - no per-component theming. Dark
 *  is the app's long-standing look and stays the default; light is opt-in and remembered. */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme()

  useEffect(() => {
    void Promise.resolve().then(() => {
      try {
        const saved = window.localStorage.getItem(STORAGE_KEY)
        if (saved === 'light' || saved === 'dark') setTheme(saved)
      } catch {
        // localStorage unavailable
      }
    })
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  return <>{children}</>
}

export function ThemeSwitcher() {
  const { theme, setTheme: changeTheme } = useTheme()

  return (
    <div
      className="theme-switcher fixed bottom-4 left-4 z-50 flex items-center gap-1 rounded-full border border-[#c5a45e]/50 bg-[#071426]/95 p-1 text-xs shadow-xl backdrop-blur"
      aria-label="Theme"
    >
      <button
        type="button"
        onClick={() => changeTheme('dark')}
        aria-pressed={theme === 'dark'}
        title="Dark"
        className={`rounded-full px-3 py-1.5 font-semibold transition ${
          theme === 'dark' ? 'bg-[#d4b46a] text-[#071426]' : 'text-[#d4b46a] hover:bg-[#17314d]'
        }`}
      >
        🌙
      </button>
      <button
        type="button"
        onClick={() => changeTheme('light')}
        aria-pressed={theme === 'light'}
        title="Light"
        className={`rounded-full px-3 py-1.5 font-semibold transition ${
          theme === 'light' ? 'bg-[#d4b46a] text-[#071426]' : 'text-[#d4b46a] hover:bg-[#17314d]'
        }`}
      >
        ☀️
      </button>
    </div>
  )
}
