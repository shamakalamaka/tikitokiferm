import React, { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Film,
  Globe,
  Heart,
  KeyRound,
  Loader2,
  Lock,
  MessageCircle,
  Pause,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Send,
  Share2,
  User,
  Volume2,
  X,
} from 'lucide-react';
import type { TikTokAccount, VideoCommentItem } from '../types/farm';
import { PROXY_REGION_OPTIONS } from '../utils/fingerprint';
import {
  cancelTikTokQrLogin,
  pollTikTokQrStatus,
  startTikTokQrLogin,
  type AuthVerificationResult,
  type QrRouteInfo,
} from '../utils/videoFrame';
import { ZoomableQrBox } from './ZoomableQrBox';

export interface ActiveVideoView {
  id: string;
  title: string;
  authorHandle: string;
  soundTitle: string;
  thumbnailUrl: string;
  videoSrc?: string;
  isOrganic: boolean;
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  userComments: VideoCommentItem[];
}

interface TikTokViewportProps {
  account: TikTokAccount;
  video: ActiveVideoView | null;
  size: 'mini' | 'expanded';
  isHovered: boolean;
  onToggleLike?: () => void;
  onToggleBookmark?: () => void;
  onAddComment?: (text: string) => void;
  onSwipeNext?: () => void;
  onSwipePrev?: () => void;
  onToggleFollow?: () => void;
  onLoginInDevice?: (credentials: {
    cookie?: string;
    login?: string;
    password?: string;
    proxy?: string;
    preferredCountryCode?: string;
    verifiedAuthResult?: AuthVerificationResult;
  }) => Promise<{ ok: boolean; error?: string; code?: string }>;
  onVideoEnded?: () => void;
  onVideoDurationDetected?: (durationSec: number) => void;
  onVideoPlaybackFailed?: (videoId: string) => void;
}

export const TikTokViewport: React.FC<TikTokViewportProps> = ({
  account,
  video,
  size,
  isHovered,
  onToggleLike,
  onToggleBookmark,
  onAddComment,
  onSwipeNext,
  onSwipePrev,
  onToggleFollow,
  onLoginInDevice,
  onVideoEnded,
  onVideoDurationDetected,
  onVideoPlaybackFailed,
}) => {
  const isExpanded = size === 'expanded';
  const [manualPaused, setManualPaused] = useState(false);
  const [localCommentsOpen, setLocalCommentsOpen] = useState(false);
  const [commentDraft, setCommentDraft] = useState('');
  const [copiedShare, setCopiedShare] = useState(false);
  const isActionBusy = account.realActionStatus?.state === 'running';
  const isBookmarked = Boolean(account.bookmarkedCurrentVideo);
  const [loginDraft, setLoginDraft] = useState(
    account.loginIdentifier || account.username || ''
  );
  const [passwordDraft, setPasswordDraft] = useState('');
  const [showPassDraft, setShowPassDraft] = useState(false);
  const [proxyDraft, setProxyDraft] = useState(
    account.proxy.isCustom ? account.proxy.customProxyRaw || '' : ''
  );
  const [regionDraft, setRegionDraft] = useState(
    account.proxy.preferredCountryCode || 'AUTO'
  );
  const [authTab, setAuthTab] = useState<'password' | 'qr' | 'cookie'>('password');
  const [cookieDraft, setCookieDraft] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [offerQrRecovery, setOfferQrRecovery] = useState(false);
  const [qrSessionId, setQrSessionId] = useState<string | null>(null);
  const [qrImageUrl, setQrImageUrl] = useState<string | null>(null);
  const [qrState, setQrState] = useState<'idle' | 'loading' | 'new' | 'scanned' | 'confirming' | 'expired' | 'error'>('idle');
  const [qrRouteInfo, setQrRouteInfo] = useState<QrRouteInfo | null>(null);
  const qrSessionRef = useRef<string | null>(null);
  const qrReqCounterRef = useRef(0);
  qrSessionRef.current = qrSessionId;

  const onLoginInDeviceRef = useRef(onLoginInDevice);
  const proxyDraftRef = useRef(proxyDraft);
  const regionDraftRef = useRef(regionDraft);
  onLoginInDeviceRef.current = onLoginInDevice;
  proxyDraftRef.current = proxyDraft;
  regionDraftRef.current = regionDraft;
  const [videoReady, setVideoReady] = useState(false);
  const [failedSrcs, setFailedSrcs] = useState<Record<string, boolean>>({});
  const videoElRef = useRef<HTMLVideoElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const swipeNextRef = useRef(onSwipeNext);
  const swipePrevRef = useRef(onSwipePrev);
  swipeNextRef.current = onSwipeNext;
  swipePrevRef.current = onSwipePrev;
  const lastWheelSwipeAtRef = useRef(0);
  const pointerStartYRef = useRef<number | null>(null);
  const didSwipeDragRef = useRef(false);

  const stopViewportQr = () => {
    qrReqCounterRef.current += 1;
    const id = qrSessionRef.current;
    if (id) {
      qrSessionRef.current = null;
      setQrSessionId(null);
      void cancelTikTokQrLogin(id);
    }
  };

  useEffect(() => {
    return () => {
      stopViewportQr();
    };
  }, []);

  useEffect(() => {
    setPasswordDraft('');
    setCookieDraft('');
    setLoginError(null);
    setOfferQrRecovery(false);
    setAuthTab('password');
    stopViewportQr();
  }, [account.id]);

  useEffect(() => {
    setLoginDraft(account.loginIdentifier || account.username || '');
    setProxyDraft(account.proxy.isCustom ? account.proxy.customProxyRaw || '' : '');
    setRegionDraft(account.proxy.preferredCountryCode || 'AUTO');
  }, [
    account.id,
    account.loginIdentifier,
    account.username,
    account.proxy.customProxyRaw,
    account.proxy.isCustom,
    account.proxy.preferredCountryCode,
  ]);

  useEffect(() => {
    setVideoReady(false);
    setManualPaused(false);
    setCopiedShare(false);
  }, [video?.id, video?.videoSrc]);

  const isAuthorized = account.authStatus === 'authorized' && account.verifiedSession !== false;
  const isLoggingIn = account.authStatus === 'logging_in';

  useEffect(() => {
    const el = screenRef.current;
    if (!el || !isExpanded || !isAuthorized) return;
    const onNativeWheel = (e: WheelEvent) => {
      if (localCommentsOpen) return;
      if (Math.abs(e.deltaY) < 16) return;
      e.preventDefault();
      e.stopPropagation();
      const now = Date.now();
      if (now - lastWheelSwipeAtRef.current < 350) return;
      lastWheelSwipeAtRef.current = now;
      if (e.deltaY > 0) {
        swipeNextRef.current?.();
      } else {
        swipePrevRef.current?.();
      }
    };
    el.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => el.removeEventListener('wheel', onNativeWheel);
  }, [isExpanded, isAuthorized, localCommentsOpen, video?.id]);

  // Video MUST NOT play unless authorized, active (not paused/resting), and hovered or expanded 2x
  const isPlaying =
    isAuthorized &&
    Boolean(video) &&
    account.status !== 'paused' &&
    account.status !== 'resting' &&
    !manualPaused &&
    (isExpanded || isHovered);

  const activeVideoSrc =
    video?.videoSrc && !failedSrcs[video.videoSrc] ? video.videoSrc : undefined;
  const shouldMountVideoEl = Boolean(activeVideoSrc) && isPlaying;

  // Control real <video> element playback strictly based on hover/expanded state
  useEffect(() => {
    const el = videoElRef.current;
    if (!el || !shouldMountVideoEl) return;
    if (isPlaying) {
      if (el.ended) {
        el.currentTime = 0;
      }
      if (el.paused) {
        el.play().catch(() => {
          // Autoplay policy safe catch
        });
      }
    } else if (!el.paused) {
      el.pause();
    }
  }, [isPlaying, shouldMountVideoEl, video?.id, account.currentRepeatCount]);

  const handleVideoElementEnded = () => {
    const el = videoElRef.current;
    const repeatCount = Math.max(1, account.currentRepeatCount || 1);
    const repeatTarget = Math.max(1, account.currentRepeatTarget || 1);
    onVideoEnded?.();
    if (el && repeatCount < repeatTarget && isPlaying) {
      el.currentTime = 0;
      el.play().catch(() => {});
    }
  };

  const showCommentsDrawer = isExpanded ? localCommentsOpen : account.commentsSheetOpen;
  const progressPercent = Math.min(
    100,
    Math.round((account.watchElapsedSec / Math.max(1, account.watchTargetSec)) * 100)
  );

  const handlePointerDownSwipe = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isExpanded || !isAuthorized || localCommentsOpen) return;
    pointerStartYRef.current = e.clientY;
    didSwipeDragRef.current = false;
  };

  const handlePointerUpSwipe = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isExpanded || !isAuthorized || localCommentsOpen) return;
    const startY = pointerStartYRef.current;
    pointerStartYRef.current = null;
    if (startY === null) return;
    const dy = e.clientY - startY;
    if (Math.abs(dy) > 45) {
      didSwipeDragRef.current = true;
      if (dy < 0) {
        onSwipeNext?.();
      } else {
        onSwipePrev?.();
      }
    }
  };

  const handleSubmitComment = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = commentDraft.trim();
    if (!trimmed || !onAddComment) return;
    onAddComment(trimmed);
    setCommentDraft('');
  };

  const beginViewportQrLogin = async () => {
    stopViewportQr();
    const reqId = qrReqCounterRef.current;
    setLoginError(null);
    setOfferQrRecovery(false);
    setQrImageUrl(null);
    setQrRouteInfo(null);
    setQrState('loading');

    const explicitProxy = proxyDraftRef.current.trim();
    const savedRealProxy =
      account.proxy.isCustom || account.proxy.isAutoPicked
        ? account.proxy.customProxyRaw?.trim() || ''
        : '';
    const regionArg = regionDraftRef.current === 'AUTO' ? undefined : regionDraftRef.current;

    const res = await startTikTokQrLogin({
      proxy: explicitProxy || savedRealProxy || undefined,
      preferredCountryCode: regionArg,
      allowProxyFallback: !explicitProxy && Boolean(savedRealProxy),
      sessionVaultId: account.sessionVaultId,
      accountId: account.id,
    });

    if (qrReqCounterRef.current !== reqId) {
      if (res.qrSessionId) void cancelTikTokQrLogin(res.qrSessionId);
      return;
    }
    if (!res.ok || !res.qrSessionId || !res.qrImageDataUrl) {
      setQrState('error');
      setLoginError(res.error || 'Не удалось получить QR-код TikTok.');
      return;
    }
    setQrSessionId(res.qrSessionId);
    setQrImageUrl(res.qrImageDataUrl);
    setQrRouteInfo(
      res.routeInfo ||
        (res.assignedProxy
          ? {
              mode: 'auto_proxy',
              country: res.assignedProxy.country,
              countryCode: res.assignedProxy.countryCode,
              city: res.assignedProxy.city,
              ip: res.assignedProxy.ip,
              label: `Прокси ${res.assignedProxy.ip}:${res.assignedProxy.port} (${res.assignedProxy.countryCode})`,
            }
          : null)
    );
    setQrState('new');
  };

  useEffect(() => {
    if (!isExpanded || isAuthorized || authTab !== 'qr') {
      stopViewportQr();
      setQrState('idle');
      return;
    }
    void beginViewportQrLogin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isExpanded, isAuthorized, authTab, account.id]);

  useEffect(() => {
    if (!isExpanded || isAuthorized || authTab !== 'qr' || !qrSessionId) return;
    if (qrState !== 'new' && qrState !== 'scanned' && qrState !== 'confirming') return;

    let cancelled = false;
    let inFlight = false;
    let transientErrors = 0;
    let timeoutId: number | undefined;

    const tickPoll = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const st = await pollTikTokQrStatus(qrSessionId);
        if (cancelled) return;
        if (st.transientError) {
          transientErrors += 1;
          if (transientErrors >= 4) {
            cancelled = true;
            qrSessionRef.current = null;
            setQrSessionId(null);
            setQrState('error');
            setLoginError(st.error || 'Потеряна связь с сервером при проверке QR-кода.');
            return;
          }
        } else {
          transientErrors = 0;
          if (st.status === 'scanned') {
            setQrState(st.confirming ? 'confirming' : 'scanned');
          } else if (st.status === 'confirmed' && st.verifiedAuth && st.username) {
            cancelled = true;
            qrSessionRef.current = null;
            setQrSessionId(null);
            setQrState('confirming');
            if (onLoginInDeviceRef.current) {
              const loginRes = await onLoginInDeviceRef.current({
                proxy: proxyDraftRef.current.trim() || undefined,
                preferredCountryCode:
                  regionDraftRef.current === 'AUTO' ? undefined : regionDraftRef.current,
                verifiedAuthResult: {
                  ok: true,
                  verifiedAuth: true,
                  generatedSession: true,
                  username: st.username,
                  displayName: st.displayName,
                  avatarUrl: st.avatarUrl ?? null,
                  userId: st.userId,
                  sessionVaultId: st.sessionVaultId,
                  sessionBackup: st.sessionBackup,
                  cookiesCount: st.cookiesCount,
                  cookiesSavedAt: st.cookiesSavedAt,
                  assignedProxy: st.assignedProxy,
                },
              });
              if (loginRes && !loginRes.ok) {
                setQrState('error');
                setLoginError(loginRes.error || 'Не удалось сохранить сессию после подтверждения QR.');
              }
            }
            return;
          } else if (st.status === 'expired' || st.status === 'error') {
            cancelled = true;
            qrSessionRef.current = null;
            setQrSessionId(null);
            setQrState(st.status === 'error' ? 'error' : 'expired');
            if (st.error) setLoginError(st.error);
            return;
          }
        }
      } finally {
        inFlight = false;
      }
      if (!cancelled) {
        timeoutId = window.setTimeout(() => void tickPoll(), 1400);
      }
    };

    timeoutId = window.setTimeout(() => void tickPoll(), 600);
    return () => {
      cancelled = true;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [isExpanded, isAuthorized, authTab, qrSessionId, qrState]);

  const handleSubmitDeviceLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCookie = cookieDraft.trim();
    const cleanLogin = loginDraft.trim();
    const cleanPassword = passwordDraft.trim();
    const cleanProxy = proxyDraft.trim();

    if (authTab === 'qr') {
      void beginViewportQrLogin();
      return;
    }

    if (authTab === 'cookie' || cleanCookie) {
      if (!cleanCookie) {
        setLoginError('Вставьте sessionid=..., токен или JSON из Cookie-Editor.');
        return;
      }
      setLoginError(null);
      setOfferQrRecovery(false);
      if (onLoginInDevice) {
        const res = await onLoginInDevice({ cookie: cleanCookie, proxy: cleanProxy || undefined });
        if (!res.ok) {
          setLoginError(res.error || 'Сервер TikTok отклонил sessionid.');
          return;
        }
        setCookieDraft('');
      }
      return;
    }

    if (!cleanLogin || !cleanPassword) {
      setLoginError('Введите логин (@username или email) и пароль от аккаунта TikTok.');
      return;
    }

    setLoginError(null);
    setOfferQrRecovery(false);
    if (onLoginInDevice) {
      const res = await onLoginInDevice({
        login: cleanLogin,
        password: cleanPassword,
        proxy: cleanProxy || undefined,
        preferredCountryCode: regionDraft === 'AUTO' ? undefined : regionDraft,
      });
      if (!res.ok) {
        const isAntiBot =
          res.code === 'RATE_LIMITED' ||
          res.code === 'CAPTCHA_REQUIRED' ||
          res.code === 'TWO_FACTOR_REQUIRED' ||
          res.code === 'LOGIN_NOT_CONFIRMED';
        setOfferQrRecovery(isAntiBot);
        setLoginError(res.error || 'Не удалось войти и создать сессию TikTok.');
        return;
      }
      setPasswordDraft('');
      setCookieDraft('');
    }
  };

  if (!isAuthorized) {
    return (
      <div
        data-testid={`tiktok-screen-${account.id}`}
        data-video-playing="false"
        className={`relative overflow-hidden bg-[#0D1017] select-none flex flex-col ${
          isExpanded
            ? 'w-[344px] h-[612px] rounded-[28px] border-2 border-white/15 shadow-2xl'
            : 'w-full aspect-[9/16] rounded-lg border border-rose-500/30'
        }`}
      >
        <div
          className={`flex items-center justify-between text-white/85 ${
            isExpanded ? 'px-5 pt-3 text-[11px]' : 'px-2.5 pt-1.5 text-[9px]'
          }`}
        >
          <span className="font-mono tabular-nums font-medium">
            {new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
          </span>
          <div className="flex items-center gap-1.5 font-mono text-[9px] text-white/75">
            <span>{account.deviceProfile.os}</span>
            <span aria-hidden="true">·</span>
            <span>{account.deviceProfile.sensors.batteryLevel}%</span>
          </div>
        </div>

        {isExpanded ? (
          <div className="flex-1 flex flex-col justify-center px-5 py-3 overflow-y-auto">
            <div className="mb-3 text-center space-y-1">
              <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-2xl bg-[#FE2C55]/15 border border-[#FE2C55]/35 text-[#FE2C55]">
                {authTab === 'qr' ? (
                  <QrCode className="h-4 w-4" />
                ) : authTab === 'cookie' ? (
                  <KeyRound className="h-4 w-4" />
                ) : (
                  <Lock className="h-4 w-4" />
                )}
              </div>
              <h3 className="text-sm font-bold text-white">Вход в профиль TikTok</h3>
              <p className="text-[11px] text-slate-400 leading-snug">
                Устройство {account.deviceProfile.model}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#161A24] p-1 border border-white/10 mb-2.5">
              <button
                type="button"
                onClick={() => {
                  setLoginError(null);
                  setOfferQrRecovery(false);
                  setAuthTab('password');
                }}
                className={`rounded-lg py-1 text-[10px] font-semibold transition-colors ${
                  authTab === 'password'
                    ? 'bg-[#FE2C55] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Пароль
              </button>
              <button
                type="button"
                onClick={() => {
                  setLoginError(null);
                  setOfferQrRecovery(false);
                  setAuthTab('qr');
                }}
                className={`rounded-lg py-1 text-[10px] font-semibold transition-colors ${
                  authTab === 'qr'
                    ? 'bg-[#FE2C55] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                QR с телефона
              </button>
              <button
                type="button"
                onClick={() => {
                  setLoginError(null);
                  setOfferQrRecovery(false);
                  setAuthTab('cookie');
                }}
                className={`rounded-lg py-1 text-[10px] font-semibold transition-colors ${
                  authTab === 'cookie'
                    ? 'bg-[#FE2C55] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Cookie / JSON
              </button>
            </div>

            <form onSubmit={handleSubmitDeviceLogin} className="space-y-2.5">
              {authTab === 'password' && (
                <>
                  <div>
                    <label
                      htmlFor="device-login-input"
                      className="block text-[11px] font-medium text-slate-300 mb-1"
                    >
                      Логин (@username) или email
                    </label>
                    <div className="relative">
                      <User className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                      <input
                        id="device-login-input"
                        type="text"
                        value={loginDraft}
                        onChange={(e) => setLoginDraft(e.target.value)}
                        disabled={isLoggingIn}
                        placeholder="@username или email"
                        className="w-full rounded-xl bg-[#161A24] border border-white/15 pl-9 pr-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#FE2C55]"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="device-password-input"
                      className="block text-[11px] font-medium text-slate-300 mb-1"
                    >
                      Пароль
                    </label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                      <input
                        id="device-password-input"
                        type={showPassDraft ? 'text' : 'password'}
                        value={passwordDraft}
                        onChange={(e) => setPasswordDraft(e.target.value)}
                        disabled={isLoggingIn}
                        placeholder="Пароль TikTok"
                        className="w-full rounded-xl bg-[#161A24] border border-white/15 pl-9 pr-9 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#FE2C55]"
                      />
                      <button
                        type="button"
                        aria-label={showPassDraft ? 'Скрыть пароль' : 'Показать пароль'}
                        onClick={() => setShowPassDraft((prev) => !prev)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                      >
                        {showPassDraft ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>
                </>
              )}

              {authTab === 'qr' && (() => {
                const viewportQrStatusText =
                  qrState === 'confirming'
                    ? 'Вход подтверждён! Загружаем профиль...'
                    : qrState === 'scanned'
                      ? 'Отсканирован! Подтвердите вход на телефоне'
                      : qrState === 'error'
                        ? 'QR-сессия отклонена — введите свой прокси ниже и обновите'
                        : qrState === 'expired'
                          ? 'Код истёк — нажмите кнопку ниже'
                          : 'Ожидание сканирования...';

                return (
                <div className="rounded-xl bg-[#161A24] border border-white/10 p-3 flex flex-col items-center text-center space-y-2">
                  <ZoomableQrBox
                    qrImageUrl={qrImageUrl}
                    qrState={qrState}
                    onRetry={() => void beginViewportQrLogin()}
                    sizeClassName="h-[142px] w-[142px]"
                    imgAlt="QR-код TikTok"
                    retryLabel="Обновить"
                    statusText={viewportQrStatusText}
                    routeLabel={qrRouteInfo?.label}
                  />
                  <p className="text-[10px] text-slate-300 leading-snug">
                    {qrImageUrl && qrState !== 'loading'
                      ? 'Нажмите на QR, чтобы увеличить · Сканируйте в TikTok'
                      : 'Откройте TikTok на телефоне → Профиль → ≡ → Мой QR-код → Сканер'}
                  </p>
                  <p
                    className={`text-[10px] font-medium ${
                      qrState === 'scanned' || qrState === 'confirming'
                        ? 'text-emerald-400'
                        : qrState === 'expired' || qrState === 'error'
                          ? 'text-rose-400'
                          : 'text-sky-400'
                    }`}
                  >
                    {viewportQrStatusText}
                  </p>
                  {qrRouteInfo && (
                    <p className="text-[10px] text-slate-400 leading-snug">
                      Маршрут: <span className="text-slate-200">{qrRouteInfo.label}</span>
                    </p>
                  )}
                </div>
                );
              })()}

              {authTab === 'cookie' && (
                <div>
                  <label
                    htmlFor="device-cookie-input"
                    className="block text-[11px] font-medium text-slate-300 mb-1"
                  >
                    Cookie (sessionid) или JSON из Cookie-Editor
                  </label>
                  <textarea
                    id="device-cookie-input"
                    rows={3}
                    value={cookieDraft}
                    onChange={(e) => setCookieDraft(e.target.value)}
                    disabled={isLoggingIn}
                    placeholder={'sessionid=... или JSON массив из Cookie-Editor'}
                    className="w-full rounded-xl bg-[#161A24] border border-white/15 px-3 py-1.5 font-mono text-[11px] text-white placeholder:text-slate-500 focus:outline-none focus:border-[#FE2C55]"
                  />
                </div>
              )}

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="device-proxy-input"
                    className="block text-[11px] font-medium text-slate-300"
                  >
                    Прокси (пусто = авто-подбор)
                  </label>
                  <select
                    aria-label="Регион авто-прокси для входа"
                    value={regionDraft}
                    onChange={(e) => setRegionDraft(e.target.value)}
                    disabled={isLoggingIn}
                    className="rounded-md bg-[#161A24] border border-white/15 px-1.5 py-0.5 text-[10px] text-slate-200 focus:outline-none focus:border-[#FE2C55]"
                  >
                    {PROXY_REGION_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.code === 'AUTO' ? 'Авто-регион' : opt.code}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="relative">
                  <Globe className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    id="device-proxy-input"
                    type="text"
                    value={proxyDraft}
                    onChange={(e) => setProxyDraft(e.target.value)}
                    disabled={isLoggingIn}
                    placeholder={
                      account.proxy.isAutoPicked
                        ? `Авто (${account.proxy.ip}:${account.proxy.port} · ${account.proxy.countryCode})`
                        : `Авто-подбор (${regionDraft === 'AUTO' ? 'любая страна' : regionDraft})`
                    }
                    className="w-full rounded-xl bg-[#161A24] border border-white/15 pl-9 pr-3 py-1.5 font-mono text-[11px] text-white placeholder:text-slate-500 focus:outline-none focus:border-[#FE2C55]"
                  />
                </div>
              </div>

              {loginError && (
                <div role="alert" className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-2 space-y-1.5">
                  <p className="text-[11px] text-rose-300 leading-snug">{loginError}</p>
                  {offerQrRecovery && (
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setAuthTab('qr')}
                        className="rounded-md bg-[#FE2C55] px-2 py-1 text-[10px] font-semibold text-white hover:bg-[#e52349]"
                      >
                        Войти по QR-коду
                      </button>
                      <button
                        type="button"
                        onClick={() => setAuthTab('cookie')}
                        className="rounded-md bg-white/10 px-2 py-1 text-[10px] font-medium text-white hover:bg-white/15"
                      >
                        Вставить Cookie
                      </button>
                    </div>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={isLoggingIn || (authTab === 'qr' && qrState === 'loading')}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#FE2C55] py-2.5 text-xs font-semibold text-white hover:bg-[#e52349] transition-colors disabled:opacity-60"
              >
                {isLoggingIn ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Авто-прокси и вход в TikTok...</span>
                  </>
                ) : authTab === 'qr' ? (
                  <>
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Обновить QR-код</span>
                  </>
                ) : (
                  <span>
                    {authTab === 'cookie'
                      ? 'Войти по Cookie / JSON'
                      : 'Войти и создать сессию'}
                  </span>
                )}
              </button>
            </form>

            <div className="mt-2.5 rounded-xl bg-white/[0.04] border border-white/[0.06] px-3 py-1.5 text-[10px] text-slate-400 font-mono truncate">
              {account.proxy.isCustom ? 'Свой' : account.proxy.isAutoPicked ? 'Авто-живой' : 'Пул'}:{' '}
              {account.proxy.ip}:{account.proxy.port} ({account.proxy.preferredCountryCode || account.proxy.countryCode}) ·{' '}
              {account.fingerprint.canvasHash}
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-2">
            <div className="mb-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-rose-500/15 border border-rose-500/35 text-rose-400">
              {isLoggingIn ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Lock className="h-3.5 w-3.5" />
              )}
            </div>
            <p className="text-[9px] font-semibold text-white">
              {isLoggingIn ? 'Генерация сессии...' : 'Требуется вход'}
            </p>
            <p className="mt-0.5 text-[8px] text-slate-400 leading-tight">
              Нажмите 2x для входа в профиль
            </p>
          </div>
        )}
      </div>
    );
  }

  if (!video) {
    return (
      <div
        data-testid={`tiktok-screen-${account.id}`}
        data-video-playing="false"
        className={`relative overflow-hidden bg-[#08090C] select-none flex flex-col items-center justify-center text-center p-3 ${
          isExpanded
            ? 'w-[344px] h-[612px] rounded-[28px] border-2 border-white/15 shadow-2xl'
            : 'w-full aspect-[9/16] rounded-lg border border-white/10'
        }`}
      >
        <Film className={isExpanded ? 'h-8 w-8 text-slate-600 mb-2' : 'h-5 w-5 text-slate-600 mb-1.5'} />
        <p className={`font-medium text-slate-300 ${isExpanded ? 'text-xs' : 'text-[9px]'}`}>
          Нет активного видео
        </p>
        <p className={`text-slate-500 mt-1 ${isExpanded ? 'text-[11px] max-w-[220px]' : 'text-[8px]'}`}>
          Добавьте ссылку на видео в панели справа
        </p>
      </div>
    );
  }

  return (
    <div
      ref={screenRef}
      data-testid={`tiktok-screen-${account.id}`}
      data-video-playing={isPlaying ? 'true' : 'false'}
      data-video-id={video.id}
      data-repeat-count={account.currentRepeatCount || 1}
      data-repeat-target={account.currentRepeatTarget || 1}
      onPointerDown={handlePointerDownSwipe}
      onPointerUp={handlePointerUpSwipe}
      className={`relative overflow-hidden bg-[#08090C] select-none ${
        isExpanded
          ? 'w-[344px] h-[612px] rounded-[28px] border-2 border-white/15 shadow-2xl touch-none'
          : 'w-full aspect-[9/16] rounded-lg border border-white/10'
      }`}
    >
      {/* Instant base frame so preview never flashes black or stalls on load */}
      {video.thumbnailUrl ? (
        <img
          src={video.thumbnailUrl}
          alt={video.title}
          draggable={false}
          referrerPolicy="no-referrer"
          className={`absolute inset-0 h-full w-full object-cover transition-transform duration-300 ${
            isPlaying && (!shouldMountVideoEl || !videoReady)
              ? 'animate-video-pan'
              : isPlaying
                ? 'scale-100'
                : 'scale-100 brightness-[0.82]'
          }`}
        />
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-[#1A1D29] via-[#10131C] to-[#08090C]" />
      )}

      {/* Mount real <video> ONLY when hovered or expanded 2x to keep preview grid ultra-fast */}
      {shouldMountVideoEl && activeVideoSrc && (
        <video
          key={video.id}
          ref={videoElRef}
          src={activeVideoSrc}
          autoPlay
          muted
          playsInline
          preload="auto"
          onCanPlay={() => setVideoReady(true)}
          onPlaying={() => setVideoReady(true)}
          onLoadedMetadata={(e) => {
            const dur = e.currentTarget.duration;
            if (dur && Number.isFinite(dur) && dur >= 3) {
              onVideoDurationDetected?.(Math.round(dur));
            }
          }}
          onError={() => {
            setFailedSrcs((prev) => ({ ...prev, [activeVideoSrc]: true }));
            setVideoReady(false);
            onVideoPlaybackFailed?.(video.id);
          }}
          onEnded={handleVideoElementEnded}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${
            videoReady ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}

      {/* Contrast scrim for legible TikTok HUD */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-black/85" />

      {/* Mobile Status Bar (Top) */}
      <div
        className={`relative z-10 flex items-center justify-between text-white/90 ${
          isExpanded ? 'px-5 pt-3 text-[11px]' : 'px-2.5 pt-1.5 text-[9px]'
        }`}
      >
        <span className="font-mono tabular-nums font-medium">
          {new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
        </span>
        <div className="flex items-center gap-1.5 font-mono text-[9px] text-white/80">
          <span>{account.deviceProfile.os}</span>
          <span aria-hidden="true">·</span>
          <span>{account.deviceProfile.sensors.batteryLevel}%</span>
        </div>
      </div>

      {/* TikTok Top Feed Tabs */}
      <div
        className={`relative z-10 flex items-center justify-center gap-3 font-semibold ${
          isExpanded ? 'mt-1 text-xs' : 'mt-0.5 text-[9px]'
        }`}
      >
        <span className="text-white/60">Подписки</span>
        <span className="text-white border-b-2 border-white pb-0.5">
          {video.isOrganic ? 'Для вас' : 'По ссылке'}
        </span>
        {isExpanded && (account.currentRepeatTarget || 1) > 1 && (
          <span className="rounded bg-black/55 px-1.5 py-0.5 font-mono text-[10px] font-medium text-sky-300">
            {account.currentRepeatCount || 1}/{account.currentRepeatTarget}×
          </span>
        )}
      </div>

      {isExpanded && account.realActionStatus && account.realActionStatus.state !== 'idle' && (
        <div
          data-testid={`real-action-banner-${account.id}`}
          role={account.realActionStatus.state === 'error' ? 'alert' : 'status'}
          className={`relative z-20 mx-3 mt-2 flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium leading-snug backdrop-blur-sm ${
            account.realActionStatus.state === 'running'
              ? 'bg-sky-950/85 border-sky-400/40 text-sky-200'
              : account.realActionStatus.state === 'success'
                ? 'bg-emerald-950/85 border-emerald-400/40 text-emerald-200'
                : 'bg-rose-950/90 border-rose-400/45 text-rose-200'
          }`}
        >
          {account.realActionStatus.state === 'running' && (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-300" />
          )}
          <span className="line-clamp-2">{account.realActionStatus.text}</span>
        </div>
      )}

      {/* Center Clickable Area in Expanded Mode or Hover Indicator in Mini Mode */}
      {isExpanded ? (
        <button
          type="button"
          aria-label={manualPaused ? 'Воспроизвести видео' : 'Поставить видео на паузу'}
          onClick={() => {
            if (didSwipeDragRef.current) {
              didSwipeDragRef.current = false;
              return;
            }
            setManualPaused((prev) => !prev);
          }}
          className="absolute inset-x-0 top-16 bottom-28 z-10 flex items-center justify-center cursor-pointer bg-transparent focus:outline-none"
        >
          {account.status === 'resting' ? (
            <span className="rounded-lg bg-black/80 border border-indigo-400/35 px-3 py-1.5 text-[11px] font-medium text-indigo-200">
              Перерыв ленты · авто-включение через {Math.max(1, Math.ceil(account.dailySchedule.cooldownRemainingSec / 60))} мин
            </span>
          ) : (
            manualPaused && (
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/75 text-white">
                <Play className="h-7 w-7 translate-x-0.5 fill-white" />
              </span>
            )
          )}
        </button>
      ) : (
        !isPlaying && (
          <div className="pointer-events-none absolute inset-y-0 left-0 right-7 z-10 flex items-center justify-center px-1.5">
            <div className="flex items-center gap-1 rounded-md bg-black/80 px-1.5 py-1 text-[9px] font-medium text-white/95 border border-white/15 shadow-sm">
              <Pause className="h-2.5 w-2.5 shrink-0 text-white/85" />
              <span className="whitespace-nowrap">
                {account.status === 'paused'
                  ? 'На паузе'
                  : account.status === 'resting'
                    ? 'Отдых'
                    : 'Наведите'}
              </span>
            </div>
          </div>
        )
      )}

      {/* Simulated Human Tap Ripple */}
      {account.humanTapPoint && isPlaying && (
        <div
          className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2"
          style={{
            left: `${account.humanTapPoint.x}%`,
            top: `${account.humanTapPoint.y}%`,
          }}
        >
          <span className="block h-6 w-6 rounded-full border-2 border-[#25F4EE] bg-[#25F4EE]/20" />
        </div>
      )}

      {/* Right Side TikTok Action Rail */}
      <div
        className={`absolute right-2 z-20 flex flex-col items-center ${
          isExpanded ? 'bottom-20 gap-4 right-3' : 'bottom-9 gap-2 right-1.5'
        }`}
      >
        <div className="relative flex flex-col items-center">
          <div
            className={`flex items-center justify-center rounded-full border border-white bg-[#1D2230] font-semibold text-white ${
              isExpanded ? 'h-10 w-10 text-xs' : 'h-6 w-6 text-[9px]'
            }`}
          >
            {video.authorHandle.replace(/^@/, '').slice(0, 2).toUpperCase()}
          </div>
          {isExpanded ? (
            <button
              type="button"
              disabled={isActionBusy}
              aria-label={account.followedCurrentAuthor ? 'Отписаться от автора' : 'Подписаться на автора'}
              onClick={onToggleFollow}
              className={`-mt-2 flex h-5 w-5 items-center justify-center rounded-full text-white transition-colors disabled:opacity-50 ${
                account.followedCurrentAuthor ? 'bg-emerald-600' : 'bg-[#FE2C55]'
              }`}
            >
              {account.followedCurrentAuthor ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
            </button>
          ) : null}
        </div>

        {isExpanded ? (
          <button
            type="button"
            disabled={isActionBusy}
            aria-label={account.likedCurrentVideo ? 'Убрать лайк' : 'Поставить лайк'}
            onClick={onToggleLike}
            className="flex flex-col items-center gap-0.5 text-white transition-transform active:scale-90 disabled:opacity-50"
          >
            <Heart
              className={`h-7 w-7 ${
                account.likedCurrentVideo ? 'fill-[#FE2C55] text-[#FE2C55]' : 'text-white'
              }`}
            />
            <span className="font-mono text-[11px] tabular-nums">
              {video.likesCount + (account.likedCurrentVideo ? 1 : 0)}
            </span>
          </button>
        ) : (
          <div className="flex flex-col items-center">
            <Heart
              className={`h-3.5 w-3.5 ${
                account.likedCurrentVideo ? 'fill-[#FE2C55] text-[#FE2C55]' : 'text-white/90'
              }`}
            />
            <span className="font-mono text-[8px] tabular-nums text-white/80">
              {video.likesCount}
            </span>
          </div>
        )}

        {isExpanded ? (
          <button
            type="button"
            aria-label="Открыть комментарии"
            onClick={() => setLocalCommentsOpen((prev) => !prev)}
            className="flex flex-col items-center gap-0.5 text-white transition-transform active:scale-90"
          >
            <MessageCircle className="h-7 w-7 text-white" />
            <span className="font-mono text-[11px] tabular-nums">
              {video.commentsCount}
            </span>
          </button>
        ) : (
          <div className="flex flex-col items-center">
            <MessageCircle className="h-3.5 w-3.5 text-white/90" />
            <span className="font-mono text-[8px] tabular-nums text-white/80">
              {video.commentsCount}
            </span>
          </div>
        )}

        {isExpanded && (
          <>
            <button
              type="button"
              disabled={isActionBusy}
              aria-label={isBookmarked ? 'Удалить из закладок' : 'Добавить в избранное'}
              onClick={onToggleBookmark}
              className="flex flex-col items-center gap-0.5 text-white disabled:opacity-50"
            >
              <Bookmark
                className={`h-6 w-6 ${isBookmarked ? 'fill-amber-400 text-amber-400' : 'text-white'}`}
              />
            </button>
            <button
              type="button"
              aria-label="Поделиться видео"
              onClick={() => {
                setCopiedShare(true);
                window.setTimeout(() => setCopiedShare(false), 1500);
              }}
              className="flex flex-col items-center gap-0.5 text-white"
            >
              {copiedShare ? (
                <Check className="h-6 w-6 text-emerald-400" />
              ) : (
                <Share2 className="h-6 w-6 text-white" />
              )}
              <span className="font-mono text-[10px] tabular-nums">
                {copiedShare ? 'ОК' : video.sharesCount}
              </span>
            </button>
          </>
        )}

        <div
          className={`flex items-center justify-center rounded-full border border-white/30 bg-[#1B1F2A] ${
            isExpanded ? 'h-8 w-8' : 'h-4 w-4'
          } ${isPlaying ? 'animate-spin-disc' : ''}`}
        >
          <Volume2 className={isExpanded ? 'h-3.5 w-3.5 text-white' : 'h-2 w-2 text-white'} />
        </div>
      </div>

      {/* Clear On-Screen Next / Previous Video Controls in Expanded Mode */}
      {isExpanded && isAuthorized && (
        <div className="absolute bottom-3.5 right-3 z-20 flex items-center gap-1.5">
          {onSwipePrev && (
            <button
              type="button"
              aria-label="Предыдущее видео"
              title="Предыдущее видео (↑ или скролл вверх)"
              onClick={(e) => {
                e.stopPropagation();
                onSwipePrev();
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-black/75 border border-white/25 text-white hover:bg-white/20 transition-colors"
            >
              <ChevronUp className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            aria-label="Следующее видео"
            title="Следующее видео (↓ или скролл вниз)"
            onClick={(e) => {
              e.stopPropagation();
              onSwipeNext?.();
            }}
            className="inline-flex items-center gap-1 rounded-full bg-[#FE2C55] px-3 py-1.5 text-[11px] font-semibold text-white shadow-lg hover:bg-[#e52349] transition-colors whitespace-nowrap"
          >
            <span>Следующее</span>
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Bottom Video Caption & Sound */}
      <div
        className={`pointer-events-none absolute z-10 ${
          isExpanded ? 'right-40 bottom-4 left-4' : 'right-8 bottom-2.5 left-2'
        }`}
      >
        <p
          className={`font-semibold text-white truncate ${
            isExpanded ? 'text-sm mb-1' : 'text-[10px] mb-0.5'
          }`}
        >
          {video.authorHandle}
        </p>
        <p
          className={`text-white/90 line-clamp-2 leading-snug ${
            isExpanded ? 'text-xs mb-1.5' : 'text-[8px]'
          }`}
        >
          {video.title}
        </p>
        {isExpanded && (
          <p className="text-[11px] text-white/75 truncate">{video.soundTitle}</p>
        )}
      </div>

      {/* Video Playback Progress Bar */}
      <div className="absolute inset-x-0 bottom-0 z-20 h-[3px] bg-white/20">
        <div
          className={`h-full transition-all duration-300 ${
            isPlaying ? 'bg-[#FE2C55]' : 'bg-white/45'
          }`}
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      {/* In-App TikTok Comments Sheet */}
      {showCommentsDrawer && (
        <div
          className={`absolute inset-x-0 bottom-0 z-30 flex flex-col rounded-t-2xl bg-[#141720]/95 border-t border-white/15 ${
            isExpanded ? 'h-[58%] p-4' : 'h-[45%] p-2'
          }`}
        >
          <div className="flex items-center justify-between pb-2 border-b border-white/10">
            <span className={`font-semibold text-white ${isExpanded ? 'text-xs' : 'text-[9px]'}`}>
              Комментарии ({video.commentsCount})
            </span>
            {isExpanded && (
              <button
                type="button"
                aria-label="Закрыть комментарии"
                onClick={() => setLocalCommentsOpen(false)}
                className="rounded p-1 text-white/70 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto py-2 space-y-2">
            {video.userComments.length === 0 ? (
              <p className="text-center text-xs text-white/50 py-4">Пока нет комментариев</p>
            ) : (
              video.userComments.map((c) => (
                <div key={c.id} className="text-left">
                  <div className="flex items-center gap-1.5">
                    <span className={`font-semibold text-white/85 ${isExpanded ? 'text-[11px]' : 'text-[8px]'}`}>
                      {c.author}
                    </span>
                    <span className={`text-white/45 ${isExpanded ? 'text-[10px]' : 'text-[7px]'}`}>
                      {c.timestamp}
                    </span>
                  </div>
                  <p className={`text-white/90 leading-snug ${isExpanded ? 'text-xs' : 'text-[8px]'}`}>
                    {c.text}
                  </p>
                </div>
              ))
            )}
          </div>

          {isExpanded && (
            <form onSubmit={handleSubmitComment} className="mt-2 flex items-center gap-2 pt-2 border-t border-white/10">
              <input
                type="text"
                value={commentDraft}
                onChange={(e) => setCommentDraft(e.target.value)}
                placeholder="Написать комментарий..."
                className="flex-1 rounded-lg bg-white/10 px-3 py-1.5 text-xs text-white placeholder:text-white/45 focus:outline-none focus:ring-1 focus:ring-[#FE2C55]"
              />
              <button
                type="submit"
                disabled={isActionBusy || !commentDraft.trim()}
                aria-label="Отправить комментарий"
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FE2C55] text-white hover:bg-[#e4244a] transition-colors disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
};
