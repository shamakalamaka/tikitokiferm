import type {
  DeviceFingerprint,
  MobileDeviceProfile,
  ProxyConfig,
  TikTokAccount,
} from '../types/farm';

const MOBILE_PRESETS: Array<Omit<MobileDeviceProfile, 'sensors'>> = [
  {
    model: 'iPhone 15 Pro',
    brand: 'Apple',
    os: 'iOS',
    osVersion: '17.6',
    screenWidth: 393,
    screenHeight: 852,
    dpr: 3,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
    webglVendor: 'Apple Inc.',
    webglRenderer: 'Apple A17 Pro GPU',
    maxTouchPoints: 5,
  },
  {
    model: 'iPhone 14 Pro Max',
    brand: 'Apple',
    os: 'iOS',
    osVersion: '17.5',
    screenWidth: 430,
    screenHeight: 932,
    dpr: 3,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    webglVendor: 'Apple Inc.',
    webglRenderer: 'Apple A16 Bionic GPU',
    maxTouchPoints: 5,
  },
  {
    model: 'Galaxy S24 Ultra',
    brand: 'Samsung',
    os: 'Android',
    osVersion: '14',
    screenWidth: 412,
    screenHeight: 915,
    dpr: 3.5,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.6613.127 Mobile Safari/537.36',
    webglVendor: 'Qualcomm',
    webglRenderer: 'Adreno (TM) 750',
    maxTouchPoints: 10,
  },
  {
    model: 'Xiaomi 14 Pro',
    brand: 'Xiaomi',
    os: 'Android',
    osVersion: '14',
    screenWidth: 400,
    screenHeight: 888,
    dpr: 3,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; 23116PN5BC) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.6533.103 Mobile Safari/537.36',
    webglVendor: 'Qualcomm',
    webglRenderer: 'Adreno (TM) 750',
    maxTouchPoints: 10,
  },
  {
    model: 'Pixel 9 Pro',
    brand: 'Google',
    os: 'Android',
    osVersion: '15',
    screenWidth: 412,
    screenHeight: 915,
    dpr: 3,
    userAgent:
      'Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.6668.70 Mobile Safari/537.36',
    webglVendor: 'ARM',
    webglRenderer: 'Mali-G715 Immortalis MC7',
    maxTouchPoints: 10,
  },
  {
    model: 'OnePlus 12',
    brand: 'OnePlus',
    os: 'Android',
    osVersion: '14',
    screenWidth: 412,
    screenHeight: 919,
    dpr: 3.5,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; CPH2581) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.6613.88 Mobile Safari/537.36',
    webglVendor: 'Qualcomm',
    webglRenderer: 'Adreno (TM) 750',
    maxTouchPoints: 10,
  },
];

const GEO_PROXIES: Array<{
  country: string;
  countryCode: string;
  city: string;
  isp: string;
  timezone: string;
  locale: string;
  prefix: [number, number];
}> = [
  {
    country: 'Россия',
    countryCode: 'RU',
    city: 'Москва',
    isp: 'MTS Mobile',
    timezone: 'Europe/Moscow',
    locale: 'ru-RU',
    prefix: [95, 165],
  },
  {
    country: 'Казахстан',
    countryCode: 'KZ',
    city: 'Алматы',
    isp: 'Beeline KZ',
    timezone: 'Asia/Almaty',
    locale: 'ru-KZ',
    prefix: [178, 89],
  },
  {
    country: 'Германия',
    countryCode: 'DE',
    city: 'Франкфурт',
    isp: 'Deutsche Telekom',
    timezone: 'Europe/Berlin',
    locale: 'de-DE',
    prefix: [91, 64],
  },
  {
    country: 'Нидерланды',
    countryCode: 'NL',
    city: 'Амстердам',
    isp: 'KPN Mobile',
    timezone: 'Europe/Amsterdam',
    locale: 'nl-NL',
    prefix: [145, 53],
  },
  {
    country: 'Польша',
    countryCode: 'PL',
    city: 'Варшава',
    isp: 'Orange PL',
    timezone: 'Europe/Warsaw',
    locale: 'pl-PL',
    prefix: [83, 24],
  },
  {
    country: 'Турция',
    countryCode: 'TR',
    city: 'Стамбул',
    isp: 'Turkcell LTE',
    timezone: 'Europe/Istanbul',
    locale: 'tr-TR',
    prefix: [176, 234],
  },
];

export const PROXY_REGION_OPTIONS: Array<{ code: string; label: string }> = [
  { code: 'AUTO', label: 'Авто-регион (любая быстрая страна)' },
  { code: 'DE', label: 'Германия (DE)' },
  { code: 'NL', label: 'Нидерланды (NL)' },
  { code: 'GB', label: 'Великобритания (GB)' },
  { code: 'US', label: 'США (US)' },
  { code: 'FR', label: 'Франция (FR)' },
  { code: 'PL', label: 'Польша (PL)' },
  { code: 'RU', label: 'Россия (RU)' },
  { code: 'KZ', label: 'Казахстан (KZ)' },
  { code: 'TR', label: 'Турция (TR)' },
  { code: 'CA', label: 'Канада (CA)' },
  { code: 'SG', label: 'Сингапур (SG)' },
];

const REGIONAL_NEIGHBORS: Record<string, string[]> = {
  DE: ['DE', 'NL', 'FR', 'PL', 'GB', 'US'],
  NL: ['NL', 'DE', 'GB', 'FR', 'PL', 'US'],
  GB: ['GB', 'NL', 'DE', 'FR', 'US', 'CA'],
  FR: ['FR', 'DE', 'NL', 'GB', 'PL', 'US'],
  PL: ['PL', 'DE', 'NL', 'FR', 'GB', 'US'],
  RU: ['RU', 'KZ', 'BY', 'FI', 'DE', 'NL', 'TR'],
  KZ: ['KZ', 'RU', 'TR', 'DE', 'SG', 'NL'],
  TR: ['TR', 'DE', 'NL', 'FR', 'GB', 'US'],
  US: ['US', 'CA', 'GB', 'DE', 'NL'],
  CA: ['CA', 'US', 'GB', 'DE', 'NL'],
  SG: ['SG', 'JP', 'AU', 'US', 'GB'],
};

export function buildRegionFallbackOrder(preferredCountryCode?: string): string[] {
  const code = (preferredCountryCode || '').trim().toUpperCase();
  if (!code || code === 'AUTO' || code === 'CUSTOM' || code === 'OWN') {
    return ['DE', 'NL', 'US', 'GB', 'FR', 'PL'];
  }
  const neighbors = REGIONAL_NEIGHBORS[code];
  if (neighbors) {
    return Array.from(new Set([code, ...neighbors]));
  }
  return Array.from(new Set([code, 'DE', 'NL', 'US', 'GB']));
}

function randomHex(length: number, rng: () => number): string {
  const chars = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[Math.floor(rng() * chars.length)];
  }
  return out;
}

function randomUuid(rng: () => number): string {
  return `${randomHex(8, rng)}-${randomHex(4, rng)}-4${randomHex(3, rng)}-a${randomHex(3, rng)}-${randomHex(12, rng)}`;
}

function randomMac(rng: () => number): string {
  const bytes: string[] = [];
  for (let i = 0; i < 6; i++) {
    const num = Math.floor(rng() * 255);
    const fixed = i === 0 ? (num & 0xfe) | 0x02 : num;
    bytes.push(fixed.toString(16).padStart(2, '0').toUpperCase());
  }
  return bytes.join(':');
}

export function getAvailableMobileModels(): string[] {
  return MOBILE_PRESETS.map((preset) => preset.model);
}

export function generateUniqueMobileProfile(
  preferredModel?: string,
  rng: () => number = Math.random
): MobileDeviceProfile {
  const matched = preferredModel
    ? MOBILE_PRESETS.find((p) => p.model === preferredModel)
    : undefined;
  const preset = matched ?? MOBILE_PRESETS[Math.floor(rng() * MOBILE_PRESETS.length)];
  return {
    ...preset,
    sensors: {
      gyroscope: true,
      accelerometer: true,
      batteryLevel: Math.floor(42 + rng() * 54),
      charging: rng() > 0.7,
    },
  };
}

export function generateUniqueFingerprint(
  profile: MobileDeviceProfile,
  existingHashes: Set<string> = new Set(),
  preferredTimezone = 'Europe/Moscow',
  preferredLocale = 'ru-RU',
  rng: () => number = Math.random
): DeviceFingerprint {
  let canvasHash = '';
  let attempts = 0;
  do {
    canvasHash = `cv_${randomHex(10, rng)}`;
    attempts++;
  } while (existingHashes.has(canvasHash) && attempts < 20);

  const memoryOptions = profile.os === 'iOS' ? [6, 8] : [8, 12, 16];
  const coreOptions = profile.os === 'iOS' ? [6] : [8];

  return {
    id: `fp_${randomHex(8, rng)}`,
    canvasHash,
    audioHash: `au_${randomHex(10, rng)}`,
    webglHash: `gl_${randomHex(10, rng)}`,
    advertisingId: randomUuid(rng),
    macAddress: randomMac(rng),
    timezone: preferredTimezone,
    locale: preferredLocale,
    deviceMemoryGb: memoryOptions[Math.floor(rng() * memoryOptions.length)],
    cpuCores: coreOptions[Math.floor(rng() * coreOptions.length)],
    generatedAt: Date.now(),
  };
}

export function generateUniqueProxy(
  existingIps: Set<string> = new Set(),
  rng: () => number = Math.random
): { proxy: ProxyConfig; timezone: string; locale: string } {
  const geo = GEO_PROXIES[Math.floor(rng() * GEO_PROXIES.length)];
  let ip = '';
  let attempts = 0;
  do {
    const oct3 = Math.floor(1 + rng() * 253);
    const oct4 = Math.floor(2 + rng() * 252);
    ip = `${geo.prefix[0]}.${geo.prefix[1]}.${oct3}.${oct4}`;
    attempts++;
  } while (existingIps.has(ip) && attempts < 50);

  const protocol: 'SOCKS5' | 'HTTP' = rng() > 0.25 ? 'SOCKS5' : 'HTTP';
  const port = protocol === 'SOCKS5' ? 1080 + Math.floor(rng() * 900) : 8080 + Math.floor(rng() * 900);

  return {
    proxy: {
      ip,
      port,
      protocol,
      country: geo.country,
      countryCode: geo.countryCode,
      preferredCountryCode: geo.countryCode,
      preferredCountryName: geo.country,
      city: geo.city,
      isp: geo.isp,
      latencyMs: Math.floor(28 + rng() * 85),
    },
    timezone: geo.timezone,
    locale: geo.locale,
  };
}

export function rotateAccountIdentity(
  account: TikTokAccount,
  options: {
    rotateIp?: boolean;
    rotateFingerprint?: boolean;
    switchMobileModel?: string;
    existingIps?: Set<string>;
    existingHashes?: Set<string>;
  } = {},
  rng: () => number = Math.random
): TikTokAccount {
  const {
    rotateIp = true,
    rotateFingerprint = true,
    switchMobileModel,
    existingIps = new Set(),
    existingHashes = new Set(),
  } = options;

  const nextProfile = switchMobileModel
    ? generateUniqueMobileProfile(switchMobileModel, rng)
    : rotateFingerprint
      ? generateUniqueMobileProfile(account.deviceProfile.model, rng)
      : account.deviceProfile;

  let nextProxy = account.proxy;
  let nextTz = account.fingerprint.timezone;
  let nextLocale = account.fingerprint.locale;

  if (rotateIp) {
    const generated = generateUniqueProxy(existingIps, rng);
    nextProxy = {
      ...generated.proxy,
      preferredCountryCode:
        account.proxy.preferredCountryCode || generated.proxy.preferredCountryCode,
      preferredCountryName:
        account.proxy.preferredCountryCode
          ? account.proxy.preferredCountryName || account.proxy.preferredCountryCode
          : generated.proxy.preferredCountryName,
    };
    nextTz = generated.timezone;
    nextLocale = generated.locale;
  }

  const nextFingerprint = rotateFingerprint
    ? generateUniqueFingerprint(nextProfile, existingHashes, nextTz, nextLocale, rng)
    : { ...account.fingerprint, timezone: nextTz, locale: nextLocale };

  return {
    ...account,
    deviceProfile: nextProfile,
    proxy: nextProxy,
    fingerprint: nextFingerprint,
    videosSinceRotation: 0,
    lastActionText:
      rotateIp && rotateFingerprint
        ? `Новый IP ${nextProxy.ip} и отпечаток`
        : rotateIp
          ? `Сменён IP на ${nextProxy.ip}`
          : `Обновлён отпечаток ${nextProfile.model}`,
  };
}

export function applyCustomProxyToAccount(
  account: TikTokAccount,
  parsedProxy: {
    ip: string;
    port: number;
    protocol: 'SOCKS5' | 'HTTP';
    username?: string;
    password?: string;
    raw: string;
    country?: string;
    countryCode?: string;
    city?: string;
    isp?: string;
  }
): TikTokAccount {
  const resolvedCode =
    parsedProxy.countryCode ||
    account.proxy.preferredCountryCode ||
    (account.proxy.countryCode !== 'OWN' && account.proxy.countryCode !== 'CUSTOM'
      ? account.proxy.countryCode
      : undefined);
  const resolvedCountry =
    parsedProxy.country ||
    account.proxy.preferredCountryName ||
    (resolvedCode ? resolvedCode : 'Свой прокси');

  return {
    ...account,
    proxy: {
      ...account.proxy,
      ip: parsedProxy.ip,
      port: parsedProxy.port,
      protocol: parsedProxy.protocol,
      username: parsedProxy.username,
      password: parsedProxy.password,
      customProxyRaw: parsedProxy.raw,
      isCustom: true,
      isAutoPicked: false,
      country: parsedProxy.country || resolvedCountry,
      countryCode: parsedProxy.countryCode || resolvedCode || 'OWN',
      preferredCountryCode: resolvedCode,
      preferredCountryName: resolvedCountry,
      city: parsedProxy.city || (parsedProxy.username ? 'Auth' : 'Custom'),
      isp: parsedProxy.isp || 'Пользовательский прокси',
    },
    lastActionText: `Назначен свой прокси ${parsedProxy.ip}:${parsedProxy.port}${
      resolvedCode ? ` (${resolvedCode})` : ''
    }`,
  };
}

export interface ResolvedWorkingProxyPayload {
  ip: string;
  port: number;
  protocol: 'SOCKS5' | 'HTTP';
  country: string;
  countryCode: string;
  city: string;
  isp: string;
  latencyMs: number;
  raw: string;
  exactRegionMatch?: boolean;
  requestedCountryCode?: string;
}

export function applyResolvedProxyToAccount(
  account: TikTokAccount,
  resolved: ResolvedWorkingProxyPayload
): TikTokAccount {
  const rememberedCode =
    resolved.requestedCountryCode &&
    resolved.requestedCountryCode !== 'AUTO'
      ? resolved.requestedCountryCode
      : account.proxy.preferredCountryCode || resolved.countryCode;

  return {
    ...account,
    proxy: {
      ...account.proxy,
      ip: resolved.ip,
      port: resolved.port,
      protocol: resolved.protocol,
      country: resolved.country || resolved.countryCode,
      countryCode: resolved.countryCode,
      preferredCountryCode: rememberedCode,
      preferredCountryName:
        rememberedCode === resolved.countryCode
          ? resolved.country
          : account.proxy.preferredCountryName || resolved.country,
      city: resolved.city || 'Auto',
      isp: resolved.isp || 'Auto Proxy Pool',
      latencyMs: resolved.latencyMs,
      username: undefined,
      password: undefined,
      customProxyRaw: resolved.raw,
      isCustom: false,
      isAutoPicked: true,
      lastCheckedAt: Date.now(),
    },
    lastActionText: `Рабочий прокси ${resolved.ip}:${resolved.port} (${resolved.countryCode})`,
  };
}
