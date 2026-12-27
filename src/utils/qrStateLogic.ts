export type QrSessionStatus = 'new' | 'scanned' | 'confirmed' | 'expired' | 'error' | 'refused';

export interface CheckQrJsonPayload {
  message?: string;
  data?: {
    status?: string | number;
    redirect_url?: string;
    error_code?: number;
    description?: string;
    captcha?: string;
    token?: string;
    user_id?: string | number;
    user_id_str?: string;
    screen_name?: string;
    username?: string;
  };
}

export function normalizeQrPollStatus(
  rawStatus: unknown
): 'new' | 'scanned' | 'confirmed' | 'expired' | 'refused' | '' {
  const s = String(rawStatus ?? '').trim().toLowerCase();
  if (s === 'new' || s === '0' || s === '1') return 'new';
  if (s === 'scanned' || s === '2') return 'scanned';
  if (s === 'confirmed' || s === '3') return 'confirmed';
  if (s === 'expired' || s === '4') return 'expired';
  if (s === 'refused' || s === 'refuse' || s === 'canceled' || s === 'cancelled' || s === '5') {
    return 'refused';
  }
  return '';
}

export function resolveTikTokRedirectUrl(rawUrl: unknown): string | undefined {
  if (typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) {
    return `https://www.tiktok.com${trimmed}`;
  }
  return undefined;
}

export function extractTokenFromUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return (u.searchParams.get('token') || '').trim();
  } catch {
    return '';
  }
}

export function hasSessionIdInSetCookieHeaders(setCookieHeaders: string[]): boolean {
  for (const header of setCookieHeaders) {
    if (/(?:^|,\s*)sessionid(?:_ss)?=([^;\s]+)/i.test(header)) {
      const m = header.match(/sessionid(?:_ss)?=([^;\s]+)/i);
      if (m?.[1] && m[1] !== '""' && m[1].length >= 8) {
        return true;
      }
    }
  }
  return false;
}

export interface QrSessionMutableState {
  qrToken: string;
  status: QrSessionStatus;
  confirmedAt?: number;
  redirectUrl?: string;
  error?: string;
  errorCodeStr?: string;
  consecutiveErrors: number;
  lastPollSuccessAt: number;
  pollNetworkFailures: number;
  capturedUserHint?: {
    userId?: string;
    username?: string;
    screenName?: string;
  };
}

export function applyCheckQrConnectResponse(
  state: QrSessionMutableState,
  json: CheckQrJsonPayload,
  requestUrl?: string,
  now = Date.now()
): { ignoredForMismatchedToken: boolean; transitionedTo?: QrSessionStatus } {
  const reqToken = requestUrl ? extractTokenFromUrl(requestUrl) : '';
  if (state.qrToken && reqToken && reqToken !== state.qrToken) {
    return { ignoredForMismatchedToken: true };
  }

  state.pollNetworkFailures = 0;

  const d = json.data;
  const errCode = Number(d?.error_code || 0);
  const hasCaptcha = Boolean(d?.captcha);

  if (json.message === 'error' || errCode > 0 || hasCaptcha) {
    state.consecutiveErrors += 1;
    if (errCode === 7 || /maximum number|too many/i.test(d?.description || '')) {
      state.errorCodeStr = 'RATE_LIMITED';
    } else if (hasCaptcha || errCode === 1105) {
      state.errorCodeStr = 'CAPTCHA_REQUIRED';
    }
    const errThreshold = state.status === 'scanned' ? 6 : 3;
    if (state.consecutiveErrors >= errThreshold && state.status !== 'confirmed') {
      state.status = 'error';
      state.error =
        state.errorCodeStr === 'CAPTCHA_REQUIRED'
          ? 'TikTok запросил капчу для QR-сессии. Укажите свой чистый прокси или используйте Cookie / JSON.'
          : 'TikTok ограничил QR-проверку с текущего IP (error_code: 7). Укажите свой резидентский прокси или войдите через Cookie / JSON.';
      return { ignoredForMismatchedToken: false, transitionedTo: 'error' };
    }
    return { ignoredForMismatchedToken: false };
  }

  const mapped = normalizeQrPollStatus(d?.status);
  if (!mapped) {
    return { ignoredForMismatchedToken: false };
  }

  state.lastPollSuccessAt = now;
  state.consecutiveErrors = 0;

  if (d && (d.username || d.user_id_str || d.user_id || d.screen_name)) {
    state.capturedUserHint = {
      userId: d.user_id_str || (d.user_id ? String(d.user_id) : undefined),
      username: d.username,
      screenName: d.screen_name,
    };
  }

  if (mapped === 'scanned' && state.status === 'new') {
    state.status = 'scanned';
    return { ignoredForMismatchedToken: false, transitionedTo: 'scanned' };
  }

  if (mapped === 'confirmed') {
    const prev = state.status;
    state.status = 'confirmed';
    if (!state.confirmedAt) state.confirmedAt = now;
    const resolvedRedirect = resolveTikTokRedirectUrl(d?.redirect_url);
    if (resolvedRedirect) {
      state.redirectUrl = resolvedRedirect;
    }
    return {
      ignoredForMismatchedToken: false,
      transitionedTo: prev !== 'confirmed' ? 'confirmed' : undefined,
    };
  }

  if (mapped === 'expired' && state.status !== 'confirmed') {
    state.status = 'expired';
    return { ignoredForMismatchedToken: false, transitionedTo: 'expired' };
  }

  if (mapped === 'refused' && state.status !== 'confirmed') {
    state.status = 'refused';
    state.error =
      'Вход по QR отклонён в приложении TikTok или заблокирован проверкой безопасности.';
    return { ignoredForMismatchedToken: false, transitionedTo: 'refused' };
  }

  return { ignoredForMismatchedToken: false };
}
