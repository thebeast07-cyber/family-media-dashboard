import { useEffect, useRef, useState, type TouchEvent } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Download,
  Trash2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ExternalLink,
  Loader2,
} from 'lucide-react';
import type { MediaItem, UserRole } from '../types';
import { getFileUrl } from '../api';
import { formatBytes, formatDate } from '../utils/format';
import { canPreviewInTab, extLabel } from '../utils/fileType';
import { FileGlyph } from './FileGlyph';

interface MediaLightboxProps {
  items: MediaItem[];
  index: number;
  userRole: UserRole;
  onClose: () => void;
  onChangeIndex: (nextIndex: number) => void;
  onDelete: (item: MediaItem) => Promise<void>;
}

function getTouchDistance(touches: React.TouchList): number {
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.hypot(dx, dy);
}

export function MediaLightbox({
  items,
  index,
  userRole,
  onClose,
  onChangeIndex,
  onDelete,
}: MediaLightboxProps) {
  const item = items[index];
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [videoError, setVideoError] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const touchState = useRef<{
    startX: number;
    startY: number;
    lastTapAt: number;
    pinchStartDist: number | null;
    pinchStartScale: number;
    panStartX: number;
    panStartY: number;
    isPanning: boolean;
  }>({
    startX: 0,
    startY: 0,
    lastTapAt: 0,
    pinchStartDist: null,
    pinchStartScale: 1,
    panStartX: 0,
    panStartY: 0,
    isPanning: false,
  });

  // Reset zoom & error when switching item
  useEffect(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
    setVideoError(false);
  }, [item?.path]);

  // Keyboard navigation
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && index > 0) onChangeIndex(index - 1);
      else if (e.key === 'ArrowRight' && index < items.length - 1) onChangeIndex(index + 1);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [index, items.length, onClose, onChangeIndex]);

  if (!item) return null;

  const hasPrev = index > 0;
  const hasNext = index < items.length - 1;

  function resetZoom() {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }

  function handleTouchStart(e: TouchEvent<HTMLDivElement>) {
    if (item.kind !== 'image') {
      if (e.touches.length === 1) {
        touchState.current.startX = e.touches[0].clientX;
        touchState.current.startY = e.touches[0].clientY;
      }
      return;
    }

    if (e.touches.length === 2) {
      touchState.current.pinchStartDist = getTouchDistance(e.touches);
      touchState.current.pinchStartScale = scale;
      touchState.current.isPanning = false;
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - touchState.current.lastTapAt < 280) {
        // Double tap toggles zoom
        if (scale > 1.05) {
          resetZoom();
        } else {
          setScale(2.4);
          setPan({ x: 0, y: 0 });
        }
        touchState.current.lastTapAt = 0;
        return;
      }
      touchState.current.lastTapAt = now;
      touchState.current.startX = e.touches[0].clientX;
      touchState.current.startY = e.touches[0].clientY;
      touchState.current.panStartX = pan.x;
      touchState.current.panStartY = pan.y;
      touchState.current.isPanning = scale > 1.05;
    }
  }

  function handleTouchMove(e: TouchEvent<HTMLDivElement>) {
    if (item.kind !== 'image') return;

    if (e.touches.length === 2 && touchState.current.pinchStartDist) {
      const dist = getTouchDistance(e.touches);
      const nextScale = Math.min(
        5,
        Math.max(1, touchState.current.pinchStartScale * (dist / touchState.current.pinchStartDist))
      );
      setScale(nextScale);
      if (nextScale <= 1.02) {
        setPan({ x: 0, y: 0 });
      }
    } else if (e.touches.length === 1 && touchState.current.isPanning && scale > 1.05) {
      const dx = e.touches[0].clientX - touchState.current.startX;
      const dy = e.touches[0].clientY - touchState.current.startY;
      setPan({
        x: touchState.current.panStartX + dx,
        y: touchState.current.panStartY + dy,
      });
    }
  }

  function handleTouchEnd(e: TouchEvent<HTMLDivElement>) {
    if (e.touches.length < 2) {
      touchState.current.pinchStartDist = null;
    }

    // Horizontal swipe navigation when not zoomed in
    if (e.changedTouches.length === 1 && scale <= 1.05 && !touchState.current.isPanning) {
      const dx = e.changedTouches[0].clientX - touchState.current.startX;
      const dy = e.changedTouches[0].clientY - touchState.current.startY;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.3) {
        if (dx > 0 && hasPrev) onChangeIndex(index - 1);
        else if (dx < 0 && hasNext) onChangeIndex(index + 1);
      }
    }
    touchState.current.isPanning = false;
  }

  async function handleDelete() {
    setDeleting(true);
    try {
      await onDelete(item);
    } catch {
      // App shows the error toast; keep the viewer open
    } finally {
      setDeleting(false);
    }
  }

  const iconBtn =
    'p-2 rounded-md bg-paper/10 hover:bg-paper/20 text-paper focus-visible:outline-paper';

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-stage text-paper select-none"
      role="dialog"
      aria-modal="true"
      aria-label={item.name}
    >
      <div className="flex items-center justify-between gap-3 px-3 sm:px-4 py-2.5 border-b border-paper/10 safe-top">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[0.95rem] font-medium">{item.name}</p>
          <p className="text-xs text-paper/60 tabular-nums">
            {formatBytes(item.size)} · {formatDate(item.mtimeMs)} · {index + 1} dari {items.length}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          {item.kind === 'image' && (
            <div className="hidden sm:flex items-center gap-1 mr-1">
              <button
                type="button"
                onClick={() => setScale((s) => Math.max(1, Number((s - 0.5).toFixed(2))))}
                className={iconBtn}
                title="Perkecil"
                aria-label="Perkecil"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setScale((s) => Math.min(5, Number((s + 0.5).toFixed(2))))}
                className={iconBtn}
                title="Perbesar"
                aria-label="Perbesar"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              {scale > 1 && (
                <button type="button" onClick={resetZoom} className={iconBtn} title="Reset zoom" aria-label="Reset zoom">
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}
            </div>
          )}

          <a
            href={getFileUrl(item.path, true)}
            download={item.name}
            className="inline-flex items-center gap-1.5 rounded-md bg-lamp hover:bg-lamp/90 px-3 py-2 text-sm font-semibold text-ink"
          >
            <Download className="w-4 h-4" />
            <span className="hidden sm:inline">Unduh</span>
          </a>

          {userRole === 'admin' && (
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className="p-2 rounded-md bg-paper/10 hover:bg-clay text-paper disabled:opacity-60"
              title="Pindahkan ke Sampah"
              aria-label="Pindahkan ke Sampah"
            >
              {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
            </button>
          )}

          <button type="button" onClick={onClose} className={iconBtn} title="Tutup" aria-label="Tutup">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div
        className="relative flex-1 flex items-center justify-center overflow-hidden touch-none"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        {hasPrev && (
          <button
            type="button"
            onClick={() => onChangeIndex(index - 1)}
            className="hidden sm:flex absolute left-3 z-10 p-2.5 rounded-full bg-stage/80 hover:bg-paper/20 border border-paper/20 text-paper"
            title="Sebelumnya"
            aria-label="Sebelumnya"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        {item.kind === 'image' ? (
          <img
            src={getFileUrl(item.path)}
            alt={item.name}
            draggable={false}
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
              transition: touchState.current.isPanning ? 'none' : 'transform 120ms ease-out',
            }}
            className="max-h-full max-w-full object-contain"
          />
        ) : item.kind === 'video' && item.playable && !videoError ? (
          <video
            key={item.path}
            src={getFileUrl(item.path)}
            controls
            playsInline
            preload="metadata"
            onError={() => setVideoError(true)}
            className="max-h-full max-w-full bg-black"
          />
        ) : (
          <div className="mx-5 w-full max-w-sm rounded-md bg-paper text-ink p-6 text-center">
            <div className="mx-auto w-16 h-20 rounded-sm border border-line-strong bg-card flex flex-col items-center justify-center gap-1">
              <FileGlyph name={item.name} className="w-7 h-7" />
              <span className="text-[0.65rem] font-semibold tracking-wide text-ink-2">{extLabel(item.name)}</span>
            </div>
            <h3 className="font-display text-lg font-semibold mt-4 break-words">{item.name}</h3>
            <p className="text-sm text-muted mt-1">
              {item.kind === 'video'
                ? 'Browser ini tidak bisa memutar format video ini. Unduh lalu putar dengan VLC atau aplikasi Foto.'
                : `${formatBytes(item.size)}`}
            </p>
            <div className="mt-5 flex flex-col gap-2">
              <a
                href={getFileUrl(item.path, true)}
                download={item.name}
                className="inline-flex items-center justify-center gap-2 rounded-md bg-ink px-4 py-2.5 text-sm font-semibold text-paper"
              >
                <Download className="w-4 h-4" />
                Unduh berkas
              </a>
              {item.kind === 'document' && canPreviewInTab(item.name) && (
                <a
                  href={getFileUrl(item.path)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-md border border-line-strong px-4 py-2.5 text-sm font-medium text-ink hover:bg-paper-2"
                >
                  <ExternalLink className="w-4 h-4" />
                  Buka di tab baru
                </a>
              )}
            </div>
          </div>
        )}

        {hasNext && (
          <button
            type="button"
            onClick={() => onChangeIndex(index + 1)}
            className="hidden sm:flex absolute right-3 z-10 p-2.5 rounded-full bg-stage/80 hover:bg-paper/20 border border-paper/20 text-paper"
            title="Berikutnya"
            aria-label="Berikutnya"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      <div className="sm:hidden flex items-center justify-between px-4 py-2 border-t border-paper/10 text-xs text-paper/60 safe-bottom">
        <span>{item.kind === 'image' ? 'Geser untuk pindah · cubit untuk zoom' : ''}</span>
        <div className="flex items-center gap-4">
          <button
            type="button"
            disabled={!hasPrev}
            onClick={() => onChangeIndex(index - 1)}
            className="disabled:opacity-30 text-paper py-1"
          >
            ← Sebelumnya
          </button>
          <button
            type="button"
            disabled={!hasNext}
            onClick={() => onChangeIndex(index + 1)}
            className="disabled:opacity-30 text-paper py-1"
          >
            Berikutnya →
          </button>
        </div>
      </div>
    </div>
  );
}
