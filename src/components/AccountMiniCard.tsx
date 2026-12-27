import React, { useState } from 'react';
import { Lock, Pause, Play, RefreshCw, Smartphone, Trash2 } from 'lucide-react';
import type { TikTokAccount } from '../types/farm';
import { formatMinutesToHoursText, isAccountWorking } from '../utils/simulationEngine';
import { TikTokViewport, type ActiveVideoView } from './TikTokViewport';

interface AccountMiniCardProps {
  account: TikTokAccount;
  video: ActiveVideoView | null;
  onExpand: (accountId: string) => void;
  onTogglePause: (accountId: string) => void;
  onQuickRotate: (accountId: string) => void;
  onRemove: (accountId: string) => void;
  onHoverChange?: (accountId: string, hovered: boolean) => void;
  onVideoEnded?: (accountId: string) => void;
  onVideoDurationDetected?: (accountId: string, durationSec: number) => void;
}

export const AccountMiniCard: React.FC<AccountMiniCardProps> = ({
  account,
  video,
  onExpand,
  onTogglePause,
  onQuickRotate,
  onRemove,
  onHoverChange,
  onVideoEnded,
  onVideoDurationDetected,
}) => {
  const [isHovered, setIsHovered] = useState(false);
  const isWorking = isAccountWorking(account);

  return (
    <article
      data-testid={`account-card-${account.id}`}
      onMouseEnter={() => {
        setIsHovered(true);
        onHoverChange?.(account.id, true);
      }}
      onMouseLeave={() => {
        setIsHovered(false);
        onHoverChange?.(account.id, false);
      }}
      className="group flex flex-col rounded-xl bg-[#13161E] border border-white/[0.08] p-2.5 transition-colors hover:border-white/20"
    >
      {/* Top Unboxed Identity Header with real avatar if available */}
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {account.avatarUrl ? (
            <img
              src={account.avatarUrl}
              alt={account.username}
              referrerPolicy="no-referrer"
              className="h-6 w-6 rounded-full object-cover border border-white/15 shrink-0"
            />
          ) : null}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span
                role="status"
                aria-label={isWorking ? 'Авторизован и работает' : 'Аккаунт не работает'}
                title={isWorking ? 'Авторизован и работает' : 'Не работает (требуется вход или на паузе)'}
                data-testid={`account-status-dot-${account.id}`}
                data-status={isWorking ? 'working' : 'stopped'}
                className={`inline-block h-2.5 w-2.5 rounded-full shrink-0 ${
                  isWorking
                    ? 'bg-[#39FF14] shadow-[0_0_8px_rgba(57,255,20,0.85)]'
                    : 'bg-[#FF3B5C] shadow-[0_0_7px_rgba(255,59,92,0.75)]'
                }`}
              />
              <span className="truncate text-xs font-semibold text-white">
                {account.username}
              </span>
            </div>
            <div className="flex items-center gap-1 text-[10px] text-slate-400 font-mono tabular-nums truncate">
              <Smartphone className="h-2.5 w-2.5 shrink-0 text-slate-500" />
              <span className="truncate">{account.deviceProfile.model}</span>
            </div>
          </div>
        </div>
        <span
          className={`text-[10px] font-medium whitespace-nowrap shrink-0 ${
            account.authStatus === 'logged_out' || account.verifiedSession === false
              ? 'text-rose-400'
              : account.authStatus === 'logging_in'
                ? 'text-sky-400'
                : account.status === 'paused'
                  ? 'text-amber-400'
                  : account.status === 'resting'
                    ? 'text-indigo-400'
                    : account.isOrganicVideo
                      ? 'text-sky-400'
                      : 'text-emerald-400'
          }`}
        >
          {account.authStatus === 'logged_out' || account.verifiedSession === false
            ? 'Нет входа'
            : account.authStatus === 'logging_in'
              ? 'Входит'
              : account.status === 'paused'
                ? 'Пауза'
                : account.status === 'resting'
                  ? 'Отдых'
                  : account.isOrganicVideo
                    ? 'Лента'
                    : 'Цель'}
        </span>
      </div>

      {/* Clickable 9:16 Mini-Screen -> Click expands 2x */}
      <button
        type="button"
        aria-label={`Открыть экран ${account.username} в 2x режиме`}
        onClick={() => onExpand(account.id)}
        className="relative w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FE2C55] rounded-lg cursor-zoom-in"
      >
        <TikTokViewport
          account={account}
          video={video}
          size="mini"
          isHovered={isHovered}
          onVideoEnded={() => onVideoEnded?.(account.id)}
          onVideoDurationDetected={(sec) => onVideoDurationDetected?.(account.id, sec)}
        />
      </button>

      {/* Clean Unboxed Fingerprint & IP Metadata */}
      <div className="mt-2 space-y-1 text-[10px] text-slate-400">
        <div className="flex items-center justify-between font-mono tabular-nums">
          <span className="truncate text-slate-300">
            {account.proxy.ip} · {account.proxy.countryCode}
          </span>
          <span className="text-slate-500">{account.fingerprint.canvasHash.slice(0, 7)}</span>
        </div>
        <div className="flex items-center justify-between text-[10px]">
          <span className="truncate text-slate-400">{account.lastActionText}</span>
          <span
            title="Индивидуальная норма просмотра ленты в день"
            className="font-mono tabular-nums text-sky-300/90 shrink-0 ml-1"
          >
            {formatMinutesToHoursText(account.dailySchedule.targetMinutesPerDay)}/д
          </span>
        </div>
      </div>

      {/* Inline Quick Controls */}
      <div className="mt-2 flex items-center gap-1.5 pt-2 border-t border-white/[0.06]">
        {account.authStatus !== 'authorized' || account.verifiedSession === false ? (
          <button
            type="button"
            aria-label={`Войти в аккаунт ${account.username}`}
            onClick={(e) => {
              e.stopPropagation();
              onExpand(account.id);
            }}
            className="flex flex-1 items-center justify-center gap-1 rounded-md bg-amber-500/15 border border-amber-500/30 px-2 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-500/25 transition-colors whitespace-nowrap"
          >
            <Lock className="h-3 w-3" />
            <span>Войти</span>
          </button>
        ) : (
          <button
            type="button"
            aria-label={
              account.status === 'paused' || account.status === 'resting'
                ? `Запустить ${account.username}`
                : `Поставить на паузу ${account.username}`
            }
            onClick={(e) => {
              e.stopPropagation();
              onTogglePause(account.id);
            }}
            className="flex flex-1 items-center justify-center gap-1 rounded-md bg-white/[0.05] px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10 transition-colors whitespace-nowrap"
          >
            {account.status === 'paused' || account.status === 'resting' ? (
              <>
                <Play className="h-3 w-3" />
                <span>Старт</span>
              </>
            ) : (
              <>
                <Pause className="h-3 w-3" />
                <span>Пауза</span>
              </>
            )}
          </button>
        )}

        <button
          type="button"
          aria-label={`Сменить IP и отпечаток для ${account.username}`}
          onClick={(e) => {
            e.stopPropagation();
            onQuickRotate(account.id);
          }}
          title="Сменить IP и фингерпринт вручную"
          className="flex items-center justify-center gap-1 rounded-md bg-white/[0.05] px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10 transition-colors whitespace-nowrap"
        >
          <RefreshCw className="h-3 w-3" />
          <span>IP/FP</span>
        </button>

        <button
          type="button"
          aria-label={`Удалить аккаунт ${account.username}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove(account.id);
          }}
          title="Удалить аккаунт из фермы"
          className="flex items-center justify-center rounded-md bg-white/[0.05] px-1.5 py-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400 transition-colors"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>
    </article>
  );
};
