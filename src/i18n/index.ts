import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import vi from './locales/vi.json'
import en from './locales/en.json'

export const SUPPORTED_LANGUAGES = ['vi', 'en'] as const
export type Language = (typeof SUPPORTED_LANGUAGES)[number]

const STORAGE_KEY = 'vietmap.lang'

function detectInitialLanguage(): Language {
  if (typeof localStorage !== 'undefined') {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'vi' || saved === 'en') return saved
  }
  // Vietnamese-first: only a browser explicitly asking for English gets English.
  if (typeof navigator !== 'undefined' && navigator.language.startsWith('en')) return 'en'
  return 'vi'
}

void i18n.use(initReactI18next).init({
  resources: {
    vi: { translation: vi },
    en: { translation: en },
  },
  lng: detectInitialLanguage(),
  // Vietnamese is the source of truth; English is the translation.
  fallbackLng: 'vi',
  interpolation: { escapeValue: false },
})

export function setLanguage(lang: Language): void {
  void i18n.changeLanguage(lang)
  if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, lang)
  if (typeof document !== 'undefined') document.documentElement.lang = lang
}

/** BCP-47 tag for routing providers, which want a region subtag. */
export function routingLanguageTag(lang: Language): string {
  return lang === 'vi' ? 'vi-VN' : 'en-US'
}

export default i18n
