import React, { useRef, useState } from 'react';
import { Download, FileSpreadsheet, Plus, Trash2, X } from 'lucide-react';
import type { TargetVideo, VideoEngagementConfig } from '../types/farm';
import {
  createSampleCommentsWorkbook,
  normalizeCommentsList,
  parseCommentsFromBuffer,
} from '../utils/excelParser';

interface EngagementSettingsModalProps {
  videos: TargetVideo[];
  selectedVideoId: string;
  onSelectVideo: (videoId: string) => void;
  onUpdateEngagement: (videoId: string, config: VideoEngagementConfig) => void;
  onClose: () => void;
}

export const EngagementSettingsModal: React.FC<EngagementSettingsModalProps> = ({
  videos,
  selectedVideoId,
  onSelectVideo,
  onUpdateEngagement,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const [newCommentLine, setNewCommentLine] = useState('');

  const activeVideo = videos.find((v) => v.id === selectedVideoId) ?? videos[0];

  if (!activeVideo) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Настройки комментариев и лайков"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            onClose();
          }
        }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      >
        <div className="w-full max-w-md rounded-2xl bg-[#13161E] border border-white/12 p-6 text-center">
          <p className="text-sm text-slate-300">Сначала добавьте хотя бы одну ссылку на целевое видео.</p>
          <button
            type="button"
            onClick={onClose}
            className="mt-4 rounded-lg bg-[#FE2C55] px-4 py-2 text-xs font-semibold text-white"
          >
            Закрыть
          </button>
        </div>
      </div>
    );
  }

  const { engagement } = activeVideo;

  const updateField = <K extends keyof VideoEngagementConfig>(
    key: K,
    value: VideoEngagementConfig[K]
  ) => {
    onUpdateEngagement(activeVideo.id, {
      ...engagement,
      [key]: value,
    });
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseCommentsFromBuffer(buffer, file.name);
      if (parsed.length === 0) {
        setImportFeedback('В файле не найдено непустых строк комментариев.');
      } else {
        const merged = normalizeCommentsList([...engagement.commentsPool, ...parsed]);
        updateField('commentsPool', merged);
        setImportFeedback(`Загружено из ${file.name}: +${parsed.length} (всего в списке: ${merged.length})`);
      }
    } catch {
      setImportFeedback('Не удалось прочитать файл. Поддерживаются форматы .xlsx, .xls, .csv, .txt');
    } finally {
      e.target.value = '';
    }
  };

  const handleDownloadSample = () => {
    const blob = createSampleCommentsWorkbook();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'comments_template.xlsx';
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleAddSingleComment = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCommentLine.trim();
    if (!trimmed) return;
    updateField('commentsPool', normalizeCommentsList([...engagement.commentsPool, trimmed]));
    setNewCommentLine('');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Настройки лайков и комментариев"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 overflow-y-auto"
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#13161E] border border-white/12 p-5 shadow-2xl space-y-4">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-white/[0.08]">
          <div>
            <h2 className="text-base font-bold text-white">Настройка лайков и комментариев</h2>
            <p className="text-xs text-slate-400">
              Параметры задаются отдельно для каждой ссылки видео
            </p>
          </div>
          <button
            type="button"
            aria-label="Закрыть окно настроек вовлечения"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Target Video Selector */}
        <div>
          <label
            htmlFor="engagement-video-select"
            className="block text-xs font-medium text-slate-300 mb-1.5"
          >
            Выбранное видео для настройки
          </label>
          <select
            id="engagement-video-select"
            value={activeVideo.id}
            onChange={(e) => {
              onSelectVideo(e.target.value);
              setImportFeedback(null);
            }}
            className="w-full rounded-lg bg-[#0B0D12] border border-white/15 px-3 py-2 text-xs text-white focus:outline-none focus:border-[#FE2C55]"
          >
            {videos.map((v) => (
              <option key={v.id} value={v.id}>
                {v.title} ({v.authorHandle})
              </option>
            ))}
          </select>
        </div>

        {/* Checkboxes & Percentages */}
        <div className="space-y-3 rounded-xl bg-[#0B0D12] border border-white/[0.07] p-3.5">
          {/* Likes Toggle + Slider */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-xs font-medium text-white cursor-pointer">
                <input
                  type="checkbox"
                  checked={engagement.likesEnabled}
                  onChange={(e) => updateField('likesEnabled', e.target.checked)}
                  className="h-4 w-4 rounded accent-[#FE2C55]"
                />
                <span>Включить лайки видео</span>
              </label>
              <span className="font-mono text-xs tabular-nums text-slate-200">
                {engagement.likePercent}% аккаунтов
              </span>
            </div>
            <input
              type="range"
              aria-label="Процент лайков"
              min={0}
              max={100}
              disabled={!engagement.likesEnabled}
              value={engagement.likePercent}
              onChange={(e) => updateField('likePercent', Number(e.target.value))}
              className="w-full accent-[#FE2C55] disabled:opacity-40"
            />
          </div>

          {/* Comments Toggle + Slider */}
          <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-xs font-medium text-white cursor-pointer">
                <input
                  type="checkbox"
                  checked={engagement.commentsEnabled}
                  onChange={(e) => updateField('commentsEnabled', e.target.checked)}
                  className="h-4 w-4 rounded accent-[#FE2C55]"
                />
                <span>Писать комментарии после просмотра</span>
              </label>
              <span className="font-mono text-xs tabular-nums text-slate-200">
                {engagement.commentPercent}% аккаунтов
              </span>
            </div>
            <input
              type="range"
              aria-label="Процент комментариев после просмотра"
              min={0}
              max={100}
              disabled={!engagement.commentsEnabled}
              value={engagement.commentPercent}
              onChange={(e) => updateField('commentPercent', Number(e.target.value))}
              className="w-full accent-[#FE2C55] disabled:opacity-40"
            />
          </div>

          {/* Randomization Slider */}
          <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-300">
                Рандомизация вероятности и задержек
              </span>
              <span className="font-mono text-xs tabular-nums text-slate-200">
                ±{engagement.randomizationPercent}%
              </span>
            </div>
            <input
              type="range"
              aria-label="Уровень рандомизации"
              min={0}
              max={50}
              value={engagement.randomizationPercent}
              onChange={(e) => updateField('randomizationPercent', Number(e.target.value))}
              className="w-full accent-[#FE2C55]"
            />
          </div>
        </div>

        {/* Comments Pool + Excel (+) Upload */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white">
              Список комментариев ({engagement.commentsPool.length})
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadSample}
                className="inline-flex items-center gap-1 rounded-md bg-white/[0.05] px-2 py-1 text-[11px] text-slate-300 hover:bg-white/10 transition-colors"
                title="Скачать пример Excel файла"
              >
                <Download className="h-3 w-3" />
                <span>Шаблон .xlsx</span>
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,.txt"
                onChange={handleExcelUpload}
                className="hidden"
                aria-label="Загрузить Excel файл с комментариями"
              />
              <button
                type="button"
                aria-label="Загрузить комментарии из Excel"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg bg-[#FE2C55] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#e52349] transition-colors whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>Excel</span>
              </button>
            </div>
          </div>

          {importFeedback && (
            <p className="text-[11px] text-emerald-400">{importFeedback}</p>
          )}

          {/* Add Manual Comment Line */}
          <form onSubmit={handleAddSingleComment} className="flex gap-2">
            <input
              type="text"
              value={newCommentLine}
              onChange={(e) => setNewCommentLine(e.target.value)}
              placeholder="Добавить комментарий вручную..."
              className="flex-1 rounded-lg bg-[#0B0D12] border border-white/12 px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#FE2C55]"
            />
            <button
              type="submit"
              aria-label="Добавить комментарий в список"
              className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15"
            >
              Добавить
            </button>
          </form>

          {/* Comments List Window */}
          <div className="max-h-40 overflow-y-auto rounded-xl bg-[#0B0D12] border border-white/[0.07] divide-y divide-white/[0.05]">
            {engagement.commentsPool.length === 0 ? (
              <p className="p-3 text-center text-xs text-slate-500">
                Список комментариев пуст. Загрузите Excel-таблицу кнопкой «+ Excel» или добавьте вручную.
              </p>
            ) : (
              engagement.commentsPool.map((text, idx) => (
                <div
                  key={`${idx}-${text.slice(0, 12)}`}
                  className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                >
                  <span className="text-slate-200 truncate">{text}</span>
                  <button
                    type="button"
                    aria-label={`Удалить комментарий ${text}`}
                    onClick={() =>
                      updateField(
                        'commentsPool',
                        engagement.commentsPool.filter((_, i) => i !== idx)
                      )
                    }
                    className="text-slate-500 hover:text-rose-400 shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex justify-end pt-2 border-t border-white/[0.08]">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/15 transition-colors"
          >
            Готово
          </button>
        </div>
      </div>
    </div>
  );
};
