import type { OrganicVideo } from '../types/farm';

export interface FetchedVideoMeta {
  ok: boolean;
  url?: string;
  title?: string;
  authorHandle?: string;
  thumbnailUrl?: string | null;
  videoSrc?: string;
  isDirectVideo?: boolean;
  error?: string;
}

export async function fetchVideoMetadata(url: string): Promise<FetchedVideoMeta> {
  const res = await fetch(`/api/video-meta?url=${encodeURIComponent(url)}`);
  const data = (await res.json()) as FetchedVideoMeta;
  if (!res.ok) {
    return { ok: false, error: data.error || 'Не удалось получить превью видео' };
  }
  return data;
}

/**
 * Captures the exact video frame onto a canvas from a local video file or direct MP4/WebM URL.
 */
export function captureExactVideoFrame(
  videoSourceUrl: string
): Promise<{ thumbnailUrl: string; durationSec: number }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = videoSourceUrl;

    const cleanup = () => {
      video.removeAttribute('src');
      video.load();
    };

    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('Таймаут чтения кадра видео'));
    }, 8000);

    video.onloadedmetadata = () => {
      const seekTime = video.duration && Number.isFinite(video.duration)
        ? Math.min(0.4, video.duration * 0.15)
        : 0;
      video.currentTime = seekTime;
    };

    video.onseeked = () => {
      window.clearTimeout(timer);
      try {
        const w = video.videoWidth || 360;
        const h = video.videoHeight || 640;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Canvas 2D unavailable');
        }
        ctx.drawImage(video, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
        const durationSec = Math.max(5, Math.round(video.duration || 15));
        cleanup();
        resolve({ thumbnailUrl: dataUrl, durationSec });
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    video.onerror = () => {
      window.clearTimeout(timer);
      cleanup();
      reject(new Error('Не удалось декодировать видеофайл'));
    };
  });
}

export interface AccountLookupResult {
  ok: boolean;
  exists: boolean;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  verifiedPublic: boolean;
  error?: string;
}

export interface AssignedProxyPayload {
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

export interface AuthVerificationResult {
  ok: boolean;
  verifiedAuth: boolean;
  generatedSession?: boolean;
  username?: string;
  displayName?: string;
  avatarUrl?: string | null;
  userId?: string;
  sessionVaultId?: string;
  sessionBackup?: import('./profileSessionVault').ProfileSessionBackup;
  cookiesCount?: number;
  cookiesSavedAt?: number;
  code?: string;
  error?: string;
  assignedProxy?: AssignedProxyPayload;
}

export async function lookupTikTokAccount(username: string): Promise<AccountLookupResult> {
  try {
    const res = await fetch(`/api/tiktok-account?username=${encodeURIComponent(username)}`);
    const data = (await res.json()) as Partial<AccountLookupResult>;
    if (!res.ok || !data.ok || !data.exists) {
      return {
        ok: false,
        exists: false,
        username: username.trim(),
        displayName: username.trim(),
        avatarUrl: null,
        verifiedPublic: false,
        error: data.error || `Аккаунт ${username} не найден в TikTok.`,
      };
    }
    return {
      ok: true,
      exists: true,
      username: data.username || username.trim(),
      displayName: data.displayName || username.trim().replace(/^@/, ''),
      avatarUrl: data.avatarUrl ?? null,
      verifiedPublic: Boolean(data.verifiedPublic),
    };
  } catch {
    return {
      ok: false,
      exists: false,
      username: username.trim(),
      displayName: username.trim(),
      avatarUrl: null,
      verifiedPublic: false,
      error: 'Ошибка сети при проверке аккаунта в TikTok.',
    };
  }
}

export async function verifyTikTokCookie(
  cookie: string,
  options?: {
    sessionVaultId?: string;
    accountId?: string;
    proxy?: string;
    preferredCountryCode?: string;
  }
): Promise<AuthVerificationResult> {
  try {
    const res = await fetch('/api/tiktok-auth/verify-cookie', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cookie,
        sessionVaultId: options?.sessionVaultId,
        accountId: options?.accountId,
        proxy: options?.proxy?.trim() || undefined,
        preferredCountryCode: options?.preferredCountryCode?.trim() || undefined,
      }),
    });
    const data = (await res.json()) as Partial<AuthVerificationResult>;
    if (!res.ok || !data.ok || !data.verifiedAuth) {
      return {
        ok: false,
        verifiedAuth: false,
        error: data.error || 'Недействительный sessionid cookie TikTok.',
      };
    }
    return {
      ok: true,
      verifiedAuth: true,
      username: data.username,
      displayName: data.displayName,
      avatarUrl: data.avatarUrl ?? null,
      userId: data.userId,
      sessionVaultId: data.sessionVaultId,
      sessionBackup: data.sessionBackup,
      cookiesCount: data.cookiesCount,
      cookiesSavedAt: data.cookiesSavedAt,
    };
  } catch {
    return {
      ok: false,
      verifiedAuth: false,
      error: 'Ошибка сети при проверке cookie на сервере TikTok.',
    };
  }
}

export async function verifyTikTokPasswordLogin(
  login: string,
  password: string,
  options?:
    | string
    | {
        proxy?: string;
        preferredCountryCode?: string;
        autoPickProxy?: boolean;
        autoFailover?: boolean;
        excludeProxies?: string[];
        sessionVaultId?: string;
        accountId?: string;
      }
): Promise<AuthVerificationResult> {
  const opts = typeof options === 'string' ? { proxy: options } : options ?? {};
  try {
    const res = await fetch('/api/tiktok-auth/verify-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        login,
        password,
        proxy: opts.proxy?.trim() || undefined,
        preferredCountryCode: opts.preferredCountryCode?.trim() || undefined,
        autoPickProxy: opts.autoPickProxy ?? true,
        autoFailover: opts.autoFailover ?? true,
        excludeProxies: opts.excludeProxies,
        sessionVaultId: opts.sessionVaultId,
        accountId: opts.accountId,
      }),
    });
    const data = (await res.json()) as Partial<AuthVerificationResult>;
    return {
      ok: Boolean(res.ok && data.ok && data.verifiedAuth),
      verifiedAuth: Boolean(res.ok && data.ok && data.verifiedAuth),
      generatedSession: Boolean(data.generatedSession),
      username: data.username,
      displayName: data.displayName,
      avatarUrl: data.avatarUrl ?? null,
      userId: data.userId,
      sessionVaultId: data.sessionVaultId,
      sessionBackup: data.sessionBackup,
      cookiesCount: data.cookiesCount,
      cookiesSavedAt: data.cookiesSavedAt,
      code: data.code,
      assignedProxy: data.assignedProxy,
      error:
        data.error ||
        'TikTok не подтвердил автоматический вход. Проверьте данные профиля или попробуйте другой регион прокси.',
    };
  } catch {
    return {
      ok: false,
      verifiedAuth: false,
      error: 'Не удалось связаться с сервером для генерации сессии.',
    };
  }
}

export async function verifySavedProfileSession(
  sessionVaultId: string,
  sessionBackup?: import('./profileSessionVault').ProfileSessionBackup
): Promise<AuthVerificationResult> {
  try {
    const res = await fetch('/api/tiktok-auth/session/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionVaultId, sessionBackup }),
    });
    const data = (await res.json()) as Partial<AuthVerificationResult>;
    if (!res.ok || !data.ok || !data.verifiedAuth) {
      return {
        ok: false,
        verifiedAuth: false,
        code: data.code,
        error: data.error || 'Сохранённые куки профиля истекли.',
      };
    }
    return {
      ok: true,
      verifiedAuth: true,
      generatedSession: Boolean(data.generatedSession),
      username: data.username,
      displayName: data.displayName,
      avatarUrl: data.avatarUrl ?? null,
      userId: data.userId,
      sessionVaultId: data.sessionVaultId,
      sessionBackup: data.sessionBackup,
      cookiesCount: data.cookiesCount,
      cookiesSavedAt: data.cookiesSavedAt,
    };
  } catch {
    return {
      ok: false,
      verifiedAuth: false,
      error: 'Ошибка сети при проверке сохранённых куки профиля.',
    };
  }
}

export async function deleteSavedProfileSession(sessionVaultId?: string): Promise<void> {
  if (!sessionVaultId) return;
  try {
    await fetch(`/api/tiktok-auth/session/${encodeURIComponent(sessionVaultId)}`, {
      method: 'DELETE',
    });
  } catch {
    // Ignore non-fatal cleanup errors
  }
}

export interface QrRouteInfo {
  mode: 'custom' | 'auto_proxy' | 'server';
  country: string;
  countryCode: string;
  city: string;
  ip?: string;
  label: string;
}

export interface QrStartResult {
  ok: boolean;
  qrSessionId?: string;
  qrImageDataUrl?: string;
  expiresAt?: number;
  status?: 'new' | 'scanned' | 'confirmed' | 'expired' | 'error';
  code?: string;
  assignedProxy?: AssignedProxyPayload;
  routeInfo?: QrRouteInfo;
  error?: string;
}

export interface QrStatusResult {
  ok: boolean;
  status: 'new' | 'scanned' | 'confirmed' | 'expired' | 'error';
  confirming?: boolean;
  transientError?: boolean;
  verifiedAuth: boolean;
  generatedSession?: boolean;
  username?: string;
  displayName?: string;
  avatarUrl?: string | null;
  userId?: string;
  sessionVaultId?: string;
  sessionBackup?: import('./profileSessionVault').ProfileSessionBackup;
  cookiesCount?: number;
  cookiesSavedAt?: number;
  code?: string;
  assignedProxy?: AssignedProxyPayload;
  routeInfo?: QrRouteInfo;
  error?: string;
}

export async function startTikTokQrLogin(
  options?:
    | string
    | {
        proxy?: string;
        preferredCountryCode?: string;
        allowProxyFallback?: boolean;
        sessionVaultId?: string;
        accountId?: string;
      }
): Promise<QrStartResult> {
  const opts = typeof options === 'string' ? { proxy: options } : options ?? {};
  try {
    const res = await fetch('/api/tiktok-auth/qr/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        proxy: opts.proxy?.trim() || undefined,
        preferredCountryCode: opts.preferredCountryCode?.trim() || undefined,
        allowProxyFallback: opts.allowProxyFallback,
        sessionVaultId: opts.sessionVaultId,
        accountId: opts.accountId,
      }),
    });
    const data = (await res.json()) as QrStartResult;
    if (!res.ok || !data.ok || !data.qrSessionId || !data.qrImageDataUrl) {
      return {
        ok: false,
        code: data.code,
        assignedProxy: data.assignedProxy,
        routeInfo: data.routeInfo,
        error: data.error || 'Не удалось получить QR-код от TikTok.',
      };
    }
    return data;
  } catch {
    return { ok: false, error: 'Ошибка сети при запросе QR-кода TikTok.' };
  }
}

export async function pollTikTokQrStatus(qrSessionId: string): Promise<QrStatusResult> {
  try {
    const res = await fetch(`/api/tiktok-auth/qr/status?id=${encodeURIComponent(qrSessionId)}`, {
      cache: 'no-store',
    });
    const data = (await res.json()) as Partial<QrStatusResult>;
    return {
      ok: Boolean(data.ok),
      status: data.status || 'expired',
      confirming: Boolean(data.confirming),
      verifiedAuth: Boolean(res.ok && data.ok && data.verifiedAuth),
      generatedSession: Boolean(data.generatedSession),
      username: data.username,
      displayName: data.displayName,
      avatarUrl: data.avatarUrl ?? null,
      userId: data.userId,
      sessionVaultId: data.sessionVaultId,
      sessionBackup: data.sessionBackup,
      cookiesCount: data.cookiesCount,
      cookiesSavedAt: data.cookiesSavedAt,
      code: data.code,
      assignedProxy: data.assignedProxy,
      routeInfo: data.routeInfo,
      error: data.error,
    };
  } catch {
    return {
      ok: false,
      status: 'error',
      transientError: true,
      verifiedAuth: false,
      error: 'Ошибка сети при проверке QR-входа.',
    };
  }
}

export async function cancelTikTokQrLogin(qrSessionId: string): Promise<void> {
  if (!qrSessionId) return;
  try {
    await fetch('/api/tiktok-auth/qr/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ qrSessionId }),
    });
  } catch {
    // Ignore cleanup failures
  }
}

export async function findWorkingProxy(options: {
  countryCode?: string;
  excludeProxies?: string[];
} = {}): Promise<{ ok: boolean; proxy?: AssignedProxyPayload; error?: string }> {
  try {
    const res = await fetch('/api/proxy/find-working', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        countryCode: options.countryCode?.trim() || undefined,
        excludeProxies: options.excludeProxies,
      }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      proxy?: AssignedProxyPayload;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.proxy) {
      return {
        ok: false,
        error: data.error || 'Не удалось подобрать рабочий прокси для TikTok.',
      };
    }
    return { ok: true, proxy: data.proxy };
  } catch {
    return {
      ok: false,
      error: 'Ошибка сети при поиске рабочего прокси.',
    };
  }
}

export async function resolveProxyGeo(rawProxy: string): Promise<{
  ok: boolean;
  geo?: { country: string; countryCode: string; city: string; isp: string } | null;
}> {
  try {
    const res = await fetch('/api/proxy/resolve-geo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proxy: rawProxy }),
    });
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as {
      ok?: boolean;
      geo?: { country: string; countryCode: string; city: string; isp: string } | null;
    };
    return { ok: Boolean(data.ok), geo: data.geo ?? null };
  } catch {
    return { ok: false };
  }
}

export async function fetchLiveOrganicFeed(forceRefresh = false): Promise<OrganicVideo[]> {
  try {
    const res = await fetch(`/api/organic-feed${forceRefresh ? '?refresh=1' : ''}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { ok?: boolean; videos?: OrganicVideo[] };
    return Array.isArray(data.videos) ? data.videos : [];
  } catch {
    return [];
  }
}

export interface RealTikTokActionRequest {
  sessionVaultId: string;
  sessionBackup?: import('./profileSessionVault').ProfileSessionBackup;
  action: import('./realTikTokActions').RealTikTokActionType;
  videoUrl: string;
  watchDurationSec?: number;
  commentText?: string;
  proxy?: string;
  isCustomProxy?: boolean;
  countryCode?: string;
  followUpActions?: Array<{
    action: 'like' | 'bookmark' | 'comment';
    commentText?: string;
  }>;
}

export interface RealTikTokActionResponse {
  ok: boolean;
  executedOnTikTok: boolean;
  action?: import('./realTikTokActions').RealTikTokActionType;
  code?: import('./realTikTokActions').RealTikTokActionErrorCode;
  error?: string;
  message?: string;
  updatedCookiesCount?: number;
  sessionBackup?: import('./profileSessionVault').ProfileSessionBackup;
  followUpResults?: Array<{
    action: import('./realTikTokActions').RealTikTokActionType;
    ok: boolean;
    executedOnTikTok: boolean;
    code?: import('./realTikTokActions').RealTikTokActionErrorCode;
    error?: string;
    message: string;
  }>;
}

export async function executeRealTikTokAction(
  payload: RealTikTokActionRequest
): Promise<RealTikTokActionResponse> {
  const sendOnce = async (): Promise<{
    transient: boolean;
    result: RealTikTokActionResponse;
  }> => {
    try {
      const res = await fetch('/api/tiktok-actions/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(95_000),
      });
      const rawText = await res.text();
      let data: Partial<RealTikTokActionResponse> = {};
      if (rawText) {
        try {
          data = JSON.parse(rawText) as Partial<RealTikTokActionResponse>;
        } catch {
          if (res.status >= 502 && res.status <= 504) {
            return {
              transient: true,
              result: {
                ok: false,
                executedOnTikTok: false,
                action: payload.action,
                code: 'PROXY_FAILED',
                error: `Сервер действий TikTok временно не ответил (HTTP ${res.status}).`,
                message: `Таймаут ответа (${res.status})`,
              },
            };
          }
          return {
            transient: false,
            result: {
              ok: false,
              executedOnTikTok: false,
              action: payload.action,
              code: 'PROXY_FAILED',
              error: `Сервер вернул некорректный ответ (HTTP ${res.status}).`,
              message: `Ошибка HTTP ${res.status}`,
            },
          };
        }
      }

      if (res.status >= 502 && res.status <= 504 && !data.code) {
        return {
          transient: true,
          result: {
            ok: false,
            executedOnTikTok: false,
            action: payload.action,
            code: 'PROXY_FAILED',
            error: data.error || `Сервер временно недоступен (HTTP ${res.status}).`,
            message: `Ошибка ${res.status}`,
          },
        };
      }

      return {
        transient: false,
        result: {
          ok: Boolean(res.ok && data.ok),
          executedOnTikTok: Boolean(data.executedOnTikTok),
          action: data.action ?? payload.action,
          code: data.code,
          error: data.error,
          message:
            data.message ||
            (res.ok && data.ok
              ? 'Выполнено на TikTok'
              : data.error || 'Не удалось выполнить действие на TikTok'),
          updatedCookiesCount: data.updatedCookiesCount,
          sessionBackup: data.sessionBackup,
          followUpResults: data.followUpResults,
        },
      };
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'TimeoutError';
      return {
        transient: !isTimeout,
        result: {
          ok: false,
          executedOnTikTok: false,
          action: payload.action,
          code: 'PROXY_FAILED',
          error: isTimeout
            ? 'Превышено время ожидания ответа от TikTok или прокси.'
            : 'Ошибка сети при обращении к серверу действий TikTok.',
          message: isTimeout ? 'Таймаут TikTok' : 'Ошибка сети',
        },
      };
    }
  };

  const first = await sendOnce();
  if (first.transient) {
    await new Promise((resolve) => setTimeout(resolve, 900));
    const second = await sendOnce();
    return second.result;
  }
  return first.result;
}
