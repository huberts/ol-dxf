import { en } from './en.js';
import { pl } from './pl.js';

/** Key of a message that the library itself can produce. */
export type MessageKey = keyof typeof en;

/** A complete set of library messages in one language. */
export type MessageCatalogue = Record<MessageKey, string>;

/** Values substituted for `{name}` placeholders of a message. */
export type MessageParams = Record<string, string | number>;

/** A translatable message: the key and parameters stay available so that it can be translated again. */
export interface DxfMessage {
  key: MessageKey;
  params: MessageParams;
  /** The message in the language that was active when it was created. */
  message: string;
}

/** Language used when the caller does not choose one. */
export const DEFAULT_LOCALE = 'pl';

const FALLBACK_LOCALE = 'en';

const catalogues: Record<string, Record<string, string>> = { en: { ...en }, pl: { ...pl } };

let currentLocale = DEFAULT_LOCALE;

/** `pl-PL` → `pl`, unless the regional variant has a catalogue of its own. */
function resolveLocale(locale: string): string {
  const normalized = locale.trim().toLowerCase();
  return catalogues[normalized] ? normalized : normalized.split(/[-_]/)[0];
}

/** Sets the language of error and warning messages (initially Polish). Unknown languages fall back to English. */
export function setLocale(locale: string): void {
  currentLocale = resolveLocale(locale);
}

export function getLocale(): string {
  return currentLocale;
}

/** Languages that have a catalogue. */
export function getLocales(): string[] {
  return Object.keys(catalogues);
}

/**
 * Adds a language or overrides messages of an existing one. Applications may also register their own keys here
 * and use `translate()` for their whole user interface.
 */
export function registerLocale(locale: string, messages: Record<string, string>): void {
  const normalized = locale.trim().toLowerCase();
  catalogues[normalized] = { ...catalogues[normalized], ...messages };
}

/**
 * Message for a key in the given (or current) language with `{name}` placeholders filled in. A key missing
 * in that language is taken from English; a key unknown everywhere is returned as is.
 */
export function translate(key: string, params: MessageParams = {}, locale: string = currentLocale): string {
  const template = catalogues[resolveLocale(locale)]?.[key] ?? catalogues[FALLBACK_LOCALE][key] ?? key;
  return template.replace(/\{(\w+)}/g, (placeholder, name: string) =>
    name in params ? String(params[name]) : placeholder,
  );
}

export function createMessage(key: MessageKey, params: MessageParams = {}, locale?: string): DxfMessage {
  return { key, params, message: translate(key, params, locale) };
}
