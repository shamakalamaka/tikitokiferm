import express from 'express';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { Readable } from 'stream';
import tls from 'tls';
import { fileURLToPath } from 'url';
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from 'playwright-core';
import {
  applyCheckQrConnectResponse,
  extractTokenFromUrl,
  hasSessionIdInSetCookieHeaders,
  resolveTikTokRedirectUrl,
  type CheckQrJsonPayload,
} from './src/utils/qrStateLogic';
import {
  buildProfileSessionBackup,
  createEmptyProfileSessionStore,
  deleteIsolatedProfileSession,
  getIsolatedProfileSession,
  hasValidSessionCookie,
  parseCookieHeaderToEntries,
  restoreIsolatedProfileSessionFromBackup,
  upsertIsolatedProfileSession,
  type ProfileSessionBackup,
  type ProfileSessionStore,
  type TikTokCookieEntry,
} from './src/utils/profileSessionVault';
import {
  classifyTikTokActionOutcome,
  extractTikTokVideoId,
  isRealTikTokVideoUrl,
  normalizePlaywrightCookies,
  type RealTikTokActionType,
} from './src/utils/realTikTokActions';
import {
  buildCdpUserAgentMetadata,
  CHROME_DESKTOP_UA,
  extractOriginLocalStorageFromStorageStateJson,
  filterTikTokStorageSnapshot,
  getStealthProfileForSeed,
} from './src/utils/browserStealthProfile';

const CHROMIUM_EXECUTABLE =
  process.env.CHROMIUM_PATH ||
  (fs.existsSync('/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell')
    ? '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell'
    : undefined);

function parseServerProxy(rawInput: string): {
  valid: boolean;
  serverUrl: string;
  host: string;
  port: number;
  protocol: 'HTTP' | 'SOCKS5';
  raw: string;
  username?: string;
  password?: string;
  error?: string;
} {
  const raw = rawInput.trim();
  if (!raw) {
    return {
      valid: false,
      serverUrl: '',
      host: '',
      port: 0,
      protocol: 'HTTP',
      raw: '',
      error: 'Пустой прокси',
    };
  }
  const isPrivateHost = (host: string) => {
    const h = host.toLowerCase();
    return (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '0.0.0.0' ||
      h === '::1' ||
      h.startsWith('10.') ||
      h.startsWith('192.168.') ||
      h.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    );
  };
  if (/^(https?|socks[45]?):\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      const isSocks = u.protocol.toLowerCase().startsWith('socks');
      const port = u.port ? Number(u.port) : isSocks ? 1080 : 8080;
      if (!u.hostname || isPrivateHost(u.hostname) || port < 1 || port > 65535) {
        return {
          valid: false,
          serverUrl: '',
          host: '',
          port: 0,
          protocol: 'HTTP',
          raw,
          error: 'Некорректный URL или порт прокси',
        };
      }
      const scheme = isSocks ? (u.protocol.toLowerCase().includes('4') ? 'socks4' : 'socks5') : 'http';
      return {
        valid: true,
        serverUrl: `${scheme}://${u.hostname}:${port}`,
        host: u.hostname,
        port,
        protocol: isSocks ? 'SOCKS5' : 'HTTP',
        raw,
        username: u.username ? decodeURIComponent(u.username) : undefined,
        password: u.password ? decodeURIComponent(u.password) : undefined,
      };
    } catch {
      return {
        valid: false,
        serverUrl: '',
        host: '',
        port: 0,
        protocol: 'HTTP',
        raw,
        error: 'Некорректный URL прокси',
      };
    }
  }
  const atMatch = raw.match(/^([^:@\s]+):([^@\s]+)@([a-zA-Z0-9.-]+):(\d{1,5})$/);
  if (atMatch) {
    const [, user, pass, host, portStr] = atMatch;
    const port = Number(portStr);
    if (!isPrivateHost(host) && port >= 1 && port <= 65535) {
      return {
        valid: true,
        serverUrl: `http://${host}:${port}`,
        host,
        port,
        protocol: 'HTTP',
        raw,
        username: user,
        password: pass,
      };
    }
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(raw) && !isPrivateHost(raw)) {
    return {
      valid: true,
      serverUrl: `http://${raw}:8080`,
      host: raw,
      port: 8080,
      protocol: 'HTTP',
      raw: `${raw}:8080`,
    };
  }
  const parts = raw.split(':');
  if (parts.length === 2 || parts.length === 4) {
    const host = parts[0].trim();
    const port = Number(parts[1].trim());
    const validHost =
      /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(host);
    if (validHost && !isPrivateHost(host) && Number.isInteger(port) && port >= 1 && port <= 65535) {
      return {
        valid: true,
        serverUrl: `http://${host}:${port}`,
        host,
        port,
        protocol: 'HTTP',
        raw,
        username: parts[2]?.trim() || undefined,
        password: parts[3]?.trim() || undefined,
      };
    }
  }
  return {
    valid: false,
    serverUrl: '',
    host: '',
    port: 0,
    protocol: 'HTTP',
    raw,
    error: 'Некорректный формат прокси. Используйте ip:port, ip:port:user:pass или socks5://user:pass@ip:port',
  };
}

const COUNTRY_RU_NAMES: Record<string, string> = {
  DE: 'Германия',
  NL: 'Нидерланды',
  GB: 'Великобритания',
  UK: 'Великобритания',
  US: 'США',
  FR: 'Франция',
  PL: 'Польша',
  RU: 'Россия',
  KZ: 'Казахстан',
  TR: 'Турция',
  CA: 'Канада',
  SG: 'Сингапур',
  FI: 'Финляндия',
  SE: 'Швеция',
  UA: 'Украина',
  BY: 'Беларусь',
  IT: 'Италия',
  ES: 'Испания',
  BR: 'Бразилия',
  JP: 'Япония',
  AU: 'Австралия',
  HK: 'Гонконг',
  KR: 'Южная Корея',
  IN: 'Индия',
  ID: 'Индонезия',
  RO: 'Румыния',
  CZ: 'Чехия',
  AT: 'Австрия',
  CH: 'Швейцария',
};

const SERVER_REGIONAL_NEIGHBORS: Record<string, string[]> = {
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

function buildServerRegionOrder(preferredCountryCode?: string): string[] {
  const code = (preferredCountryCode || '').trim().toUpperCase();
  if (!code || code === 'AUTO' || code === 'OWN' || code === 'CUSTOM') {
    return ['DE', 'NL', 'US', 'GB', 'FR', 'PL'];
  }
  const neighbors = SERVER_REGIONAL_NEIGHBORS[code];
  if (neighbors) {
    return Array.from(new Set([code, ...neighbors]));
  }
  return Array.from(new Set([code, 'DE', 'NL', 'US', 'GB']));
}

interface GeoInfo {
  country: string;
  countryCode: string;
  city: string;
  isp: string;
  expiresAt: number;
}

const ipGeoCache = new Map<string, GeoInfo>();

async function resolveIpGeo(host: string): Promise<Omit<GeoInfo, 'expiresAt'> | null> {
  const cleanHost = host.trim();
  if (!cleanHost) return null;
  const cached = ipGeoCache.get(cleanHost);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      country: cached.country,
      countryCode: cached.countryCode,
      city: cached.city,
      isp: cached.isp,
    };
  }
  try {
    const r = await fetch(`https://ipwho.is/${encodeURIComponent(cleanHost)}`, {
      signal: AbortSignal.timeout(4000),
      headers: { Accept: 'application/json' },
    });
    if (!r.ok) return null;
    const data = (await r.json()) as {
      success?: boolean;
      country?: string;
      country_code?: string;
      city?: string;
      connection?: { isp?: string; org?: string };
    };
    if (!data?.success || !data.country_code) return null;
    const cc = data.country_code.toUpperCase();
    const result = {
      country: COUNTRY_RU_NAMES[cc] || data.country || cc,
      countryCode: cc,
      city: data.city || cc,
      isp: data.connection?.isp || data.connection?.org || 'Custom Proxy',
    };
    ipGeoCache.set(cleanHost, { ...result, expiresAt: Date.now() + 30 * 60_000 });
    return result;
  } catch {
    return null;
  }
}

interface ProxyCandidate {
  ip: string;
  port: number;
  protocol: 'HTTP' | 'SOCKS5';
  serverUrl: string;
  raw: string;
  countryCode: string;
  country: string;
  city: string;
  isp: string;
}

export interface VerifiedProxyResult {
  ip: string;
  port: number;
  protocol: 'HTTP' | 'SOCKS5';
  serverUrl: string;
  raw: string;
  country: string;
  countryCode: string;
  city: string;
  isp: string;
  latencyMs: number;
  exactRegionMatch: boolean;
  requestedCountryCode?: string;
  expiresAt?: number;
}

const deadProxyExpiry = new Map<string, number>();
const countryCandidateCache = new Map<string, { expiresAt: number; list: ProxyCandidate[] }>();
const verifiedCountryProxyCache = new Map<string, VerifiedProxyResult[]>();

function markProxyDead(rawOrServer: string) {
  if (!rawOrServer) return;
  deadProxyExpiry.set(rawOrServer, Date.now() + 5 * 60_000);
}

function isProxyDead(candidate: Pick<ProxyCandidate, 'raw' | 'serverUrl' | 'ip' | 'port'>): boolean {
  const keys = [
    candidate.raw,
    candidate.serverUrl,
    `${candidate.ip}:${candidate.port}`,
  ];
  const now = Date.now();
  for (const k of keys) {
    const exp = deadProxyExpiry.get(k);
    if (exp && exp > now) return true;
  }
  return false;
}

async function fetchLiveProxyCandidatesForCountry(countryCode: string): Promise<ProxyCandidate[]> {
  const cc = countryCode.toUpperCase();
  const cached = countryCandidateCache.get(cc);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.list;
  }

  const countryLabel = COUNTRY_RU_NAMES[cc] || cc;
  const out: ProxyCandidate[] = [];
  const seenKeys = new Set<string>();

  const pushCandidate = (c: ProxyCandidate) => {
    const key = `${c.protocol}:${c.ip}:${c.port}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    out.push(c);
  };

  const [geoNodeRes, proxyScrapeHttpRes, proxyScrapeSocksRes] = await Promise.allSettled([
    fetch(
      `https://proxylist.geonode.com/api/proxy-list?limit=24&page=1&sort_by=lastChecked&sort_type=desc&country=${encodeURIComponent(
        cc
      )}`,
      { signal: AbortSignal.timeout(5000), headers: { Accept: 'application/json' } }
    ),
    fetch(
      `https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&timeout=4000&country=${encodeURIComponent(
        cc
      )}&ssl=yes`,
      { signal: AbortSignal.timeout(5000) }
    ),
    fetch(
      `https://api.proxyscrape.com/v2/?request=displayproxies&protocol=socks5&timeout=4000&country=${encodeURIComponent(
        cc
      )}`,
      { signal: AbortSignal.timeout(5000) }
    ),
  ]);

  if (proxyScrapeHttpRes.status === 'fulfilled' && proxyScrapeHttpRes.value.ok) {
    const text = await proxyScrapeHttpRes.value.text();
    for (const line of text.split(/\r?\n/)) {
      const m = line.trim().match(/^(\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5})$/);
      if (!m) continue;
      const ip = m[1];
      const port = Number(m[2]);
      if (port < 1 || port > 65535) continue;
      pushCandidate({
        ip,
        port,
        protocol: 'HTTP',
        serverUrl: `http://${ip}:${port}`,
        raw: `http://${ip}:${port}`,
        countryCode: cc,
        country: countryLabel,
        city: countryLabel,
        isp: 'SSL Proxy Pool',
      });
    }
  }

  if (geoNodeRes.status === 'fulfilled' && geoNodeRes.value.ok) {
    try {
      const json = (await geoNodeRes.value.json()) as {
        data?: Array<{
          ip?: string;
          port?: string | number;
          protocols?: string[];
          country?: string;
          city?: string;
          isp?: string;
        }>;
      };
      for (const item of json.data || []) {
        const ip = item.ip?.trim();
        const port = Number(item.port);
        if (!ip || !Number.isInteger(port) || port < 1 || port > 65535) continue;
        const protos = (item.protocols || []).map((p) => p.toLowerCase());
        const protocol: 'HTTP' | 'SOCKS5' =
          protos.includes('https') || protos.includes('http')
            ? 'HTTP'
            : protos.includes('socks5')
              ? 'SOCKS5'
              : 'HTTP';
        const scheme = protocol === 'SOCKS5' ? 'socks5' : 'http';
        pushCandidate({
          ip,
          port,
          protocol,
          serverUrl: `${scheme}://${ip}:${port}`,
          raw: `${scheme}://${ip}:${port}`,
          countryCode: (item.country || cc).toUpperCase(),
          country: COUNTRY_RU_NAMES[(item.country || cc).toUpperCase()] || countryLabel,
          city: item.city?.trim() || countryLabel,
          isp: item.isp?.trim() || 'GeoNode Pool',
        });
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  if (proxyScrapeSocksRes.status === 'fulfilled' && proxyScrapeSocksRes.value.ok) {
    const text = await proxyScrapeSocksRes.value.text();
    for (const line of text.split(/\r?\n/)) {
      const m = line.trim().match(/^(\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5})$/);
      if (!m) continue;
      const ip = m[1];
      const port = Number(m[2]);
      if (port < 1 || port > 65535) continue;
      pushCandidate({
        ip,
        port,
        protocol: 'SOCKS5',
        serverUrl: `socks5://${ip}:${port}`,
        raw: `socks5://${ip}:${port}`,
        countryCode: cc,
        country: countryLabel,
        city: countryLabel,
        isp: 'SOCKS5 Pool',
      });
    }
  }

  countryCandidateCache.set(cc, { expiresAt: Date.now() + 3 * 60_000, list: out });
  return out;
}

function probeProxyAgainstTikTok(
  candidate: { host: string; port: number; protocol: 'HTTP' | 'SOCKS5'; username?: string; password?: string },
  timeoutMs = 3600
): Promise<{ ok: boolean; latencyMs: number }> {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let settled = false;
    let rawSocket: net.Socket | null = null;
    let tlsSocket: tls.TLSSocket | null = null;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        tlsSocket?.destroy();
      } catch {
        // ignore
      }
      try {
        rawSocket?.destroy();
      } catch {
        // ignore
      }
      resolve({ ok, latencyMs: Math.max(15, Date.now() - startedAt) });
    };

    const timer = setTimeout(() => finish(false), timeoutMs);

    const startTlsTikTokCheck = (tunnelSocket: net.Socket) => {
      if (settled) return;
      tunnelSocket.removeAllListeners('data');
      tunnelSocket.removeAllListeners('error');
      const sec = tls.connect({
        socket: tunnelSocket,
        servername: 'www.tiktok.com',
        rejectUnauthorized: true,
      });
      tlsSocket = sec;
      sec.on('error', () => finish(false));
      sec.once('secureConnect', () => {
        if (settled) return;
        sec.write(
          `GET /passport/web/account/info/?aid=1988 HTTP/1.1\r\nHost: www.tiktok.com\r\nUser-Agent: ${DEFAULT_BROWSER_UA}\r\nAccept: application/json, text/plain, */*\r\nConnection: close\r\n\r\n`
        );
      });
      let headBuf = '';
      sec.on('data', (chunk: Buffer) => {
        headBuf += chunk.toString('latin1');
        const headerEnd = headBuf.indexOf('\r\n\r\n');
        if (headerEnd !== -1) {
          const lineEnd = headBuf.indexOf('\r\n');
          const statusLine = lineEnd !== -1 ? headBuf.slice(0, lineEnd) : '';
          const match = statusLine.match(/^HTTP\/[\d.]+\s+(\d{3})/i);
          if (!match) {
            finish(false);
            return;
          }
          const code = Number(match[1]);
          if (code !== 200) {
            finish(false);
            return;
          }
          const bodySnippet = headBuf.slice(headerEnd + 4).trim();
          if (bodySnippet.length > 0) {
            const looksJson = bodySnippet.startsWith('{') || /"message"\s*:/.test(bodySnippet);
            const looksBlockedHtml = /<!doctype|<html|captcha|verify/i.test(bodySnippet);
            finish(looksJson && !looksBlockedHtml);
          } else if (headBuf.length > 8192) {
            finish(false);
          }
        }
      });
      sec.on('end', () => {
        if (settled) return;
        const headerEnd = headBuf.indexOf('\r\n\r\n');
        if (headerEnd === -1) {
          finish(false);
          return;
        }
        const statusLine = headBuf.slice(0, headBuf.indexOf('\r\n'));
        const match = statusLine.match(/^HTTP\/[\d.]+\s+(\d{3})/i);
        const code = match ? Number(match[1]) : 0;
        const bodySnippet = headBuf.slice(headerEnd + 4).trim();
        const looksJson = bodySnippet.startsWith('{') || /"message"\s*:/.test(bodySnippet);
        const looksBlockedHtml = /<!doctype|<html|captcha|verify/i.test(bodySnippet);
        finish(code === 200 && looksJson && !looksBlockedHtml);
      });
    };

    rawSocket = net.connect({ host: candidate.host, port: candidate.port });
    rawSocket.on('error', () => finish(false));

    if (candidate.protocol === 'HTTP') {
      let headerBuf = '';
      rawSocket.once('connect', () => {
        if (settled || !rawSocket) return;
        let req = `CONNECT www.tiktok.com:443 HTTP/1.1\r\nHost: www.tiktok.com:443\r\nUser-Agent: Mozilla/5.0\r\nProxy-Connection: Keep-Alive\r\n`;
        if (candidate.username && candidate.password) {
          const b64 = Buffer.from(`${candidate.username}:${candidate.password}`).toString('base64');
          req += `Proxy-Authorization: Basic ${b64}\r\n`;
        }
        req += '\r\n';
        rawSocket.write(req);
      });
      rawSocket.on('data', (chunk: Buffer) => {
        headerBuf += chunk.toString('latin1');
        const idx = headerBuf.indexOf('\r\n\r\n');
        if (idx !== -1) {
          const firstLine = headerBuf.slice(0, headerBuf.indexOf('\r\n'));
          if (/^HTTP\/\d\.\d\s+200/i.test(firstLine) && rawSocket) {
            startTlsTikTokCheck(rawSocket);
          } else {
            finish(false);
          }
        } else if (headerBuf.length > 4096) {
          finish(false);
        }
      });
    } else {
      let stage: 'greeting' | 'auth' | 'connect' = 'greeting';
      let buf = Buffer.alloc(0);
      rawSocket.once('connect', () => {
        if (settled || !rawSocket) return;
        const methods = candidate.username && candidate.password ? [0x00, 0x02] : [0x00];
        rawSocket.write(Buffer.from([0x05, methods.length, ...methods]));
      });
      const sendSocksConnect = () => {
        if (settled || !rawSocket) return;
        stage = 'connect';
        const domain = Buffer.from('www.tiktok.com', 'ascii');
        const req = Buffer.concat([
          Buffer.from([0x05, 0x01, 0x00, 0x03, domain.length]),
          domain,
          Buffer.from([0x01, 0xbb]), // port 443
        ]);
        rawSocket.write(req);
      };
      rawSocket.on('data', (chunk: Buffer) => {
        buf = Buffer.concat([buf, chunk]);
        if (stage === 'greeting' && buf.length >= 2) {
          if (buf[0] !== 0x05 || buf[1] === 0xff) {
            finish(false);
            return;
          }
          const chosenMethod = buf[1];
          buf = buf.subarray(2);
          if (chosenMethod === 0x00) {
            sendSocksConnect();
          } else if (chosenMethod === 0x02 && candidate.username && candidate.password && rawSocket) {
            stage = 'auth';
            const u = Buffer.from(candidate.username, 'utf8');
            const p = Buffer.from(candidate.password, 'utf8');
            rawSocket.write(Buffer.concat([Buffer.from([0x01, u.length]), u, Buffer.from([p.length]), p]));
          } else {
            finish(false);
            return;
          }
        }
        if (stage === 'auth' && buf.length >= 2) {
          if (buf[1] !== 0x00) {
            finish(false);
            return;
          }
          buf = buf.subarray(2);
          sendSocksConnect();
        }
        if (stage === 'connect' && buf.length >= 5) {
          if (buf[0] !== 0x05 || buf[1] !== 0x00) {
            finish(false);
            return;
          }
          const atyp = buf[3];
          const expectedLen = atyp === 1 ? 10 : atyp === 4 ? 22 : atyp === 3 ? 7 + buf[4] : 999;
          if (buf.length >= expectedLen && rawSocket) {
            startTlsTikTokCheck(rawSocket);
          }
        }
      });
    }
  });
}

async function findWorkingProxyInRegion(options: {
  preferredCountryCode?: string;
  excludeRawProxies?: string[];
  maxDurationMs?: number;
}): Promise<VerifiedProxyResult | null> {
  const startedAt = Date.now();
  const timeBudgetMs = options.maxDurationMs ?? 12_000;
  const requestedCode = (options.preferredCountryCode || '').trim().toUpperCase();
  const isSpecificRegion =
    Boolean(requestedCode) && requestedCode !== 'AUTO' && requestedCode !== 'OWN' && requestedCode !== 'CUSTOM';
  const excludeSet = new Set(
    (options.excludeRawProxies || []).map((s) => s.trim()).filter(Boolean)
  );
  const countryOrder = buildServerRegionOrder(isSpecificRegion ? requestedCode : undefined);

  const isExcluded = (item: { raw: string; serverUrl: string; ip: string; port: number }) =>
    excludeSet.has(item.raw) ||
    excludeSet.has(item.serverUrl) ||
    excludeSet.has(`${item.ip}:${item.port}`) ||
    isProxyDead(item);

  // Check cached verified proxies in exact region first
  if (isSpecificRegion) {
    const cachedList = (verifiedCountryProxyCache.get(requestedCode) || []).filter(
      (entry) => (entry.expiresAt ?? 0) > Date.now() && !isExcluded(entry)
    );
    for (const cached of cachedList) {
      if (Date.now() - startedAt > timeBudgetMs) break;
      const recheck = await probeProxyAgainstTikTok(
        { host: cached.ip, port: cached.port, protocol: cached.protocol },
        2400
      );
      if (recheck.ok) {
        return {
          ...cached,
          latencyMs: recheck.latencyMs,
          exactRegionMatch: true,
          requestedCountryCode: requestedCode,
        };
      }
      markProxyDead(cached.raw);
    }
  }

  for (const country of countryOrder) {
    if (Date.now() - startedAt > timeBudgetMs) break;
    const rawCandidates = await fetchLiveProxyCandidatesForCountry(country);
    const freshCandidates = rawCandidates.filter((c) => !isExcluded(c));
    if (freshCandidates.length === 0) continue;

    // Prioritize HTTP CONNECT proxies (most reliable in Chromium), then auth-less SOCKS5
    const ordered = [
      ...freshCandidates.filter((c) => c.protocol === 'HTTP').slice(0, 24),
      ...freshCandidates.filter((c) => c.protocol === 'SOCKS5').slice(0, 12),
    ];

    const batchSize = 8;
    for (let i = 0; i < ordered.length; i += batchSize) {
      if (Date.now() - startedAt > timeBudgetMs) break;
      const batch = ordered.slice(i, i + batchSize);
      const winner = await new Promise<VerifiedProxyResult | null>((resolve) => {
        let pending = batch.length;
        let resolved = false;
        if (pending === 0) {
          resolve(null);
          return;
        }
        for (const cand of batch) {
          probeProxyAgainstTikTok(
            { host: cand.ip, port: cand.port, protocol: cand.protocol },
            3500
          )
            .then(async (probe) => {
              if (probe.ok) {
                const entry: VerifiedProxyResult = {
                  ip: cand.ip,
                  port: cand.port,
                  protocol: cand.protocol,
                  serverUrl: cand.serverUrl,
                  raw: cand.raw,
                  country: cand.country,
                  countryCode: cand.countryCode,
                  city: cand.city,
                  isp: cand.isp,
                  latencyMs: probe.latencyMs,
                  exactRegionMatch: !isSpecificRegion || cand.countryCode === requestedCode,
                  requestedCountryCode: isSpecificRegion ? requestedCode : undefined,
                  expiresAt: Date.now() + 4 * 60_000,
                };
                const existing = verifiedCountryProxyCache.get(cand.countryCode) || [];
                verifiedCountryProxyCache.set(
                  cand.countryCode,
                  [entry, ...existing.filter((x) => x.raw !== entry.raw)].slice(0, 8)
                );
                if (!resolved) {
                  resolved = true;
                  const geo = await resolveIpGeo(cand.ip).catch(() => null);
                  if (geo) {
                    entry.city = geo.city || entry.city;
                    entry.isp = geo.isp || entry.isp;
                    entry.country = geo.country || entry.country;
                    if (geo.countryCode) {
                      entry.countryCode = geo.countryCode;
                      entry.exactRegionMatch =
                        !isSpecificRegion || entry.countryCode === requestedCode;
                    }
                  }
                  const finalPool = verifiedCountryProxyCache.get(entry.countryCode) || [];
                  verifiedCountryProxyCache.set(
                    entry.countryCode,
                    [entry, ...finalPool.filter((x) => x.raw !== entry.raw)].slice(0, 8)
                  );
                  resolve(entry);
                }
              } else {
                markProxyDead(cand.raw);
                pending -= 1;
                if (pending === 0 && !resolved) resolve(null);
              }
            })
            .catch(() => {
              pending -= 1;
              if (pending === 0 && !resolved) resolve(null);
            });
        }
      });

      if (winner) {
        return winner;
      }
    }
  }

  return null;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PROFILE_VAULT_DIR = path.resolve(__dirname, '.data');
const PROFILE_VAULT_FILE = path.join(PROFILE_VAULT_DIR, 'profile-sessions.json');
const CHROMIUM_PROFILES_DIR = path.join(PROFILE_VAULT_DIR, 'chromium-profiles');
let profileVaultCache: ProfileSessionStore | null = null;

function sanitizeVaultDirName(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96) || 'default';
}

function getProfileChromiumDir(vaultId: string): string {
  return path.join(CHROMIUM_PROFILES_DIR, sanitizeVaultDirName(vaultId));
}

function createStagingChromiumDir(prefix: string): string {
  const safePrefix = sanitizeVaultDirName(prefix);
  const dir = path.join(
    CHROMIUM_PROFILES_DIR,
    `_staging_${safePrefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  );
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function cleanChromiumProfileLocks(dir: string): void {
  for (const lockName of ['SingletonLock', 'SingletonSocket', 'SingletonCookie', 'lockfile']) {
    const p = path.join(dir, lockName);
    try {
      if (fs.existsSync(p)) fs.rmSync(p, { force: true });
    } catch {
      // Ignore lock cleanup errors
    }
  }
}

function removeChromiumProfileDir(dir?: string | null): void {
  if (!dir) return;
  try {
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    // Non-fatal cleanup error
  }
}

function promoteStagingChromiumDir(stagingDir: string | undefined, vaultId: string): void {
  if (!stagingDir || !vaultId || !fs.existsSync(stagingDir)) return;
  try {
    fs.mkdirSync(CHROMIUM_PROFILES_DIR, { recursive: true });
    cleanChromiumProfileLocks(stagingDir);
    const targetDir = getProfileChromiumDir(vaultId);
    if (fs.existsSync(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
    fs.renameSync(stagingDir, targetDir);
  } catch {
    // Fallback copy if rename across mount/lock fails
    try {
      const targetDir = getProfileChromiumDir(vaultId);
      fs.cpSync(stagingDir, targetDir, { recursive: true, force: true });
      removeChromiumProfileDir(stagingDir);
    } catch {
      // Ignore non-fatal copy error
    }
  }
}

async function captureTikTokOriginLocalStorage(page: Page): Promise<Record<string, string>> {
  try {
    const raw = await page.evaluate(() => {
      const out: Record<string, string> = {};
      if (window.location.hostname.toLowerCase().includes('tiktok.com')) {
        for (let i = 0; i < window.localStorage.length; i++) {
          const k = window.localStorage.key(i);
          if (k) {
            out[k] = window.localStorage.getItem(k) || '';
          }
        }
      }
      return out;
    });
    return filterTikTokStorageSnapshot(raw);
  } catch {
    return {};
  }
}

async function injectTikTokOriginLocalStorage(
  context: BrowserContext,
  storage?: Record<string, string> | null
): Promise<void> {
  if (!storage || Object.keys(storage).length === 0) return;
  const serialized = Object.entries(storage);
  await context.addInitScript((entries: [string, string][]) => {
    try {
      if (window.location.hostname.toLowerCase().includes('tiktok.com')) {
        for (const [k, v] of entries) {
          if (!window.localStorage.getItem(k)) {
            window.localStorage.setItem(k, v);
          }
        }
      }
    } catch {
      // Ignore origin restrictions
    }
  }, serialized);
}

function loadProfileSessionStore(): ProfileSessionStore {
  if (profileVaultCache) return profileVaultCache;
  try {
    if (fs.existsSync(PROFILE_VAULT_FILE)) {
      const raw = fs.readFileSync(PROFILE_VAULT_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<ProfileSessionStore>;
      if (parsed && parsed.sessions && typeof parsed.sessions === 'object') {
        profileVaultCache = { version: 1, sessions: parsed.sessions };
        return profileVaultCache;
      }
    }
  } catch {
    // Fallback to clean empty vault
  }
  profileVaultCache = createEmptyProfileSessionStore();
  return profileVaultCache;
}

function saveProfileSessionStore(store: ProfileSessionStore): void {
  profileVaultCache = store;
  try {
    fs.mkdirSync(PROFILE_VAULT_DIR, { recursive: true });
    fs.writeFileSync(PROFILE_VAULT_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    // Ignore filesystem errors in constrained sandboxes
  }
}

function saveProfileCookiesToVault(input: {
  vaultId?: string;
  accountKey?: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  userId: string;
  cookies: TikTokCookieEntry[];
  proxyRaw?: string;
  countryCode?: string;
  originLocalStorage?: Record<string, string>;
}) {
  const store = loadProfileSessionStore();
  const updated = upsertIsolatedProfileSession(store, input);
  saveProfileSessionStore(updated.store);
  return updated.record;
}

async function attachFastTikTokRouteBlocking(page: Page): Promise<void> {
  await page.route('**/*', (route) => {
    const resourceType = route.request().resourceType();
    if (resourceType === 'media') {
      return route.abort().catch(() => {});
    }
    return route.continue().catch(() => {});
  });
}

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

const DEFAULT_BROWSER_UA = CHROME_DESKTOP_UA;

interface CachedVideoStream {
  playAddr: string;
  cookie: string;
  expiresAt: number;
}

const videoStreamCache = new Map<string, CachedVideoStream>();
let organicFeedCache: { expiresAt: number; videos: unknown[] } | null = null;
let feedFetchCycle = 0;

const REAL_ORGANIC_SEED_URLS = [
  'https://www.tiktok.com/@tiktok/video/7106594312292453675',
  'https://www.tiktok.com/@zachking/video/6768504823336815877',
  'https://www.tiktok.com/@420doggface208/video/6876424179084709126',
  'https://www.tiktok.com/@khaby.lame/video/7129910099499568390',
  'https://www.tiktok.com/@bellapoarch/video/6862153058223197445',
  'https://www.tiktok.com/@mrbeast/video/7146572296656456965',
];

interface TikWMFeedItem {
  video_id?: string;
  title?: string;
  duration?: number;
  cover?: string;
  origin_cover?: string;
  play?: string;
  digg_count?: number;
  comment_count?: number;
  share_count?: number;
  images?: unknown[];
  author?: {
    unique_id?: string;
    nickname?: string;
  };
  music_info?: {
    title?: string;
  };
}

let tikWmLastRequestAt = 0;
let tikWmQueue: Promise<unknown> = Promise.resolve();

function enqueueTikWmCall<T>(fn: () => Promise<T>): Promise<T> {
  const run = tikWmQueue.then(async () => {
    const waitMs = Math.max(0, tikWmLastRequestAt + 1150 - Date.now());
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    tikWmLastRequestAt = Date.now();
    return fn();
  });
  tikWmQueue = run.catch(() => {});
  return run;
}

async function fetchTikWMTrendingFeed(regions: string[], countPerRegion: number) {
  const rawItems: TikWMFeedItem[] = [];

  for (const region of regions) {
    try {
      const items = await enqueueTikWmCall(async () => {
        const r = await fetch(
          `https://www.tikwm.com/api/feed/list?region=${encodeURIComponent(region)}&count=${countPerRegion}`,
          {
            signal: AbortSignal.timeout(8000),
            headers: { 'User-Agent': DEFAULT_BROWSER_UA },
          }
        );
        if (!r.ok) return [] as TikWMFeedItem[];
        const json = (await r.json()) as { code?: number; data?: TikWMFeedItem[] };
        return Array.isArray(json.data) ? json.data : [];
      });
      rawItems.push(...items);
      if (rawItems.length >= 22) break;
    } catch {
      // Try next region on transient fetch error
    }
  }

  const seenIds = new Set<string>();
  const out: Array<{
    id: string;
    url: string;
    title: string;
    authorHandle: string;
    soundTitle: string;
    thumbnailUrl: string;
    videoSrc: string;
    durationSec: number;
    baseLikes: number;
    baseComments: number;
    userComments: unknown[];
  }> = [];

  for (const item of rawItems) {
    const vid = item.video_id;
    const dur = Number(item.duration || 0);
    const rawThumb = item.origin_cover || item.cover;
    if (
      !vid ||
      seenIds.has(vid) ||
      item.images ||
      !item.play ||
      !rawThumb ||
      dur < 3 ||
      dur > 180
    ) {
      continue;
    }
    seenIds.add(vid);
    const uniqueId = (item.author?.unique_id || 'creator').replace(/[^a-zA-Z0-9._-]/g, '');
    const authorHandle = `@${uniqueId || 'creator'}`;
    const pageUrl = `https://www.tiktok.com/${authorHandle}/video/${vid}`;

    videoStreamCache.set(pageUrl, {
      playAddr: item.play,
      cookie: '',
      expiresAt: Date.now() + 25 * 60_000,
    });

    out.push({
      id: `org_live_${vid}`,
      url: pageUrl,
      title: (item.title || `Видео ${authorHandle}`).trim(),
      authorHandle,
      soundTitle: item.music_info?.title?.trim() || `Оригинальный звук — ${authorHandle}`,
      thumbnailUrl: `/api/proxy-image?url=${encodeURIComponent(rawThumb)}`,
      videoSrc: `/api/proxy-video?pageUrl=${encodeURIComponent(pageUrl)}`,
      durationSec: Math.max(4, Math.min(180, Math.round(dur))),
      baseLikes: Number(item.digg_count) || 1400,
      baseComments: Number(item.comment_count) || 55,
      userComments: [],
    });
  }

  return out;
}

function isAllowedPublicHttpUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host === '::1'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function extractMetaTag(html: string, propertyOrName: string): string | null {
  const regex1 = new RegExp(
    `<meta[^>]+(?:property|name)=["']${propertyOrName}["'][^>]+content=["']([^"']+)["']`,
    'i'
  );
  const regex2 = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${propertyOrName}["']`,
    'i'
  );
  const match = html.match(regex1) || html.match(regex2);
  return match?.[1] ? decodeHtmlEntities(match[1]) : null;
}

function decodeJsonStringField(html: string, fieldName: string): string | null {
  const regex = new RegExp(`"${fieldName}":"((?:[^"\\\\]|\\\\.)*)"`);
  const match = html.match(regex);
  if (!match?.[1]) return null;
  try {
    return JSON.parse(`"${match[1]}"`) as string;
  } catch {
    return match[1].replace(/\\u002F/g, '/');
  }
}

async function fetchTikTokVideoInfo(rawUrl: string) {
  const parsed = isAllowedPublicHttpUrl(rawUrl);
  if (!parsed) return null;

  let targetUrl = parsed.toString();
  if (
    parsed.hostname.toLowerCase().startsWith('vm.') ||
    parsed.hostname.toLowerCase().startsWith('vt.')
  ) {
    try {
      const resolved = await fetch(targetUrl, {
        method: 'HEAD',
        redirect: 'follow',
        signal: AbortSignal.timeout(5000),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
        },
      });
      if (resolved.url) {
        targetUrl = resolved.url.split('?')[0];
      }
    } catch {
      // Keep original URL
    }
  }

  const [pageResult, oembedResult] = await Promise.allSettled([
    fetch(targetUrl, {
      signal: AbortSignal.timeout(7000),
      redirect: 'follow',
      headers: { 'User-Agent': DEFAULT_BROWSER_UA },
    }),
    fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(targetUrl)}`, {
      signal: AbortSignal.timeout(6000),
      headers: {
        Accept: 'application/json',
        'User-Agent': DEFAULT_BROWSER_UA,
      },
    }),
  ]);

  let rawThumb: string | null = null;
  let title: string | null = null;
  let authorHandle: string | null = null;
  let playAddr: string | null = null;

  if (pageResult.status === 'fulfilled' && pageResult.value.ok) {
    const resObj = pageResult.value;
    const setCookieHeader =
      typeof resObj.headers.getSetCookie === 'function'
        ? resObj.headers
            .getSetCookie()
            .map((c) => c.split(';')[0])
            .join('; ')
        : '';
    const html = await resObj.text();
    rawThumb =
      decodeJsonStringField(html, 'originCover') ||
      decodeJsonStringField(html, 'cover') ||
      decodeJsonStringField(html, 'dynamicCover') ||
      extractMetaTag(html, 'og:image');
    title = decodeJsonStringField(html, 'desc') || extractMetaTag(html, 'og:title');
    const uid = decodeJsonStringField(html, 'uniqueId');
    if (uid) authorHandle = uid.startsWith('@') ? uid : `@${uid}`;

    playAddr = decodeJsonStringField(html, 'playAddr');
    if (playAddr) {
      videoStreamCache.set(targetUrl, {
        playAddr,
        cookie: setCookieHeader,
        expiresAt: Date.now() + 15 * 60_000,
      });
    }
  }

  if (oembedResult.status === 'fulfilled' && oembedResult.value.ok) {
    const data = (await oembedResult.value.json()) as {
      title?: string;
      author_name?: string;
      author_unique_id?: string;
      author_url?: string;
      thumbnail_url?: string;
    };
    if (!rawThumb && data.thumbnail_url) rawThumb = data.thumbnail_url;
    if (!title && data.title) title = data.title;
    if (!authorHandle) {
      const h =
        data.author_unique_id ||
        (data.author_url ? data.author_url.match(/@([a-zA-Z0-9._-]+)/)?.[1] : '') ||
        data.author_name;
      if (h) authorHandle = h.startsWith('@') ? h : `@${h}`;
    }
  }

  if (!playAddr) {
    try {
      const tikwmRes = await fetch(
        `https://www.tikwm.com/api/?url=${encodeURIComponent(targetUrl)}`,
        { signal: AbortSignal.timeout(5500), headers: { 'User-Agent': DEFAULT_BROWSER_UA } }
      );
      if (tikwmRes.ok) {
        const tikwmJson = (await tikwmRes.json()) as { code?: number; data?: TikWMFeedItem };
        const d = tikwmJson.data;
        if (d?.play) {
          playAddr = d.play;
          videoStreamCache.set(targetUrl, {
            playAddr: d.play,
            cookie: '',
            expiresAt: Date.now() + 25 * 60_000,
          });
        }
        if (!rawThumb && (d?.origin_cover || d?.cover)) {
          rawThumb = d.origin_cover || d.cover || null;
        }
        if (!title && d?.title) title = d.title;
        if (!authorHandle && d?.author?.unique_id) {
          authorHandle = `@${d.author.unique_id}`;
        }
      }
    } catch {
      // Ignore fallback error
    }
  }

  if (!authorHandle) {
    const urlAuthor = targetUrl.match(/@([a-zA-Z0-9._-]+)/)?.[1];
    authorHandle = urlAuthor ? `@${urlAuthor}` : '@tiktok';
  }

  return {
    ok: true as const,
    url: targetUrl,
    title: title?.trim() || `Видео ${authorHandle}`,
    authorHandle,
    thumbnailUrl: rawThumb ? `/api/proxy-image?url=${encodeURIComponent(rawThumb)}` : null,
    videoSrc: playAddr ? `/api/proxy-video?pageUrl=${encodeURIComponent(targetUrl)}` : undefined,
    rawThumbnailUrl: rawThumb,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json());

  // Fetch real video preview frame, playable video stream URL, title & author
  app.get('/api/video-meta', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const parsed = isAllowedPublicHttpUrl(rawUrl);
    if (!parsed) {
      return res.status(400).json({ ok: false, error: 'Некорректная ссылка на видео' });
    }

    try {
      const isTikTok = parsed.hostname.toLowerCase().includes('tiktok.com');
      if (isTikTok) {
        const info = await fetchTikTokVideoInfo(parsed.toString());
        if (!info) {
          return res.status(422).json({ ok: false, error: 'Не удалось прочитать видео TikTok' });
        }
        return res.json(info);
      }

      const targetUrl = parsed.toString();
      const pageRes = await fetch(targetUrl, {
        signal: AbortSignal.timeout(7000),
        redirect: 'follow',
        headers: { 'User-Agent': DEFAULT_BROWSER_UA },
      });

      const contentType = pageRes.headers.get('content-type') || '';
      if (contentType.startsWith('video/')) {
        return res.json({
          ok: true,
          url: targetUrl,
          isDirectVideo: true,
          videoSrc: targetUrl,
          title: path.basename(parsed.pathname) || 'Видеоролик',
          authorHandle: '@video',
          thumbnailUrl: null,
        });
      }

      if (pageRes.ok && contentType.includes('text/html')) {
        const html = await pageRes.text();
        const ogImage = extractMetaTag(html, 'og:image') || extractMetaTag(html, 'twitter:image');
        const ogTitle = extractMetaTag(html, 'og:title') || extractMetaTag(html, 'twitter:title');
        const authorMatch = targetUrl.match(/@([a-zA-Z0-9._-]+)/);
        const authorHandle = authorMatch ? `@${authorMatch[1]}` : '@creator';

        return res.json({
          ok: true,
          url: targetUrl,
          title: ogTitle?.trim() || 'Видеоролик',
          authorHandle,
          thumbnailUrl: ogImage ? `/api/proxy-image?url=${encodeURIComponent(ogImage)}` : null,
          rawThumbnailUrl: ogImage,
        });
      }

      return res.status(422).json({
        ok: false,
        error: 'Не удалось получить превью по этой ссылке. Попробуйте другую ссылку или загрузите видеофайл.',
      });
    } catch {
      return res.status(502).json({
        ok: false,
        error: 'Сервер видео не ответил вовремя. Можно загрузить видеофайл напрямую для точного кадра.',
      });
    }
  });

  // Stream real TikTok MP4 video with Range header & session cookie forwarding
  app.get('/api/proxy-video', async (req, res) => {
    const pageUrl = typeof req.query.pageUrl === 'string' ? req.query.pageUrl.trim() : '';
    const parsed = isAllowedPublicHttpUrl(pageUrl);
    if (!parsed) {
      return res.status(400).send('Invalid video URL');
    }

    try {
      let cached = videoStreamCache.get(parsed.toString());
      if (!cached || cached.expiresAt < Date.now()) {
        await fetchTikTokVideoInfo(parsed.toString());
        cached = videoStreamCache.get(parsed.toString());
      }
      if (!cached) {
        return res.status(404).send('Video stream unavailable');
      }

      const upstreamHeaders: Record<string, string> = {
        'User-Agent': DEFAULT_BROWSER_UA,
        Referer: 'https://www.tiktok.com/',
      };
      if (cached.cookie) {
        upstreamHeaders.Cookie = cached.cookie;
      }
      if (typeof req.headers.range === 'string') {
        upstreamHeaders.Range = req.headers.range;
      }

      let upstreamRes = await fetch(cached.playAddr, {
        headers: upstreamHeaders,
        signal: AbortSignal.timeout(12000),
      });

      // Refresh cached stream URL once if CDN signature expired
      if (upstreamRes.status === 403 || upstreamRes.status === 410) {
        videoStreamCache.delete(parsed.toString());
        await fetchTikTokVideoInfo(parsed.toString());
        const refreshed = videoStreamCache.get(parsed.toString());
        if (refreshed) {
          const retryHeaders: Record<string, string> = {
            'User-Agent': DEFAULT_BROWSER_UA,
            Referer: 'https://www.tiktok.com/',
          };
          if (refreshed.cookie) retryHeaders.Cookie = refreshed.cookie;
          if (typeof req.headers.range === 'string') retryHeaders.Range = req.headers.range;
          upstreamRes = await fetch(refreshed.playAddr, {
            headers: retryHeaders,
            signal: AbortSignal.timeout(12000),
          });
        }
      }

      if (!upstreamRes.ok && upstreamRes.status !== 206) {
        return res.status(upstreamRes.status).send('Upstream video failed');
      }

      res.status(upstreamRes.status);
      res.setHeader('Content-Type', upstreamRes.headers.get('content-type') || 'video/mp4');
      res.setHeader('Accept-Ranges', 'bytes');
      const contentRange = upstreamRes.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      const contentLength = upstreamRes.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      res.setHeader('Cache-Control', 'public, max-age=900');

      if (!upstreamRes.body) {
        return res.end();
      }

      const nodeStream = Readable.fromWeb(upstreamRes.body as Parameters<typeof Readable.fromWeb>[0]);
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502);
        res.end();
      });
      return nodeStream.pipe(res);
    } catch {
      return res.status(502).send('Video proxy error');
    }
  });

  // Live TikTok organic feed so authorized profiles continuously scroll fresh real videos
  app.get('/api/organic-feed', async (req, res) => {
    const forceRefresh = req.query.refresh === '1';
    if (!forceRefresh && organicFeedCache && organicFeedCache.expiresAt > Date.now()) {
      return res.json({ ok: true, videos: organicFeedCache.videos });
    }

    try {
      const rotatingRegions = [
        'US',
        'GB',
        'DE',
        'FR',
        'CA',
        'AU',
        'ES',
        'IT',
        'NL',
        'PL',
        'TR',
        'BR',
        'JP',
        'KR',
        'ID',
        'MX',
      ];
      const primary = rotatingRegions[feedFetchCycle % rotatingRegions.length];
      const secondary = rotatingRegions[(feedFetchCycle + 5) % rotatingRegions.length];
      feedFetchCycle += 1;

      const trendingVideos = await fetchTikWMTrendingFeed([primary, secondary], 30);

      let videos: unknown[] = trendingVideos;
      if (trendingVideos.length < 6) {
        const results = await Promise.allSettled(
          REAL_ORGANIC_SEED_URLS.map((u) => fetchTikTokVideoInfo(u))
        );
        const seedVideos = results.flatMap((r, idx) => {
          if (r.status !== 'fulfilled' || !r.value || !r.value.thumbnailUrl) return [];
          const v = r.value;
          return [
            {
              id: `org_live_seed_${idx + 1}`,
              url: v.url,
              title: v.title,
              authorHandle: v.authorHandle,
              soundTitle: `Оригинальный звук — ${v.authorHandle}`,
              thumbnailUrl: v.thumbnailUrl,
              videoSrc: v.videoSrc,
              durationSec: 18,
              baseLikes: 1420 + idx * 830,
              baseComments: 64 + idx * 27,
              userComments: [],
            },
          ];
        });
        const existingUrls = new Set(trendingVideos.map((v) => v.url));
        videos = [
          ...trendingVideos,
          ...seedVideos.filter((v) => !existingUrls.has(v.url)),
        ];
      }

      if (videos.length > 0) {
        organicFeedCache = {
          expiresAt: Date.now() + (trendingVideos.length >= 10 ? 45_000 : 12_000),
          videos,
        };
      }

      return res.json({ ok: true, videos });
    } catch {
      return res.json({ ok: true, videos: organicFeedCache?.videos ?? [] });
    }
  });

  // Safe image proxy so TikTok CDN thumbnails render reliably without hotlink blocks
  app.get('/api/proxy-image', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const parsed = isAllowedPublicHttpUrl(rawUrl);
    if (!parsed) {
      return res.status(400).send('Invalid URL');
    }

    try {
      const imgRes = await fetch(parsed.toString(), {
        signal: AbortSignal.timeout(7000),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          Referer: 'https://www.tiktok.com/',
        },
      });
      if (!imgRes.ok) {
        return res.status(imgRes.status).send('Image fetch failed');
      }
      const contentType = imgRes.headers.get('content-type') || '';
      if (!contentType.startsWith('image/')) {
        return res.status(415).send('Not an image');
      }
      const buf = Buffer.from(await imgRes.arrayBuffer());
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.send(buf);
    } catch {
      return res.status(502).send('Proxy error');
    }
  });

  // Lookup public TikTok account display name & avatar strictly (returns 404 if account does not exist)
  app.get('/api/tiktok-account', async (req, res) => {
    const rawUser = typeof req.query.username === 'string' ? req.query.username.trim() : '';
    if (!rawUser) {
      return res.status(400).json({ ok: false, exists: false, error: 'Укажите @username аккаунта TikTok' });
    }
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rawUser)) {
      return res.status(400).json({
        ok: false,
        exists: false,
        error: 'По email нельзя проверить или войти в аккаунт без Session Cookie (sessionid).',
      });
    }

    const cleanHandle = rawUser
      .replace(/^https?:\/\/(?:www\.)?tiktok\.com\/@/i, '')
      .split(/[/?#]/)[0]
      .replace(/^@/, '')
      .replace(/[^a-zA-Z0-9._-]/g, '');

    if (!cleanHandle) {
      return res.status(400).json({ ok: false, exists: false, error: 'Некорректный @username TikTok' });
    }

    const profileUrl = `https://www.tiktok.com/@${cleanHandle}`;
    try {
      const pageRes = await fetch(profileUrl, {
        signal: AbortSignal.timeout(6000),
        headers: {
          'User-Agent': DEFAULT_BROWSER_UA,
          'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
        },
      });
      if (!pageRes.ok) {
        return res.status(404).json({
          ok: false,
          exists: false,
          error: `Аккаунт @${cleanHandle} не найден на сервере TikTok (HTTP ${pageRes.status}).`,
        });
      }

      const html = await pageRes.text();
      const statusMatch = html.match(/"statusCode":(\d+)/);
      const statusCode = statusMatch ? Number(statusMatch[1]) : 0;
      const uniqueId = decodeJsonStringField(html, 'uniqueId');

      if (!uniqueId || statusCode === 10221 || statusCode === 10202) {
        return res.status(404).json({
          ok: false,
          exists: false,
          error: `Аккаунт @${cleanHandle} не существует в TikTok.`,
        });
      }

      const nickname = decodeJsonStringField(html, 'nickname');
      const avatar =
        decodeJsonStringField(html, 'avatarMedium') ||
        decodeJsonStringField(html, 'avatarLarger') ||
        extractMetaTag(html, 'og:image');
      const ogTitle = extractMetaTag(html, 'og:title');
      const displayName =
        nickname ||
        (ogTitle ? ogTitle.replace(/\s*\(@[^)]+\).*$/i, '').trim() : '') ||
        uniqueId;

      return res.json({
        ok: true,
        exists: true,
        verifiedPublic: true,
        username: `@${uniqueId}`,
        displayName,
        avatarUrl: avatar ? `/api/proxy-image?url=${encodeURIComponent(avatar)}` : null,
      });
    } catch {
      return res.status(502).json({
        ok: false,
        exists: false,
        error: 'Не удалось связаться с сервером TikTok для проверки аккаунта.',
      });
    }
  });

  function parseServerSessionCookie(rawInput: string): string {
    const trimmed = rawInput.replace(/\0/g, '').trim();
    if (!trimmed) return '';

    const keepNames = new Set([
      'sessionid',
      'sessionid_ss',
      'sid_tt',
      'uid_tt',
      'uid_tt_ss',
      'sid_guard',
      'passport_csrf_token',
      'ttwid',
      'msToken',
      'mstoken',
      'odin_tt',
      'tt_csrf_token',
      'tt_chain_token',
      'store-idc',
      'store-country-code',
      'store-country-code-src',
      'store-country-sign',
      'tt-target-idc',
      'tt_session_tlb_tag',
      'x-web-secsdk-uid',
      'passport_fe_beating_status',
    ]);

    // 1. JSON cookie export (Cookie-Editor / EditThisCookie / Playwright storageState)
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        const pairs: string[] = [];
        let hasSessionId = false;

        const arraySource = Array.isArray(parsed)
          ? parsed
          : parsed && typeof parsed === 'object' && Array.isArray((parsed as { cookies?: unknown[] }).cookies)
            ? (parsed as { cookies: unknown[] }).cookies
            : null;

        if (arraySource) {
          for (const entry of arraySource) {
            if (!entry || typeof entry !== 'object') continue;
            const rec = entry as { name?: unknown; value?: unknown };
            const name = typeof rec.name === 'string' ? rec.name.trim() : '';
            const value = typeof rec.value === 'string' ? rec.value.trim() : '';
            if (!name || !value) continue;
            if (/^sessionid(_ss)?$/i.test(name) && value.length >= 8) {
              hasSessionId = true;
            }
            if (keepNames.has(name) || keepNames.has(name.toLowerCase())) {
              pairs.push(`${name}=${value}`);
            }
          }
        } else if (parsed && typeof parsed === 'object') {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof v !== 'string' || !v.trim()) continue;
            if (/^sessionid(_ss)?$/i.test(k) && v.trim().length >= 8) {
              hasSessionId = true;
            }
            if (keepNames.has(k) || keepNames.has(k.toLowerCase())) {
              pairs.push(`${k}=${v.trim()}`);
            }
          }
        }

        if (hasSessionId && pairs.length > 0) {
          const hasPrimary = pairs.some((p) => /^sessionid=/i.test(p));
          if (!hasPrimary) {
            const ssPair = pairs.find((p) => /^sessionid_ss=/i.test(p));
            if (ssPair) {
              pairs.unshift(`sessionid=${ssPair.slice('sessionid_ss='.length)}`);
            }
          }
          return pairs.join('; ');
        }
      } catch {
        // Fall through
      }
    }

    // 2. Netscape cookies.txt format
    if (trimmed.includes('\t')) {
      const pairs: string[] = [];
      let hasSessionId = false;
      for (const line of trimmed.split(/\r?\n/)) {
        const t = line.trim();
        if (!t || t.startsWith('#')) continue;
        const cols = t.split('\t');
        if (cols.length >= 7) {
          const name = cols[5].trim();
          const value = cols[6].trim();
          if (/^sessionid(_ss)?$/i.test(name) && value.length >= 8) {
            hasSessionId = true;
          }
          if (name && value && keepNames.has(name.toLowerCase())) {
            pairs.push(`${name}=${value}`);
          }
        }
      }
      if (hasSessionId && pairs.length > 0) {
        const hasPrimary = pairs.some((p) => /^sessionid=/i.test(p));
        if (!hasPrimary) {
          const ssPair = pairs.find((p) => /^sessionid_ss=/i.test(p));
          if (ssPair) {
            pairs.unshift(`sessionid=${ssPair.slice('sessionid_ss='.length)}`);
          }
        }
        return pairs.join('; ');
      }
    }

    // 3. Cookie header or raw token
    const cleaned = trimmed
      .replace(/^cookie:\s*/i, '')
      .replace(/[\r\n]/g, '')
      .trim();
    const sessionMatch = cleaned.match(/(?:^|;\s*)(sessionid(?:_ss)?)=([^;\s]+)/i);
    if (sessionMatch?.[2]) {
      const safePairs = cleaned
        .split(';')
        .map((part: string) => part.trim())
        .filter((part: string) => /^[a-zA-Z0-9_-]+=[^\s;]{1,1024}$/.test(part));
      if (
        sessionMatch[1].toLowerCase() === 'sessionid_ss' &&
        !safePairs.some((p) => /^sessionid=/i.test(p))
      ) {
        safePairs.unshift(`sessionid=${sessionMatch[2]}`);
      }
      return safePairs.join('; ');
    }
    if (/^[a-zA-Z0-9._-]{16,256}$/.test(cleaned) && !cleaned.includes('@')) {
      return `sessionid=${cleaned}`;
    }
    return '';
  }

  interface TikTokAccountInfoPayload {
    message?: string;
    data?: {
      user_id?: string | number;
      user_id_str?: string;
      sec_user_id?: string;
      username?: string;
      screen_name?: string;
      avatar_url?: string;
      description?: string;
      error_code?: number;
    };
  }

  async function enrichTikTokProfileMeta(
    rawHandle: string,
    initialDisplayName: string,
    initialAvatar: string | null
  ): Promise<{ displayName: string; avatarUrl: string | null }> {
    let displayName = initialDisplayName;
    let avatarUrl = initialAvatar;
    if (!avatarUrl && rawHandle && !rawHandle.startsWith('user_')) {
      try {
        const profRes = await fetch(`https://www.tiktok.com/@${encodeURIComponent(rawHandle)}`, {
          signal: AbortSignal.timeout(5000),
          headers: { 'User-Agent': DEFAULT_BROWSER_UA },
        });
        if (profRes.ok) {
          const html = await profRes.text();
          const nick = decodeJsonStringField(html, 'nickname');
          const av =
            decodeJsonStringField(html, 'avatarMedium') ||
            decodeJsonStringField(html, 'avatarLarger');
          if (nick) displayName = nick;
          if (av) avatarUrl = `/api/proxy-image?url=${encodeURIComponent(av)}`;
        }
      } catch {
        // Non-fatal profile enrichment
      }
    }
    return { displayName, avatarUrl };
  }

  async function launchStealthTikTokContext(
    proxy?: {
      serverUrl: string;
      username?: string;
      password?: string;
    },
    options?: {
      deviceScaleFactor?: number;
      userDataDir?: string;
      countryCode?: string;
      seedKey?: string;
      originLocalStorage?: Record<string, string>;
    }
  ): Promise<{
    browser: Browser | null;
    context: BrowserContext;
    page: Page;
    closeBrowser: () => Promise<void>;
  }> {
    const stealthProfile = getStealthProfileForSeed({
      seedKey: options?.seedKey,
      countryCode: options?.countryCode,
    });

    const launchArgs = [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-blink-features=AutomationControlled',
      `--window-size=${stealthProfile.viewport.width},${stealthProfile.viewport.height}`,
      `--lang=${stealthProfile.locale}`,
      '--no-first-run',
      '--no-default-browser-check',
    ];

    let browser: Browser | null = null;
    let context: BrowserContext;

    if (options?.userDataDir) {
      fs.mkdirSync(options.userDataDir, { recursive: true });
      cleanChromiumProfileLocks(options.userDataDir);
      context = await chromium.launchPersistentContext(options.userDataDir, {
        executablePath: CHROMIUM_EXECUTABLE,
        headless: true,
        ignoreDefaultArgs: ['--enable-automation'],
        proxy: proxy
          ? {
              server: proxy.serverUrl,
              username: proxy.username,
              password: proxy.password,
            }
          : undefined,
        args: launchArgs,
        userAgent: stealthProfile.userAgent,
        viewport: stealthProfile.viewport,
        locale: stealthProfile.locale,
        timezoneId: stealthProfile.timezoneId,
        deviceScaleFactor: options?.deviceScaleFactor ?? 1,
        extraHTTPHeaders: {
          'Accept-Language': stealthProfile.acceptLanguage,
        },
      });
    } else {
      browser = await chromium.launch({
        executablePath: CHROMIUM_EXECUTABLE,
        headless: true,
        ignoreDefaultArgs: ['--enable-automation'],
        proxy: proxy
          ? {
              server: proxy.serverUrl,
              username: proxy.username,
              password: proxy.password,
            }
          : undefined,
        args: launchArgs,
      });

      context = await browser.newContext({
        userAgent: stealthProfile.userAgent,
        viewport: stealthProfile.viewport,
        locale: stealthProfile.locale,
        timezoneId: stealthProfile.timezoneId,
        deviceScaleFactor: options?.deviceScaleFactor ?? 1,
        extraHTTPHeaders: {
          'Accept-Language': stealthProfile.acceptLanguage,
        },
      });
    }

    await context.addInitScript((cfg) => {
      try {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      } catch {
        // Ignore
      }
      Object.defineProperty(navigator, 'platform', { get: () => cfg.platform });
      Object.defineProperty(navigator, 'languages', { get: () => cfg.languages });
      Object.defineProperty(navigator, 'language', { get: () => cfg.locale });
      Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => cfg.hardwareConcurrency });
      Object.defineProperty(navigator, 'deviceMemory', { get: () => cfg.deviceMemory });
      Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 0 });

      // Realistic desktop chrome object (avoid minimal { runtime: {} } bot fingerprint)
      const w = window as unknown as { chrome?: Record<string, unknown> };
      if (!w.chrome || !w.chrome.app) {
        w.chrome = {
          runtime: {
            OnInstalledReason: { INSTALL: 'install', UPDATE: 'update', CHROME_UPDATE: 'chrome_update' },
            PlatformOs: { WIN: 'win', MAC: 'mac', LINUX: 'linux' },
            connect: () => undefined,
            sendMessage: () => undefined,
          },
          app: {
            isInstalled: false,
            InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
            RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' },
          },
          csi: () => ({ onloadT: Date.now(), pageT: 420, startE: Date.now() - 500, tran: 15 }),
          loadTimes: () => ({
            commitLoadTime: Date.now() / 1000,
            connectionInfo: 'h2',
            finishDocumentLoadTime: Date.now() / 1000,
            finishLoadTime: Date.now() / 1000,
            firstPaintTime: Date.now() / 1000,
            navigationType: 'Other',
            wasAlternateProtocolAvailable: false,
            wasFetchedViaSpdy: true,
            wasNpnNegotiated: true,
          }),
        };
      }

      // Consistent desktop screen and outer window dimensions
      try {
        Object.defineProperty(window, 'outerWidth', { get: () => cfg.viewport.width });
        Object.defineProperty(window, 'outerHeight', { get: () => cfg.viewport.height + 84 });
        Object.defineProperty(window.screen, 'width', { get: () => cfg.screen.width });
        Object.defineProperty(window.screen, 'height', { get: () => cfg.screen.height });
        Object.defineProperty(window.screen, 'availWidth', { get: () => cfg.screen.width });
        Object.defineProperty(window.screen, 'availHeight', { get: () => cfg.screen.height - 40 });
      } catch {
        // Ignore read-only screen errors
      }

      // Spoof WebGL vendor/renderer to eliminate SwiftShader software-GL bot signature
      const patchWebGl = (proto: WebGLRenderingContext | WebGL2RenderingContext | undefined) => {
        if (!proto || typeof proto.getParameter !== 'function') return;
        const origGetParameter = proto.getParameter;
        proto.getParameter = function (param: number) {
          if (param === 37445) return cfg.webglVendor;
          if (param === 37446) return cfg.webglRenderer;
          return origGetParameter.call(this, param);
        };
      };
      if (typeof WebGLRenderingContext !== 'undefined') {
        patchWebGl(WebGLRenderingContext.prototype);
      }
      if (typeof WebGL2RenderingContext !== 'undefined') {
        patchWebGl(WebGL2RenderingContext.prototype);
      }
    }, stealthProfile);

    await injectTikTokOriginLocalStorage(context, options?.originLocalStorage);

    const existingPages = context.pages();
    const page = existingPages.length > 0 ? existingPages[0] : await context.newPage();

    try {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.setUserAgentOverride', {
        userAgent: stealthProfile.userAgent,
        acceptLanguage: stealthProfile.acceptLanguage,
        platform: stealthProfile.platform,
        userAgentMetadata: buildCdpUserAgentMetadata(stealthProfile),
      });
    } catch {
      // CDP optional fallback
    }

    const closeBrowser = async () => {
      if (browser) {
        await browser.close().catch(() => {});
      } else {
        await context.close().catch(() => {});
      }
    };

    return { browser, context, page, closeBrowser };
  }

  async function resolveVerifiedAccountFromBrowserOrCookie(params: {
    page?: Page;
    context?: BrowserContext;
    cookieHeader: string;
    fallbackHandle?: string;
    capturedLoginData?: TikTokAccountInfoPayload['data'] | null;
  }): Promise<{
    verified: boolean;
    username: string;
    displayName: string;
    avatarUrl: string | null;
    userId: string;
  } | null> {
    let infoJson: TikTokAccountInfoPayload | null = null;
    const infoUrls = [
      'https://www.tiktok.com/passport/web/account/info/?aid=1988',
      'https://www.tiktok.com/passport/web/account/info/?aid=1459',
    ];

    const isSuccessPayload = (payload: TikTokAccountInfoPayload | null) =>
      payload?.message === 'success' &&
      Boolean(
        payload.data &&
          (payload.data.username ||
            Number(payload.data.user_id || payload.data.user_id_str || 0) > 0 ||
            payload.data.sec_user_id)
      );

    if (params.page) {
      for (const pathUrl of ['/passport/web/account/info/?aid=1988', '/passport/web/account/info/?aid=1459']) {
        if (isSuccessPayload(infoJson)) break;
        try {
          infoJson = (await params.page.evaluate(async (u) => {
            const res = await fetch(u, {
              method: 'GET',
              credentials: 'include',
            });
            return await res.json();
          }, pathUrl)) as TikTokAccountInfoPayload;
        } catch {
          infoJson = null;
        }
      }
    }

    if (!isSuccessPayload(infoJson) && params.context) {
      for (const fullUrl of infoUrls) {
        if (isSuccessPayload(infoJson)) break;
        try {
          const ctxRes = await params.context.request.get(fullUrl, { timeout: 8000 });
          if (ctxRes.ok()) {
            infoJson = (await ctxRes.json()) as TikTokAccountInfoPayload;
          }
        } catch {
          infoJson = null;
        }
      }
    }

    if (!isSuccessPayload(infoJson) && params.cookieHeader) {
      for (const fullUrl of infoUrls) {
        if (isSuccessPayload(infoJson)) break;
        try {
          const infoRes = await fetch(fullUrl, {
            method: 'GET',
            signal: AbortSignal.timeout(8000),
            headers: {
              'User-Agent': DEFAULT_BROWSER_UA,
              Referer: 'https://www.tiktok.com/',
              Cookie: params.cookieHeader,
            },
          });
          infoJson = (await infoRes.json()) as TikTokAccountInfoPayload;
        } catch {
          infoJson = null;
        }
      }
    }

    const finalData =
      infoJson?.message === 'success' && infoJson.data
        ? infoJson.data
        : params.capturedLoginData || null;

    if (!finalData) {
      return null;
    }

    const numericUid = Number(finalData.user_id || finalData.user_id_str || 0);
    const hasSessionUser =
      Boolean(finalData.username) || numericUid > 0 || Boolean(finalData.sec_user_id);
    if (!hasSessionUser) {
      return null;
    }

    const rawHandle = (
      finalData.username ||
      (params.fallbackHandle?.startsWith('@')
        ? params.fallbackHandle.slice(1)
        : `user_${finalData.user_id_str || finalData.user_id || 'tiktok'}`)
    ).replace(/^@/, '');

    const initialAvatar = finalData.avatar_url
      ? `/api/proxy-image?url=${encodeURIComponent(finalData.avatar_url)}`
      : null;
    const enriched = await enrichTikTokProfileMeta(
      rawHandle,
      finalData.screen_name || rawHandle,
      initialAvatar
    );

    return {
      verified: true,
      username: `@${rawHandle}`,
      displayName: enriched.displayName,
      avatarUrl: enriched.avatarUrl,
      userId: String(finalData.user_id_str || finalData.user_id || ''),
    };
  }

  // Real TikTok session verification via passport/web/account/info/ (supports sessionid, Cookie header, Cookie-Editor JSON, Netscape cookies.txt)
  app.post('/api/tiktok-auth/verify-cookie', async (req, res) => {
    const rawCookie = typeof req.body?.cookie === 'string' ? req.body.cookie.trim() : '';
    const requestedVaultId =
      typeof req.body?.sessionVaultId === 'string' ? req.body.sessionVaultId.trim() : undefined;
    const accountKey =
      typeof req.body?.accountId === 'string' ? req.body.accountId.trim() : undefined;
    const rawProxy = typeof req.body?.proxy === 'string' ? req.body.proxy.trim() : undefined;
    const preferredCountryCode =
      typeof req.body?.preferredCountryCode === 'string'
        ? req.body.preferredCountryCode.trim().toUpperCase()
        : undefined;

    if (!rawCookie) {
      return res.status(400).json({
        ok: false,
        verifiedAuth: false,
        error: 'Вставьте действующий Session Cookie (sessionid) или JSON из Cookie-Editor.',
      });
    }

    const cookieHeader = parseServerSessionCookie(rawCookie);
    const extractedStorage = extractOriginLocalStorageFromStorageStateJson(rawCookie);
    let parsedJsonEntries: TikTokCookieEntry[] = [];
    if (rawCookie.startsWith('[') || rawCookie.startsWith('{')) {
      try {
        const rawJson = JSON.parse(rawCookie) as unknown;
        const rawList = Array.isArray(rawJson)
          ? rawJson
          : rawJson && typeof rawJson === 'object' && Array.isArray((rawJson as { cookies?: unknown[] }).cookies)
            ? (rawJson as { cookies: unknown[] }).cookies
            : null;
        if (rawList) {
          parsedJsonEntries = rawList
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
            .map((item) => ({
              name: typeof item.name === 'string' ? item.name.trim() : '',
              value: typeof item.value === 'string' ? item.value.trim() : '',
              domain: typeof item.domain === 'string' && item.domain.trim() ? item.domain.trim() : '.tiktok.com',
              path: typeof item.path === 'string' && item.path.trim() ? item.path.trim() : '/',
              expires:
                typeof item.expires === 'number'
                  ? item.expires
                  : typeof item.expirationDate === 'number'
                    ? item.expirationDate
                    : undefined,
              httpOnly: typeof item.httpOnly === 'boolean' ? item.httpOnly : undefined,
              secure: typeof item.secure === 'boolean' ? item.secure : undefined,
              sameSite: (
                item.sameSite === 'Strict' || item.sameSite === 'Lax' || item.sameSite === 'None'
                  ? item.sameSite
                  : item.sameSite === 'no_restriction'
                    ? 'None'
                    : undefined
              ) as 'Strict' | 'Lax' | 'None' | undefined,
            }))
            .filter((c) => Boolean(c.name && c.value));
        }
      } catch {
        // Ignore JSON parse error
      }
    }

    if (!cookieHeader || !/sessionid=[^;\s]{8,}/i.test(cookieHeader)) {
      return res.status(400).json({
        ok: false,
        verifiedAuth: false,
        error:
          'Не найден sessionid в переданных cookie. Вставьте строку sessionid=..., чистый токен или JSON экспорт из Cookie-Editor.',
      });
    }

    try {
      const resolved = await resolveVerifiedAccountFromBrowserOrCookie({ cookieHeader });
      if (!resolved) {
        return res.status(401).json({
          ok: false,
          verifiedAuth: false,
          error:
            'Сервер TikTok отклонил sessionid: сессия недействительна, поддельна или истекла.',
        });
      }

      const entries =
        parsedJsonEntries.length > 0 ? parsedJsonEntries : parseCookieHeaderToEntries(cookieHeader);
      const vaultRecord = saveProfileCookiesToVault({
        vaultId: requestedVaultId,
        accountKey,
        username: resolved.username,
        displayName: resolved.displayName,
        avatarUrl: resolved.avatarUrl,
        userId: resolved.userId,
        cookies: entries,
        proxyRaw: rawProxy,
        countryCode: preferredCountryCode,
        originLocalStorage: extractedStorage,
      });

      return res.json({
        ok: true,
        verifiedAuth: true,
        username: resolved.username,
        displayName: resolved.displayName,
        avatarUrl: resolved.avatarUrl,
        userId: resolved.userId,
        sessionVaultId: vaultRecord.vaultId,
        cookiesCount: vaultRecord.cookiesCount,
        cookiesSavedAt: vaultRecord.savedAt,
        sessionBackup: buildProfileSessionBackup(vaultRecord),
      });
    } catch {
      return res.status(502).json({
        ok: false,
        verifiedAuth: false,
        error: 'Не удалось проверить sessionid на сервере TikTok.',
      });
    }
  });

  // Live check of an isolated per-profile saved session (never mixes cookies between profiles)
  app.post('/api/tiktok-auth/session/verify', async (req, res) => {
    const vaultId =
      typeof req.body?.sessionVaultId === 'string' ? req.body.sessionVaultId.trim() : '';
    if (!vaultId) {
      return res.status(400).json({
        ok: false,
        verifiedAuth: false,
        error: 'У этого профиля ещё нет сохранённых куки.',
      });
    }

    let store = loadProfileSessionStore();
    let record = getIsolatedProfileSession(store, vaultId);
    if (!record || !record.cookieHeader) {
      const restored = restoreIsolatedProfileSessionFromBackup(
        store,
        vaultId,
        req.body?.sessionBackup as Partial<ProfileSessionBackup> | undefined
      );
      if (restored) {
        saveProfileSessionStore(restored.store);
        store = restored.store;
        record = restored.record;
      }
    }
    if (!record || !record.cookieHeader) {
      return res.status(404).json({
        ok: false,
        verifiedAuth: false,
        code: 'MISSING_VAULT',
        error: 'Изолированная сессия профиля не найдена на сервере — войдите заново.',
      });
    }

    try {
      const resolved = await resolveVerifiedAccountFromBrowserOrCookie({
        cookieHeader: record.cookieHeader,
        fallbackHandle: record.username,
      });
      if (!resolved) {
        return res.status(401).json({
          ok: false,
          verifiedAuth: false,
          code: 'SESSION_EXPIRED',
          error: 'Сохранённые куки профиля истекли или были отозваны TikTok. Войдите заново.',
        });
      }

      const updated = saveProfileCookiesToVault({
        vaultId: record.vaultId,
        accountKey: record.accountKey,
        username: resolved.username,
        displayName: resolved.displayName,
        avatarUrl: resolved.avatarUrl,
        userId: resolved.userId,
        cookies: record.cookies,
        proxyRaw: record.proxyRaw,
        countryCode: record.countryCode,
      });

      return res.json({
        ok: true,
        verifiedAuth: true,
        generatedSession: true,
        username: resolved.username,
        displayName: resolved.displayName,
        avatarUrl: resolved.avatarUrl,
        userId: resolved.userId,
        sessionVaultId: updated.vaultId,
        cookiesCount: updated.cookiesCount,
        cookiesSavedAt: updated.savedAt,
        sessionBackup: buildProfileSessionBackup(updated),
      });
    } catch {
      return res.status(502).json({
        ok: false,
        verifiedAuth: false,
        error: 'Не удалось связаться с сервером TikTok для проверки куки профиля.',
      });
    }
  });

  app.delete('/api/tiktok-auth/session/:vaultId', (req, res) => {
    const vaultId = typeof req.params.vaultId === 'string' ? req.params.vaultId.trim() : '';
    if (vaultId) {
      const store = loadProfileSessionStore();
      const nextStore = deleteIsolatedProfileSession(store, vaultId);
      if (nextStore !== store) {
        saveProfileSessionStore(nextStore);
      }
      removeChromiumProfileDir(getProfileChromiumDir(vaultId));
    }
    return res.json({ ok: true });
  });

  interface QrRouteInfo {
    mode: 'custom' | 'auto_proxy' | 'server';
    country: string;
    countryCode: string;
    city: string;
    ip?: string;
    label: string;
  }

  let cachedServerDirectGeo: QrRouteInfo | null = null;
  async function getServerDirectRouteInfo(): Promise<QrRouteInfo> {
    if (cachedServerDirectGeo) return cachedServerDirectGeo;
    try {
      const r = await fetch('http://ip-api.com/json/?fields=status,country,countryCode,city,query', {
        signal: AbortSignal.timeout(3500),
      });
      if (r.ok) {
        const j = (await r.json()) as {
          status?: string;
          country?: string;
          countryCode?: string;
          city?: string;
          query?: string;
        };
        if (j.status === 'success' && j.countryCode) {
          const ruCountry = COUNTRY_RU_NAMES[j.countryCode] || j.country || j.countryCode;
          const city = j.city || '';
          cachedServerDirectGeo = {
            mode: 'server',
            country: ruCountry,
            countryCode: j.countryCode,
            city,
            ip: j.query,
            label: `IP сервера (${ruCountry}, ${j.countryCode}${city ? ` · ${city}` : ''})`,
          };
          return cachedServerDirectGeo;
        }
      }
    } catch {
      // Fallback
    }
    cachedServerDirectGeo = {
      mode: 'server',
      country: 'Великобритания',
      countryCode: 'GB',
      city: 'Лондон',
      label: 'IP сервера (Великобритания, GB)',
    };
    return cachedServerDirectGeo;
  }

  // In-memory live TikTok QR login sessions (real Playwright page on /login/qrcode)
  interface QrLoginSessionRecord {
    id: string;
    browser: Browser | null;
    context: BrowserContext;
    page: Page;
    closeBrowser: () => Promise<void>;
    stagingUserDataDir?: string;
    qrImageDataUrl: string;
    qrToken: string;
    status: 'new' | 'scanned' | 'confirmed' | 'expired' | 'error' | 'refused';
    redirectUrl?: string;
    redirectFollowed?: boolean;
    confirmedAt?: number;
    error?: string;
    errorCodeStr?: string;
    consecutiveErrors: number;
    lastPollSuccessAt: number;
    pollNetworkFailures: number;
    activePollFailures: number;
    lastCheckQrUrls: Map<string, string>;
    sessionCookieObserved?: boolean;
    navigatedAfterLogin?: boolean;
    createdAt: number;
    expiresAt: number;
    assignedProxy?: Omit<VerifiedProxyResult, 'expiresAt' | 'serverUrl'>;
    proxyRaw?: string;
    existingVaultId?: string;
    accountKey?: string;
    routeInfo?: QrRouteInfo;
    capturedAccountData?: TikTokAccountInfoPayload['data'] | null;
    capturedUserHint?: {
      userId?: string;
      username?: string;
      screenName?: string;
    };
    cleanupTimer?: ReturnType<typeof setTimeout>;
    resolvedUser?: {
      username: string;
      displayName: string;
      avatarUrl: string | null;
      userId: string;
      sessionVaultId?: string;
      cookiesCount?: number;
      cookiesSavedAt?: number;
      sessionBackup?: ProfileSessionBackup;
    };
  }
  const activeQrSessions = new Map<string, QrLoginSessionRecord>();
  const recentlyConfirmedQr = new Map<
    string,
    {
      expiresAt: number;
      payload: {
        ok: true;
        status: 'confirmed';
        verifiedAuth: true;
        generatedSession: true;
        username: string;
        displayName: string;
        avatarUrl: string | null;
        userId: string;
        sessionVaultId?: string;
        cookiesCount?: number;
        cookiesSavedAt?: number;
        sessionBackup?: ProfileSessionBackup;
        assignedProxy?: Omit<VerifiedProxyResult, 'expiresAt' | 'serverUrl'>;
        routeInfo?: QrRouteInfo;
      };
    }
  >();

  const closeQrSession = async (sessionId: string, opts?: { keepStagingDir?: boolean }) => {
    const rec = activeQrSessions.get(sessionId);
    if (!rec) return;
    activeQrSessions.delete(sessionId);
    if (rec.cleanupTimer) clearTimeout(rec.cleanupTimer);
    await rec.closeBrowser().catch(() => {});
    if (!opts?.keepStagingDir && rec.stagingUserDataDir) {
      removeChromiumProfileDir(rec.stagingUserDataDir);
    }
  };

  async function launchSingleQrAttempt(
    proxyConfig?: { serverUrl: string; username?: string; password?: string; raw?: string },
    assignedProxy?: Omit<VerifiedProxyResult, 'expiresAt' | 'serverUrl'>,
    options?: {
      timeoutBudgetMs?: number;
      existingVaultId?: string;
      accountKey?: string;
      preferredCountryCode?: string;
    }
  ): Promise<
    | { ok: true; sessionRec: QrLoginSessionRecord }
    | { ok: false; rateLimited: boolean; error: string }
  > {
    let closeBrowserFn: (() => Promise<void>) | null = null;
    const stagingDir = createStagingChromiumDir(options?.existingVaultId || 'qr');
    try {
      const budgetMs = options?.timeoutBudgetMs ?? (proxyConfig ? 11_000 : 10_500);
      const launched = await launchStealthTikTokContext(proxyConfig, {
        deviceScaleFactor: 2,
        userDataDir: stagingDir,
        countryCode: assignedProxy?.countryCode || options?.preferredCountryCode,
        seedKey: options?.existingVaultId || stagingDir,
      });
      closeBrowserFn = launched.closeBrowser;
      const { browser, context, page } = launched;

      await attachFastTikTokRouteBlocking(page);

      let qrBase64 = '';
      let qrInitErrorCode = 0;
      let expireTimeMs = Date.now() + 180_000;
      let sawInitialPoll = false;
      let initialPollOk = false;

      const sessionRec: QrLoginSessionRecord = {
        id: `qr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        browser,
        context,
        page,
        closeBrowser: launched.closeBrowser,
        stagingUserDataDir: stagingDir,
        qrImageDataUrl: '',
        qrToken: '',
        status: 'new',
        consecutiveErrors: 0,
        lastPollSuccessAt: Date.now(),
        pollNetworkFailures: 0,
        activePollFailures: 0,
        lastCheckQrUrls: new Map<string, string>(),
        createdAt: Date.now(),
        expiresAt: expireTimeMs,
        assignedProxy,
        proxyRaw: proxyConfig?.raw || assignedProxy?.raw,
        existingVaultId: options?.existingVaultId,
        accountKey: options?.accountKey,
      };

      page.on('request', (request) => {
        const u = request.url();
        if (u.includes('/passport/web/check_qrconnect/')) {
          const reqToken = extractTokenFromUrl(u);
          if (!sessionRec.qrToken || !reqToken || reqToken === sessionRec.qrToken) {
            try {
              const origin = new URL(u).origin;
              sessionRec.lastCheckQrUrls.set(origin, u);
            } catch {
              // Ignore invalid URL
            }
          }
        }
      });

      page.on('requestfailed', (request) => {
        const u = request.url();
        if (u.includes('/passport/web/check_qrconnect/')) {
          const reqToken = extractTokenFromUrl(u);
          if (!sessionRec.qrToken || !reqToken || reqToken === sessionRec.qrToken) {
            sessionRec.pollNetworkFailures += 1;
          }
        }
      });

      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) {
          const currentUrl = frame.url();
          if (
            currentUrl.includes('tiktok.com') &&
            !currentUrl.includes('/login') &&
            !currentUrl.includes('about:blank')
          ) {
            sessionRec.navigatedAfterLogin = true;
          }
        }
      });

      page.on('response', async (response) => {
        const u = response.url();
        if (u.includes('tiktok.com')) {
          try {
            const headers = await response.headersArray();
            const setCookies = headers
              .filter((h) => h.name.toLowerCase() === 'set-cookie')
              .map((h) => h.value);
            if (hasSessionIdInSetCookieHeaders(setCookies)) {
              sessionRec.sessionCookieObserved = true;
            }
          } catch {
            // Ignore header read failures on closed/navigating requests
          }
        }

        if (u.includes('/passport/web/get_qrcode/')) {
          try {
            const json = (await response.json()) as {
              data?: {
                qrcode?: string;
                token?: string;
                expire_time?: number;
                error_code?: number;
                description?: string;
              };
            };
            // Lock onto the FIRST QR token/image shown to the user; never let silent page retries orphan it
            if (!sessionRec.qrToken && json.data?.token) {
              sessionRec.qrToken = json.data.token.trim();
            }
            if (!qrBase64 && json.data?.qrcode) {
              qrBase64 = json.data.qrcode;
            }
            if (json.data?.expire_time && sessionRec.expiresAt === expireTimeMs) {
              const expMs = Number(json.data.expire_time) * 1000;
              if (Number.isFinite(expMs) && expMs > Date.now() + 15_000) {
                expireTimeMs = expMs;
                sessionRec.expiresAt = Math.min(expMs, Date.now() + 180_000);
              }
            }
            if (!qrInitErrorCode && json.data?.error_code) {
              qrInitErrorCode = Number(json.data.error_code);
            }
          } catch {
            // Ignore non-JSON
          }
        } else if (u.includes('/passport/web/check_qrconnect/')) {
          try {
            const json = (await response.json()) as CheckQrJsonPayload;
            const reqToken = extractTokenFromUrl(u);
            if (sessionRec.qrToken && reqToken && reqToken !== sessionRec.qrToken) {
              return;
            }
            try {
              sessionRec.lastCheckQrUrls.set(new URL(u).origin, u);
            } catch {
              // Ignore invalid URL
            }
            sawInitialPoll = true;
            const result = applyCheckQrConnectResponse(sessionRec, json, u);
            if (!result.ignoredForMismatchedToken && sessionRec.consecutiveErrors === 0) {
              initialPollOk = true;
            }
          } catch {
            // Ignore non-JSON or navigation-interrupted body
          }
        } else if (u.includes('/passport/web/account/info/')) {
          try {
            const json = (await response.json()) as TikTokAccountInfoPayload;
            if (
              json?.message === 'success' &&
              json.data &&
              (json.data.username || json.data.user_id_str || json.data.user_id)
            ) {
              sessionRec.capturedAccountData = json.data;
            }
          } catch {
            // Ignore
          }
        }
      });

      const attemptStartedAt = Date.now();
      await page.goto('https://www.tiktok.com/login/qrcode', {
        waitUntil: 'commit',
        timeout: Math.min(budgetMs, proxyConfig ? 8500 : 10000),
      });

      const extractPaddedCanvasQrDataUrl = async (): Promise<string> => {
        return page
          .evaluate(() => {
            const canvases = Array.from(document.querySelectorAll('canvas'));
            for (const c of canvases) {
              const rect = c.getBoundingClientRect();
              if (c.width < 100 || c.height < 100 || rect.width < 80 || rect.height < 80) continue;
              const ctx = c.getContext('2d');
              if (!ctx) continue;
              const data = ctx.getImageData(0, 0, c.width, c.height).data;
              let hasDark = false;
              let hasLight = false;
              for (let i = 0; i < data.length; i += 16) {
                if (data[i + 3] < 128) continue;
                if (data[i] < 60) hasDark = true;
                else if (data[i] > 200) hasLight = true;
                if (hasDark && hasLight) break;
              }
              if (!hasDark || !hasLight) continue;
              const pad = Math.max(20, Math.round(Math.min(c.width, c.height) * 0.08));
              const out = document.createElement('canvas');
              out.width = c.width + pad * 2;
              out.height = c.height + pad * 2;
              const octx = out.getContext('2d');
              if (!octx) continue;
              octx.fillStyle = '#ffffff';
              octx.fillRect(0, 0, out.width, out.height);
              octx.drawImage(c, pad, pad);
              return out.toDataURL('image/png');
            }
            return '';
          })
          .catch(() => '');
      };

      const overallDeadline = attemptStartedAt + budgetMs;
      let canvasQrDataUrl = '';
      let qrBase64SeenAt = 0;
      let canvasSeenAt = 0;
      let dismissedCookies = false;

      while (Date.now() < overallDeadline && !qrInitErrorCode && sessionRec.status !== 'error') {
        if (!dismissedCookies) {
          const declineBtn = page.getByRole('button', { name: 'Decline optional cookies' });
          if (await declineBtn.isVisible().catch(() => false)) {
            dismissedCookies = true;
            await declineBtn.click({ timeout: 400 }).catch(() => {});
          }
        }

        if (qrBase64 && !qrBase64SeenAt) {
          qrBase64SeenAt = Date.now();
        }

        if (!canvasQrDataUrl) {
          canvasQrDataUrl = await extractPaddedCanvasQrDataUrl();
          if (canvasQrDataUrl) {
            canvasSeenAt = Date.now();
          }
        }

        // Fast exit as soon as crisp <canvas> QR is rendered AND either first poll succeeded or brief 1.1s check elapsed
        if (canvasQrDataUrl && (initialPollOk || Date.now() - canvasSeenAt >= 1100)) {
          break;
        }

        // If <canvas> didn't render within 2.8s of get_qrcode, stop waiting and fall back cleanly
        if (!canvasQrDataUrl && qrBase64SeenAt && Date.now() - qrBase64SeenAt >= 2800 && sawInitialPoll) {
          break;
        }

        await page.waitForTimeout(180);
      }

      if (qrInitErrorCode === 7 || sessionRec.status === 'error') {
        const errMsg =
          sessionRec.error ||
          'TikTok временно ограничил QR-вход с текущего IP (error_code: 7).';
        await closeBrowserFn?.().catch(() => {});
        removeChromiumProfileDir(stagingDir);
        return {
          ok: false,
          rateLimited:
            qrInitErrorCode === 7 ||
            sessionRec.errorCodeStr === 'RATE_LIMITED' ||
            sessionRec.errorCodeStr === 'CAPTCHA_REQUIRED',
          error: errMsg,
        };
      }

      if (!canvasQrDataUrl) {
        canvasQrDataUrl = await extractPaddedCanvasQrDataUrl();
      }

      let qrImageDataUrl =
        canvasQrDataUrl ||
        (qrBase64
          ? qrBase64.startsWith('data:image/')
            ? qrBase64
            : `data:image/png;base64,${qrBase64}`
          : '');
      if (!qrImageDataUrl) {
        const canvas = page.locator('canvas').first();
        if (await canvas.isVisible().catch(() => false)) {
          const buf = await canvas.screenshot({ type: 'png' });
          qrImageDataUrl = `data:image/png;base64,${buf.toString('base64')}`;
        }
      }

      if (!qrImageDataUrl) {
        await closeBrowserFn?.().catch(() => {});
        removeChromiumProfileDir(stagingDir);
        return {
          ok: false,
          rateLimited: false,
          error: 'Не удалось получить QR-код от сервера TikTok. Попробуйте ещё раз или используйте пароль.',
        };
      }

      sessionRec.qrImageDataUrl = qrImageDataUrl;
      sessionRec.cleanupTimer = setTimeout(() => {
        void closeQrSession(sessionRec.id);
      }, 195_000);

      activeQrSessions.set(sessionRec.id, sessionRec);
      return { ok: true, sessionRec };
    } catch {
      await closeBrowserFn?.().catch(() => {});
      removeChromiumProfileDir(stagingDir);
      return {
        ok: false,
        rateLimited: false,
        error: proxyConfig
          ? 'Прокси не ответил или был отклонён при загрузке QR-кода TikTok.'
          : 'Ошибка запуска QR-авторизации TikTok.',
      };
    }
  }

  app.post('/api/tiktok-auth/qr/start', async (req, res) => {
    if (activeQrSessions.size >= 4) {
      const oldest = Array.from(activeQrSessions.values()).sort((a, b) => a.createdAt - b.createdAt)[0];
      if (oldest) await closeQrSession(oldest.id);
    }

    const rawProxy = typeof req.body?.proxy === 'string' ? req.body.proxy.trim() : '';
    const preferredCountryCode =
      typeof req.body?.preferredCountryCode === 'string'
        ? req.body.preferredCountryCode.trim().toUpperCase()
        : '';
    const allowProxyFallback = req.body?.allowProxyFallback === true;
    const existingVaultId =
      typeof req.body?.sessionVaultId === 'string' ? req.body.sessionVaultId.trim() : undefined;
    const accountKey =
      typeof req.body?.accountId === 'string' ? req.body.accountId.trim() : undefined;

    const triedRawProxies: string[] = [];

    if (rawProxy) {
      const parsed = parseServerProxy(rawProxy);
      if (!parsed.valid) {
        return res.status(400).json({ ok: false, error: parsed.error || 'Некорректный формат прокси.' });
      }
      triedRawProxies.push(parsed.raw, parsed.serverUrl, `${parsed.host}:${parsed.port}`);
      const geo = await resolveIpGeo(parsed.host);
      const assignedCustom: Omit<VerifiedProxyResult, 'expiresAt' | 'serverUrl'> = {
        ip: parsed.host,
        port: parsed.port,
        protocol: parsed.protocol,
        country: geo?.country || 'Свой прокси',
        countryCode: geo?.countryCode || 'CUSTOM',
        city: geo?.city || 'Custom Node',
        isp: geo?.isp || 'Custom Proxy',
        latencyMs: 120,
        raw: parsed.raw,
        exactRegionMatch: true,
        requestedCountryCode: geo?.countryCode || preferredCountryCode || undefined,
      };
      const attempt = await launchSingleQrAttempt(
        {
          serverUrl: parsed.serverUrl,
          username: parsed.username,
          password: parsed.password,
          raw: parsed.raw,
        },
        assignedCustom,
        {
          timeoutBudgetMs: allowProxyFallback ? 8000 : 11_500,
          existingVaultId,
          accountKey,
        }
      );
      if (attempt.ok) {
        return res.json({
          ok: true,
          qrSessionId: attempt.sessionRec.id,
          qrImageDataUrl: attempt.sessionRec.qrImageDataUrl,
          expiresAt: attempt.sessionRec.expiresAt,
          status: attempt.sessionRec.status,
          assignedProxy: assignedCustom,
          routeInfo: {
            mode: 'custom' as const,
            country: assignedCustom.country,
            countryCode: assignedCustom.countryCode,
            city: assignedCustom.city,
            ip: assignedCustom.ip,
            label: `Свой прокси ${assignedCustom.ip}:${assignedCustom.port} (${assignedCustom.countryCode})`,
          },
        });
      }

      if (!allowProxyFallback) {
        return res.status(attempt.rateLimited ? 429 : 502).json({
          ok: false,
          code: attempt.rateLimited ? 'RATE_LIMITED' : 'QR_START_FAILED',
          error: attempt.error,
          assignedProxy: assignedCustom,
        });
      }

      // Old auto-picked proxy died: mark dead and immediately fall back within the SAME request
      markProxyDead(parsed.raw);
    }

    // If an explicit country was chosen (other than AUTO), try finding a working proxy in that country within a strict 6.5s budget
    if (preferredCountryCode && preferredCountryCode !== 'AUTO') {
      const regionalWinner = await findWorkingProxyInRegion({
        preferredCountryCode,
        excludeRawProxies: triedRawProxies,
        maxDurationMs: 6500,
      });
      if (regionalWinner) {
        triedRawProxies.push(regionalWinner.raw, regionalWinner.serverUrl, `${regionalWinner.ip}:${regionalWinner.port}`);
        const { expiresAt: _exp, serverUrl: srvUrl, ...assignedAuto } = regionalWinner;
        const proxiedAttempt = await launchSingleQrAttempt(
          { serverUrl: srvUrl, raw: regionalWinner.raw },
          assignedAuto,
          { timeoutBudgetMs: 9000, existingVaultId, accountKey }
        );
        if (proxiedAttempt.ok) {
          const routeInfo: QrRouteInfo = {
            mode: 'auto_proxy',
            country: assignedAuto.country,
            countryCode: assignedAuto.countryCode,
            city: assignedAuto.city,
            ip: assignedAuto.ip,
            label: `Авто-прокси ${assignedAuto.ip}:${assignedAuto.port} (${assignedAuto.countryCode})`,
          };
          proxiedAttempt.sessionRec.routeInfo = routeInfo;
          return res.json({
            ok: true,
            qrSessionId: proxiedAttempt.sessionRec.id,
            qrImageDataUrl: proxiedAttempt.sessionRec.qrImageDataUrl,
            expiresAt: proxiedAttempt.sessionRec.expiresAt,
            status: proxiedAttempt.sessionRec.status,
            assignedProxy: assignedAuto,
            routeInfo,
          });
        }
        markProxyDead(regionalWinner.raw);
      }
    }

    // Fast direct server route (~2.5-4s) so QR reliably renders without multi-proxy stalls
    const directAttempt = await launchSingleQrAttempt(undefined, undefined, {
      timeoutBudgetMs: 10_000,
      existingVaultId,
      accountKey,
    });
    if (directAttempt.ok) {
      const serverRoute = await getServerDirectRouteInfo();
      directAttempt.sessionRec.routeInfo = serverRoute;
      return res.json({
        ok: true,
        qrSessionId: directAttempt.sessionRec.id,
        qrImageDataUrl: directAttempt.sessionRec.qrImageDataUrl,
        expiresAt: directAttempt.sessionRec.expiresAt,
        status: directAttempt.sessionRec.status,
        routeInfo: serverRoute,
      });
    }

    // If direct server IP got rate-limited/captcha, try up to 2 working proxies in region
    if (directAttempt.rateLimited) {
      for (let i = 0; i < 2; i++) {
        const winner = await findWorkingProxyInRegion({
          preferredCountryCode:
            preferredCountryCode && preferredCountryCode !== 'AUTO' ? preferredCountryCode : undefined,
          excludeRawProxies: triedRawProxies,
          maxDurationMs: 6500,
        });
        if (!winner) break;
        triedRawProxies.push(winner.raw, winner.serverUrl, `${winner.ip}:${winner.port}`);
        const { expiresAt: _exp, serverUrl: srvUrl, ...assignedAuto } = winner;
        const proxiedAttempt = await launchSingleQrAttempt(
          { serverUrl: srvUrl, raw: winner.raw },
          assignedAuto,
          { timeoutBudgetMs: 9000, existingVaultId, accountKey }
        );
        if (proxiedAttempt.ok) {
          const routeInfo: QrRouteInfo = {
            mode: 'auto_proxy',
            country: assignedAuto.country,
            countryCode: assignedAuto.countryCode,
            city: assignedAuto.city,
            ip: assignedAuto.ip,
            label: `Авто-прокси ${assignedAuto.ip}:${assignedAuto.port} (${assignedAuto.countryCode})`,
          };
          proxiedAttempt.sessionRec.routeInfo = routeInfo;
          return res.json({
            ok: true,
            qrSessionId: proxiedAttempt.sessionRec.id,
            qrImageDataUrl: proxiedAttempt.sessionRec.qrImageDataUrl,
            expiresAt: proxiedAttempt.sessionRec.expiresAt,
            status: proxiedAttempt.sessionRec.status,
            assignedProxy: assignedAuto,
            routeInfo,
          });
        }
        markProxyDead(winner.raw);
      }
    }

    return res.status(directAttempt.rateLimited ? 429 : 502).json({
      ok: false,
      code: directAttempt.rateLimited ? 'RATE_LIMITED' : 'QR_START_FAILED',
      error: directAttempt.error,
    });
  });

  app.get('/api/tiktok-auth/qr/status', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const cachedConfirmed = recentlyConfirmedQr.get(id);
    if (cachedConfirmed && cachedConfirmed.expiresAt > Date.now()) {
      return res.json(cachedConfirmed.payload);
    }

    const rec = activeQrSessions.get(id);
    if (!rec) {
      return res.status(404).json({
        ok: false,
        status: 'expired',
        error: 'QR-сессия истекла или была закрыта. Нажмите «Обновить QR».',
      });
    }

    if (rec.resolvedUser) {
      const payload = {
        ok: true as const,
        status: 'confirmed' as const,
        verifiedAuth: true as const,
        generatedSession: true as const,
        username: rec.resolvedUser.username,
        displayName: rec.resolvedUser.displayName,
        avatarUrl: rec.resolvedUser.avatarUrl,
        userId: rec.resolvedUser.userId,
        sessionVaultId: rec.resolvedUser.sessionVaultId,
        cookiesCount: rec.resolvedUser.cookiesCount,
        cookiesSavedAt: rec.resolvedUser.cookiesSavedAt,
        sessionBackup: rec.resolvedUser.sessionBackup,
        assignedProxy: rec.assignedProxy,
        routeInfo: rec.routeInfo,
      };
      recentlyConfirmedQr.set(id, { expiresAt: Date.now() + 30_000, payload });
      await closeQrSession(id);
      return res.json(payload);
    }

    if (rec.status === 'error' || rec.status === 'refused') {
      const errMsg =
        rec.error ||
        'TikTok прервал вход по QR-коду. Попробуйте добавить свой прокси или войти через Cookie / JSON.';
      const code = rec.errorCodeStr;
      await closeQrSession(id);
      return res.json({
        ok: false,
        status: 'error',
        verifiedAuth: false,
        code,
        error: errMsg,
      });
    }

    try {
      const readTikTokCookies = async () => {
        const allCookies = await rec.context.cookies();
        const ttCookies = allCookies.filter((c) => c.domain.toLowerCase().includes('tiktok.com'));
        const sess =
          ttCookies.find((c) => c.name === 'sessionid' && c.value && c.value.length >= 8) ||
          ttCookies.find((c) => c.name === 'sessionid_ss' && c.value && c.value.length >= 8);
        const header = ttCookies
          .filter((c) => Boolean(c.value))
          .map((c) => `${c.name}=${c.value}`)
          .join('; ');
        return { sess, header, ttCookies };
      };

      let { sess: sessionCookieObj, header: cookieHeader, ttCookies: qrCookiesList } =
        await readTikTokCookies();

      // Active fallback check_qrconnect probe if page JS polling stalled (e.g. proxy dropped/hung on one endpoint or TikTok replaced QR #1)
      const getCurrentStatus = (): QrLoginSessionRecord['status'] => rec.status;
      if (
        !sessionCookieObj &&
        getCurrentStatus() !== 'confirmed' &&
        Date.now() - rec.lastPollSuccessAt > 2400 &&
        rec.lastCheckQrUrls.size > 0
      ) {
        let gotAnyActiveReply = false;
        for (const checkUrl of rec.lastCheckQrUrls.values()) {
          const curStatus = getCurrentStatus();
          if (curStatus === 'confirmed' || curStatus === 'error' || curStatus === 'refused') {
            break;
          }
          try {
            const probeRes = await rec.context.request.get(checkUrl, { timeout: 4500 });
            if (probeRes.ok()) {
              const probeJson = (await probeRes.json()) as CheckQrJsonPayload;
              gotAnyActiveReply = true;
              rec.activePollFailures = 0;
              const outcome = applyCheckQrConnectResponse(rec, probeJson, checkUrl);
              if (outcome.transitionedTo === 'confirmed' || outcome.transitionedTo === 'scanned') {
                break;
              }
            }
          } catch {
            // Try next regional endpoint
          }
        }
        if (!gotAnyActiveReply) {
          rec.activePollFailures += 1;
          if (rec.activePollFailures >= 3 && rec.pollNetworkFailures >= 4) {
            rec.status = 'error';
            rec.error =
              'Прокси перестал отвечать при ожидании QR-входа. Нажмите «Обновить QR» для подбора нового узла или укажите свой прокси.';
          }
        }

        const updatedStatus = getCurrentStatus();
        if (updatedStatus === 'error' || updatedStatus === 'refused') {
          const errMsg =
            rec.error || 'TikTok прервал вход по QR-коду.';
          const code = rec.errorCodeStr;
          await closeQrSession(id);
          return res.json({
            ok: false,
            status: 'error',
            verifiedAuth: false,
            code,
            error: errMsg,
          });
        }
      }

      // Check DOM/URL fallback signals if page navigated or showed scanned/expired while network listener missed it
      if (!sessionCookieObj && rec.status === 'new') {
        const bodyHint = await rec.page
          .evaluate(() => (document.body?.innerText || '').slice(0, 800))
          .catch(() => '');
        if (/scanned|confirm on your phone|confirm login on/i.test(bodyHint)) {
          rec.status = 'scanned';
        } else if (/qr code expired|code expired/i.test(bodyHint)) {
          rec.status = 'expired';
        }
      }

      // If check_qrconnect returned confirmed (or page navigated after login), perform fast HTTP redirect cookie handoff first
      if ((rec.status === 'confirmed' || rec.navigatedAfterLogin) && !sessionCookieObj) {
        const targetRedirect = resolveTikTokRedirectUrl(rec.redirectUrl);
        if (targetRedirect && !rec.redirectFollowed) {
          rec.redirectFollowed = true;
          try {
            await rec.context.request.get(targetRedirect, {
              timeout: 7500,
              maxRedirects: 8,
            });
          } catch {
            // Fall back to page navigation below
          }
          const afterHttp = await readTikTokCookies();
          sessionCookieObj = afterHttp.sess;
          cookieHeader = afterHttp.header;
          qrCookiesList = afterHttp.ttCookies;

          if (!sessionCookieObj) {
            await rec.page.goto(targetRedirect, { waitUntil: 'commit', timeout: 7000 }).catch(() => {});
            await rec.page.waitForTimeout(800).catch(() => {});
          }
        } else {
          await rec.page.waitForTimeout(600).catch(() => {});
        }
        const recheck = await readTikTokCookies();
        sessionCookieObj = recheck.sess;
        cookieHeader = recheck.header;
        qrCookiesList = recheck.ttCookies;
      }

      if (
        sessionCookieObj ||
        rec.sessionCookieObserved ||
        ((rec.status === 'confirmed' || rec.navigatedAfterLogin) &&
          (cookieHeader || rec.capturedAccountData || rec.capturedUserHint))
      ) {
        const hintFallbackData: TikTokAccountInfoPayload['data'] | null =
          rec.capturedAccountData ||
          (rec.capturedUserHint &&
          (rec.capturedUserHint.username || rec.capturedUserHint.userId)
            ? {
                username: rec.capturedUserHint.username,
                screen_name: rec.capturedUserHint.screenName,
                user_id_str: rec.capturedUserHint.userId,
              }
            : null);

        const verified = await resolveVerifiedAccountFromBrowserOrCookie({
          page: rec.page,
          context: rec.context,
          cookieHeader,
          capturedLoginData: hintFallbackData,
        });

        if (verified) {
          // Give TikTok a brief moment after login redirect to finalize TicketGuard web_protect storage
          await rec.page.waitForTimeout(700).catch(() => {});
          const capturedStorage = await captureTikTokOriginLocalStorage(rec.page);
          const latestQrCookies = await rec.context.cookies('https://www.tiktok.com').catch(() => qrCookiesList);
          const cookiesToStore: TikTokCookieEntry[] =
            latestQrCookies.length > 0
              ? (latestQrCookies.filter((c) => c.domain.toLowerCase().includes('tiktok.com')) as TikTokCookieEntry[])
              : qrCookiesList.length > 0
                ? (qrCookiesList as TikTokCookieEntry[])
                : parseCookieHeaderToEntries(cookieHeader);
          const vaultRecord = saveProfileCookiesToVault({
            vaultId: rec.existingVaultId,
            accountKey: rec.accountKey,
            username: verified.username,
            displayName: verified.displayName,
            avatarUrl: verified.avatarUrl,
            userId: verified.userId,
            cookies: cookiesToStore,
            proxyRaw: rec.proxyRaw || rec.assignedProxy?.raw,
            countryCode: rec.assignedProxy?.countryCode || rec.routeInfo?.countryCode,
            originLocalStorage: Object.keys(capturedStorage).length > 0 ? capturedStorage : undefined,
          });

          const sessionBackup = buildProfileSessionBackup(vaultRecord);
          rec.resolvedUser = {
            ...verified,
            sessionVaultId: vaultRecord.vaultId,
            cookiesCount: vaultRecord.cookiesCount,
            cookiesSavedAt: vaultRecord.savedAt,
            sessionBackup,
          };
          const payload = {
            ok: true as const,
            status: 'confirmed' as const,
            verifiedAuth: true as const,
            generatedSession: true as const,
            username: verified.username,
            displayName: verified.displayName,
            avatarUrl: verified.avatarUrl,
            userId: verified.userId,
            sessionVaultId: vaultRecord.vaultId,
            cookiesCount: vaultRecord.cookiesCount,
            cookiesSavedAt: vaultRecord.savedAt,
            sessionBackup,
            assignedProxy: rec.assignedProxy,
            routeInfo: rec.routeInfo,
          };
          recentlyConfirmedQr.set(id, { expiresAt: Date.now() + 30_000, payload });
          const stagingDirToKeep = rec.stagingUserDataDir;
          await closeQrSession(id, { keepStagingDir: true });
          promoteStagingChromiumDir(stagingDirToKeep, vaultRecord.vaultId);
          return res.json(payload);
        }
      }

      // If TikTok confirmed scan >9s ago yet still did not grant sessionid, surface an honest error instead of hanging forever
      if (rec.status === 'confirmed' && rec.confirmedAt && Date.now() - rec.confirmedAt > 9000) {
        await closeQrSession(id);
        return res.json({
          ok: false,
          status: 'error',
          verifiedAuth: false,
          error:
            'TikTok подтвердил сканирование, но не выдал сессию (возможна проверка безопасности по IP). Добавьте свой прокси или войдите через Cookie / JSON.',
        });
      }

      if (Date.now() > rec.expiresAt || rec.status === 'expired') {
        await closeQrSession(id);
        return res.json({
          ok: true,
          status: 'expired',
          verifiedAuth: false,
          error: 'Время действия QR-кода истекло. Сгенерируйте новый.',
        });
      }

      return res.json({
        ok: true,
        status: rec.status === 'confirmed' ? 'scanned' : rec.status,
        confirming: rec.status === 'confirmed',
        verifiedAuth: false,
      });
    } catch {
      return res.json({
        ok: true,
        status: rec.status === 'confirmed' ? 'scanned' : rec.status,
        confirming: rec.status === 'confirmed',
        verifiedAuth: false,
      });
    }
  });

  app.post('/api/tiktok-auth/qr/cancel', async (req, res) => {
    const id = typeof req.body?.qrSessionId === 'string' ? req.body.qrSessionId.trim() : '';
    if (id) {
      await closeQrSession(id);
    }
    return res.json({ ok: true });
  });

  // Resolve GeoIP (country, city, ISP) for a user-supplied custom proxy so its region is remembered
  app.post('/api/proxy/resolve-geo', async (req, res) => {
    const rawProxy = typeof req.body?.proxy === 'string' ? req.body.proxy.trim() : '';
    if (!rawProxy) {
      return res.status(400).json({ ok: false, error: 'Укажите адрес прокси' });
    }
    const parsed = parseServerProxy(rawProxy);
    if (!parsed.valid) {
      return res.status(400).json({ ok: false, error: parsed.error || 'Некорректный формат прокси' });
    }
    const geo = await resolveIpGeo(parsed.host);
    return res.json({
      ok: true,
      ip: parsed.host,
      port: parsed.port,
      protocol: parsed.protocol,
      raw: parsed.raw,
      geo,
    });
  });

  // Automatically discover, test against TikTok TLS, and pick a live working proxy in the desired/remembered region
  app.post('/api/proxy/find-working', async (req, res) => {
    const countryCode =
      typeof req.body?.countryCode === 'string' ? req.body.countryCode.trim().toUpperCase() : '';
    const excludeProxies = Array.isArray(req.body?.excludeProxies)
      ? req.body.excludeProxies.filter((x: unknown): x is string => typeof x === 'string')
      : [];

    const winner = await findWorkingProxyInRegion({
      preferredCountryCode: countryCode || undefined,
      excludeRawProxies: excludeProxies,
    });

    if (!winner) {
      return res.status(503).json({
        ok: false,
        error: countryCode && countryCode !== 'AUTO'
          ? `Не удалось найти рабочий прокси в регионе ${countryCode} и соседних узлах. Попробуйте другой регион или свой прокси.`
          : 'Сейчас нет доступных рабочих прокси для TikTok в публичном пуле. Повторите попытку или вставьте свой прокси.',
      });
    }

    return res.json({
      ok: true,
      proxy: {
        ip: winner.ip,
        port: winner.port,
        protocol: winner.protocol,
        country: winner.country,
        countryCode: winner.countryCode,
        city: winner.city,
        isp: winner.isp,
        latencyMs: winner.latencyMs,
        raw: winner.raw,
        exactRegionMatch: winner.exactRegionMatch,
        requestedCountryCode: winner.requestedCountryCode,
      },
    });
  });

  // Helper: execute a single Chromium TikTok login attempt through a given proxy (or direct if omitted)
  async function attemptBrowserTikTokLogin(params: {
    login: string;
    password: string;
    proxy?: { serverUrl: string; username?: string; password?: string };
    countryCode?: string;
    seedKey?: string;
  }): Promise<{
    ok: boolean;
    status: number;
    code?: string;
    error: string;
    username?: string;
    displayName?: string;
    avatarUrl?: string | null;
    userId?: string;
    generatedSession?: boolean;
    cookies?: TikTokCookieEntry[];
    cookieHeader?: string;
    originLocalStorage?: Record<string, string>;
    stagingUserDataDir?: string;
  }> {
    let closeBrowserFn: (() => Promise<void>) | null = null;
    const stagingDir = createStagingChromiumDir(params.seedKey || 'pass');
    let keepStagingDir = false;
    try {
      const launched = await launchStealthTikTokContext(params.proxy, {
        userDataDir: stagingDir,
        countryCode: params.countryCode,
        seedKey: params.seedKey || stagingDir,
      });
      closeBrowserFn = launched.closeBrowser;
      const { context, page } = launched;

      await attachFastTikTokRouteBlocking(page);

      let apiLoginErrorCode: number | null = null;
      let apiLoginErrorMsg = '';
      let capturedLoginUserData: TikTokAccountInfoPayload['data'] | null = null;

      page.on('response', async (response) => {
        const u = response.url();
        if (u.includes('/passport/web/')) {
          try {
            const json = (await response.json()) as {
              message?: string;
              data?: TikTokAccountInfoPayload['data'] & {
                error_code?: number;
                description?: string;
              };
            };
            if (json?.message === 'error' && json.data) {
              const codeNum = Number(json.data.error_code || 0) || null;
              if (
                codeNum &&
                (u.includes('login') || u.includes('auth') || u.includes('region'))
              ) {
                apiLoginErrorCode = codeNum;
                apiLoginErrorMsg = String(json.data.description || '');
              }
            } else if (
              json?.message === 'success' &&
              json.data &&
              (u.includes('/user/login') || u.includes('/account/info'))
            ) {
              capturedLoginUserData = json.data;
            }
          } catch {
            // Non-JSON or streamed response
          }
        }
      });

      try {
        await page.goto('https://www.tiktok.com/login/phone-or-email/email', {
          waitUntil: 'domcontentloaded',
          timeout: 12000,
        });
      } catch (navErr) {
        const msg = navErr instanceof Error ? navErr.message : '';
        if (
          params.proxy ||
          /PROXY|TUNNEL|SOCKS|TIMED_OUT|ERR_CONNECTION|ERR_EMPTY_RESPONSE|ERR_SSL/i.test(msg)
        ) {
          return {
            ok: false,
            status: 502,
            code: 'PROXY_CONNECTION_FAILED',
            error: params.proxy
              ? 'Прокси не ответил или был отклонен TikTok.'
              : 'Сервер TikTok не ответил вовремя при открытии формы входа.',
          };
        }
        throw navErr;
      }

      const usernameField = page.getByPlaceholder('Email or username').first();
      await usernameField.waitFor({ state: 'visible', timeout: 7000 });

      const declineBtn = page.getByRole('button', { name: 'Decline optional cookies' });
      if (await declineBtn.isVisible().catch(() => false)) {
        await declineBtn.click({ timeout: 500 }).catch(() => {});
      }

      const passwordField = page.getByPlaceholder('Password').first();
      await page.mouse.move(420, 310, { steps: 6 }).catch(() => {});
      await usernameField.click();
      await usernameField.pressSequentially(params.login, { delay: 32 });
      await page.waitForTimeout(260);
      await passwordField.click();
      await passwordField.pressSequentially(params.password, { delay: 32 });
      await page.waitForTimeout(380);

      const submitBtn = page
        .locator(
          'button[data-e2e="login-button"], form button[type="submit"]:visible, button:has-text("Log in"):visible'
        )
        .first();
      await submitBtn.click({ timeout: 6000 }).catch(async () => {
        await passwordField.press('Enter').catch(() => {});
      });

      const deadline = Date.now() + 9500;
      let generatedSessionCookie = '';
      let capturedCookies: TikTokCookieEntry[] = [];
      let detectedCaptcha = false;
      let detectedVisibleError = '';

      while (Date.now() < deadline) {
        const cookies = await context.cookies('https://www.tiktok.com');
        const ttCookies = cookies.filter((c) => c.domain.toLowerCase().includes('tiktok.com') && Boolean(c.value));
        const sessionCookieObj =
          ttCookies.find((c) => c.name === 'sessionid' && c.value) ||
          ttCookies.find((c) => c.name === 'sessionid_ss' && c.value);

        if (sessionCookieObj) {
          capturedCookies = ttCookies as TikTokCookieEntry[];
          generatedSessionCookie = ttCookies
            .map((c) => `${c.name}=${c.value}`)
            .join('; ');
          break;
        }

        const captchaCount = await page
          .locator('[id*="captcha"], [class*="captcha_verify"], iframe[src*="captcha"]')
          .count()
          .catch(() => 0);
        if (captchaCount > 0 || apiLoginErrorCode === 1105 || /captcha/i.test(apiLoginErrorMsg)) {
          detectedCaptcha = true;
          break;
        }

        const errText = await page
          .locator('[role="alert"], [class*="error"], span[class*="Error"]')
          .allInnerTexts()
          .then((list) => list.join(' ').trim())
          .catch(() => '');

        if (
          apiLoginErrorCode ||
          /doesn.?t exist|incorrect|wrong password|maximum number|verification code|too many attempts/i.test(
            errText
          )
        ) {
          detectedVisibleError = errText || apiLoginErrorMsg;
          break;
        }

        await page.waitForTimeout(320);
      }

      if (generatedSessionCookie) {
        const latestCookies = await context.cookies('https://www.tiktok.com');
        const finalTtCookies = latestCookies.filter(
          (c) => c.domain.toLowerCase().includes('tiktok.com') && Boolean(c.value)
        ) as TikTokCookieEntry[];
        if (finalTtCookies.length >= capturedCookies.length) {
          capturedCookies = finalTtCookies;
        }

        const verified = await resolveVerifiedAccountFromBrowserOrCookie({
          page,
          context,
          cookieHeader: generatedSessionCookie,
          fallbackHandle: params.login,
          capturedLoginData: capturedLoginUserData,
        });
        if (verified) {
          await page.waitForTimeout(700).catch(() => {});
          const capturedStorage = await captureTikTokOriginLocalStorage(page);
          keepStagingDir = true;
          return {
            ok: true,
            status: 200,
            error: '',
            generatedSession: true,
            username: verified.username,
            displayName: verified.displayName,
            avatarUrl: verified.avatarUrl,
            userId: verified.userId,
            cookies: capturedCookies,
            cookieHeader: generatedSessionCookie,
            originLocalStorage: Object.keys(capturedStorage).length > 0 ? capturedStorage : undefined,
            stagingUserDataDir: stagingDir,
          };
        }
      }

      if (detectedCaptcha) {
        return {
          ok: false,
          status: 403,
          code: 'CAPTCHA_REQUIRED',
          error:
            'TikTok запросил графическую капчу на текущем IP. Подключите свой резидентский прокси, войдите по QR-коду с другого устройства или вставьте Cookie.',
        };
      }

      const combinedErr = `${apiLoginErrorCode ?? ''} ${apiLoginErrorMsg} ${detectedVisibleError}`;
      if (apiLoginErrorCode === 1011 || /doesn.?t exist/i.test(combinedErr)) {
        return {
          ok: false,
          status: 401,
          code: 'ACCOUNT_NOT_FOUND',
          error: 'Аккаунт с таким логином или почтой не найден в TikTok.',
        };
      }
      if (apiLoginErrorCode === 1009 || /incorrect|wrong password/i.test(combinedErr)) {
        return {
          ok: false,
          status: 401,
          code: 'INVALID_CREDENTIALS',
          error: 'Неверный логин или пароль от аккаунта TikTok.',
        };
      }
      if (
        apiLoginErrorCode === 7 ||
        apiLoginErrorCode === 1015 ||
        /maximum number|too many/i.test(combinedErr)
      ) {
        return {
          ok: false,
          status: 429,
          code: 'RATE_LIMITED',
          error:
            'TikTok заблокировал вход по паролю с этого IP (код 7 — антибот-защита, пароль может быть верным). Подключите свой резидентский прокси, войдите по QR-коду с другого устройства или вставьте Cookie.',
        };
      }
      if (/verification code|2fa|two-step/i.test(combinedErr)) {
        return {
          ok: false,
          status: 403,
          code: 'TWO_FACTOR_REQUIRED',
          error:
            'TikTok запросил код подтверждения (2FA на почту/SMS). Войдите по QR-коду с другого устройства или вставьте Cookie.',
        };
      }

      return {
        ok: false,
        status: 401,
        code: 'LOGIN_NOT_CONFIRMED',
        error:
          apiLoginErrorMsg ||
          'TikTok не подтвердил вход по паролю. Попробуйте вход по QR-коду с другого устройства, свой прокси или Cookie.',
      };
    } catch {
      return {
        ok: false,
        status: 502,
        code: 'PROXY_CONNECTION_FAILED',
        error: 'Ошибка соединения с TikTok через выбранный прокси.',
      };
    } finally {
      await closeBrowserFn?.().catch(() => {});
      if (!keepStagingDir) {
        removeChromiumProfileDir(stagingDir);
      }
    }
  }

  // Automatic TikTok browser login & isolated per-profile cookie saving with regional proxy failover
  app.post('/api/tiktok-auth/verify-login', async (req, res) => {
    const login = typeof req.body?.login === 'string' ? req.body.login.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    const rawProxy = typeof req.body?.proxy === 'string' ? req.body.proxy.trim() : '';
    const requestedVaultId =
      typeof req.body?.sessionVaultId === 'string' ? req.body.sessionVaultId.trim() : undefined;
    const accountKey =
      typeof req.body?.accountId === 'string' ? req.body.accountId.trim() : undefined;
    const requestedCountry =
      typeof req.body?.preferredCountryCode === 'string'
        ? req.body.preferredCountryCode.trim().toUpperCase()
        : '';
    const autoPickProxy = req.body?.autoPickProxy !== false;
    const autoFailover = req.body?.autoFailover !== false;
    const excludeProxies = Array.isArray(req.body?.excludeProxies)
      ? req.body.excludeProxies.filter((x: unknown): x is string => typeof x === 'string')
      : [];

    if (!login || !password) {
      return res.status(400).json({
        ok: false,
        verifiedAuth: false,
        error: 'Укажите логин (@username / почту) и пароль от TikTok.',
      });
    }

    const triedProxies = new Set<string>(excludeProxies);
    let activePreferredRegion =
      requestedCountry && requestedCountry !== 'AUTO' && requestedCountry !== 'OWN' && requestedCountry !== 'CUSTOM'
        ? requestedCountry
        : '';

    let currentProxyConfig: { serverUrl: string; username?: string; password?: string; raw: string } | undefined;
    let activeAssignedProxy: Omit<VerifiedProxyResult, 'expiresAt' | 'serverUrl'> | undefined;

    if (rawProxy) {
      const parsedProxy = parseServerProxy(rawProxy);
      if (!parsedProxy.valid) {
        return res.status(400).json({
          ok: false,
          verifiedAuth: false,
          error: parsedProxy.error || 'Некорректный формат прокси.',
        });
      }
      currentProxyConfig = {
        serverUrl: parsedProxy.serverUrl,
        username: parsedProxy.username,
        password: parsedProxy.password,
        raw: parsedProxy.raw,
      };
      triedProxies.add(parsedProxy.raw);
      triedProxies.add(parsedProxy.serverUrl);
      if (!activePreferredRegion) {
        const geo = await resolveIpGeo(parsedProxy.host);
        if (geo?.countryCode) {
          activePreferredRegion = geo.countryCode;
        }
      }
    } else if (autoPickProxy) {
      const picked = await findWorkingProxyInRegion({
        preferredCountryCode: activePreferredRegion || undefined,
        excludeRawProxies: Array.from(triedProxies),
        maxDurationMs: 7500,
      });
      if (picked) {
        currentProxyConfig = {
          serverUrl: picked.serverUrl,
          raw: picked.raw,
        };
        activeAssignedProxy = {
          ip: picked.ip,
          port: picked.port,
          protocol: picked.protocol,
          raw: picked.raw,
          country: picked.country,
          countryCode: picked.countryCode,
          city: picked.city,
          isp: picked.isp,
          latencyMs: picked.latencyMs,
          exactRegionMatch: picked.exactRegionMatch,
          requestedCountryCode: activePreferredRegion || undefined,
        };
        if (!activePreferredRegion && picked.countryCode) {
          activePreferredRegion = picked.countryCode;
        }
        triedProxies.add(picked.raw);
        triedProxies.add(`${picked.ip}:${picked.port}`);
      }
    }

    let lastResult = await attemptBrowserTikTokLogin({
      login,
      password,
      countryCode: activePreferredRegion || activeAssignedProxy?.countryCode,
      seedKey: requestedVaultId || accountKey,
      proxy: currentProxyConfig
        ? {
            serverUrl: currentProxyConfig.serverUrl,
            username: currentProxyConfig.username,
            password: currentProxyConfig.password,
          }
        : undefined,
    });

    const isRetryableProxyOrIpError = (code?: string) =>
      code === 'PROXY_CONNECTION_FAILED' || code === 'RATE_LIMITED' || code === 'CAPTCHA_REQUIRED';

    // Automatically rotate to a working proxy in the remembered region when current proxy/IP fails or rate-limits
    const maxFailovers = 2;
    for (let attempt = 0; attempt < maxFailovers; attempt++) {
      if (lastResult.ok || !autoFailover || !isRetryableProxyOrIpError(lastResult.code)) {
        break;
      }

      if (currentProxyConfig?.raw) {
        markProxyDead(currentProxyConfig.raw);
        triedProxies.add(currentProxyConfig.raw);
      }

      const replacement = await findWorkingProxyInRegion({
        preferredCountryCode: activePreferredRegion || undefined,
        excludeRawProxies: Array.from(triedProxies),
        maxDurationMs: 6500,
      });

      if (!replacement) {
        break;
      }

      currentProxyConfig = {
        serverUrl: replacement.serverUrl,
        raw: replacement.raw,
      };
      activeAssignedProxy = {
        ip: replacement.ip,
        port: replacement.port,
        protocol: replacement.protocol,
        raw: replacement.raw,
        country: replacement.country,
        countryCode: replacement.countryCode,
        city: replacement.city,
        isp: replacement.isp,
        latencyMs: replacement.latencyMs,
        exactRegionMatch: replacement.exactRegionMatch,
        requestedCountryCode: activePreferredRegion || undefined,
      };
      if (!activePreferredRegion && replacement.countryCode) {
        activePreferredRegion = replacement.countryCode;
      }
      triedProxies.add(replacement.raw);
      triedProxies.add(`${replacement.ip}:${replacement.port}`);

      lastResult = await attemptBrowserTikTokLogin({
        login,
        password,
        countryCode: activePreferredRegion || replacement.countryCode,
        seedKey: requestedVaultId || accountKey,
        proxy: { serverUrl: replacement.serverUrl },
      });
    }

    if (lastResult.ok && lastResult.username) {
      const cookiesToStore: TikTokCookieEntry[] =
        lastResult.cookies && lastResult.cookies.length > 0
          ? lastResult.cookies
          : lastResult.cookieHeader
            ? parseCookieHeaderToEntries(lastResult.cookieHeader)
            : [];
      const vaultRecord = saveProfileCookiesToVault({
        vaultId: requestedVaultId,
        accountKey,
        username: lastResult.username,
        displayName: lastResult.displayName || lastResult.username.replace(/^@/, ''),
        avatarUrl: lastResult.avatarUrl ?? null,
        userId: lastResult.userId || '',
        cookies: cookiesToStore,
        proxyRaw: currentProxyConfig?.raw || activeAssignedProxy?.raw,
        countryCode: activeAssignedProxy?.countryCode || activePreferredRegion || undefined,
        originLocalStorage: lastResult.originLocalStorage,
      });
      promoteStagingChromiumDir(lastResult.stagingUserDataDir, vaultRecord.vaultId);

      return res.json({
        ok: true,
        verifiedAuth: true,
        generatedSession: Boolean(lastResult.generatedSession),
        username: lastResult.username,
        displayName: lastResult.displayName,
        avatarUrl: lastResult.avatarUrl ?? null,
        userId: lastResult.userId,
        sessionVaultId: vaultRecord.vaultId,
        cookiesCount: vaultRecord.cookiesCount,
        cookiesSavedAt: vaultRecord.savedAt,
        sessionBackup: buildProfileSessionBackup(vaultRecord),
        assignedProxy: activeAssignedProxy,
      });
    }

    return res.status(lastResult.status || 401).json({
      ok: false,
      verifiedAuth: false,
      code: lastResult.code,
      error: lastResult.error,
      assignedProxy: activeAssignedProxy,
    });
  });

  // Bounded concurrency queue for real headless TikTok actions (watch, like, bookmark, comment, follow)
  const MAX_CONCURRENT_TIKTOK_ACTIONS = 2;
  const MAX_PENDING_TIKTOK_ACTIONS = 16;
  let activeTikTokActionsCount = 0;
  const pendingTikTokActionWaiters: Array<() => void> = [];
  const perProfileActionTail = new Map<string, Promise<unknown>>();

  const acquireActionSlot = async (): Promise<boolean> => {
    if (activeTikTokActionsCount < MAX_CONCURRENT_TIKTOK_ACTIONS) {
      activeTikTokActionsCount += 1;
      return true;
    }
    if (pendingTikTokActionWaiters.length >= MAX_PENDING_TIKTOK_ACTIONS) {
      return false;
    }
    await new Promise<void>((resolve) => {
      pendingTikTokActionWaiters.push(resolve);
    });
    activeTikTokActionsCount += 1;
    return true;
  };

  const releaseActionSlot = (): void => {
    activeTikTokActionsCount = Math.max(0, activeTikTokActionsCount - 1);
    const next = pendingTikTokActionWaiters.shift();
    if (next) next();
  };

  const enqueueProfileAction = <T>(vaultId: string, task: () => Promise<T>): Promise<T> => {
    const prev = perProfileActionTail.get(vaultId) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(task);
    const tail = run.catch(() => undefined);
    perProfileActionTail.set(vaultId, tail);
    tail.finally(() => {
      if (perProfileActionTail.get(vaultId) === tail) {
        perProfileActionTail.delete(vaultId);
      }
    });
    return run;
  };

  interface FollowUpActionItem {
    action: 'like' | 'bookmark' | 'comment';
    commentText?: string;
  }

  interface SingleActionStepResult {
    action: RealTikTokActionType;
    ok: boolean;
    executedOnTikTok: boolean;
    code?: string;
    error?: string;
    message: string;
  }

  async function executeSingleBrowserActionRun(params: {
    vaultId: string;
    action: RealTikTokActionType;
    videoUrl: string;
    watchDurationSec?: number;
    commentText?: string;
    followUpActions?: FollowUpActionItem[];
    countryCodeOverride?: string;
    proxyConfig?: { serverUrl: string; username?: string; password?: string; raw?: string };
  }): Promise<{
    ok: boolean;
    executedOnTikTok: boolean;
    action: RealTikTokActionType;
    code?: string;
    error?: string;
    message: string;
    updatedCookiesCount?: number;
    sessionBackup?: ProfileSessionBackup;
    followUpResults?: SingleActionStepResult[];
  }> {
    const store = loadProfileSessionStore();
    const record = getIsolatedProfileSession(store, params.vaultId);
    if (!record || !hasValidSessionCookie(record.cookies)) {
      return {
        ok: false,
        executedOnTikTok: false,
        action: params.action,
        code: 'SESSION_EXPIRED',
        error: 'Сохранённые куки профиля отсутствуют или не содержат sessionid — войдите заново.',
        message: 'Сессия отсутствует',
      };
    }

    const pwCookies = normalizePlaywrightCookies(record.cookies);
    const profileUserDataDir = getProfileChromiumDir(record.vaultId);
    let closeBrowserFn: (() => Promise<void>) | null = null;

    try {
      const launched = await launchStealthTikTokContext(
        params.proxyConfig
          ? {
              serverUrl: params.proxyConfig.serverUrl,
              username: params.proxyConfig.username,
              password: params.proxyConfig.password,
            }
          : undefined,
        {
          userDataDir: profileUserDataDir,
          countryCode: params.countryCodeOverride || record.countryCode,
          seedKey: record.vaultId,
          originLocalStorage: record.originLocalStorage,
        }
      );
      closeBrowserFn = launched.closeBrowser;
      const { context, page } = launched;

      // Isolate cookies strictly to this single profile vault
      await context.addCookies(pwCookies);

      interface ApiSignalRecord {
        responded: boolean;
        statusCode: number | null;
        statusMsg: string | null;
        ticketGuardResult: string | null;
        hasTicketGuardClientData: boolean;
        commentCid: string | null;
        commentShadowBlocked: boolean;
      }

      const makeSignal = (): ApiSignalRecord => ({
        responded: false,
        statusCode: null,
        statusMsg: null,
        ticketGuardResult: null,
        hasTicketGuardClientData: false,
        commentCid: null,
        commentShadowBlocked: false,
      });

      const apiSignals = {
        digg: makeSignal(),
        collect: makeSignal(),
        comment: makeSignal(),
        follow: makeSignal(),
      };

      const recordApiSignal = async (
        target: ApiSignalRecord,
        response: import('playwright-core').Response,
        kind: 'digg' | 'collect' | 'comment' | 'follow'
      ) => {
        try {
          const reqHeaders = (await response
            .request()
            .allHeaders()
            .catch(() => ({}))) as Record<string, string | undefined>;
          const resHeaders = (await response
            .allHeaders()
            .catch(() => ({}))) as Record<string, string | undefined>;
          target.hasTicketGuardClientData = Boolean(
            reqHeaders['tt-ticket-guard-client-data'] || reqHeaders['Tt-Ticket-Guard-Client-Data']
          );
          target.ticketGuardResult =
            resHeaders['tt-ticket-guard-result'] ?? resHeaders['Tt-Ticket-Guard-Result'] ?? null;

          const json = (await response.json()) as {
            status_code?: number;
            statusCode?: number;
            status_msg?: string;
            statusMsg?: string;
            comment?: { cid?: string | number };
          };
          target.responded = true;
          const codeVal =
            typeof json.status_code === 'number'
              ? json.status_code
              : typeof json.statusCode === 'number'
                ? json.statusCode
                : response.ok()
                  ? 0
                  : -1;
          target.statusCode = codeVal;
          target.statusMsg = json.status_msg || json.statusMsg || null;
          if (kind === 'comment' && codeVal === 0) {
            const cid = json.comment?.cid ? String(json.comment.cid) : '';
            target.commentCid = cid || null;
            target.commentShadowBlocked = !cid;
          }
        } catch {
          if (response.ok()) {
            target.responded = true;
            target.statusCode = 0;
          }
        }
      };

      page.on('response', (response) => {
        const u = response.url();
        if (/\/api\/commit\/item\/digg|\/item\/digg/i.test(u)) {
          void recordApiSignal(apiSignals.digg, response, 'digg');
        } else if (/\/api\/commit\/item\/collect|\/item\/collect/i.test(u)) {
          void recordApiSignal(apiSignals.collect, response, 'collect');
        } else if (/\/api\/comment\/publish/i.test(u)) {
          void recordApiSignal(apiSignals.comment, response, 'comment');
        } else if (/\/api\/commit\/follow\/user/i.test(u)) {
          void recordApiSignal(apiSignals.follow, response, 'follow');
        }
      });

      try {
        await page.goto(params.videoUrl, {
          waitUntil: 'domcontentloaded',
          timeout: params.proxyConfig ? 11_500 : 16_000,
        });
      } catch (navErr) {
        const msg = navErr instanceof Error ? navErr.message : '';
        if (/PROXY|TUNNEL|SOCKS|ERR_CONNECTION|ERR_EMPTY_RESPONSE|ERR_SSL|TIMED_OUT|Timeout\s+\d+ms/i.test(msg)) {
          return {
            ok: false,
            executedOnTikTok: false,
            action: params.action,
            code: 'PROXY_FAILED',
            error: params.proxyConfig
              ? 'Прокси не ответил при открытии видео TikTok.'
              : 'Сервер TikTok не ответил при открытии видео.',
            message: 'Ошибка сети / прокси',
          };
        }
        throw navErr;
      }

      // Wait for main video container or hydrated action rail
      await page
        .locator(
          '[data-e2e="feed-video"], [data-e2e="browse-video"], [data-e2e="favorite-icon"], [data-e2e="like-icon"], [data-key-interaction="action_favorite"], video'
        )
        .first()
        .waitFor({ state: 'visible', timeout: 7500 })
        .catch(() => {});

      const dismissOverlays = async () => {
        await page
          .evaluate(() => {
            const banner = document.querySelector('tiktok-cookie-banner') as HTMLElement | null;
            if (banner) {
              const root: ParentNode = banner.shadowRoot || banner;
              const btn = Array.from(root.querySelectorAll('button')).find((b) =>
                /decline|reject|allow all|отклон|принять/i.test(b.textContent || '')
              ) as HTMLElement | undefined;
              if (btn) btn.click();
              banner.style.pointerEvents = 'none';
            }
          })
          .catch(() => {});
        const declineBtn = page.getByRole('button', { name: /Decline optional cookies/i }).first();
        if (await declineBtn.isVisible().catch(() => false)) {
          await declineBtn.click({ timeout: 800 }).catch(() => {});
        }
      };

      await dismissOverlays();
      // Give WebMSSDK & TicketGuard SDK brief time to initialize & sign initial page telemetry
      await page.mouse.move(310 + Math.floor(Math.random() * 80), 260 + Math.floor(Math.random() * 60), { steps: 6 }).catch(() => {});
      await page.waitForTimeout(550);

      let cachedSessionAlive: boolean | null = null;
      let cachedOwnSecUid: string | null = null;
      const getOwnSecUid = async (): Promise<string | null> => {
        if (cachedOwnSecUid) return cachedOwnSecUid;
        try {
          const me = (await page.evaluate(async () => {
            const res = await fetch('/passport/web/account/info/?aid=1988', {
              credentials: 'include',
              signal: AbortSignal.timeout(4500),
            });
            return await res.json();
          })) as { data?: { sec_user_id?: string; user_id_str?: string; user_id?: number; username?: string } } | null;
          if (me?.data?.sec_user_id) {
            cachedOwnSecUid = me.data.sec_user_id;
          }
          if (me?.data?.username || me?.data?.user_id_str || me?.data?.user_id) {
            cachedSessionAlive = true;
          }
        } catch {
          // Non-fatal
        }
        return cachedOwnSecUid;
      };

      const verifyItemListPersistence = async (
        listKind: 'collect' | 'favorite',
        wantPresent: boolean
      ): Promise<boolean | undefined> => {
        const videoId = extractTikTokVideoId(page.url()) || extractTikTokVideoId(params.videoUrl);
        if (!videoId) return undefined;
        const secUid = await getOwnSecUid();
        if (!secUid) return undefined;

        const queryList = async (): Promise<boolean | undefined> => {
          try {
            const check = (await page.evaluate(
              async ({ kind, uid }) => {
                const endpoint =
                  kind === 'collect'
                    ? `https://www.tiktok.com/api/user/collect/item_list/?aid=1988&count=30&cursor=0&secUid=${encodeURIComponent(uid)}`
                    : `https://www.tiktok.com/api/favorite/item_list/?aid=1988&count=20&cursor=0&secUid=${encodeURIComponent(uid)}`;
                const res = await fetch(endpoint, {
                  credentials: 'include',
                  signal: AbortSignal.timeout(4500),
                });
                const json = (await res.json()) as {
                  statusCode?: number;
                  status_code?: number;
                  itemList?: Array<{ id?: string }>;
                };
                return {
                  statusCode:
                    typeof json?.statusCode === 'number'
                      ? json.statusCode
                      : typeof json?.status_code === 'number'
                        ? json.status_code
                        : null,
                  ids: Array.isArray(json?.itemList)
                    ? json.itemList.map((item) => String(item?.id || '')).filter(Boolean)
                    : null,
                };
              },
              { kind: listKind, uid: secUid }
            )) as { statusCode: number | null; ids: string[] | null };

            if (check.statusCode === 0 && Array.isArray(check.ids)) {
              const isPresent = check.ids.includes(videoId);
              return isPresent === wantPresent;
            }
          } catch {
            // Fall back if list endpoint could not be queried
          }
          return undefined;
        };

        await page.waitForTimeout(750);
        const firstPass = await queryList();
        if (firstPass === true) return true;
        await page.waitForTimeout(1100);
        const secondPass = await queryList();
        return secondPass !== undefined ? secondPass : firstPass;
      };

      const isSessionStillValidOnTikTok = async (): Promise<boolean> => {
        const hasProfileIcon = (await page.locator('[data-e2e="profile-icon"]').count().catch(() => 0)) > 0;
        if (hasProfileIcon) return true;
        if (cachedSessionAlive !== null) return cachedSessionAlive;
        try {
          const check = await context.request.get('https://www.tiktok.com/passport/web/account/info/', {
            timeout: 4000,
          });
          if (check.ok()) {
            const json = (await check.json()) as { data?: { user_id_str?: string; user_id?: number; username?: string; sec_user_id?: string } };
            if (json?.data?.sec_user_id && !cachedOwnSecUid) {
              cachedOwnSecUid = json.data.sec_user_id;
            }
            cachedSessionAlive = Boolean(json?.data?.username || json?.data?.user_id_str || json?.data?.user_id);
            return cachedSessionAlive;
          }
        } catch {
          // Non-fatal fallback
        }
        cachedSessionAlive = false;
        return false;
      };

      const detectPageBlockers = async () => {
        const captchaCount = await page
          .locator('[id*="captcha"], [class*="captcha_verify"], iframe[src*="captcha"]')
          .count()
          .catch(() => 0);
        let loginModalVisible = await page
          .locator('[data-e2e="login-modal"]')
          .first()
          .isVisible()
          .catch(() => false);
        let loginGateWithAliveSession = false;
        if (loginModalVisible) {
          const sessionAlive = await isSessionStillValidOnTikTok();
          if (sessionAlive) {
            // Try closing dismissible guest/age login prompt when cookies are actually alive
            const closeBtn = page
              .locator('[data-e2e="modal-close-inner-button"], [data-e2e="login-modal"] [aria-label="Close"]')
              .first();
            if (await closeBtn.isVisible().catch(() => false)) {
              await closeBtn.click({ timeout: 1000 }).catch(() => {});
              await page.waitForTimeout(250);
              loginModalVisible = await page
                .locator('[data-e2e="login-modal"]')
                .first()
                .isVisible()
                .catch(() => false);
            }
            if (loginModalVisible) {
              loginModalVisible = false;
              loginGateWithAliveSession = true;
            }
          }
        }
        const videoUnavailable = await page
          .evaluate(() =>
            /video currently unavailable|видео.*недоступно|couldn't find this account|content isn't available/i.test(
              document.body?.innerText || ''
            )
          )
          .catch(() => false);
        return {
          captchaVisible: captchaCount > 0,
          loginModalVisible,
          loginGateWithAliveSession,
          videoUnavailable,
        };
      };

      const clickTargetReliably = async (loc: import('playwright-core').Locator) => {
        await dismissOverlays();
        await loc.scrollIntoViewIfNeeded().catch(() => {});
        const box = await loc.boundingBox().catch(() => null);
        if (box) {
          const targetX = box.x + box.width * (0.42 + Math.random() * 0.16);
          const targetY = box.y + box.height * (0.42 + Math.random() * 0.16);
          await page.mouse.move(targetX, targetY, { steps: 7 }).catch(() => {});
          await page.waitForTimeout(90 + Math.floor(Math.random() * 110));
        }
        try {
          await loc.click({ timeout: 4000 });
        } catch {
          await dismissOverlays();
          await page.waitForTimeout(250);
          await loc.click({ timeout: 4000 }).catch(() => {});
        }
      };

      const waitAndFindVisibleTarget = async (
        selector: string,
        timeoutMs = 10_000
      ): Promise<{
        locator: import('playwright-core').Locator | null;
        blocker: {
          captchaVisible: boolean;
          loginModalVisible: boolean;
          loginGateWithAliveSession: boolean;
          videoUnavailable: boolean;
        } | null;
      }> => {
        const deadline = Date.now() + timeoutMs;
        const candidates = page.locator(selector);
        while (Date.now() < deadline) {
          await dismissOverlays();
          const blocker = await detectPageBlockers();
          if (
            blocker.captchaVisible ||
            blocker.loginModalVisible ||
            blocker.loginGateWithAliveSession ||
            blocker.videoUnavailable
          ) {
            return { locator: null, blocker };
          }
          const count = await candidates.count().catch(() => 0);
          for (let idx = 0; idx < Math.min(count, 6); idx++) {
            const item = candidates.nth(idx);
            if (await item.isVisible().catch(() => false)) {
              return { locator: item, blocker: null };
            }
          }
          await page.waitForTimeout(350);
        }
        const finalBlocker = await detectPageBlockers();
        if (
          finalBlocker.captchaVisible ||
          finalBlocker.loginModalVisible ||
          finalBlocker.loginGateWithAliveSession ||
          finalBlocker.videoUnavailable
        ) {
          return { locator: null, blocker: finalBlocker };
        }
        return { locator: null, blocker: null };
      };

      const initialBlockers = await detectPageBlockers();
      if (
        initialBlockers.captchaVisible ||
        initialBlockers.loginModalVisible ||
        initialBlockers.loginGateWithAliveSession ||
        initialBlockers.videoUnavailable
      ) {
        const classified = classifyTikTokActionOutcome({
          action: params.action,
          captchaVisible: initialBlockers.captchaVisible,
          loginModalVisible: initialBlockers.loginModalVisible,
          loginGateWithAliveSession: initialBlockers.loginGateWithAliveSession,
          videoUnavailable: initialBlockers.videoUnavailable,
        });
        return {
          ok: false,
          executedOnTikTok: false,
          action: params.action,
          code: classified.code,
          error: classified.error,
          message: classified.message,
        };
      }

      const performInteractiveStep = async (
        stepAction: RealTikTokActionType,
        stepCommentText?: string
      ): Promise<SingleActionStepResult> => {
        if (stepAction === 'watch') {
          const targetSec = Math.max(3, Math.min(12, Math.round(params.watchDurationSec ?? 5)));
          const foundVideo = await waitAndFindVisibleTarget('video', 9000);
          if (foundVideo.blocker) {
            const c = classifyTikTokActionOutcome({
              action: 'watch',
              captchaVisible: foundVideo.blocker.captchaVisible,
              loginModalVisible: foundVideo.blocker.loginModalVisible,
              loginGateWithAliveSession: foundVideo.blocker.loginGateWithAliveSession,
              videoUnavailable: foundVideo.blocker.videoUnavailable,
            });
            return { action: 'watch', ok: c.ok, executedOnTikTok: c.executedOnTikTok, code: c.code, error: c.error, message: c.message };
          }
          const hasVideo = foundVideo.locator !== null || (await page.locator('video').count().catch(() => 0)) > 0;
          if (!hasVideo) {
            const c = classifyTikTokActionOutcome({ action: 'watch', buttonFound: false });
            return { action: 'watch', ok: false, executedOnTikTok: false, code: c.code, error: c.error, message: c.message };
          }

          // Real user activation click on safe header/container area (unlocks autoplay & AudioContext without pausing active playback)
          await page.mouse.move(140, 120, { steps: 5 }).catch(() => {});
          await page.mouse.click(80, 90).catch(() => {});

          const startSnapshot = await page
            .evaluate(async () => {
              const v = document.querySelector('video');
              if (!v) return { paused: true, currentTime: 0 };
              if (v.paused) {
                v.muted = true;
                await v.play().catch(() => {});
              }
              return { paused: v.paused, currentTime: v.currentTime };
            })
            .catch(() => ({ paused: true, currentTime: 0 }));

          if (startSnapshot.paused && foundVideo.locator) {
            await clickTargetReliably(foundVideo.locator);
            await page
              .evaluate(async () => {
                const v = document.querySelector('video');
                if (v && v.paused) {
                  v.muted = true;
                  await v.play().catch(() => {});
                }
              })
              .catch(() => {});
          }

          const firstHalfMs = Math.max(1000, Math.round((targetSec * 1000) / 2));
          await page.mouse.move(460, 340, { steps: 8 }).catch(() => {});
          await page.waitForTimeout(firstHalfMs);
          await page.mouse.move(510, 390, { steps: 7 }).catch(() => {});
          await page.waitForTimeout(Math.max(1000, targetSec * 1000 - firstHalfMs));

          const playbackStats = await page
            .evaluate((initialTime: number) => {
              const v = document.querySelector('video');
              if (!v) return { played: false, currentTime: 0, advancedSec: 0 };
              const advancedSec = Math.max(0, v.currentTime - initialTime);
              const played = (!v.paused && v.currentTime > 0.4) || advancedSec >= 1.2 || (v.readyState >= 2 && v.currentTime > 0.5);
              return {
                played,
                currentTime: v.currentTime,
                advancedSec,
              };
            }, startSnapshot.currentTime)
            .catch(() => ({ played: false, currentTime: 0, advancedSec: 0 }));

          const postWatchBlockers = await detectPageBlockers();
          const c = classifyTikTokActionOutcome({
            action: 'watch',
            captchaVisible: postWatchBlockers.captchaVisible,
            loginModalVisible: postWatchBlockers.loginModalVisible,
            loginGateWithAliveSession: postWatchBlockers.loginGateWithAliveSession,
            videoUnavailable: postWatchBlockers.videoUnavailable,
            buttonFound: true,
            videoPlayed: playbackStats.played,
            watchedSeconds: Math.max(
              playbackStats.played ? targetSec : 0,
              Math.round(playbackStats.advancedSec || playbackStats.currentTime)
            ),
          });
          return {
            action: 'watch',
            ok: c.ok,
            executedOnTikTok: c.executedOnTikTok,
            code: c.code,
            error: c.error,
            message: c.message,
          };
        }

        if (stepAction === 'like' || stepAction === 'unlike') {
          apiSignals.digg = makeSignal();
          const { locator: likeLoc, blocker } = await waitAndFindVisibleTarget(
            '[data-e2e="like-icon"]:visible, [data-e2e="browse-like-icon"]:visible, [data-key-interaction="action_like"]:visible, [role="button"][aria-label*="Like video" i]:visible, [role="button"][aria-label*="Unlike" i]:visible, button[aria-label*="Like video" i]:visible',
            10_000
          );
          if (blocker) {
            const c = classifyTikTokActionOutcome({
              action: stepAction,
              captchaVisible: blocker.captchaVisible,
              loginModalVisible: blocker.loginModalVisible,
              loginGateWithAliveSession: blocker.loginGateWithAliveSession,
              videoUnavailable: blocker.videoUnavailable,
            });
            return { action: stepAction, ...c };
          }
          if (!likeLoc) {
            const c = classifyTikTokActionOutcome({ action: stepAction, buttonFound: false });
            return { action: stepAction, ...c };
          }

          const readLikedState = () =>
            likeLoc
              .evaluate((el) => {
                const btn = el.closest('button, [role="button"]') || el;
                if (btn.getAttribute('aria-pressed') === 'true') return true;
                const aria = (btn.getAttribute('aria-label') || el.getAttribute('aria-label') || '').toLowerCase();
                if (/unlike|remove like|убрать лайк/.test(aria)) return true;
                const svg = el.querySelector('svg') || el;
                const fill = window.getComputedStyle(svg).color + ' ' + (svg.getAttribute('fill') || '');
                return /254,\s*44,\s*85|#fe2c55|255,\s*59,\s*92|#ff3b5c/i.test(fill);
              })
              .catch(() => false);

          const beforeLiked = await readLikedState();
          const wantLiked = stepAction === 'like';
          if (beforeLiked === wantLiked) {
            return {
              action: stepAction,
              ok: true,
              executedOnTikTok: true,
              message: wantLiked ? 'Лайк уже стоит на TikTok' : 'Лайк уже снят на TikTok',
            };
          }

          await clickTargetReliably(likeLoc);
          for (let i = 0; i < 14; i++) {
            await page.waitForTimeout(280);
            const postBlockers = await detectPageBlockers();
            if (postBlockers.captchaVisible || postBlockers.loginModalVisible || postBlockers.loginGateWithAliveSession) {
              const c = classifyTikTokActionOutcome({
                action: stepAction,
                captchaVisible: postBlockers.captchaVisible,
                loginModalVisible: postBlockers.loginModalVisible,
                loginGateWithAliveSession: postBlockers.loginGateWithAliveSession,
              });
              return { action: stepAction, ...c };
            }
            if (apiSignals.digg.responded) break;
          }
          const afterLiked = await readLikedState();
          const postBlockers = await detectPageBlockers();
          const likeApiOk = apiSignals.digg.responded && apiSignals.digg.statusCode === 0;
          const persistedLiked =
            likeApiOk || afterLiked === wantLiked
              ? await verifyItemListPersistence('favorite', wantLiked)
              : undefined;
          const c = classifyTikTokActionOutcome({
            action: stepAction,
            captchaVisible: postBlockers.captchaVisible,
            loginModalVisible: postBlockers.loginModalVisible,
            loginGateWithAliveSession: postBlockers.loginGateWithAliveSession,
            videoUnavailable: postBlockers.videoUnavailable,
            apiStatusCode: apiSignals.digg.statusCode,
            apiStatusMsg: apiSignals.digg.statusMsg,
            apiRespondedOk: likeApiOk,
            domStateConfirmed: afterLiked === wantLiked,
            persistedConfirmed: persistedLiked,
            ticketGuardResult: apiSignals.digg.ticketGuardResult,
            hasTicketGuardClientData: apiSignals.digg.hasTicketGuardClientData,
            buttonFound: true,
          });
          return { action: stepAction, ...c };
        }

        if (stepAction === 'bookmark' || stepAction === 'unbookmark') {
          apiSignals.collect = makeSignal();
          const { locator: favLoc, blocker } = await waitAndFindVisibleTarget(
            '[data-e2e="favorite-icon"]:visible, [data-e2e="browse-favorite-icon"]:visible, [data-key-interaction="action_favorite"]:visible, [data-e2e="undefined-icon"]:visible, [role="button"][aria-label*="Favorite" i]:visible, button[aria-label*="Favorite" i]:visible, [role="button"][aria-label*="Bookmark" i]:visible, button[aria-label*="Bookmark" i]:visible, [role="button"][aria-label*="избран" i]:visible',
            10_000
          );
          if (blocker) {
            const c = classifyTikTokActionOutcome({
              action: stepAction,
              captchaVisible: blocker.captchaVisible,
              loginModalVisible: blocker.loginModalVisible,
              loginGateWithAliveSession: blocker.loginGateWithAliveSession,
              videoUnavailable: blocker.videoUnavailable,
            });
            return { action: stepAction, ...c };
          }
          if (!favLoc) {
            const c = classifyTikTokActionOutcome({ action: stepAction, buttonFound: false });
            return { action: stepAction, ...c };
          }

          const readBookmarkedState = () =>
            favLoc
              .evaluate((el) => {
                const btn = el.closest('button, [role="button"]') || el;
                if (btn.getAttribute('aria-pressed') === 'true') return true;
                const aria = (btn.getAttribute('aria-label') || el.getAttribute('aria-label') || '').toLowerCase();
                if (/remove from favorites|remove bookmark|убрать из избран|удалить из избран/.test(aria)) return true;
                const svg = el.querySelector('svg') || el;
                const fill = window.getComputedStyle(svg).color + ' ' + (svg.getAttribute('fill') || '');
                return /250,\s*206,\s*21|#face15/i.test(fill);
              })
              .catch(() => false);

          const beforeBookmarked = await readBookmarkedState();
          const wantBookmarked = stepAction === 'bookmark';
          if (beforeBookmarked === wantBookmarked) {
            return {
              action: stepAction,
              ok: true,
              executedOnTikTok: true,
              message: wantBookmarked ? 'Видео уже в закладках TikTok' : 'Видео уже удалено из закладок TikTok',
            };
          }

          await clickTargetReliably(favLoc);
          for (let i = 0; i < 14; i++) {
            await page.waitForTimeout(280);
            const postBlockers = await detectPageBlockers();
            if (postBlockers.captchaVisible || postBlockers.loginModalVisible || postBlockers.loginGateWithAliveSession) {
              const c = classifyTikTokActionOutcome({
                action: stepAction,
                captchaVisible: postBlockers.captchaVisible,
                loginModalVisible: postBlockers.loginModalVisible,
                loginGateWithAliveSession: postBlockers.loginGateWithAliveSession,
              });
              return { action: stepAction, ...c };
            }
            if (apiSignals.collect.responded) break;
          }
          const afterBookmarked = await readBookmarkedState();
          const postBlockers = await detectPageBlockers();
          const collectApiOk = apiSignals.collect.responded && apiSignals.collect.statusCode === 0;
          const persistedBookmarked =
            collectApiOk || afterBookmarked === wantBookmarked
              ? await verifyItemListPersistence('collect', wantBookmarked)
              : undefined;
          const c = classifyTikTokActionOutcome({
            action: stepAction,
            captchaVisible: postBlockers.captchaVisible,
            loginModalVisible: postBlockers.loginModalVisible,
            loginGateWithAliveSession: postBlockers.loginGateWithAliveSession,
            videoUnavailable: postBlockers.videoUnavailable,
            apiStatusCode: apiSignals.collect.statusCode,
            apiStatusMsg: apiSignals.collect.statusMsg,
            apiRespondedOk: collectApiOk,
            domStateConfirmed: afterBookmarked === wantBookmarked,
            persistedConfirmed: persistedBookmarked,
            ticketGuardResult: apiSignals.collect.ticketGuardResult,
            hasTicketGuardClientData: apiSignals.collect.hasTicketGuardClientData,
            buttonFound: true,
          });
          return { action: stepAction, ...c };
        }

        if (stepAction === 'follow' || stepAction === 'unfollow') {
          apiSignals.follow = makeSignal();
          const { locator: followLoc, blocker } = await waitAndFindVisibleTarget(
            '[data-e2e="feed-follow"]:visible, [data-e2e="browse-follow"]:visible, [data-e2e="follow-button"]:visible, [data-key-interaction="action_follow"]:visible',
            10_000
          );
          if (blocker) {
            const c = classifyTikTokActionOutcome({
              action: stepAction,
              captchaVisible: blocker.captchaVisible,
              loginModalVisible: blocker.loginModalVisible,
              loginGateWithAliveSession: blocker.loginGateWithAliveSession,
              videoUnavailable: blocker.videoUnavailable,
            });
            return { action: stepAction, ...c };
          }
          if (!followLoc) {
            const c = classifyTikTokActionOutcome({ action: stepAction, buttonFound: false });
            return { action: stepAction, ...c };
          }

          const readFollowingState = () =>
            followLoc
              .evaluate((el) => {
                const txt = `${el.textContent || ''} ${el.getAttribute('aria-label') || ''}`.toLowerCase();
                return /following|friends|подписк|в друзьях/.test(txt);
              })
              .catch(() => false);

          const beforeFollowing = await readFollowingState();
          const wantFollowing = stepAction === 'follow';
          if (beforeFollowing === wantFollowing) {
            return {
              action: stepAction,
              ok: true,
              executedOnTikTok: true,
              message: wantFollowing ? 'Подписка уже оформлена на TikTok' : 'Подписка уже снята на TikTok',
            };
          }

          await clickTargetReliably(followLoc);
          for (let i = 0; i < 14; i++) {
            await page.waitForTimeout(280);
            const postBlockers = await detectPageBlockers();
            if (postBlockers.captchaVisible || postBlockers.loginModalVisible || postBlockers.loginGateWithAliveSession) {
              const c = classifyTikTokActionOutcome({
                action: stepAction,
                captchaVisible: postBlockers.captchaVisible,
                loginModalVisible: postBlockers.loginModalVisible,
                loginGateWithAliveSession: postBlockers.loginGateWithAliveSession,
              });
              return { action: stepAction, ...c };
            }
            if (apiSignals.follow.responded) break;
          }
          const afterFollowing = await readFollowingState();
          const postBlockers = await detectPageBlockers();
          const c = classifyTikTokActionOutcome({
            action: stepAction,
            captchaVisible: postBlockers.captchaVisible,
            loginModalVisible: postBlockers.loginModalVisible,
            loginGateWithAliveSession: postBlockers.loginGateWithAliveSession,
            videoUnavailable: postBlockers.videoUnavailable,
            apiStatusCode: apiSignals.follow.statusCode,
            apiStatusMsg: apiSignals.follow.statusMsg,
            apiRespondedOk: apiSignals.follow.responded && apiSignals.follow.statusCode === 0,
            domStateConfirmed: afterFollowing === wantFollowing,
            ticketGuardResult: apiSignals.follow.ticketGuardResult,
            hasTicketGuardClientData: apiSignals.follow.hasTicketGuardClientData,
            buttonFound: true,
          });
          return { action: stepAction, ...c };
        }

        // stepAction === 'comment'
        apiSignals.comment = makeSignal();
        const cleanText = (stepCommentText || '').trim();
        if (!cleanText) {
          return {
            action: 'comment',
            ok: false,
            executedOnTikTok: false,
            code: 'ACTION_REJECTED',
            error: 'Текст комментария пуст.',
            message: 'Пустой комментарий',
          };
        }

        const commentInputSelector = '[data-e2e="comment-input"]:visible, [contenteditable="true"][data-e2e*="comment" i]:visible';
        let { locator: inputLocator, blocker: commentBlocker } = await waitAndFindVisibleTarget(commentInputSelector, 2500);
        if (commentBlocker) {
          const c = classifyTikTokActionOutcome({
            action: 'comment',
            captchaVisible: commentBlocker.captchaVisible,
            loginModalVisible: commentBlocker.loginModalVisible,
            loginGateWithAliveSession: commentBlocker.loginGateWithAliveSession,
            videoUnavailable: commentBlocker.videoUnavailable,
          });
          return { action: 'comment', ...c };
        }

        if (!inputLocator) {
          const { locator: commentIcon, blocker: iconBlocker } = await waitAndFindVisibleTarget(
            '[data-e2e="comment-icon"]:visible, [data-e2e="browse-comment-icon"]:visible, [data-key-interaction="action_comment"]:visible',
            8500
          );
          if (iconBlocker) {
            const c = classifyTikTokActionOutcome({
              action: 'comment',
              captchaVisible: iconBlocker.captchaVisible,
              loginModalVisible: iconBlocker.loginModalVisible,
              loginGateWithAliveSession: iconBlocker.loginGateWithAliveSession,
              videoUnavailable: iconBlocker.videoUnavailable,
            });
            return { action: 'comment', ...c };
          }
          if (commentIcon) {
            await clickTargetReliably(commentIcon);
            const afterOpen = await waitAndFindVisibleTarget(commentInputSelector, 5000);
            inputLocator = afterOpen.locator;
            commentBlocker = afterOpen.blocker;
          }
        }

        if (!inputLocator) {
          const postBlockers = commentBlocker || (await detectPageBlockers());
          const c = classifyTikTokActionOutcome({
            action: 'comment',
            captchaVisible: postBlockers.captchaVisible,
            loginModalVisible: postBlockers.loginModalVisible,
            videoUnavailable: postBlockers.videoUnavailable,
            buttonFound: false,
          });
          return { action: 'comment', ...c };
        }

        await clickTargetReliably(inputLocator);
        await page.keyboard.type(cleanText, { delay: 32 }).catch(() => {});
        await page.waitForTimeout(360);

        const postBtn = page.locator('[data-e2e="comment-post"]:visible').first();
        if (await postBtn.isVisible().catch(() => false)) {
          await clickTargetReliably(postBtn);
        } else {
          await page.keyboard.press('Enter').catch(() => {});
        }

        for (let i = 0; i < 16; i++) {
          await page.waitForTimeout(300);
          const postBlockers = await detectPageBlockers();
          if (postBlockers.captchaVisible || postBlockers.loginModalVisible) {
            const c = classifyTikTokActionOutcome({
              action: 'comment',
              captchaVisible: postBlockers.captchaVisible,
              loginModalVisible: postBlockers.loginModalVisible,
            });
            return { action: 'comment', ...c };
          }
          if (apiSignals.comment.responded) break;
        }

        const postBlockers = await detectPageBlockers();
        const commentApiOk =
          apiSignals.comment.responded &&
          apiSignals.comment.statusCode === 0 &&
          !apiSignals.comment.commentShadowBlocked;
        const c = classifyTikTokActionOutcome({
          action: 'comment',
          captchaVisible: postBlockers.captchaVisible,
          loginModalVisible: postBlockers.loginModalVisible,
          videoUnavailable: postBlockers.videoUnavailable,
          apiStatusCode: apiSignals.comment.statusCode,
          apiStatusMsg: apiSignals.comment.statusMsg,
          apiRespondedOk: commentApiOk,
          domStateConfirmed: false,
          commentPublishedCid: apiSignals.comment.commentCid,
          commentShadowBlocked: apiSignals.comment.commentShadowBlocked,
          ticketGuardResult: apiSignals.comment.ticketGuardResult,
          hasTicketGuardClientData: apiSignals.comment.hasTicketGuardClientData,
          buttonFound: true,
        });
        return { action: 'comment', ...c };
      };

      const mainRes = await performInteractiveStep(params.action, params.commentText);
      const followUpResults: SingleActionStepResult[] = [];

      if (mainRes.ok && Array.isArray(params.followUpActions) && params.followUpActions.length > 0) {
        for (const item of params.followUpActions) {
          const sub = await performInteractiveStep(item.action, item.commentText);
          followUpResults.push(sub);
          if (sub.code === 'SESSION_EXPIRED' || sub.code === 'CAPTCHA_REQUIRED') {
            break;
          }
        }
      }

      // Refresh and re-save this profile's isolated cookies + TicketGuard/WebMSSDK localStorage if still valid
      let updatedCookiesCount = record.cookiesCount;
      let latestBackup: ProfileSessionBackup | undefined;
      if (mainRes.code !== 'SESSION_EXPIRED') {
        try {
          const latestCookies = await context.cookies('https://www.tiktok.com');
          const ttCookies = latestCookies.filter(
            (c) => c.domain.toLowerCase().includes('tiktok.com') && Boolean(c.value)
          ) as TikTokCookieEntry[];
          const latestStorage = await captureTikTokOriginLocalStorage(page);
          if (hasValidSessionCookie(ttCookies)) {
            const saved = saveProfileCookiesToVault({
              vaultId: record.vaultId,
              accountKey: record.accountKey,
              username: record.username,
              displayName: record.displayName,
              avatarUrl: record.avatarUrl,
              userId: record.userId,
              cookies: ttCookies,
              proxyRaw: record.proxyRaw,
              countryCode: record.countryCode,
              originLocalStorage: Object.keys(latestStorage).length > 0 ? latestStorage : undefined,
            });
            updatedCookiesCount = saved.cookiesCount;
            latestBackup = buildProfileSessionBackup(saved);
          }
        } catch {
          // Non-fatal cookie refresh
        }
      }

      return {
        ...mainRes,
        updatedCookiesCount,
        sessionBackup: latestBackup,
        followUpResults: followUpResults.length > 0 ? followUpResults : undefined,
      };
    } catch {
      return {
        ok: false,
        executedOnTikTok: false,
        action: params.action,
        code: 'PROXY_FAILED',
        error: 'Ошибка запуска браузера или соединения с TikTok.',
        message: 'Ошибка выполнения',
      };
    } finally {
      await closeBrowserFn?.().catch(() => {});
    }
  }

  app.post('/api/tiktok-actions/execute', async (req, res) => {
    const sessionVaultId =
      typeof req.body?.sessionVaultId === 'string' ? req.body.sessionVaultId.trim() : '';
    const videoUrl = typeof req.body?.videoUrl === 'string' ? req.body.videoUrl.trim() : '';
    const action = (typeof req.body?.action === 'string' ? req.body.action.trim() : '') as RealTikTokActionType;
    const watchDurationSec =
      typeof req.body?.watchDurationSec === 'number' ? req.body.watchDurationSec : undefined;
    const commentText =
      typeof req.body?.commentText === 'string' ? req.body.commentText.trim() : undefined;
    const rawProxy = typeof req.body?.proxy === 'string' ? req.body.proxy.trim() : '';
    const isCustomProxy = req.body?.isCustomProxy === true;
    const countryCodeOverride =
      typeof req.body?.countryCode === 'string' && req.body.countryCode.trim()
        ? req.body.countryCode.trim().toUpperCase()
        : undefined;
    const followUpActions = Array.isArray(req.body?.followUpActions)
      ? (req.body.followUpActions as FollowUpActionItem[])
      : undefined;

    const allowedActions = new Set<RealTikTokActionType>([
      'watch',
      'like',
      'unlike',
      'bookmark',
      'unbookmark',
      'comment',
      'follow',
      'unfollow',
    ]);

    if (!sessionVaultId) {
      return res.status(400).json({
        ok: false,
        executedOnTikTok: false,
        code: 'MISSING_VAULT',
        error: 'У этого профиля нет сохранённой сессии куки. Войдите в профиль заново.',
      });
    }

    if (!allowedActions.has(action)) {
      return res.status(400).json({
        ok: false,
        executedOnTikTok: false,
        code: 'ACTION_REJECTED',
        error: 'Неизвестное действие TikTok.',
      });
    }

    if (!isRealTikTokVideoUrl(videoUrl)) {
      return res.status(400).json({
        ok: false,
        executedOnTikTok: false,
        code: 'INVALID_VIDEO_URL',
        error: 'У ролика нет прямой ссылки TikTok (локальный файл или неподдерживаемый URL).',
      });
    }

    let store = loadProfileSessionStore();
    let record = getIsolatedProfileSession(store, sessionVaultId);
    if (!record) {
      const restored = restoreIsolatedProfileSessionFromBackup(
        store,
        sessionVaultId,
        req.body?.sessionBackup as Partial<ProfileSessionBackup> | undefined
      );
      if (restored) {
        saveProfileSessionStore(restored.store);
        store = restored.store;
        record = restored.record;
      }
    }
    if (!record) {
      return res.status(404).json({
        ok: false,
        executedOnTikTok: false,
        code: 'MISSING_VAULT',
        error: 'Изолированная сессия профиля не найдена на сервере — войдите заново.',
      });
    }

    const effectiveProxyRaw = rawProxy || record.proxyRaw || '';
    let parsedProxyConfig: { serverUrl: string; username?: string; password?: string; raw?: string } | undefined;
    if (effectiveProxyRaw) {
      const parsed = parseServerProxy(effectiveProxyRaw);
      if (parsed.valid) {
        parsedProxyConfig = {
          serverUrl: parsed.serverUrl,
          username: parsed.username,
          password: parsed.password,
          raw: parsed.raw,
        };
      }
    }

    try {
      const result = await enqueueProfileAction(sessionVaultId, async () => {
        const acquired = await acquireActionSlot();
        if (!acquired) {
          return {
            ok: false,
            executedOnTikTok: false,
            action,
            code: 'RATE_LIMITED',
            error: 'Очередь реальных действий переполнена — действие отложено.',
            message: 'Очередь занята',
          };
        }
        try {
          let runRes = await executeSingleBrowserActionRun({
            vaultId: sessionVaultId,
            action,
            videoUrl,
            watchDurationSec,
            commentText,
            followUpActions,
            countryCodeOverride,
            proxyConfig: parsedProxyConfig,
          });

          // If auto-picked proxy died, mark dead and retry once direct (never bypass explicit user custom proxy)
          if (!runRes.ok && runRes.code === 'PROXY_FAILED' && parsedProxyConfig && !isCustomProxy) {
            if (parsedProxyConfig.raw) markProxyDead(parsedProxyConfig.raw);
            runRes = await executeSingleBrowserActionRun({
              vaultId: sessionVaultId,
              action,
              videoUrl,
              watchDurationSec,
              commentText,
              followUpActions,
              countryCodeOverride,
              proxyConfig: undefined,
            });
          }

          return runRes;
        } finally {
          releaseActionSlot();
        }
      });

      const httpStatus = result.ok
        ? 200
        : result.code === 'SESSION_EXPIRED'
          ? 401
          : result.code === 'RATE_LIMITED'
            ? 429
            : result.code === 'PROXY_FAILED'
              ? 502
              : 422;

      return res.status(httpStatus).json(result);
    } catch {
      return res.status(500).json({
        ok: false,
        executedOnTikTok: false,
        action,
        code: 'ACTION_REJECTED',
        error: 'Внутренняя ошибка выполнения действия TikTok.',
      });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
