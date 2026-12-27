export interface BrowserStealthProfile {
  chromeMajor: string;
  chromeFullVersion: string;
  userAgent: string;
  platform: string;
  locale: string;
  acceptLanguage: string;
  timezoneId: string;
  languages: string[];
  viewport: { width: number; height: number };
  screen: { width: number; height: number };
  hardwareConcurrency: number;
  deviceMemory: number;
  webglVendor: string;
  webglRenderer: string;
}

export const CHROME_MAJOR_VERSION = '155';
export const CHROME_FULL_VERSION = '155.0.8059.12';
export const CHROME_DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';

interface CountryStealthLocaleConfig {
  timezoneId: string;
  locale: string;
  acceptLanguage: string;
  languages: string[];
}

const COUNTRY_STEALTH_LOCALES: Record<string, CountryStealthLocaleConfig> = {
  KZ: {
    timezoneId: 'Asia/Almaty',
    locale: 'ru-RU',
    acceptLanguage: 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
    languages: ['ru-RU', 'ru', 'en-US', 'en'],
  },
  RU: {
    timezoneId: 'Europe/Moscow',
    locale: 'ru-RU',
    acceptLanguage: 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
    languages: ['ru-RU', 'ru', 'en-US', 'en'],
  },
  BY: {
    timezoneId: 'Europe/Minsk',
    locale: 'ru-RU',
    acceptLanguage: 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
    languages: ['ru-RU', 'ru', 'en-US', 'en'],
  },
  UA: {
    timezoneId: 'Europe/Kyiv',
    locale: 'uk-UA',
    acceptLanguage: 'uk-UA,uk;q=0.9,ru;q=0.8,en-US;q=0.7,en;q=0.6',
    languages: ['uk-UA', 'uk', 'ru', 'en-US'],
  },
  DE: {
    timezoneId: 'Europe/Berlin',
    locale: 'de-DE',
    acceptLanguage: 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
    languages: ['de-DE', 'de', 'en-US', 'en'],
  },
  NL: {
    timezoneId: 'Europe/Amsterdam',
    locale: 'nl-NL',
    acceptLanguage: 'nl-NL,nl;q=0.9,en-US;q=0.8,en;q=0.7',
    languages: ['nl-NL', 'nl', 'en-US', 'en'],
  },
  GB: {
    timezoneId: 'Europe/London',
    locale: 'en-GB',
    acceptLanguage: 'en-GB,en;q=0.9,en-US;q=0.8',
    languages: ['en-GB', 'en', 'en-US'],
  },
  UK: {
    timezoneId: 'Europe/London',
    locale: 'en-GB',
    acceptLanguage: 'en-GB,en;q=0.9,en-US;q=0.8',
    languages: ['en-GB', 'en', 'en-US'],
  },
  FR: {
    timezoneId: 'Europe/Paris',
    locale: 'fr-FR',
    acceptLanguage: 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
    languages: ['fr-FR', 'fr', 'en-US', 'en'],
  },
  PL: {
    timezoneId: 'Europe/Warsaw',
    locale: 'pl-PL',
    acceptLanguage: 'pl-PL,pl;q=0.9,en-US;q=0.8,en;q=0.7',
    languages: ['pl-PL', 'pl', 'en-US', 'en'],
  },
  TR: {
    timezoneId: 'Europe/Istanbul',
    locale: 'tr-TR',
    acceptLanguage: 'tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7',
    languages: ['tr-TR', 'tr', 'en-US', 'en'],
  },
  US: {
    timezoneId: 'America/New_York',
    locale: 'en-US',
    acceptLanguage: 'en-US,en;q=0.9',
    languages: ['en-US', 'en'],
  },
  CA: {
    timezoneId: 'America/Toronto',
    locale: 'en-CA',
    acceptLanguage: 'en-CA,en;q=0.9,en-US;q=0.8',
    languages: ['en-CA', 'en', 'en-US'],
  },
  SG: {
    timezoneId: 'Asia/Singapore',
    locale: 'en-SG',
    acceptLanguage: 'en-SG,en;q=0.9,en-US;q=0.8',
    languages: ['en-SG', 'en', 'en-US'],
  },
  AU: {
    timezoneId: 'Australia/Sydney',
    locale: 'en-AU',
    acceptLanguage: 'en-AU,en;q=0.9,en-US;q=0.8',
    languages: ['en-AU', 'en', 'en-US'],
  },
  JP: {
    timezoneId: 'Asia/Tokyo',
    locale: 'ja-JP',
    acceptLanguage: 'ja-JP,ja;q=0.9,en-US;q=0.8,en;q=0.7',
    languages: ['ja-JP', 'ja', 'en-US', 'en'],
  },
};

const VIEWPORT_PRESETS = [
  { viewport: { width: 1280, height: 800 }, screen: { width: 1920, height: 1080 } },
  { viewport: { width: 1366, height: 768 }, screen: { width: 1366, height: 768 } },
  { viewport: { width: 1440, height: 900 }, screen: { width: 1920, height: 1080 } },
  { viewport: { width: 1280, height: 720 }, screen: { width: 2560, height: 1440 } },
];

const WEBGL_PRESETS = [
  {
    vendor: 'Google Inc. (NVIDIA)',
    renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)',
  },
  {
    vendor: 'Google Inc. (NVIDIA)',
    renderer: 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)',
  },
  {
    vendor: 'Google Inc. (Intel)',
    renderer: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)',
  },
  {
    vendor: 'Google Inc. (AMD)',
    renderer: 'ANGLE (AMD, AMD Radeon RX 6600 XT Direct3D11 vs_5_0 ps_5_0, D3D11)',
  },
];

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getStealthProfileForSeed(options?: {
  seedKey?: string;
  countryCode?: string;
}): BrowserStealthProfile {
  const cleanCountry = (options?.countryCode || '').trim().toUpperCase();
  const localeCfg =
    COUNTRY_STEALTH_LOCALES[cleanCountry] || {
      timezoneId: 'Europe/Berlin',
      locale: 'en-US',
      acceptLanguage: 'en-US,en;q=0.9',
      languages: ['en-US', 'en'],
    };

  const hash = hashSeed(options?.seedKey?.trim() || 'default_stealth_profile');
  const vpPreset = VIEWPORT_PRESETS[hash % VIEWPORT_PRESETS.length];
  const glPreset = WEBGL_PRESETS[(hash >>> 3) % WEBGL_PRESETS.length];
  const hwOptions = [8, 12, 16];
  const memOptions = [8, 16];

  return {
    chromeMajor: CHROME_MAJOR_VERSION,
    chromeFullVersion: CHROME_FULL_VERSION,
    userAgent: CHROME_DESKTOP_UA,
    platform: 'Win32',
    locale: localeCfg.locale,
    acceptLanguage: localeCfg.acceptLanguage,
    timezoneId: localeCfg.timezoneId,
    languages: localeCfg.languages,
    viewport: vpPreset.viewport,
    screen: vpPreset.screen,
    hardwareConcurrency: hwOptions[(hash >>> 5) % hwOptions.length],
    deviceMemory: memOptions[(hash >>> 7) % memOptions.length],
    webglVendor: glPreset.vendor,
    webglRenderer: glPreset.renderer,
  };
}

export function buildCdpUserAgentMetadata(profile: BrowserStealthProfile) {
  return {
    brands: [
      { brand: 'Google Chrome', version: profile.chromeMajor },
      { brand: 'Chromium', version: profile.chromeMajor },
      { brand: 'Not_A Brand', version: '24' },
    ],
    fullVersionList: [
      { brand: 'Google Chrome', version: profile.chromeFullVersion },
      { brand: 'Chromium', version: profile.chromeFullVersion },
      { brand: 'Not_A Brand', version: '24.0.0.0' },
    ],
    platform: 'Windows',
    platformVersion: '15.0.0',
    architecture: 'x86',
    model: '',
    mobile: false,
    bitness: '64',
    wow64: false,
  };
}

const PERSISTED_LOCAL_STORAGE_PREFIXES = [
  'security-sdk/',
  'SLARDAR',
  'webapp_',
  'tt_',
  '__tea_cache_',
];

const PERSISTED_LOCAL_STORAGE_EXACT = new Set([
  'xmst',
  'web_runtime_security_uid',
  'f_t',
  'p_f',
  '__tea_session_id',
]);

export function filterTikTokStorageSnapshot(
  raw: Record<string, string> | null | undefined
): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof k !== 'string' || typeof v !== 'string') continue;
    if (v.length === 0 || v.length > 24_000) continue;
    const isWanted =
      PERSISTED_LOCAL_STORAGE_EXACT.has(k) ||
      PERSISTED_LOCAL_STORAGE_PREFIXES.some((prefix) => k.startsWith(prefix));
    if (isWanted) {
      out[k] = v;
    }
  }
  return out;
}

export function hasTicketGuardSignKeys(
  storage: Record<string, string> | null | undefined
): { hasWebProtect: boolean; hasCryptKey: boolean } {
  if (!storage || typeof storage !== 'object') {
    return { hasWebProtect: false, hasCryptKey: false };
  }
  const hasWebProtect = Boolean(
    storage['security-sdk/s_sdk_sign_data_key/web_protect'] &&
      storage['security-sdk/s_sdk_sign_data_key/web_protect'].length > 20
  );
  const hasCryptKey = Boolean(
    storage['security-sdk/s_sdk_crypt_sdk'] && storage['security-sdk/s_sdk_crypt_sdk'].length > 20
  );
  return { hasWebProtect, hasCryptKey };
}

export function extractOriginLocalStorageFromStorageStateJson(
  rawInput: string
): Record<string, string> | undefined {
  const trimmed = rawInput.trim();
  if (!trimmed.startsWith('{')) return undefined;
  try {
    const parsed = JSON.parse(trimmed) as {
      origins?: Array<{
        origin?: string;
        localStorage?: Array<{ name?: string; value?: string }>;
      }>;
    };
    if (!Array.isArray(parsed.origins)) return undefined;
    const collected: Record<string, string> = {};
    for (const originEntry of parsed.origins) {
      if (!originEntry?.origin || !originEntry.origin.toLowerCase().includes('tiktok.com')) {
        continue;
      }
      if (!Array.isArray(originEntry.localStorage)) continue;
      for (const item of originEntry.localStorage) {
        if (typeof item?.name === 'string' && typeof item?.value === 'string') {
          collected[item.name] = item.value;
        }
      }
    }
    const filtered = filterTikTokStorageSnapshot(collected);
    return Object.keys(filtered).length > 0 ? filtered : undefined;
  } catch {
    return undefined;
  }
}
