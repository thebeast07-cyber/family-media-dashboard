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
  FileWarning,
} from 'lucide-react';
import type { MediaItem, UserRole } from '../types';
import { getFileUrl } from '../api';
import { formatBytes, formatDate } from '../utils/format';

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
  const [confirmDelete, setConfirmDelete] = useState(false);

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
    setConfirmDelete(false);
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

  async function handleConfirmDelete() {
    setDeleting(true);
    try {
      await onDelete(item);
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/95 text-slate-100 select-none"
      role="dialog"
      aria-modal="true"
      aria-label={item.name}
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2 px-3 py-2.5 bg-slate-950/80 border-b border-slate-800/70 safe-top">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-white">{item.name}</p>
          <p className="text-[11px] text-slate-400">
            {formatBytes(item.size)} · {formatDate(item.mtimeMs)} · {index + 1}/{items.length}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          {item.kind === 'image' && (
            <div className="hidden sm:flex items-center gap-1 mr-1">
              <button
                type="button"
                onClick={() => setScale((s) => Math.max(1, Number((s - 0.5).toFixed(2))))}
                className="p-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-200 cursor-pointer"
                title="Perkecil"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setScale((s) => Math.min(5, Number((s + 0.5).toFixed(2))))}
                className="p-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-200 cursor-pointer"
                title="Perbesar"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              {scale > 1 && (
                <button
                  type="button"
                  onClick={resetZoom}
                  className="p-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-200 cursor-pointer"
                  title="Reset zoom"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}
            </div>
          )}

          <a
            href={getFileUrl(item.path, true)}
            download={item.name}
            className="flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors"
          >
            <Download className="w-4 h-4" />
            <span className="hidden sm:inline">Download</span>
          </a>

          {userRole === 'admin' && (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="p-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-rose-300 transition-colors cursor-pointer"
              title="Hapus file"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-200 cursor-pointer"
            title="Tutup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Delete confirmation banner */}
      {confirmDelete && (
        <div className="flex items-center justify-between gap-3 bg-rose-950/90 border-b border-rose-700/60 px-4 py-2.5 text-xs">
          <span className="text-rose-100">Hapus permanen "{item.name}" dari penyimpanan HP?</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              disabled={deleting}
              className="rounded-lg bg-slate-800 px-3 py-1.5 text-slate-200 hover:bg-slate-700 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleConfirmDelete}
              disabled={deleting}
              className="rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-500 disabled:opacity-60 cursor-pointer"
            >
              {deleting ? 'Menghapus...' : 'Ya, Hapus'}
            </button>
          </div>
        </div>
      )}

      {/* Main Stage */}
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
            className="hidden sm:flex absolute left-3 z-10 p-2.5 rounded-full bg-slate-900/75 hover:bg-slate-800 border border-slate-700/70 text-white cursor-pointer"
            title="Sebelumnya"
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
        ) : !item.playable || videoError ? (
          <div className="max-w-sm mx-4 rounded-2xl border border-slate-800 bg-slate-900/90 p-6 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mx-auto text-amber-400">
              <FileWarning className="w-6 h-6" />
            </div>
            <h3 className="text-base font-semibold text-white">Format Video Tidak Didukung Browser</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              File <span className="text-slate-200 font-medium">{item.name}</span> ({formatBytes(item.size)}) tidak
              bisa diputar langsung di browser. Silakan download file aslinya untuk diputar di pemutar video lokal
              (VLC, Photos, dll).
            </p>
            <a
              href={getFileUrl(item.path, true)}
              download={item.name}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors"
            >
              <Download className="w-4 h-4" />
              Download Video Asli
            </a>
          </div>
        ) : (
          <video
            key={item.path}
            src={getFileUrl(item.path)}
            controls
            playsInline
            preload="metadata"
            onError={() => setVideoError(true)}
            className="max-h-full max-w-full rounded-lg bg-black"
          />
        )}

        {hasNext && (
          <button
            type="button"
            onClick={() => onChangeIndex(index + 1)}
            className="hidden sm:flex absolute right-3 z-10 p-2.5 rounded-full bg-slate-900/75 hover:bg-slate-800 border border-slate-700/70 text-white cursor-pointer"
            title="Berikutnya"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Mobile bottom hint */}
      <div className="sm:hidden flex items-center justify-between px-4 py-2 bg-slate-950/80 border-t border-slate-800/60 text-[11px] text-slate-400 safe-bottom">
        <span>{item.kind === 'image' ? 'Geser kiri/kanan · Cubit untuk zoom' : 'Video streaming (Range seek)'}</span>
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={!hasPrev}
            onClick={() => onChangeIndex(index - 1)}
            className="disabled:opacity-30 text-slate-200 px-1"
          >
            ← Prev
          </button>
          <button
            type="button"
            disabled={!hasNext}
            onClick={() => onChangeIndex(index + 1)}
            className="disabled:opacity-30 text-slate-200 px-1"
          >
            Next →
          </button>
        </div>
      </div>
    </div>
  );
}
