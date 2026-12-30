'use client'

import { useEffect, useSyncExternalStore } from 'react'
import arabic from './arabic.json'

export type Language = 'en' | 'ar'

const STORAGE_KEY = 'dmex.language'

const dictionary = arabic as Record<string, string>

// Long multi-word phrases only: avoids mangling technical codes or single words inside arbitrary messages.
const phraseKeys = Object.keys(dictionary)
  .filter((k) => k.length >= 10 && /\s/.test(k))
  .sort((a, b) => b.length - a.length)
  .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
const phraseRegex = new RegExp(phraseKeys.join('|'), 'g')

export function translate(text: string, language: Language): string {
  if (language === 'en' || !text) return text
  if (dictionary[text]) return dictionary[text]
  return text.replace(phraseRegex, (match) => dictionary[match] ?? match)
}

let activeLanguage: Language = 'en'
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): Language {
  return activeLanguage
}

function getServerSnapshot(): Language {
  return 'en'
}

export function setLanguage(next: Language) {
  if (activeLanguage === next) return
  activeLanguage = next
  try {
    window.localStorage.setItem(STORAGE_KEY, next)
  } catch {
    // localStorage unavailable
  }
  listeners.forEach((listener) => listener())
}

/** Translation helper for render and event handlers. Components must call useLanguage() once
 *  to subscribe to language changes so t() output stays reactive. */
export function t(text: string): string {
  return translate(text, activeLanguage)
}

/** English-only labels for PDF exports: jsPDF uses Helvetica, which cannot render Arabic. */
export function te(text: string): string {
  return text
}

// Stable `t` identity per language: pages put `t` in useEffect / useCallback
// dependencies, so a new function on every render would reload data forever.
const translateFns: Record<Language, (text: string) => string> = {
  en: (text: string) => translate(text, 'en'),
  ar: (text: string) => translate(text, 'ar'),
}

export function useLanguage() {
  // useSyncExternalStore returns getServerSnapshot ('en') during hydration, so
  // even late-streaming Suspense chunks match the server HTML. Never use the
  // module-level t() in render: it reads activeLanguage directly, which is
  // already 'ar' by the time late chunks hydrate.
  const language = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
  return { language, setLanguage, t: translateFns[language] }
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const { language } = useLanguage()

  useEffect(() => {
    void Promise.resolve().then(() => {
      try {
        const saved = window.localStorage.getItem(STORAGE_KEY)
        if (saved === 'ar' || saved === 'en') setLanguage(saved)
      } catch {
        // localStorage unavailable
      }
    })
  }, [])

  useEffect(() => {
    document.documentElement.lang = language
    document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'
  }, [language])

  return <>{children}</>
}

export function LanguageSwitcher() {
  const { language, setLanguage: changeLanguage } = useLanguage()

  return (
    <div
      className="language-switcher fixed bottom-4 right-4 z-50 flex items-center gap-1 rounded-full border border-[#c5a45e]/50 bg-[#071426]/95 p-1 text-xs shadow-xl backdrop-blur"
      aria-label="Language"
    >
      <button
        type="button"
        onClick={() => changeLanguage('en')}
        aria-pressed={language === 'en'}
        className={`rounded-full px-3 py-1.5 font-semibold transition ${
          language === 'en'
            ? 'bg-[#d4b46a] text-[#071426]'
            : 'text-[#d4b46a] hover:bg-[#17314d]'
        }`}
      >
        EN
      </button>
      <button
        type="button"
        onClick={() => changeLanguage('ar')}
        aria-pressed={language === 'ar'}
        className={`rounded-full px-3 py-1.5 font-semibold transition ${
          language === 'ar'
            ? 'bg-[#d4b46a] text-[#071426]'
            : 'text-[#d4b46a] hover:bg-[#17314d]'
        }`}
      >
        العربية
      </button>
    </div>
  )
}
