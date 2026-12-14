import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';

import enAbout from '../locales/en/about.json';
import enAdmin from '../locales/en/admin.json';
import enAuth from '../locales/en/auth.json';
import enCommon from '../locales/en/common.json';
import enMobile from '../locales/en/mobile.json';
import enStats from '../locales/en/stats.json';
import enStudy from '../locales/en/study.json';
import enUpload from '../locales/en/upload.json';
import enWorklist from '../locales/en/worklist.json';
import ukAbout from '../locales/uk/about.json';
import ukAdmin from '../locales/uk/admin.json';
import ukAuth from '../locales/uk/auth.json';
import ukCommon from '../locales/uk/common.json';
import ukMobile from '../locales/uk/mobile.json';
import ukStats from '../locales/uk/stats.json';
import ukStudy from '../locales/uk/study.json';
import ukUpload from '../locales/uk/upload.json';
import ukWorklist from '../locales/uk/worklist.json';

export const LANGS = ['en', 'uk'] as const;
export type Lang = (typeof LANGS)[number];
export const DEFAULT_LANG: Lang = 'en';
export const NAMESPACES = [
  'common',
  'worklist',
  'study',
  'upload',
  'mobile',
  'stats',
  'admin',
  'about',
  'auth',
];

export const INTL_LOCALE: Record<Lang, string> = { en: 'en-GB', uk: 'uk-UA' };

const STORAGE_KEY = 'ms-lang';

export const resources = {
  en: {
    common: enCommon,
    worklist: enWorklist,
    study: enStudy,
    upload: enUpload,
    mobile: enMobile,
    stats: enStats,
    admin: enAdmin,
    about: enAbout,
    auth: enAuth,
  },
  uk: {
    common: ukCommon,
    worklist: ukWorklist,
    study: ukStudy,
    upload: ukUpload,
    mobile: ukMobile,
    stats: ukStats,
    admin: ukAdmin,
    about: ukAbout,
    auth: ukAuth,
  },
} as const;

export function isLang(v: unknown): v is Lang {
  return typeof v === 'string' && (LANGS as readonly string[]).includes(v);
}

export function storedLang(): Lang {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return isLang(v) ? v : DEFAULT_LANG;
  } catch {
    return DEFAULT_LANG;
  }
}

export function rememberLang(lang: Lang): void {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {}
}

const CHOSEN_KEY = 'ms-lang-chosen';

export function markLangChosen(lang: Lang): void {
  try {
    sessionStorage.setItem(CHOSEN_KEY, lang);
  } catch {}
}

export function consumeChosenLang(): Lang | null {
  try {
    const v = sessionStorage.getItem(CHOSEN_KEY);
    sessionStorage.removeItem(CHOSEN_KEY);
    return isLang(v) ? v : null;
  } catch {
    return null;
  }
}

export function currentLang(): Lang {
  return isLang(i18next.language) ? i18next.language : DEFAULT_LANG;
}

export function intlLocale(lang: Lang = currentLang()): string {
  return INTL_LOCALE[lang];
}

export async function applyLang(lang: Lang): Promise<void> {
  rememberLang(lang);
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  if (i18next.language !== lang) await i18next.changeLanguage(lang);
}

void i18next.use(initReactI18next).init({
  resources,
  lng: storedLang(),
  fallbackLng: DEFAULT_LANG,
  supportedLngs: [...LANGS],
  ns: NAMESPACES,
  defaultNS: 'common',
  interpolation: { escapeValue: false },
  returnNull: false,
  initAsync: false,
});
if (typeof document !== 'undefined') document.documentElement.lang = currentLang();

export default i18next;
