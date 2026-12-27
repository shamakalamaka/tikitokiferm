import type { TikTokCookieEntry } from './profileSessionVault';

export type RealTikTokActionType =
  | 'watch'
  | 'like'
  | 'unlike'
  | 'bookmark'
  | 'unbookmark'
  | 'comment'
  | 'follow'
  | 'unfollow';

export type RealTikTokActionErrorCode =
  | 'MISSING_VAULT'
  | 'INVALID_VIDEO_URL'
  | 'SESSION_EXPIRED'
  | 'CAPTCHA_REQUIRED'
  | 'RATE_LIMITED'
  | 'PROXY_FAILED'
  | 'ELEMENT_NOT_FOUND'
  | 'ACTION_REJECTED'
  | 'TIMEOUT';

export interface TikTokActionOutcomeSignals {
  action: RealTikTokActionType;
  loginModalVisible?: boolean;
  loginGateWithAliveSession?: boolean;
  captchaVisible?: boolean;
  videoUnavailable?: boolean;
  apiStatusCode?: number | null;
  apiStatusMsg?: string | null;
  apiRespondedOk?: boolean;
  domStateConfirmed?: boolean;
  persistedConfirmed?: boolean;
  buttonFound?: boolean;
  videoPlayed?: boolean;
  watchedSeconds?: number;
  ticketGuardResult?: string | null;
  hasTicketGuardClientData?: boolean;
  commentPublishedCid?: string | null;
  commentShadowBlocked?: boolean;
}

export interface TikTokActionClassification {
  ok: boolean;
  executedOnTikTok: boolean;
  code?: RealTikTokActionErrorCode;
  error?: string;
  message: string;
}

export function isRealTikTokVideoUrl(rawUrl?: string | null): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || trimmed.startsWith('blob:') || trimmed.startsWith('data:')) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    const isTikTokHost =
      host === 'tiktok.com' ||
      host.endsWith('.tiktok.com');
    if (!isTikTokHost) return false;

    if (host.startsWith('vm.') || host.startsWith('vt.')) {
      return parsed.pathname.length > 1;
    }
    if (/\/(video|photo)\/\d+/i.test(parsed.pathname)) {
      return true;
    }
    if (/^\/t\/[a-zA-Z0-9_-]+/i.test(parsed.pathname)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function extractTikTokVideoId(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  const match = rawUrl.match(/\/(?:video|photo)\/(\d+)/i);
  return match?.[1] ?? null;
}

export function buildActionQueueKey(
  sessionVaultId: string,
  action: RealTikTokActionType,
  videoUrl: string
): string {
  return `${sessionVaultId.trim()}::${action}::${videoUrl.trim()}`;
}

export function normalizePlaywrightCookies(
  cookies: TikTokCookieEntry[]
): Array<{
  name: string;
  value: string;
  domain: string;
  path: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
}> {
  const out: Array<{
    name: string;
    value: string;
    domain: string;
    path: string;
    expires?: number;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: 'Strict' | 'Lax' | 'None';
  }> = [];

  for (const c of cookies) {
    const name = String(c.name || '').trim();
    const value = String(c.value || '').trim();
    if (!name || !value) continue;

    const domain = String(c.domain || '.tiktok.com').trim() || '.tiktok.com';
    const path = String(c.path || '/').trim() || '/';
    const sameSite =
      c.sameSite === 'Strict' || c.sameSite === 'Lax' || c.sameSite === 'None'
        ? c.sameSite
        : undefined;
    const expires =
      typeof c.expires === 'number' && Number.isFinite(c.expires) && c.expires > 0
        ? c.expires
        : undefined;

    out.push({
      name,
      value,
      domain,
      path,
      expires,
      httpOnly: typeof c.httpOnly === 'boolean' ? c.httpOnly : undefined,
      secure: typeof c.secure === 'boolean' ? c.secure : true,
      sameSite,
    });
  }

  return out;
}

const ACTION_SUCCESS_LABELS: Record<RealTikTokActionType, string> = {
  watch: 'Просмотр засчитан на TikTok',
  like: 'Лайк поставлен на TikTok',
  unlike: 'Лайк снят на TikTok',
  bookmark: 'Добавлено в закладки TikTok',
  unbookmark: 'Удалено из закладок TikTok',
  comment: 'Комментарий опубликован на TikTok',
  follow: 'Подписка оформлена на TikTok',
  unfollow: 'Подписка отменена на TikTok',
};

export function classifyTikTokActionOutcome(
  signals: TikTokActionOutcomeSignals
): TikTokActionClassification {
  if (signals.captchaVisible) {
    return {
      ok: false,
      executedOnTikTok: false,
      code: 'CAPTCHA_REQUIRED',
      error:
        'TikTok запросил проверку (капчу) на этом IP. Смените прокси профиля и повторите действие.',
      message: 'Нужна капча TikTok',
    };
  }

  if (signals.loginModalVisible) {
    return {
      ok: false,
      executedOnTikTok: false,
      code: 'SESSION_EXPIRED',
      error:
        'TikTok показал окно входа — сохранённые куки профиля истекли или не приняты. Войдите в профиль заново.',
      message: 'Сессия куки истекла',
    };
  }

  if (signals.loginGateWithAliveSession) {
    return {
      ok: false,
      executedOnTikTok: false,
      code: 'ACTION_REJECTED',
      error:
        'TikTok показал окно входа на текущем IP/видео, но куки профиля живы — нажмите «Сменить IP» или повторите действие.',
      message: 'Запрос входа по IP',
    };
  }

  if (signals.videoUnavailable) {
    return {
      ok: false,
      executedOnTikTok: false,
      code: 'ACTION_REJECTED',
      error:
        'Это видео сейчас недоступно на TikTok (удалено, скрыто автором или ограничено в регионе прокси).',
      message: 'Видео недоступно на TikTok',
    };
  }

  const hasApiRejection =
    typeof signals.apiStatusCode === 'number' && signals.apiStatusCode !== 0;

  if (hasApiRejection) {
    const codeNum = signals.apiStatusCode as number;
    const msg = (signals.apiStatusMsg || '').trim();
    if (
      codeNum === 8 ||
      codeNum === 2154 ||
      codeNum === 2483 ||
      /login|session|cookie|unauth/i.test(msg)
    ) {
      return {
        ok: false,
        executedOnTikTok: false,
        code: 'SESSION_EXPIRED',
        error:
          'Сервер TikTok отклонил действие: сессия профиля недействительна или истекла. Войдите в аккаунт заново.',
        message: 'Сессия отклонена TikTok',
      };
    }
    if (
      codeNum === 1105 ||
      codeNum === 10000 ||
      /captcha|verify|risk/i.test(msg)
    ) {
      return {
        ok: false,
        executedOnTikTok: false,
        code: 'CAPTCHA_REQUIRED',
        error:
          'TikTok включил антибот-проверку для этого действия. Попробуйте другой прокси.',
        message: 'Антибот-проверка TikTok',
      };
    }
    if (codeNum === 7 || /limit|fast|frequent|spam|too many/i.test(msg)) {
      return {
        ok: false,
        executedOnTikTok: false,
        code: 'RATE_LIMITED',
        error:
          'TikTok временно ограничил частоту действий для этого профиля/IP. Сделайте паузу или смените прокси.',
        message: 'Лимит действий TikTok',
      };
    }
    return {
      ok: false,
      executedOnTikTok: false,
      code: 'ACTION_REJECTED',
      error: msg
        ? `TikTok отклонил действие (код ${codeNum}): ${msg}`
        : `TikTok отклонил действие (код ${codeNum}).`,
      message: `Отклонено TikTok (${codeNum})`,
    };
  }

  if (signals.action === 'watch') {
    const watched = signals.watchedSeconds ?? 0;
    if (watched >= 2 && (signals.videoPlayed || signals.apiRespondedOk)) {
      return {
        ok: true,
        executedOnTikTok: true,
        message: ACTION_SUCCESS_LABELS.watch,
      };
    }
    if (signals.buttonFound === false) {
      return {
        ok: false,
        executedOnTikTok: false,
        code: 'ELEMENT_NOT_FOUND',
        error: 'Видеоплеер TikTok не загрузился на странице видео.',
        message: 'Видео не открылось',
      };
    }
    return {
      ok: false,
      executedOnTikTok: false,
      code: 'ACTION_REJECTED',
      error: 'Видео TikTok не запустилось в браузере профиля (возможно, недоступно или блокируется прокси).',
      message: 'Просмотр не подтверждён',
    };
  }

  if (signals.action === 'comment' && signals.commentShadowBlocked) {
    return {
      ok: false,
      executedOnTikTok: false,
      code: 'ACTION_REJECTED',
      error:
        'TikTok принял запрос, но скрыл комментарий антибот-фильтром (нет ID комментария cid). Попробуйте прогреть профиль или войти через QR.',
      message: 'Комментарий отфильтрован TikTok',
    };
  }

  if (signals.persistedConfirmed === false) {
    const isBookmark = signals.action === 'bookmark' || signals.action === 'unbookmark';
    const isTicketGuardBlock = signals.ticketGuardResult === '1104';
    if (isTicketGuardBlock) {
      return {
        ok: false,
        executedOnTikTok: false,
        code: 'ACTION_REJECTED',
        error: isBookmark
          ? 'Сервер TikTok отклонил сохранение закладки (TicketGuard 1104 — нет ключа доверенного устройства web_protect). Перезайдите в профиль через QR-код или пароль один раз.'
          : 'Сервер TikTok отклонил лайк (TicketGuard 1104 — нет ключа доверенного устройства web_protect). Перезайдите в профиль через QR-код или пароль один раз.',
        message: 'Блокировка TicketGuard (1104)',
      };
    }
    return {
      ok: false,
      executedOnTikTok: false,
      code: 'ACTION_REJECTED',
      error: isBookmark
        ? 'TikTok принял клик в интерфейсе, но не сохранил закладку на сервере (фильтр TicketGuard / IP). Смените прокси или войдите заново.'
        : 'TikTok принял клик в интерфейсе, но не сохранил лайк на сервере (фильтр прокси / антибот). Нажмите «Сменить IP» и повторите.',
      message: isBookmark ? 'Закладка не сохранилась на TikTok' : 'Лайк не сохранился на TikTok',
    };
  }

  if (signals.apiRespondedOk || (signals.domStateConfirmed && signals.apiStatusCode !== -1)) {
    return {
      ok: true,
      executedOnTikTok: true,
      message: ACTION_SUCCESS_LABELS[signals.action],
    };
  }

  if (signals.buttonFound === false) {
    return {
      ok: false,
      executedOnTikTok: false,
      code: 'ELEMENT_NOT_FOUND',
      error:
        'Не найдена нужная кнопка на странице видео TikTok (возможно, интерфейс изменился или видео удалено).',
      message: 'Элемент не найден',
    };
  }

  return {
    ok: false,
    executedOnTikTok: false,
    code: 'ACTION_REJECTED',
    error:
      'TikTok не подтвердил действие в ответе сервера — состояние не изменено.',
    message: 'Не подтверждено TikTok',
  };
}

export function shouldDispatchAutonomousRealCycle(params: {
  authStatus: string;
  verifiedSession?: boolean;
  sessionVaultId?: string;
  videoUrl?: string | null;
  isQuickSkip?: boolean;
  isTargetVideo: boolean;
  isInFlight: boolean;
  pendingQueueLength: number;
  maxQueueDepth?: number;
}): boolean {
  if (params.authStatus !== 'authorized' || params.verifiedSession === false) {
    return false;
  }
  if (!params.sessionVaultId?.trim()) {
    return false;
  }
  if (params.isQuickSkip || params.isInFlight) {
    return false;
  }
  if (!isRealTikTokVideoUrl(params.videoUrl)) {
    return false;
  }
  const cap = params.maxQueueDepth ?? 6;
  if (!params.isTargetVideo && params.pendingQueueLength >= Math.max(2, Math.floor(cap / 2))) {
    return false;
  }
  return params.pendingQueueLength < cap;
}
