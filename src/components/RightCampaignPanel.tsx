import React, { useRef, useState } from 'react';
import {
  Film,
  Link2,
  Loader2,
  MessageSquareHeart,
  PanelRightClose,
  Plus,
  Shuffle,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import type { GlobalFarmSettings, OrganicVideo, TargetVideo } from '../types/farm';
import { captureExactVideoFrame, fetchVideoMetadata } from '../utils/videoFrame';

export interface AddVideoPayload {
  url: string;
  title: string;
  authorHandle: string;
  thumbnailUrl: string;
  videoSrc?: string;
  durationSec?: number;
}

interface RightCampaignPanelProps {
  targetVideos: TargetVideo[];
  organicVideos: OrganicVideo[];
  selectedVideoId: string;
  settings: GlobalFarmSettings;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  onSelectVideo: (id: string) => void;
  onAddTargetVideo: (input: AddVideoPayload) => void;
  onAddOrganicVideo: (input: AddVideoPayload) => void;
  onRemoveTargetVideo: (id: string) => void;
  onOpenEngagementModal: (videoId?: string) => void;
  onUpdateSettings: (partial: Partial<GlobalFarmSettings>) => void;
}

export const RightCampaignPanel: React.FC<RightCampaignPanelProps> = ({
  targetVideos,
  organicVideos,
  selectedVideoId,
  settings,
  isCollapsed,
  onToggleCollapse,
  onSelectVideo,
  onAddTargetVideo,
  onAddOrganicVideo,
  onRemoveTargetVideo,
  onOpenEngagementModal,
  onUpdateSettings,
}) => {
  const [showAddForm, setShowAddForm] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [authorInput, setAuthorInput] = useState('');
  const [previewThumb, setPreviewThumb] = useState<string>('');
  const [previewVideoSrc, setPreviewVideoSrc] = useState<string | undefined>(undefined);
  const [previewDuration, setPreviewDuration] = useState<number>(20);
  const [isLoadingMeta, setIsLoadingMeta] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [organicUrlInput, setOrganicUrlInput] = useState('');
  const [isAddingOrganic, setIsAddingOrganic] = useState(false);
  const videoFileInputRef = useRef<HTMLInputElement>(null);

  const resetForm = () => {
    setUrlInput('');
    setTitleInput('');
    setAuthorInput('');
    setPreviewThumb('');
    setPreviewVideoSrc(undefined);
    setPreviewDuration(20);
    setFormError(null);
  };

  const handleFetchFromUrl = async (targetUrl: string) => {
    const trimmed = targetUrl.trim();
    if (!trimmed) {
      setFormError('Вставьте ссылку на видео TikTok или прямой видеофайл.');
      return null;
    }

    setIsLoadingMeta(true);
    setFormError(null);
    try {
      // Direct video URL (.mp4/.webm) -> extract exact frame via <video> canvas
      if (/\.(mp4|webm|mov)(\?.*)?$/i.test(trimmed)) {
        const frame = await captureExactVideoFrame(trimmed);
        const autoTitle = titleInput.trim() || 'Видеоролик';
        setPreviewThumb(frame.thumbnailUrl);
        setPreviewVideoSrc(trimmed);
        setPreviewDuration(frame.durationSec);
        if (!titleInput.trim()) setTitleInput(autoTitle);
        return {
          thumbnailUrl: frame.thumbnailUrl,
          videoSrc: trimmed,
          title: autoTitle,
          authorHandle: authorInput.trim() || '@video',
          durationSec: frame.durationSec,
        };
      }

      const meta = await fetchVideoMetadata(trimmed);
      if (!meta.ok) {
        setFormError(meta.error || 'Не удалось извлечь кадр по этой ссылке.');
        return null;
      }

      if (meta.isDirectVideo) {
        const frame = await captureExactVideoFrame(meta.url || trimmed);
        setPreviewThumb(frame.thumbnailUrl);
        setPreviewVideoSrc(meta.url || trimmed);
        setPreviewDuration(frame.durationSec);
        const resolvedTitle = titleInput.trim() || meta.title || 'Видеоролик';
        setTitleInput(resolvedTitle);
        return {
          thumbnailUrl: frame.thumbnailUrl,
          videoSrc: meta.url || trimmed,
          title: resolvedTitle,
          authorHandle: meta.authorHandle || '@video',
          durationSec: frame.durationSec,
        };
      }

      const nextThumb = meta.thumbnailUrl || '';
      const nextTitle = titleInput.trim() || meta.title || 'Видео TikTok';
      const nextAuthor = authorInput.trim() || meta.authorHandle || '@creator';
      setPreviewThumb(nextThumb);
      setPreviewVideoSrc(meta.videoSrc);
      setTitleInput(nextTitle);
      setAuthorInput(nextAuthor);

      return {
        thumbnailUrl: nextThumb,
        videoSrc: meta.videoSrc,
        title: nextTitle,
        authorHandle: nextAuthor,
        durationSec: 20,
      };
    } catch {
      setFormError('Не удалось получить кадр видео. Попробуйте загрузить видеофайл.');
      return null;
    } finally {
      setIsLoadingMeta(false);
    }
  };

  const handleVideoFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsLoadingMeta(true);
    setFormError(null);
    try {
      const objectUrl = URL.createObjectURL(file);
      const frame = await captureExactVideoFrame(objectUrl);
      const baseName = file.name.replace(/\.[^.]+$/, '');
      setPreviewThumb(frame.thumbnailUrl);
      setPreviewVideoSrc(objectUrl);
      setPreviewDuration(frame.durationSec);
      if (!titleInput.trim()) setTitleInput(baseName);
      if (!urlInput.trim()) setUrlInput(`https://www.tiktok.com/@creator/video/${Date.now()}`);
    } catch {
      setFormError('Не удалось извлечь кадр из выбранного видеофайла.');
    } finally {
      setIsLoadingMeta(false);
      e.target.value = '';
    }
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUrl = urlInput.trim();
    if (!trimmedUrl && !previewVideoSrc) {
      setFormError('Вставьте ссылку на видео или загрузите видеофайл.');
      return;
    }

    let resolvedThumb = previewThumb;
    let resolvedTitle = titleInput.trim();
    let resolvedAuthor = authorInput.trim();
    let resolvedVideoSrc = previewVideoSrc;
    let resolvedDuration = previewDuration;

    // If user pasted a URL and clicked Save immediately without pressing "Кадр", fetch the exact frame now
    if (!resolvedThumb && trimmedUrl) {
      const fetched = await handleFetchFromUrl(trimmedUrl);
      if (!fetched) return;
      resolvedThumb = fetched.thumbnailUrl;
      resolvedTitle = resolvedTitle || fetched.title;
      resolvedAuthor = resolvedAuthor || fetched.authorHandle;
      resolvedVideoSrc = fetched.videoSrc;
      resolvedDuration = fetched.durationSec;
    }

    if (!resolvedThumb) {
      setFormError('Превью-кадр из видео ещё не получен. Проверьте ссылку или загрузите видеофайл.');
      return;
    }

    const authorMatch = trimmedUrl.match(/@([a-zA-Z0-9._-]+)/);
    const finalAuthor =
      resolvedAuthor || (authorMatch ? `@${authorMatch[1]}` : '@creator');

    onAddTargetVideo({
      url: trimmedUrl || `https://www.tiktok.com/${finalAuthor}/video/${Date.now()}`,
      title: resolvedTitle || 'Видео TikTok',
      authorHandle: finalAuthor.startsWith('@') ? finalAuthor : `@${finalAuthor}`,
      thumbnailUrl: resolvedThumb,
      videoSrc: resolvedVideoSrc,
      durationSec: resolvedDuration,
    });

    resetForm();
    setShowAddForm(false);
  };

  const handleAddOrganicSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = organicUrlInput.trim();
    if (!trimmed) return;
    setIsAddingOrganic(true);
    try {
      const meta = await fetchVideoMetadata(trimmed);
      if (meta.ok && meta.thumbnailUrl) {
        onAddOrganicVideo({
          url: meta.url || trimmed,
          title: meta.title || 'Видео из ленты',
          authorHandle: meta.authorHandle || '@fyp',
          thumbnailUrl: meta.thumbnailUrl,
          videoSrc: meta.videoSrc,
        });
        setOrganicUrlInput('');
      }
    } finally {
      setIsAddingOrganic(false);
    }
  };

  // Collapsed State: Small, beautiful iridescent shimmering colored button
  if (isCollapsed) {
    return (
      <div className="lg:sticky lg:top-[76px] flex justify-end">
        <button
          type="button"
          data-testid="expand-target-panel-btn"
          aria-label="Открыть панель целевых ссылок видео"
          onClick={onToggleCollapse}
          className="btn-iridescent inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-semibold text-white transition-transform cursor-pointer"
        >
          <Link2 className="h-3.5 w-3.5 shrink-0" />
          <span className="whitespace-nowrap">Целевые ссылки</span>
          {targetVideos.length > 0 && (
            <span className="rounded-full bg-black/30 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
              {targetVideos.length}
            </span>
          )}
        </button>
      </div>
    );
  }

  return (
    <aside
      aria-label="Целевая лента ссылок и настройки вовлечения"
      data-testid="target-links-panel"
      className="flex flex-col rounded-2xl bg-[#13161E] border border-white/[0.08] overflow-hidden lg:h-[calc(100vh-92px)] lg:sticky lg:top-[76px]"
    >
      {/* Top Section: Target Video Feed Header + Collapse Button */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-white/[0.08]">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-white truncate">Целевые ссылки видео</h2>
          <p className="text-[11px] text-slate-400">
            Лента для накрутки ({targetVideos.length})
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-lg bg-white/[0.07] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/12 transition-colors whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Добавить</span>
          </button>
          <button
            type="button"
            data-testid="collapse-target-panel-btn"
            aria-label="Свернуть окно целевых ссылок"
            title="Свернуть в компактную кнопку"
            onClick={onToggleCollapse}
            className="rounded-lg bg-white/[0.05] p-1.5 text-slate-300 hover:bg-white/12 hover:text-white transition-colors"
          >
            <PanelRightClose className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Add Target Video Form (real URL frame lookup OR local video frame extraction) */}
      {showAddForm && (
        <form
          onSubmit={handleAddSubmit}
          className="p-3.5 bg-[#0B0D12] border-b border-white/[0.08] space-y-2.5"
        >
          <div>
            <label htmlFor="target-url-input" className="block text-[11px] text-slate-300 mb-1">
              Ссылка на видео TikTok или прямой .mp4
            </label>
            <div className="flex gap-1.5">
              <input
                id="target-url-input"
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://www.tiktok.com/@user/video/..."
                className="flex-1 min-w-0 rounded-lg bg-[#13161E] border border-white/12 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#FE2C55]"
              />
              <button
                type="button"
                disabled={isLoadingMeta}
                onClick={() => handleFetchFromUrl(urlInput)}
                className="rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-white/15 whitespace-nowrap disabled:opacity-50"
              >
                {isLoadingMeta ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Кадр'}
              </button>
            </div>
          </div>

          {/* Or Upload Real Video File to Extract Exact Frame */}
          <div className="flex items-center justify-between gap-2">
            <input
              ref={videoFileInputRef}
              type="file"
              accept="video/*"
              onChange={handleVideoFileSelect}
              className="hidden"
              aria-label="Загрузить видеофайл для точного кадра"
            />
            <button
              type="button"
              onClick={() => videoFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 hover:text-white transition-colors"
            >
              <Upload className="h-3 w-3" />
              <span>Или загрузить видеофайл (.mp4 / .webm)</span>
            </button>
          </div>

          {/* Live Extracted Frame Preview */}
          {previewThumb && (
            <div className="flex items-center gap-2.5 rounded-lg bg-[#13161E] border border-white/10 p-2">
              <img
                src={previewThumb}
                alt="Извлечённый кадр видео"
                referrerPolicy="no-referrer"
                className="h-14 w-9 rounded object-cover border border-white/10 shrink-0"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <input
                  type="text"
                  aria-label="Название видео"
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                  placeholder="Название видео"
                  className="w-full rounded bg-[#0B0D12] border border-white/10 px-2 py-1 text-xs text-white focus:outline-none focus:border-[#FE2C55]"
                />
                <p className="text-[10px] text-emerald-400">
                  Кадр извлечён из видео ({previewAuthorLabel(authorInput, urlInput)})
                </p>
              </div>
            </div>
          )}

          {!previewThumb && (
            <div>
              <label htmlFor="target-title-input" className="block text-[11px] text-slate-300 mb-1">
                Название (подтянется авто, либо укажите своё)
              </label>
              <input
                id="target-title-input"
                type="text"
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                placeholder="Авто из ссылки видео"
                className="w-full rounded-lg bg-[#13161E] border border-white/12 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#FE2C55]"
              />
            </div>
          )}

          {formError && <p className="text-[11px] text-rose-400">{formError}</p>}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowAddForm(false);
              }}
              className="px-2.5 py-1 text-xs text-slate-400 hover:text-white"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={isLoadingMeta}
              className="rounded-lg bg-[#FE2C55] px-3 py-1 text-xs font-semibold text-white hover:bg-[#e52349] disabled:opacity-50"
            >
              {isLoadingMeta ? 'Получение кадра...' : 'Сохранить видео'}
            </button>
          </div>
        </form>
      )}

      {/* Target Video Feed Scrollable Area */}
      <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
        {targetVideos.length === 0 ? (
          <div className="p-6 text-center space-y-2.5">
            <Film className="h-6 w-6 text-slate-500 mx-auto" />
            <p className="text-xs font-medium text-slate-300">
              Целевые ссылки пока не добавлены
            </p>
            <p className="text-[11px] text-slate-500 leading-snug">
              Вставьте ссылку на видео TikTok или загрузите видеофайл — превью-кадр подтянется прямо из самого видео.
            </p>
            <button
              type="button"
              onClick={() => setShowAddForm(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Добавить видео</span>
            </button>
          </div>
        ) : (
          targetVideos.map((video) => {
            const isSelected = video.id === selectedVideoId;
            return (
              <div
                key={video.id}
                className={`flex items-start gap-3 p-3 transition-colors ${
                  isSelected ? 'bg-white/[0.04]' : 'hover:bg-white/[0.02]'
                }`}
              >
                {/* Exact Video Frame Preview (identical to screen frame) */}
                <button
                  type="button"
                  aria-label={`Выбрать видео ${video.title}`}
                  onClick={() => onSelectVideo(video.id)}
                  className="relative h-20 w-12 shrink-0 overflow-hidden rounded-md border border-white/12 bg-[#0B0D12] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FE2C55]"
                >
                  {video.thumbnailUrl ? (
                    <img
                      src={video.thumbnailUrl}
                      alt={video.title}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <Film className="h-4 w-4 text-slate-500" />
                    </div>
                  )}
                </button>

                {/* Video Title, URL & Per-Video Stats */}
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => onSelectVideo(video.id)}
                    className="text-left w-full focus:outline-none"
                  >
                    <p className="text-xs font-semibold text-white line-clamp-2 leading-snug">
                      {video.title}
                    </p>
                    <p className="mt-0.5 truncate text-[10px] font-mono text-slate-400">
                      {video.authorHandle} · {video.url.replace(/^https?:\/\/(www\.)?tiktok\.com\/@[^/]+\//, '')}
                    </p>
                  </button>

                  <div className="mt-1.5 flex items-center gap-2 text-[10px] font-mono tabular-nums text-slate-300">
                    <span>{video.stats.views} просм.</span>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span>
                      Лайк {video.engagement.likesEnabled ? `${video.engagement.likePercent}%` : 'выкл'}
                    </span>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span>
                      Комм {video.engagement.commentsEnabled ? `${video.engagement.commentPercent}%` : 'выкл'}
                    </span>
                  </div>

                  <div className="mt-2 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenEngagementModal(video.id)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#FE2C55] hover:text-[#ff597a] transition-colors"
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      <span>Настроить видео</span>
                    </button>

                    <button
                      type="button"
                      aria-label={`Удалить видео ${video.title}`}
                      onClick={() => onRemoveTargetVideo(video.id)}
                      className="text-slate-500 hover:text-rose-400 transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Bottom Section: Random Organic Video Scrolling + Engagement Button */}
      <div className="border-t border-white/[0.08] bg-[#0F1219] p-4 space-y-3">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs font-semibold text-white cursor-pointer">
              <input
                type="checkbox"
                checked={settings.organicMixEnabled}
                onChange={(e) => onUpdateSettings({ organicMixEnabled: e.target.checked })}
                className="h-4 w-4 rounded accent-[#FE2C55]"
              />
              <Shuffle className="h-3.5 w-3.5 text-sky-400" />
              <span>Листать рандомные видео</span>
            </label>
            <span className="font-mono text-xs tabular-nums text-sky-400">
              {settings.organicMixEnabled ? `${settings.organicRatioPercent}%` : 'Выкл'}
            </span>
          </div>

          <input
            type="range"
            aria-label="Доля случайных видео из ленты"
            min={10}
            max={90}
            step={5}
            disabled={!settings.organicMixEnabled}
            value={settings.organicRatioPercent}
            onChange={(e) => onUpdateSettings({ organicRatioPercent: Number(e.target.value) })}
            className="w-full accent-sky-400 disabled:opacity-40"
          />

          {/* Quick Add Real Random Feed Link + Thumbnails */}
          <form onSubmit={handleAddOrganicSubmit} className="flex items-center gap-1.5">
            <input
              type="url"
              value={organicUrlInput}
              onChange={(e) => setOrganicUrlInput(e.target.value)}
              placeholder="Ссылка для случайной ленты..."
              className="flex-1 min-w-0 rounded-md bg-[#0B0D12] border border-white/10 px-2 py-1 text-[11px] text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
            />
            <button
              type="submit"
              disabled={isAddingOrganic}
              aria-label="Добавить видео в случайную ленту"
              className="rounded-md bg-white/[0.07] px-2 py-1 text-[11px] text-slate-200 hover:bg-white/12 whitespace-nowrap"
            >
              {isAddingOrganic ? '...' : '+ В ленту'}
            </button>
          </form>

          {organicVideos.length > 0 && (
            <div className="flex items-center gap-1.5 pt-0.5">
              {organicVideos.slice(0, 5).map((org) => (
                <div
                  key={org.id}
                  title={org.title}
                  className="relative h-8 w-5 overflow-hidden rounded border border-white/10"
                >
                  <img
                    src={org.thumbnailUrl}
                    alt={org.title}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
              ))}
              <span className="text-[11px] text-slate-400 truncate">
                {organicVideos.length} в ленте «Для вас»
              </span>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => onOpenEngagementModal()}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#FE2C55] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#e52349] transition-colors whitespace-nowrap"
        >
          <MessageSquareHeart className="h-4 w-4" />
          <span>Комментарии и лайки</span>
        </button>
      </div>
    </aside>
  );
};

function previewAuthorLabel(author: string, url: string): string {
  if (author.trim()) return author.trim();
  const match = url.match(/@([a-zA-Z0-9._-]+)/);
  return match ? `@${match[1]}` : 'видеофайл';
}
