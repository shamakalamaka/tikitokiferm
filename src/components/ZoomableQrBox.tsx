import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, RefreshCw, ZoomIn, ZoomOut } from 'lucide-react';

export type QrViewState =
  | 'idle'
  | 'loading'
  | 'new'
  | 'scanned'
  | 'confirming'
  | 'expired'
  | 'error';

interface ZoomableQrBoxProps {
  qrImageUrl: string | null;
  qrState: QrViewState;
  onRetry: () => void;
  sizeClassName?: string;
  imgAlt?: string;
  retryLabel?: string;
  statusText?: string;
  routeLabel?: string;
}

export const ZoomableQrBox: React.FC<ZoomableQrBoxProps> = ({
  qrImageUrl,
  qrState,
  onRetry,
  sizeClassName = 'h-[144px] w-[144px]',
  imgAlt = 'QR-код для входа в TikTok',
  retryLabel = 'Обновить QR',
  statusText,
  routeLabel,
}) => {
  const [isZoomed, setIsZoomed] = useState(false);

  useEffect(() => {
    if (
      !qrImageUrl ||
      qrState === 'idle' ||
      qrState === 'loading' ||
      qrState === 'expired' ||
      qrState === 'error'
    ) {
      setIsZoomed(false);
    }
  }, [qrImageUrl, qrState]);

  useEffect(() => {
    if (!isZoomed) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setIsZoomed(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [isZoomed]);

  const statusColorClass =
    qrState === 'scanned' || qrState === 'confirming'
      ? 'text-emerald-400'
      : qrState === 'expired' || qrState === 'error'
        ? 'text-rose-400'
        : 'text-sky-300';

  return (
    <>
      <div
        className={`relative shrink-0 flex items-center justify-center rounded-xl bg-white p-2.5 shadow-inner ${sizeClassName}`}
      >
        {qrState === 'loading' ? (
          <div className="flex flex-col items-center gap-1.5 text-slate-600">
            <Loader2 className="h-6 w-6 animate-spin text-[#FE2C55]" />
            <span className="text-[10px] font-medium">Загрузка QR...</span>
          </div>
        ) : qrImageUrl ? (
          <button
            type="button"
            aria-label="Увеличить QR-код для сканирования"
            aria-expanded={isZoomed}
            title="Нажмите, чтобы увеличить QR-код"
            onClick={(e) => {
              e.stopPropagation();
              setIsZoomed(true);
            }}
            className="group relative flex h-full w-full items-center justify-center rounded-lg cursor-zoom-in focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FE2C55]"
          >
            <img
              src={qrImageUrl}
              alt={imgAlt}
              className="h-full w-full object-contain [image-rendering:pixelated]"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-2.5 -right-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-[#13161E] text-white border border-white/25 shadow-md transition-transform group-hover:scale-110 group-hover:bg-[#FE2C55] group-hover:border-[#FE2C55]"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onRetry}
            className="flex flex-col items-center gap-1 text-slate-700 hover:text-[#FE2C55]"
          >
            <RefreshCw className="h-5 w-5" />
            <span className="text-[10px] font-semibold">{retryLabel}</span>
          </button>
        )}
      </div>

      {isZoomed &&
        qrImageUrl &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Увеличенный QR-код для сканирования"
            data-testid="qr-zoom-overlay"
            onMouseDown={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              setIsZoomed(false);
            }}
            className="fixed inset-0 z-[90] flex flex-col items-center justify-center bg-black/85 backdrop-blur-sm p-4 cursor-zoom-out"
          >
            <div className="flex flex-col items-center gap-3 max-w-full text-center">
              <button
                type="button"
                aria-label="Уменьшить QR-код обратно"
                data-testid="qr-zoomed-button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  setIsZoomed(false);
                }}
                className="group relative flex items-center justify-center rounded-2xl bg-white p-5 sm:p-6 shadow-2xl ring-2 ring-white/20 hover:ring-[#FE2C55]/80 transition-all cursor-zoom-out focus:outline-none focus-visible:ring-4 focus-visible:ring-[#FE2C55]"
              >
                <img
                  src={qrImageUrl}
                  alt={`${imgAlt} (увеличенный)`}
                  className="h-[min(72vw,66vh,360px)] w-[min(72vw,66vh,360px)] object-contain [image-rendering:pixelated]"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-2.5 -right-2.5 flex h-8 w-8 items-center justify-center rounded-full bg-[#13161E] text-white border border-white/25 shadow-lg transition-transform group-hover:scale-110 group-hover:bg-[#FE2C55] group-hover:border-[#FE2C55]"
                >
                  <ZoomOut className="h-4 w-4" />
                </span>
              </button>

              {statusText && (
                <p className={`text-xs font-semibold ${statusColorClass}`}>{statusText}</p>
              )}
              {routeLabel && (
                <p className="text-[11px] text-slate-300">Маршрут: {routeLabel}</p>
              )}
              <p className="text-xs text-slate-400">
                Нажмите на QR-код или рядом, чтобы уменьшить обратно
              </p>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
