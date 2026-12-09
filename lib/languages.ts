/**
 * Språk en komiker kan opptre på.
 *
 * Lagres som ISO 639-1-koder i `artists.languages`, ikke som fritekst. Feltet
 * var tidligere én tekststreng skrevet for hånd, og rakk å samle «Norsk»,
 * «Begge» og «Norsk og engelsk» for det som er samme to språk — derfor koder.
 *
 * Ren og klient-trygg: ingen server-import, siden velgeren er en
 * klientkomponent.
 */

/**
 * Rekkefølgen er visningsrekkefølgen i velgeren, og rekkefølgen kodene lagres
 * i: de nordiske og engelsk først — der de fleste komikerne på plattformen
 * opptrer — deretter resten alfabetisk. Utvalget er rundt 60 av verdens mest
 * talte språk, pluss de europeiske som mangler fra toppen av den listen.
 *
 * `no` er navnet på norsk, så velgeren og aliasene treffer det folk her skriver.
 */
const LANGUAGE_LIST = [
  { code: 'no', label: 'Norwegian', native: 'Norsk', no: 'Norsk' },
  { code: 'sv', label: 'Swedish', native: 'Svenska', no: 'Svensk' },
  { code: 'da', label: 'Danish', native: 'Dansk', no: 'Dansk' },
  { code: 'fi', label: 'Finnish', native: 'Suomi', no: 'Finsk' },
  { code: 'is', label: 'Icelandic', native: 'Íslenska', no: 'Islandsk' },
  { code: 'en', label: 'English', native: 'English', no: 'Engelsk' },
  { code: 'sq', label: 'Albanian', native: 'Shqip', no: 'Albansk' },
  { code: 'am', label: 'Amharic', native: 'አማርኛ', no: 'Amharisk' },
  { code: 'ar', label: 'Arabic', native: 'العربية', no: 'Arabisk' },
  { code: 'bn', label: 'Bengali', native: 'বাংলা', no: 'Bengali' },
  { code: 'bs', label: 'Bosnian', native: 'Bosanski', no: 'Bosnisk' },
  { code: 'bg', label: 'Bulgarian', native: 'Български', no: 'Bulgarsk' },
  { code: 'my', label: 'Burmese', native: 'မြန်မာ', no: 'Burmesisk' },
  { code: 'zh', label: 'Chinese', native: '中文', no: 'Kinesisk' },
  { code: 'hr', label: 'Croatian', native: 'Hrvatski', no: 'Kroatisk' },
  { code: 'cs', label: 'Czech', native: 'Čeština', no: 'Tsjekkisk' },
  { code: 'nl', label: 'Dutch', native: 'Nederlands', no: 'Nederlandsk' },
  { code: 'et', label: 'Estonian', native: 'Eesti', no: 'Estisk' },
  { code: 'tl', label: 'Filipino', native: 'Filipino', no: 'Filippinsk' },
  { code: 'fr', label: 'French', native: 'Français', no: 'Fransk' },
  { code: 'de', label: 'German', native: 'Deutsch', no: 'Tysk' },
  { code: 'el', label: 'Greek', native: 'Ελληνικά', no: 'Gresk' },
  { code: 'gu', label: 'Gujarati', native: 'ગુજરાતી', no: 'Gujarati' },
  { code: 'ha', label: 'Hausa', native: 'Hausa', no: 'Hausa' },
  { code: 'he', label: 'Hebrew', native: 'עברית', no: 'Hebraisk' },
  { code: 'hi', label: 'Hindi', native: 'हिन्दी', no: 'Hindi' },
  { code: 'hu', label: 'Hungarian', native: 'Magyar', no: 'Ungarsk' },
  { code: 'ig', label: 'Igbo', native: 'Igbo', no: 'Igbo' },
  { code: 'id', label: 'Indonesian', native: 'Bahasa Indonesia', no: 'Indonesisk' },
  { code: 'it', label: 'Italian', native: 'Italiano', no: 'Italiensk' },
  { code: 'ja', label: 'Japanese', native: '日本語', no: 'Japansk' },
  { code: 'jv', label: 'Javanese', native: 'Basa Jawa', no: 'Javanesisk' },
  { code: 'kn', label: 'Kannada', native: 'ಕನ್ನಡ', no: 'Kannada' },
  { code: 'ko', label: 'Korean', native: '한국어', no: 'Koreansk' },
  { code: 'ku', label: 'Kurdish', native: 'Kurdî', no: 'Kurdisk' },
  { code: 'lv', label: 'Latvian', native: 'Latviešu', no: 'Latvisk' },
  { code: 'lt', label: 'Lithuanian', native: 'Lietuvių', no: 'Litauisk' },
  { code: 'ms', label: 'Malay', native: 'Bahasa Melayu', no: 'Malayisk' },
  { code: 'ml', label: 'Malayalam', native: 'മലയാളം', no: 'Malayalam' },
  { code: 'mr', label: 'Marathi', native: 'मराठी', no: 'Marathi' },
  { code: 'ps', label: 'Pashto', native: 'پښتو', no: 'Pashto' },
  { code: 'fa', label: 'Persian', native: 'فارسی', no: 'Persisk' },
  { code: 'pl', label: 'Polish', native: 'Polski', no: 'Polsk' },
  { code: 'pt', label: 'Portuguese', native: 'Português', no: 'Portugisisk' },
  { code: 'pa', label: 'Punjabi', native: 'ਪੰਜਾਬੀ', no: 'Panjabi' },
  { code: 'ro', label: 'Romanian', native: 'Română', no: 'Rumensk' },
  { code: 'ru', label: 'Russian', native: 'Русский', no: 'Russisk' },
  { code: 'sr', label: 'Serbian', native: 'Српски', no: 'Serbisk' },
  { code: 'sk', label: 'Slovak', native: 'Slovenčina', no: 'Slovakisk' },
  { code: 'sl', label: 'Slovenian', native: 'Slovenščina', no: 'Slovensk' },
  { code: 'so', label: 'Somali', native: 'Soomaali', no: 'Somali' },
  { code: 'es', label: 'Spanish', native: 'Español', no: 'Spansk' },
  { code: 'sw', label: 'Swahili', native: 'Kiswahili', no: 'Swahili' },
  { code: 'ta', label: 'Tamil', native: 'தமிழ்', no: 'Tamil' },
  { code: 'te', label: 'Telugu', native: 'తెలుగు', no: 'Telugu' },
  { code: 'th', label: 'Thai', native: 'ไทย', no: 'Thai' },
  { code: 'ti', label: 'Tigrinya', native: 'ትግርኛ', no: 'Tigrinja' },
  { code: 'tr', label: 'Turkish', native: 'Türkçe', no: 'Tyrkisk' },
  { code: 'uk', label: 'Ukrainian', native: 'Українська', no: 'Ukrainsk' },
  { code: 'ur', label: 'Urdu', native: 'اردو', no: 'Urdu' },
  { code: 'uz', label: 'Uzbek', native: 'Oʻzbek', no: 'Usbekisk' },
  { code: 'vi', label: 'Vietnamese', native: 'Tiếng Việt', no: 'Vietnamesisk' },
  { code: 'yo', label: 'Yoruba', native: 'Yorùbá', no: 'Joruba' },
] as const

export type LanguageCode = (typeof LANGUAGE_LIST)[number]['code']

export interface Language {
  code: LanguageCode
  /** Engelsk navn, siden portalen er på engelsk. */
  label: string
  /** Navnet på språket selv — hjelper folk å kjenne igjen sitt eget. */
  native: string
}

export const LANGUAGES: Language[] = LANGUAGE_LIST.map(({ code, label, native }) => ({ code, label, native }))

const LANGUAGE_BY_CODE = new Map(LANGUAGES.map((language) => [language.code, language]))

/**
 * Fritekst fra det gamle `language`-feltet, og fra folk som skriver språket
 * for hånd. Nøklene er små bokstaver uten diakritikk. Koden, det engelske
 * navnet, eget navn og det norske navnet legges til for hvert språk under.
 */
const LANGUAGE_ALIASES: Record<string, LanguageCode[]> = {
  // Gamle verdier fra da feltet var én streng.
  begge: ['no', 'en'],
  both: ['no', 'en'],
  'norsk og engelsk': ['no', 'en'],
  'norwegian and english': ['no', 'en'],
  'norsk/engelsk': ['no', 'en'],

  nb: ['no'], nn: ['no'], bokmal: ['no'], nynorsk: ['no'],
  tagalog: ['tl'], farsi: ['fa'], mandarin: ['zh'], cantonese: ['zh'],
}

function fold(value: string) {
  return value
    .toLowerCase()
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'o')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
}

for (const { code, label, native, no } of LANGUAGE_LIST) {
  for (const name of [code, label, native, no]) {
    const key = fold(name)
    LANGUAGE_ALIASES[key] ??= [code]
  }
}

/** Treffer søket et språk — engelsk navn, eget navn, norsk navn eller koden. */
export function languageMatches(language: Language, query: string): boolean {
  const needle = fold(query)
  if (!needle) return true
  const entry = LANGUAGE_LIST.find((item) => item.code === language.code)
  return [language.label, language.native, entry?.no ?? '', language.code].some((name) => fold(name).includes(needle))
}

/**
 * Tar imot koder, fritekst eller en blanding, og gir tilbake unike koder i
 * katalogrekkefølge. Ukjente verdier faller bort i stedet for å bli lagret.
 */
export function normalizeLanguages(input: string | string[] | null | undefined): LanguageCode[] {
  if (input == null) return []

  const parts = (Array.isArray(input) ? input : [input])
    .flatMap((part) => String(part).split(/[,;/|]+| og | and /i))
    .map(fold)
    .filter(Boolean)

  const found = new Set<LanguageCode>()
  for (const part of parts) {
    for (const code of LANGUAGE_ALIASES[part] ?? []) found.add(code)
  }

  return LANGUAGES.map((language) => language.code).filter((code) => found.has(code))
}

export function formatLanguages(input: string | string[] | null | undefined): string[] {
  return normalizeLanguages(input).map((code) => LANGUAGE_BY_CODE.get(code)?.label ?? code)
}

export function formatLanguageSummary(input: string | string[] | null | undefined, fallback = '') {
  const labels = formatLanguages(input)
  return labels.length > 0 ? labels.join(', ') : fallback
}
