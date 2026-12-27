import React, { useEffect, useState } from 'react';
import {
  Clock,
  Cpu,
  FastForward,
  Globe,
  Heart,
  KeyRound,
  Loader2,
  LogOut,
  Play,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import type { DailyWatchSchedule, TikTokAccount } from '../types/farm';
import { getAvailableMobileModels, PROXY_REGION_OPTIONS } from '../utils/fingerprint';
import { formatMinutesToHoursText, isAccountWorking } from '../utils/simulationEngine';
import type { AuthVerificationResult } from '../utils/videoFrame';
import { TikTokViewport, type ActiveVideoView } from './TikTokViewport';

interface ExpandedDeviceModalProps {
  account: TikTokAccount;
  video: ActiveVideoView | null;
  onClose: () => void;
  onToggleLike: (accountId: string) => void;
  onToggleBookmark: (accountId: string) => void;
  onAddComment: (accountId: string, text: string) => void;
  onSwipeNext: (accountId: string) => void;
  onSwipePrev: (accountId: string) => void;
  onToggleFollow: (accountId: string) => void;
  onRotateIdentity: (
    accountId: string,
    opts: { rotateIp?: boolean; rotateFingerprint?: boolean; switchMobileModel?: string }
  ) => void;
  onUpdateAutoRotate: (accountId: string, enabled: boolean, everyVideos: number) => void;
  onLoginAccount: (
    accountId: string,
    credentials: {
      cookie?: string;
      login?: string;
      password?: string;
      proxy?: string;
      preferredCountryCode?: string;
      verifiedAuthResult?: AuthVerificationResult;
    }
  ) => Promise<{ ok: boolean; error?: string; code?: string }>;
  onUpdateCustomProxy?: (
    accountId: string,
    rawProxy: string
  ) => { ok: boolean; error?: string };
  onFindWorkingProxy?: (
    accountId: string,
    overrideCountryCode?: string
  ) => Promise<{ ok: boolean; error?: string; proxyLabel?: string }>;
  onUpdatePreferredRegion?: (accountId: string, countryCode: string) => void;
  onVerifySavedSession?: (
    accountId: string
  ) => Promise<{ ok: boolean; error?: string; cookiesCount?: number }>;
  onLogoutAccount: (accountId: string) => void;
  onUpdateDailySchedule: (accountId: string, partial: Partial<DailyWatchSchedule>) => void;
  globalOrganicLikePercent: number;
  onUpdateOrganicLikePercent: (accountId: string, percent: number | undefined) => void;
  globalQuickSkipPercent: number;
  onUpdateQuickSkipPercent: (accountId: string, percent: number | undefined) => void;
  onToggleSessionNow: (accountId: string) => void;
  onVideoEnded: (accountId: string) => void;
  onVideoDurationDetected: (accountId: string, durationSec: number) => void;
  onVideoPlaybackFailed?: (videoId: string) => void;
}

export const ExpandedDeviceModal: React.FC<ExpandedDeviceModalProps> = ({
  account,
  video,
  onClose,
  onToggleLike,
  onToggleBookmark,
  onAddComment,
  onSwipeNext,
  onSwipePrev,
  onToggleFollow,
  onRotateIdentity,
  onUpdateAutoRotate,
  onLoginAccount,
  onUpdateCustomProxy,
  onFindWorkingProxy,
  onUpdatePreferredRegion,
  onVerifySavedSession,
  onLogoutAccount,
  onUpdateDailySchedule,
  globalOrganicLikePercent,
  onUpdateOrganicLikePercent,
  globalQuickSkipPercent,
  onUpdateQuickSkipPercent,
  onToggleSessionNow,
  onVideoEnded,
  onVideoDurationDetected,
  onVideoPlaybackFailed,
}) => {
  const [customProxyDraft, setCustomProxyDraft] = useState(
    account.proxy.isCustom ? account.proxy.customProxyRaw || '' : ''
  );
  const [proxyFeedback, setProxyFeedback] = useState<string | null>(null);
  const [findingProxy, setFindingProxy] = useState(false);
  const [verifyingSession, setVerifyingSession] = useState(false);
  const [sessionFeedback, setSessionFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const models = getAvailableMobileModels();
  const isAuthorized = account.authStatus === 'authorized' && account.verifiedSession !== false;
  const isWorking = isAccountWorking(account);
  const effectiveOrganicLikePercent = account.organicLikePercent ?? globalOrganicLikePercent;
  const hasCustomOrganicLike = account.organicLikePercent !== undefined;
  const effectiveQuickSkipPercent = account.quickSkipPercent ?? globalQuickSkipPercent;
  const hasCustomQuickSkip = account.quickSkipPercent !== undefined;
  const watchedMin = Math.floor(account.dailySchedule.watchedSecondsToday / 60);

  useEffect(() => {
    setCustomProxyDraft(account.proxy.isCustom ? account.proxy.customProxyRaw || '' : '');
  }, [account.id, account.proxy.customProxyRaw, account.proxy.isCustom]);

  useEffect(() => {
    setProxyFeedback(null);
    setSessionFeedback(null);
  }, [account.id]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';
      if (e.key === 'Escape') {
        onClose();
      } else if (!isTyping && isAuthorized && e.key === 'ArrowDown') {
        e.preventDefault();
        onSwipeNext(account.id);
      } else if (!isTyping && isAuthorized && e.key === 'ArrowUp') {
        e.preventDefault();
        onSwipePrev(account.id);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [account.id, isAuthorized, onClose, onSwipeNext, onSwipePrev]);
  const remainingSessionMin = Math.max(1, Math.ceil(account.dailySchedule.sessionRemainingSec / 60));
  const cooldownMin = Math.max(1, Math.ceil(account.dailySchedule.cooldownRemainingSec / 60));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Увеличенный экран устройства ${account.username}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 overflow-y-auto"
    >
      <div className="relative flex w-full max-w-4xl max-h-[92vh] overflow-y-auto flex-col md:flex-row gap-6 rounded-2xl bg-[#13161E] border border-white/12 p-5 shadow-2xl">
        <button
          type="button"
          aria-label="Закрыть увеличенное окно"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition-colors"
        >
          <X className="h-5 w-5" />
        </button>

        {/* Left Column: 2x Interactive Mobile TikTok Screen */}
        <div className="flex flex-col items-center justify-center shrink-0">
          <TikTokViewport
            account={account}
            video={video}
            size="expanded"
            isHovered={true}
            onToggleLike={() => onToggleLike(account.id)}
            onToggleBookmark={() => onToggleBookmark(account.id)}
            onAddComment={(text) => onAddComment(account.id, text)}
            onSwipeNext={() => onSwipeNext(account.id)}
            onSwipePrev={() => onSwipePrev(account.id)}
            onToggleFollow={() => onToggleFollow(account.id)}
            onLoginInDevice={(creds) => onLoginAccount(account.id, creds)}
            onVideoEnded={() => onVideoEnded(account.id)}
            onVideoDurationDetected={(sec) => onVideoDurationDetected(account.id, sec)}
            onVideoPlaybackFailed={onVideoPlaybackFailed}
          />
          <p className="mt-2.5 text-xs text-slate-400 text-center max-w-[344px]">
            {isAuthorized
              ? 'Листайте колёсиком мыши, свайпом вверх/вниз или кнопкой «Следующее» на экране'
              : 'Режим 2x · Введите логин и пароль профиля (и свой прокси при наличии) — сессия создастся автоматически'}
          </p>
        </div>

        {/* Right Column: Mobile Emulation, Fingerprint & Proxy Controls */}
        <div className="flex-1 flex flex-col justify-between space-y-4 pr-2">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.08] pr-8">
              <div>
                <div className="flex items-center gap-2">
                  <span
                    role="status"
                    aria-label={isWorking ? 'Авторизован и работает' : 'Аккаунт не работает'}
                    className={`inline-block h-2.5 w-2.5 rounded-full shrink-0 ${
                      isWorking
                        ? 'bg-[#39FF14] shadow-[0_0_8px_rgba(57,255,20,0.85)]'
                        : 'bg-[#FF3B5C] shadow-[0_0_7px_rgba(255,59,92,0.75)]'
                    }`}
                  />
                  <h2 className="text-lg font-bold text-white">{account.username}</h2>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                      isAuthorized
                        ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                        : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                    }`}
                  >
                    {isAuthorized ? 'Вход подтверждён' : 'Не авторизован'}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  {account.displayName} · {account.authLabel} · Просмотров: {account.viewsDelivered} · Лайков: {account.likesDelivered}
                </p>
              </div>

              {isAuthorized && (
                <button
                  type="button"
                  onClick={() => onLogoutAccount(account.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/12 transition-colors whitespace-nowrap"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Выйти / Сменить аккаунт</span>
                </button>
              )}
            </div>

            {/* Per-profile isolated cookie vault status */}
            {isAuthorized && (
              <div className="mt-3 rounded-xl bg-[#0B0D12] border border-white/[0.07] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs min-w-0">
                  <KeyRound className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <span className="text-slate-300 truncate">
                    {account.sessionVaultId
                      ? `Свои куки сохранены (${account.cookiesCount || 1} шт · профиль ${account.sessionVaultId.slice(0, 10)}…)`
                      : 'Сессия активна — войдите заново по паролю или QR для авто-сохранения куки'}
                  </span>
                </div>
                {account.sessionVaultId && onVerifySavedSession && (
                  <button
                    type="button"
                    disabled={verifyingSession}
                    onClick={async () => {
                      setVerifyingSession(true);
                      setSessionFeedback(null);
                      try {
                        const res = await onVerifySavedSession(account.id);
                        setSessionFeedback({
                          ok: res.ok,
                          text: res.ok
                            ? `Куки профиля подтверждены TikTok (${res.cookiesCount || account.cookiesCount || 1} шт)`
                            : res.error || 'Сохранённые куки истекли',
                        });
                      } finally {
                        setVerifyingSession(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/12 transition-colors whitespace-nowrap disabled:opacity-60"
                  >
                    {verifyingSession ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3 w-3" />
                    )}
                    <span>Проверить сессию</span>
                  </button>
                )}
                {sessionFeedback && (
                  <p
                    className={`w-full text-[11px] ${
                      sessionFeedback.ok ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {sessionFeedback.text}
                  </p>
                )}
                {account.realActionStatus && account.realActionStatus.state !== 'idle' && (
                  <p
                    className={`w-full text-[11px] ${
                      account.realActionStatus.state === 'running'
                        ? 'text-sky-300'
                        : account.realActionStatus.state === 'success'
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                    }`}
                  >
                    TikTok: {account.realActionStatus.text}
                  </p>
                )}
              </div>
            )}

            {/* Mobile Device Emulation Section */}
            <div className="mt-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <Smartphone className="h-4 w-4 text-slate-400" />
                  <span>Эмуляция мобильного устройства</span>
                </div>
                <select
                  aria-label="Модель эмулируемого телефона"
                  value={account.deviceProfile.model}
                  onChange={(e) =>
                    onRotateIdentity(account.id, {
                      rotateIp: false,
                      rotateFingerprint: true,
                      switchMobileModel: e.target.value,
                    })
                  }
                  className="rounded-lg bg-[#0B0D12] border border-white/12 px-2.5 py-1 text-xs text-white focus:outline-none focus:border-[#FE2C55]"
                >
                  {models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-xl bg-[#0B0D12] border border-white/[0.07] p-3 text-xs">
                <div>
                  <span className="text-slate-500">ОС / Экран: </span>
                  <span className="font-mono text-slate-200 tabular-nums">
                    {account.deviceProfile.os} {account.deviceProfile.osVersion} · {account.deviceProfile.screenWidth}×{account.deviceProfile.screenHeight} @{account.deviceProfile.dpr}x
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Touch / Датчики: </span>
                  <span className="font-mono text-slate-200 tabular-nums">
                    {account.deviceProfile.maxTouchPoints} точек · Gyro/Accel
                  </span>
                </div>
                <div className="col-span-2 truncate">
                  <span className="text-slate-500">GPU WebGL: </span>
                  <span className="font-mono text-slate-300">
                    {account.deviceProfile.webglVendor} / {account.deviceProfile.webglRenderer}
                  </span>
                </div>
                <div className="col-span-2 truncate">
                  <span className="text-slate-500">User-Agent: </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {account.deviceProfile.userAgent}
                  </span>
                </div>
              </div>
            </div>

            {/* Unique Fingerprint Section */}
            <div className="mt-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <ShieldCheck className="h-4 w-4 text-slate-400" />
                  <span>Уникальный отпечаток (Fingerprint)</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onRotateIdentity(account.id, { rotateIp: false, rotateFingerprint: true })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] px-2.5 py-1 text-xs font-medium text-white hover:bg-white/12 transition-colors whitespace-nowrap"
                >
                  <Cpu className="h-3.5 w-3.5" />
                  <span>Сменить фингерпринт</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-xl bg-[#0B0D12] border border-white/[0.07] p-3 text-xs font-mono tabular-nums">
                <div className="truncate">
                  <span className="text-slate-500 font-sans">Canvas: </span>
                  <span className="text-slate-200">{account.fingerprint.canvasHash}</span>
                </div>
                <div className="truncate">
                  <span className="text-slate-500 font-sans">Audio: </span>
                  <span className="text-slate-200">{account.fingerprint.audioHash}</span>
                </div>
                <div className="truncate">
                  <span className="text-slate-500 font-sans">MAC: </span>
                  <span className="text-slate-200">{account.fingerprint.macAddress}</span>
                </div>
                <div className="truncate">
                  <span className="text-slate-500 font-sans">ОЗУ / Ядра: </span>
                  <span className="text-slate-200">
                    {account.fingerprint.deviceMemoryGb} ГБ / {account.fingerprint.cpuCores}
                  </span>
                </div>
                <div className="col-span-2 truncate">
                  <span className="text-slate-500 font-sans">IDFA/GAID: </span>
                  <span className="text-slate-300">{account.fingerprint.advertisingId}</span>
                </div>
              </div>
            </div>

            {/* Proxy & IP Rotation Section */}
            <div className="mt-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <Globe className="h-4 w-4 text-slate-400" />
                  <span>Прокси и регион авто-замены</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {onFindWorkingProxy && (
                    <button
                      type="button"
                      disabled={findingProxy}
                      onClick={async () => {
                        setFindingProxy(true);
                        setProxyFeedback('Поиск живого прокси для TikTok в регионе...');
                        try {
                          const res = await onFindWorkingProxy(account.id);
                          setProxyFeedback(
                            res.ok
                              ? `Сохранён рабочий прокси: ${res.proxyLabel}`
                              : res.error || 'Не удалось найти рабочий прокси'
                          );
                        } finally {
                          setFindingProxy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 transition-colors whitespace-nowrap disabled:opacity-60"
                    >
                      {findingProxy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Globe className="h-3.5 w-3.5" />
                      )}
                      <span>Подобрать рабочий</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      onRotateIdentity(account.id, { rotateIp: true, rotateFingerprint: false })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] px-2.5 py-1 text-xs font-medium text-white hover:bg-white/12 transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Сменить IP</span>
                  </button>
                </div>
              </div>

              <div className="rounded-xl bg-[#0B0D12] border border-white/[0.07] p-3 space-y-2.5 text-xs font-mono tabular-nums">
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  <div>
                    <span className="text-slate-500 font-sans">IP:Порт: </span>
                    <span className="text-emerald-400">
                      {account.proxy.ip}:{account.proxy.port}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 font-sans">Статус: </span>
                    <span className="text-slate-200">
                      {account.proxy.protocol} ·{' '}
                      {account.proxy.isCustom
                        ? 'Свой'
                        : account.proxy.isAutoPicked
                          ? `Авто · ${account.proxy.latencyMs} мс`
                          : `${account.proxy.latencyMs} мс`}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 font-sans">Гео / Час. пояс: </span>
                    <span className="text-slate-200 font-sans">
                      {account.proxy.country}, {account.proxy.city} ({account.fingerprint.timezone})
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 font-sans">Запомненный регион: </span>
                    <span className="text-sky-300 font-sans">
                      {account.proxy.preferredCountryCode
                        ? `${account.proxy.preferredCountryCode} (поиск при сбое)`
                        : 'Авто (любая страна)'}
                    </span>
                  </div>
                </div>

                {onUpdatePreferredRegion && (
                  <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 font-sans">
                    <label
                      htmlFor="expanded-proxy-region-select"
                      className="text-[11px] text-slate-400"
                    >
                      Регион авто-подбора и замены при сбое:
                    </label>
                    <select
                      id="expanded-proxy-region-select"
                      value={account.proxy.preferredCountryCode || 'AUTO'}
                      onChange={(e) => onUpdatePreferredRegion(account.id, e.target.value)}
                      className="rounded-lg bg-[#13161E] border border-white/15 px-2.5 py-1 text-[11px] text-white focus:outline-none focus:border-[#FE2C55]"
                    >
                      {PROXY_REGION_OPTIONS.map((opt) => (
                        <option key={opt.code} value={opt.code}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {onUpdateCustomProxy && (
                  <div className="pt-2 border-t border-white/[0.06] font-sans">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        aria-label="Свой прокси для устройства"
                        value={customProxyDraft}
                        onChange={(e) => setCustomProxyDraft(e.target.value)}
                        placeholder="Свой прокси (необязательно): ip:port:user:pass или socks5://..."
                        className="flex-1 rounded-lg bg-[#13161E] border border-white/15 px-2.5 py-1.5 font-mono text-[11px] text-white placeholder:text-slate-500 focus:outline-none focus:border-[#FE2C55]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const res = onUpdateCustomProxy(account.id, customProxyDraft);
                          setProxyFeedback(
                            res.ok
                              ? customProxyDraft.trim()
                                ? 'Свой прокси сохранён (регион определяется по GeoIP)'
                                : 'Запущен авто-подбор рабочего прокси...'
                              : res.error || 'Некорректный формат прокси'
                          );
                        }}
                        className="rounded-lg bg-white/[0.08] px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-white/15 transition-colors whitespace-nowrap"
                      >
                        Применить
                      </button>
                    </div>
                    {proxyFeedback && (
                      <p className="mt-1 text-[11px] text-sky-300">{proxyFeedback}</p>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Autonomous Daily Organic Feed Schedule (1-4h/day, per account) */}
            <div className="mt-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <Clock className="h-4 w-4 text-sky-400" />
                  <span>Автономный просмотр ленты (прогрев)</span>
                </div>
                {isAuthorized && (
                  <button
                    type="button"
                    onClick={() => onToggleSessionNow(account.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/15 border border-sky-500/30 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/25 transition-colors whitespace-nowrap"
                  >
                    <Play className="h-3 w-3" />
                    <span>
                      {account.status === 'resting' || account.status === 'paused'
                        ? 'Включить сессию сейчас'
                        : 'Отправить на перерыв'}
                    </span>
                  </button>
                )}
              </div>

              <div className="rounded-xl bg-[#0B0D12] border border-white/[0.07] p-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={account.dailySchedule.enabled}
                      onChange={(e) =>
                        onUpdateDailySchedule(account.id, { enabled: e.target.checked })
                      }
                      className="h-4 w-4 rounded accent-[#FE2C55]"
                    />
                    <span>Периодически сам включается и смотрит ленту</span>
                  </label>
                  <span className="font-mono tabular-nums text-sky-300 font-semibold">
                    {formatMinutesToHoursText(account.dailySchedule.targetMinutesPerDay)} / день
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 items-center">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>Норма просмотра в день (обычно 60–240 мин)</span>
                      <span className="font-mono tabular-nums text-slate-300">
                        {account.dailySchedule.targetMinutesPerDay} мин
                      </span>
                    </div>
                    <input
                      type="range"
                      aria-label="Цель просмотра ленты в день в минутах"
                      min={30}
                      max={360}
                      step={15}
                      value={account.dailySchedule.targetMinutesPerDay}
                      onChange={(e) =>
                        onUpdateDailySchedule(account.id, {
                          targetMinutesPerDay: Number(e.target.value),
                        })
                      }
                      className="w-full accent-sky-400"
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <label htmlFor="daily-minutes-input" className="text-[11px] text-slate-400 whitespace-nowrap">
                      Сессия (мин):
                    </label>
                    <input
                      id="daily-minutes-input"
                      type="number"
                      min={5}
                      max={90}
                      value={account.dailySchedule.sessionDurationMin}
                      onChange={(e) => {
                        const mins = Math.max(5, Math.min(90, Number(e.target.value) || 15));
                        onUpdateDailySchedule(account.id, {
                          sessionDurationMin: mins,
                          sessionRemainingSec:
                            account.status === 'resting' ? 0 : mins * 60,
                        });
                      }}
                      className="w-14 rounded bg-[#13161E] border border-white/15 px-2 py-1 text-center font-mono text-xs text-white"
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 text-slate-300 font-medium">
                      <Heart className="h-3.5 w-3.5 text-[#FE2C55]" />
                      <span>Лайки рандомным видео в ленте</span>
                    </div>
                    {hasCustomOrganicLike ? (
                      <button
                        type="button"
                        onClick={() => onUpdateOrganicLikePercent(account.id, undefined)}
                        className="rounded bg-white/[0.06] px-2 py-0.5 text-[11px] text-sky-300 hover:bg-white/12 transition-colors"
                      >
                        Сбросить к общим ({globalOrganicLikePercent}%)
                      </button>
                    ) : (
                      <span className="text-slate-400 font-mono">
                        по общим ({globalOrganicLikePercent}%)
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-[1fr_auto] items-center gap-3">
                    <input
                      type="range"
                      aria-label="Процент лайков рандомным видео для профиля"
                      min={0}
                      max={100}
                      step={5}
                      value={effectiveOrganicLikePercent}
                      onChange={(e) =>
                        onUpdateOrganicLikePercent(account.id, Number(e.target.value))
                      }
                      className="w-full accent-[#FE2C55]"
                    />
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        aria-label="Точный процент лайков в ленте для профиля"
                        min={0}
                        max={100}
                        value={effectiveOrganicLikePercent}
                        onChange={(e) => {
                          const raw = Number(e.target.value);
                          const clamped = Math.max(0, Math.min(100, Number.isNaN(raw) ? 0 : raw));
                          onUpdateOrganicLikePercent(account.id, clamped);
                        }}
                        className="w-14 rounded bg-[#13161E] border border-white/15 px-2 py-1 text-center font-mono text-xs text-white"
                      />
                      <span className="text-slate-400">%</span>
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 text-slate-300 font-medium">
                      <FastForward className="h-3.5 w-3.5 text-sky-400" />
                      <span>Быстрые пролистывания (~1–2 сек)</span>
                    </div>
                    {hasCustomQuickSkip ? (
                      <button
                        type="button"
                        onClick={() => onUpdateQuickSkipPercent(account.id, undefined)}
                        className="rounded bg-white/[0.06] px-2 py-0.5 text-[11px] text-sky-300 hover:bg-white/12 transition-colors"
                      >
                        Сбросить к общим ({globalQuickSkipPercent}%)
                      </button>
                    ) : (
                      <span className="text-slate-400 font-mono">
                        по общим ({globalQuickSkipPercent}%)
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-[1fr_auto] items-center gap-3">
                    <input
                      type="range"
                      aria-label="Процент быстрых пролистываний для профиля"
                      min={0}
                      max={100}
                      step={5}
                      value={effectiveQuickSkipPercent}
                      onChange={(e) =>
                        onUpdateQuickSkipPercent(account.id, Number(e.target.value))
                      }
                      className="w-full accent-sky-400"
                    />
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        aria-label="Точный процент быстрых пролистываний для профиля"
                        min={0}
                        max={100}
                        value={effectiveQuickSkipPercent}
                        onChange={(e) => {
                          const raw = Number(e.target.value);
                          const clamped = Math.max(0, Math.min(100, Number.isNaN(raw) ? 0 : raw));
                          onUpdateQuickSkipPercent(account.id, clamped);
                        }}
                        className="w-14 rounded bg-[#13161E] border border-white/15 px-2 py-1 text-center font-mono text-xs text-white"
                      />
                      <span className="text-slate-400">%</span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/[0.06] text-[11px] text-slate-400 font-mono tabular-nums">
                  <span>
                    Сегодня: {watchedMin} / {account.dailySchedule.targetMinutesPerDay} мин · Сессий: {account.dailySchedule.sessionsToday}
                  </span>
                  <span className={account.status === 'resting' ? 'text-indigo-300' : 'text-emerald-400'}>
                    {account.status === 'resting'
                      ? `Отдых · след. включение ~${cooldownMin} мин`
                      : account.status === 'paused'
                        ? 'На паузе'
                        : `Активен · сессия ~${remainingSessionMin} мин`}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Auto-Rotation & Full Manual Rotation Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.08]">
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={account.autoRotate}
                onChange={(e) =>
                  onUpdateAutoRotate(account.id, e.target.checked, account.rotateEveryVideos)
                }
                className="h-4 w-4 rounded accent-[#FE2C55]"
              />
              <span>Авто-смена IP и отпечатка каждые</span>
              <input
                type="number"
                min={1}
                max={50}
                value={account.rotateEveryVideos}
                onChange={(e) =>
                  onUpdateAutoRotate(
                    account.id,
                    account.autoRotate,
                    Math.max(1, Number(e.target.value) || 1)
                  )
                }
                aria-label="Интервал авто-ротации в видео"
                className="w-12 rounded bg-[#0B0D12] border border-white/15 px-1.5 py-0.5 text-center font-mono text-xs text-white"
              />
              <span>видео</span>
            </label>

            <button
              type="button"
              onClick={() =>
                onRotateIdentity(account.id, { rotateIp: true, rotateFingerprint: true })
              }
              className="inline-flex items-center gap-2 rounded-lg bg-[#FE2C55] px-4 py-2 text-xs font-semibold text-white hover:bg-[#e52349] transition-colors whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Полная уникализация (IP + FP)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
