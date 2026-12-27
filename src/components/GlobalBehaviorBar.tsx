import React from 'react';
import { Pause, Play, RefreshCw, Search } from 'lucide-react';

interface GlobalBehaviorBarProps {
  searchQuery: string;
  totalAccounts: number;
  activeAccounts: number;
  totalViewsDelivered: number;
  onSearchChange: (q: string) => void;
  onStartAll: () => void;
  onPauseAll: () => void;
  onRotateAllNow: () => void;
}

export const GlobalBehaviorBar: React.FC<GlobalBehaviorBarProps> = ({
  searchQuery,
  totalAccounts,
  activeAccounts,
  totalViewsDelivered,
  onSearchChange,
  onStartAll,
  onPauseAll,
  onRotateAllNow,
}) => {
  return (
    <section
      aria-label="Панель управления устройствами"
      className="rounded-2xl bg-[#13161E] border border-white/[0.08] px-4 py-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div>
            <span className="text-slate-400">Устройств: </span>
            <span className="font-mono font-semibold tabular-nums text-white">
              {activeAccounts}/{totalAccounts}
            </span>
          </div>
          <span aria-hidden="true" className="text-slate-700">·</span>
          <div>
            <span className="text-slate-400">Доставлено просмотров: </span>
            <span className="font-mono font-semibold tabular-nums text-emerald-400">
              {totalViewsDelivered}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="search"
              aria-label="Поиск аккаунта по нику, IP или модели"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Поиск @ник, IP, модель..."
              className="w-48 rounded-lg bg-[#0B0D12] border border-white/12 pl-8 pr-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#FE2C55]"
            />
          </div>

          <button
            type="button"
            onClick={onStartAll}
            className="inline-flex items-center gap-1 rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/12 transition-colors whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5 text-emerald-400" />
            <span>Запустить все</span>
          </button>

          <button
            type="button"
            onClick={onPauseAll}
            className="inline-flex items-center gap-1 rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/12 transition-colors whitespace-nowrap"
          >
            <Pause className="h-3.5 w-3.5 text-amber-400" />
            <span>Пауза все</span>
          </button>

          <button
            type="button"
            onClick={onRotateAllNow}
            className="inline-flex items-center gap-1 rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/12 transition-colors whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5 text-sky-400" />
            <span>Сменить все IP/FP</span>
          </button>
        </div>
      </div>
    </section>
  );
};
