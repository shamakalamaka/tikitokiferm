import React, { useState } from 'react';
import {
  ArrowLeft,
  Clock,
  FastForward,
  Heart,
  MousePointerClick,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Shuffle,
  SlidersHorizontal,
} from 'lucide-react';
import type { GlobalFarmSettings } from '../types/farm';

interface GlobalSettingsViewProps {
  settings: GlobalFarmSettings;
  accountsCount: number;
  activeAccountsCount: number;
  customOverridesCount: number;
  onUpdateSettings: (partial: Partial<GlobalFarmSettings>) => void;
  onStartAll: () => void;
  onPauseAll: () => void;
  onRotateAllNow: () => void;
  onResetProfileOverrides: () => void;
  onApplyAutoRotateAll: (enabled: boolean, everyVideos: number) => void;
  onResetDefaultSettings: () => void;
  onBackToDevices: () => void;
}

const HUMAN_BEHAVIOR_OPTIONS: Array<{
  key: keyof GlobalFarmSettings['humanBehavior'];
  title: string;
  description: string;
}> = [
  {
    key: 'randomClicksAndPauses',
    title: 'Клики и паузы',
    description: 'Случайные нажатия на экран и короткие паузы во время просмотра роликов.',
  },
  {
    key: 'naturalSwipes',
    title: 'Листание ленты',
    description: 'Естественные свайпы вверх и вниз при переходе между видеороликами.',
  },
  {
    key: 'browseCommentsIdle',
    title: 'Чтение комментариев',
    description: 'Иногда открывает ленту комментариев под видео и пролистывает без отправки.',
  },
  {
    key: 'profilePeeks',
    title: 'Заход в профиль',
    description: 'Периодические переходы в профиль автора видео для правдоподобного поведения.',
  },
  {
    key: 'rewatchVideos',
    title: 'Повтор 1–3 раза',
    description: 'Часть роликов аккаунты пересматривают 2 или 3 раза подряд перед свайпом.',
  },
];

export const GlobalSettingsView: React.FC<GlobalSettingsViewProps> = ({
  settings,
  accountsCount,
  activeAccountsCount,
  customOverridesCount,
  onUpdateSettings,
  onStartAll,
  onPauseAll,
  onRotateAllNow,
  onResetProfileOverrides,
  onApplyAutoRotateAll,
  onResetDefaultSettings,
  onBackToDevices,
}) => {
  const [bulkAutoRotateEnabled, setBulkAutoRotateEnabled] = useState(true);
  const [bulkRotateEveryVideos, setBulkRotateEveryVideos] = useState(4);
  const [bulkRotateAppliedToast, setBulkRotateAppliedToast] = useState(false);

  const toggleHumanBehavior = (key: keyof GlobalFarmSettings['humanBehavior']) => {
    onUpdateSettings({
      humanBehavior: {
        ...settings.humanBehavior,
        [key]: !settings.humanBehavior[key],
      },
    });
  };

  const handleApplyBulkAutoRotate = () => {
    onApplyAutoRotateAll(bulkAutoRotateEnabled, Math.max(1, bulkRotateEveryVideos));
    setBulkRotateAppliedToast(true);
    window.setTimeout(() => setBulkRotateAppliedToast(false), 2000);
  };

  return (
    <section
      aria-label="Общие настройки для всех аккаунтов"
      data-testid="global-settings-view"
      className="space-y-4"
    >
      {/* Top Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#13161E] border border-white/[0.08] p-4 sm:p-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-[#FE2C55]" />
            <h1 className="text-base font-bold text-white">
              Общие настройки для всех аккаунтов
            </h1>
          </div>
          <p className="text-xs text-slate-400">
            Параметры применяются ко всей ферме по умолчанию ({accountsCount} устр., активно {activeAccountsCount}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onResetDefaultSettings}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/12 hover:text-white transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Сбросить по умолчанию</span>
          </button>

          <button
            type="button"
            onClick={onBackToDevices}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#FE2C55] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#e52349] transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>К устройствам</span>
          </button>
        </div>
      </div>

      {/* Main Settings Cards Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Card 1: Watch Duration & Quick Skips */}
        <div className="rounded-2xl bg-[#13161E] border border-white/[0.08] p-5 space-y-5">
          <div className="flex items-center gap-2 border-b border-white/[0.06] pb-3">
            <Clock className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-bold text-white">Просмотр видео и быстрое листание</h2>
          </div>

          {/* Watch Duration Range */}
          <div className="rounded-xl bg-[#0B0D12] border border-white/[0.07] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">
                Длительность просмотра видео по ссылке
              </span>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {settings.watchMinSec}–{settings.watchMaxSec} сек
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="inline-flex items-center gap-1.5 text-slate-400">
                <span>от</span>
                <input
                  type="number"
                  aria-label="Минимальное время просмотра в секундах"
                  min={3}
                  max={180}
                  value={settings.watchMinSec}
                  onChange={(e) => {
                    const nextMin = Math.max(3, Math.min(180, Number(e.target.value) || 3));
                    onUpdateSettings({
                      watchMinSec: nextMin,
                      watchMaxSec: Math.max(nextMin, settings.watchMaxSec),
                    });
                  }}
                  className="w-16 rounded-lg bg-[#13161E] border border-white/15 px-2 py-1.5 text-center font-mono text-xs text-white focus:outline-none focus:border-[#FE2C55]"
                />
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-400">
                <span>до</span>
                <input
                  type="number"
                  aria-label="Максимальное время просмотра в секундах"
                  min={3}
                  max={300}
                  value={settings.watchMaxSec}
                  onChange={(e) =>
                    onUpdateSettings({
                      watchMaxSec: Math.max(settings.watchMinSec, Math.min(300, Number(e.target.value) || 5)),
                    })
                  }
                  className="w-16 rounded-lg bg-[#13161E] border border-white/15 px-2 py-1.5 text-center font-mono text-xs text-white focus:outline-none focus:border-[#FE2C55]"
                />
                <span>сек</span>
              </label>
            </div>
            <p className="text-[11px] text-slate-500">
              Реальные ролики с загруженным видеопотоком досматриваются до конца или повторяются согласно настройке ниже.
            </p>
          </div>

          {/* Global Quick Skip % */}
          <div className="rounded-xl bg-[#0B0D12] border border-white/[0.07] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <FastForward className="h-3.5 w-3.5 text-sky-400" />
                <span>Быстрые пролистывания (~1–2 сек)</span>
              </div>
              <span className="font-mono text-xs font-semibold text-sky-400 tabular-nums">
                {settings.quickSkipPercent}%
              </span>
            </div>

            <div className="flex items-center gap-3">
              <input
                type="range"
                aria-label="Ползунок глобального процента быстрых пролистываний"
                min={0}
                max={100}
                step={5}
                value={settings.quickSkipPercent}
                onChange={(e) => onUpdateSettings({ quickSkipPercent: Number(e.target.value) })}
                className="flex-1 accent-sky-400"
              />
              <div className="flex items-center gap-1 shrink-0">
                <input
                  type="number"
                  aria-label="Глобальный процент быстрых пролистываний"
                  min={0}
                  max={100}
                  value={settings.quickSkipPercent}
                  onChange={(e) => {
                    const raw = Number(e.target.value);
                    const clamped = Math.max(0, Math.min(100, Number.isNaN(raw) ? 0 : raw));
                    onUpdateSettings({ quickSkipPercent: clamped });
                  }}
                  className="w-14 rounded-lg bg-[#13161E] border border-white/15 px-1.5 py-1 text-center font-mono text-xs text-white focus:outline-none focus:border-sky-400"
                />
                <span className="text-xs text-slate-400">%</span>
              </div>
            </div>
            <p className="text-[11px] text-slate-500">
              Эта доля роликов пролистывается уже через ~1–2 секунды без полного просмотра, лайка и комментария.
            </p>
          </div>
        </div>

        {/* Card 2: Feed Likes & Organic Mix */}
        <div className="rounded-2xl bg-[#13161E] border border-white/[0.08] p-5 space-y-5">
          <div className="flex items-center gap-2 border-b border-white/[0.06] pb-3">
            <Heart className="h-4 w-4 text-[#FE2C55]" />
            <h2 className="text-sm font-bold text-white">Лайки и соотношение случайной ленты</h2>
          </div>

          {/* Global Organic Like % */}
          <div className="rounded-xl bg-[#0B0D12] border border-white/[0.07] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">
                Лайки рандомным видео в ленте «Для вас»
              </span>
              <span className="font-mono text-xs font-semibold text-[#FE2C55] tabular-nums">
                {settings.organicLikePercent}%
              </span>
            </div>

            <div className="flex items-center gap-3">
              <input
                type="range"
                aria-label="Ползунок глобального процента лайков рандомным видео"
                min={0}
                max={100}
                step={5}
                value={settings.organicLikePercent}
                onChange={(e) => onUpdateSettings({ organicLikePercent: Number(e.target.value) })}
                className="flex-1 accent-[#FE2C55]"
              />
              <div className="flex items-center gap-1 shrink-0">
                <input
                  type="number"
                  aria-label="Глобальный процент лайков рандомным видео"
                  min={0}
                  max={100}
                  value={settings.organicLikePercent}
                  onChange={(e) => {
                    const raw = Number(e.target.value);
                    const clamped = Math.max(0, Math.min(100, Number.isNaN(raw) ? 0 : raw));
                    onUpdateSettings({ organicLikePercent: clamped });
                  }}
                  className="w-14 rounded-lg bg-[#13161E] border border-white/15 px-1.5 py-1 text-center font-mono text-xs text-white focus:outline-none focus:border-[#FE2C55]"
                />
                <span className="text-xs text-slate-400">%</span>
              </div>
            </div>

            {customOverridesCount > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-amber-300">
                  У {customOverridesCount} аккаунтов заданы свои индивидуальные % в профиле.
                </span>
                <button
                  type="button"
                  onClick={onResetProfileOverrides}
                  className="rounded-md bg-white/[0.08] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/15 transition-colors"
                >
                  Применить общие ко всем ({accountsCount})
                </button>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                Все аккаунты наследуют общие проценты лайков и быстрых пролистываний (можно изменить отдельно внутри профиля).
              </p>
            )}
          </div>

          {/* Organic Feed Ratio */}
          <div className="rounded-xl bg-[#0B0D12] border border-white/[0.07] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.organicMixEnabled}
                  onChange={(e) => onUpdateSettings({ organicMixEnabled: e.target.checked })}
                  className="h-4 w-4 rounded accent-[#FE2C55]"
                />
                <Shuffle className="h-3.5 w-3.5 text-sky-400" />
                <span>Разбавлять просмотры рандомными видео из ленты</span>
              </label>
              <span className="font-mono text-xs text-sky-400 tabular-nums">
                {settings.organicMixEnabled ? `${settings.organicRatioPercent}%` : 'Выкл'}
              </span>
            </div>

            <input
              type="range"
              aria-label="Доля случайных видео в общих настройках"
              min={10}
              max={90}
              step={5}
              disabled={!settings.organicMixEnabled}
              value={settings.organicRatioPercent}
              onChange={(e) => onUpdateSettings({ organicRatioPercent: Number(e.target.value) })}
              className="w-full accent-sky-400 disabled:opacity-40"
            />
            <p className="text-[11px] text-slate-500">
              Смешивает целевые ссылки с обычной лентой «Для вас», чтобы активность выглядела органично.
            </p>
          </div>
        </div>
      </div>

      {/* Card 3: Human Behavior Simulation (Full-width structured toggles) */}
      <div className="rounded-2xl bg-[#13161E] border border-white/[0.08] p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
          <div className="flex items-center gap-2">
            <MousePointerClick className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-white">Поведение человека (для всех аккаунтов)</h2>
          </div>
          <span className="text-[11px] text-slate-400">
            Включено:{' '}
            {Object.values(settings.humanBehavior).filter(Boolean).length}/
            {HUMAN_BEHAVIOR_OPTIONS.length}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {HUMAN_BEHAVIOR_OPTIONS.map((item) => {
            const checked = Boolean(settings.humanBehavior[item.key]);
            return (
              <label
                key={item.key}
                className={`flex items-start gap-3 rounded-xl border p-3.5 cursor-pointer transition-colors ${
                  checked
                    ? 'bg-[#0B0D12] border-[#FE2C55]/40'
                    : 'bg-[#0B0D12]/60 border-white/[0.06] hover:border-white/15'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleHumanBehavior(item.key)}
                  className="mt-0.5 h-4 w-4 rounded accent-[#FE2C55] shrink-0"
                />
                <div className="space-y-0.5 min-w-0">
                  <div className="text-xs font-semibold text-white">{item.title}</div>
                  <p className="text-[11px] text-slate-400 leading-snug">{item.description}</p>
                </div>
              </label>
            );
          })}
        </div>
      </div>

      {/* Card 4: Mass Proxy / Fingerprint & Farm Control */}
      <div className="rounded-2xl bg-[#13161E] border border-white/[0.08] p-5 space-y-4">
        <div className="flex items-center gap-2 border-b border-white/[0.06] pb-3">
          <ShieldCheck className="h-4 w-4 text-sky-400" />
          <h2 className="text-sm font-bold text-white">Массовое управление аккаунтами, IP и Fingerprint</h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-center">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onStartAll}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 transition-colors"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Запустить все ({accountsCount})</span>
            </button>

            <button
              type="button"
              onClick={onPauseAll}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 px-3 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/25 transition-colors"
            >
              <Pause className="h-3.5 w-3.5" />
              <span>Пауза все</span>
            </button>

            <button
              type="button"
              onClick={onRotateAllNow}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/15 border border-sky-500/30 px-3 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/25 transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Сменить все IP/FP сейчас</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#0B0D12] border border-white/[0.07] p-3 text-xs">
            <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={bulkAutoRotateEnabled}
                onChange={(e) => setBulkAutoRotateEnabled(e.target.checked)}
                className="h-4 w-4 rounded accent-sky-400"
              />
              <span>Автосмена IP/FP каждые</span>
            </label>

            <div className="flex items-center gap-2">
              <input
                type="number"
                aria-label="Интервал автосмены IP и отпечатка в видео"
                min={1}
                max={50}
                value={bulkRotateEveryVideos}
                onChange={(e) => setBulkRotateEveryVideos(Math.max(1, Number(e.target.value) || 1))}
                className="w-14 rounded-lg bg-[#13161E] border border-white/15 px-1.5 py-1 text-center font-mono text-xs text-white"
              />
              <span className="text-slate-400">видео</span>
              <button
                type="button"
                onClick={handleApplyBulkAutoRotate}
                disabled={accountsCount === 0}
                className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-medium text-white hover:bg-white/15 disabled:opacity-40 transition-colors whitespace-nowrap"
              >
                {bulkRotateAppliedToast ? 'Применено!' : 'Назначить всем'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
