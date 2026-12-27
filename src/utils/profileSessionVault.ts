export interface TikTokCookieEntry {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
}

export interface ProfileSessionRecord {
  vaultId: string;
  accountKey?: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  userId: string;
  cookies: TikTokCookieEntry[];
  cookieHeader: string;
  cookiesCount: number;
  proxyRaw?: string;
  countryCode?: string;
  originLocalStorage?: Record<string, string>;
  savedAt: number;
  lastVerifiedAt: number;
}

function normalizeOriginLocalStorage(
  raw?: Record<string, string> | null
): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof k === 'string' && k.trim() && typeof v === 'string' && v.length > 0 && v.length <= 24_000) {
      out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export interface ProfileSessionStore {
  version: 1;
  sessions: Record<string, ProfileSessionRecord>;
}

export function createVaultId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `ps_${ts}_${rand}`;
}

export function normalizeTikTokCookies(cookies: TikTokCookieEntry[]): TikTokCookieEntry[] {
  const byKey = new Map<string, TikTokCookieEntry>();
  for (const c of cookies) {
    const name = String(c.name || '').trim();
    const value = String(c.value || '').trim();
    if (!name || !value || value === '""') continue;
    const domain = String(c.domain || '.tiktok.com').trim() || '.tiktok.com';
    const path = String(c.path || '/').trim() || '/';
    byKey.set(`${domain}::${name}`, {
      name,
      value,
      domain,
      path,
      expires: typeof c.expires === 'number' && Number.isFinite(c.expires) ? c.expires : undefined,
      httpOnly: typeof c.httpOnly === 'boolean' ? c.httpOnly : undefined,
      secure: typeof c.secure === 'boolean' ? c.secure : undefined,
      sameSite: c.sameSite,
    });
  }
  return Array.from(byKey.values());
}

export function parseCookieHeaderToEntries(cookieHeader: string): TikTokCookieEntry[] {
  const entries: TikTokCookieEntry[] = [];
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name || !value) continue;
    entries.push({
      name,
      value,
      domain: '.tiktok.com',
      path: '/',
      secure: true,
    });
  }
  return normalizeTikTokCookies(entries);
}

export function buildIsolatedCookieHeader(cookies: TikTokCookieEntry[]): string {
  const normalized = normalizeTikTokCookies(cookies);
  const byName = new Map<string, string>();
  for (const c of normalized) {
    byName.set(c.name, c.value);
  }
  return Array.from(byName.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

export function hasValidSessionCookie(cookies: TikTokCookieEntry[]): boolean {
  return cookies.some((c) => {
    const n = c.name.trim().toLowerCase();
    return (n === 'sessionid' || n === 'sessionid_ss') && c.value.trim().length >= 8;
  });
}

export function createEmptyProfileSessionStore(): ProfileSessionStore {
  return { version: 1, sessions: {} };
}

export function upsertIsolatedProfileSession(
  store: ProfileSessionStore,
  input: {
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
    now?: number;
  }
): { store: ProfileSessionStore; record: ProfileSessionRecord } {
  const now = input.now ?? Date.now();
  const vaultId = input.vaultId?.trim() || createVaultId();
  const normalizedCookies = normalizeTikTokCookies(input.cookies);
  const cookieHeader = buildIsolatedCookieHeader(normalizedCookies);
  const prev = store.sessions[vaultId];
  const mergedOriginStorage =
    normalizeOriginLocalStorage(input.originLocalStorage) ?? prev?.originLocalStorage;

  const record: ProfileSessionRecord = {
    vaultId,
    accountKey: input.accountKey || prev?.accountKey,
    username: input.username.startsWith('@') ? input.username : `@${input.username}`,
    displayName: input.displayName || input.username.replace(/^@/, ''),
    avatarUrl: input.avatarUrl ?? null,
    userId: input.userId || '',
    cookies: normalizedCookies,
    cookieHeader,
    cookiesCount: normalizedCookies.length,
    proxyRaw: input.proxyRaw ?? prev?.proxyRaw,
    countryCode: input.countryCode ?? prev?.countryCode,
    originLocalStorage: mergedOriginStorage,
    savedAt: prev?.savedAt ?? now,
    lastVerifiedAt: now,
  };

  return {
    store: {
      version: 1,
      sessions: {
        ...store.sessions,
        [vaultId]: record,
      },
    },
    record,
  };
}

export function getIsolatedProfileSession(
  store: ProfileSessionStore,
  vaultId?: string | null
): ProfileSessionRecord | null {
  if (!vaultId) return null;
  return store.sessions[vaultId.trim()] ?? null;
}

export interface ProfileSessionBackup {
  vaultId: string;
  accountKey?: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  userId: string;
  cookies: TikTokCookieEntry[];
  proxyRaw?: string;
  countryCode?: string;
  originLocalStorage?: Record<string, string>;
  savedAt: number;
}

export function buildProfileSessionBackup(record: ProfileSessionRecord): ProfileSessionBackup {
  return {
    vaultId: record.vaultId,
    accountKey: record.accountKey,
    username: record.username,
    displayName: record.displayName,
    avatarUrl: record.avatarUrl ?? null,
    userId: record.userId || '',
    cookies: normalizeTikTokCookies(record.cookies),
    proxyRaw: record.proxyRaw,
    countryCode: record.countryCode,
    originLocalStorage: record.originLocalStorage,
    savedAt: record.savedAt,
  };
}

export function restoreIsolatedProfileSessionFromBackup(
  store: ProfileSessionStore,
  expectedVaultId: string,
  backup?: Partial<ProfileSessionBackup> | null
): { store: ProfileSessionStore; record: ProfileSessionRecord } | null {
  const cleanExpectedId = expectedVaultId.trim();
  if (!cleanExpectedId || !backup || !Array.isArray(backup.cookies)) {
    return null;
  }
  const backupVaultId = typeof backup.vaultId === 'string' ? backup.vaultId.trim() : '';
  if (backupVaultId && backupVaultId !== cleanExpectedId) {
    return null;
  }
  const normalizedCookies = normalizeTikTokCookies(backup.cookies);
  if (!hasValidSessionCookie(normalizedCookies)) {
    return null;
  }
  const rawUsername = typeof backup.username === 'string' ? backup.username.trim() : '';
  if (!rawUsername) {
    return null;
  }
  return upsertIsolatedProfileSession(store, {
    vaultId: cleanExpectedId,
    accountKey: typeof backup.accountKey === 'string' ? backup.accountKey.trim() || undefined : undefined,
    username: rawUsername,
    displayName:
      typeof backup.displayName === 'string' && backup.displayName.trim()
        ? backup.displayName.trim()
        : rawUsername.replace(/^@/, ''),
    avatarUrl: typeof backup.avatarUrl === 'string' ? backup.avatarUrl : null,
    userId: typeof backup.userId === 'string' ? backup.userId : '',
    cookies: normalizedCookies,
    proxyRaw: typeof backup.proxyRaw === 'string' ? backup.proxyRaw : undefined,
    countryCode: typeof backup.countryCode === 'string' ? backup.countryCode : undefined,
    originLocalStorage: normalizeOriginLocalStorage(backup.originLocalStorage),
    now: typeof backup.savedAt === 'number' && Number.isFinite(backup.savedAt) ? backup.savedAt : undefined,
  });
}

export function deleteIsolatedProfileSession(
  store: ProfileSessionStore,
  vaultId?: string | null
): ProfileSessionStore {
  const cleanId = vaultId?.trim();
  if (!cleanId || !store.sessions[cleanId]) return store;
  const nextSessions = { ...store.sessions };
  delete nextSessions[cleanId];
  return {
    version: 1,
    sessions: nextSessions,
  };
}
