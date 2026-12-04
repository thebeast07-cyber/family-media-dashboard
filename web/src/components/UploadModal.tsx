import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  X,
  UploadCloud,
  FolderOpen,
  CheckCircle2,
  AlertCircle,
  Ban,
  Loader2,
  FileUp,
} from 'lucide-react';
import type { StorageInfo, UploadTarget } from '../types';
import { getUploadTargets, uploadSingleFile, type UploadHandle } from '../api';
import { formatBytes } from '../utils/format';

interface UploadModalProps {
  username: string;
  currentPath: string;
  storage: StorageInfo | null;
  onClose: () => void;
  onUploaded: () => void;
}

type QueueStatus = 'queued' | 'uploading' | 'done' | 'error' | 'cancelled';

interface QueueItem {
  id: string;
  file: File;
  targetDir: string;
  loaded: number;
  total: number;
  status: QueueStatus;
  error?: string;
}

export function UploadModal({
  username,
  currentPath,
  storage,
  onClose,
  onUploaded,
}: UploadModalProps) {
  const defaultFallback = `Uploads/${username}`;
  const [targets, setTargets] = useState<UploadTarget[]>([
    { path: defaultFallback, label: `${defaultFallback} (Default)`, isDefault: true },
  ]);
  const [selectedTarget, setSelectedTarget] = useState<string>(defaultFallback);
  const [customSubfolder, setCustomSubfolder] = useState('');
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [dragging, setDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeHandlesRef = useRef<Map<string, UploadHandle>>(new Map());
  const processingRef = useRef(false);

  useEffect(() => {
    let active = true;
    getUploadTargets()
      .then((res) => {
        if (!active) return;
        const list = [...res.targets];
        if (currentPath && !list.some((t) => t.path === currentPath)) {
          list.splice(1, 0, {
            path: currentPath,
            label: `${currentPath} (Folder saat ini)`,
            isDefault: false,
          });
        }
        setTargets(list);
        setSelectedTarget(res.defaultTarget || defaultFallback);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [currentPath, defaultFallback]);

  const effectiveTargetDir = (() => {
    const cleanSub = customSubfolder
      .trim()
      .replace(/^\/+|\/+$/g, '')
      .replace(/[\\]/g, '/');
    return cleanSub ? `${selectedTarget}/${cleanSub}` : selectedTarget;
  })();

  function enqueueFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const nextItems: QueueItem[] = Array.from(fileList).map((file, idx) => ({
      id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      targetDir: effectiveTargetDir,
      loaded: 0,
      total: file.size,
      status: 'queued',
    }));
    setQueue((prev) => [...prev, ...nextItems]);
  }

  // Process queue 1 file at a time to keep phone CPU/RAM & flash I/O smooth
  useEffect(() => {
    if (processingRef.current) return;
    const next = queue.find((item) => item.status === 'queued');
    if (!next) return;

    processingRef.current = true;
    const itemId = next.id;

    setQueue((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, status: 'uploading' } : it))
    );

    const handle = uploadSingleFile(next.file, next.targetDir, (loaded, total) => {
      setQueue((prev) =>
        prev.map((it) => (it.id === itemId ? { ...it, loaded, total } : it))
      );
    });

    activeHandlesRef.current.set(itemId, handle);

    handle.promise
      .then(() => {
        setQueue((prev) =>
          prev.map((it) =>
            it.id === itemId
              ? { ...it, status: 'done', loaded: it.total }
              : it
          )
        );
        onUploaded();
      })
      .catch((err) => {
        const message = err instanceof Error ? err.message : 'Upload gagal';
        const isCancelled = message === 'Dibatalkan';
        setQueue((prev) =>
          prev.map((it) =>
            it.id === itemId
              ? {
                  ...it,
                  status: isCancelled ? 'cancelled' : 'error',
                  error: isCancelled ? undefined : message,
                }
              : it
          )
        );
      })
      .finally(() => {
        activeHandlesRef.current.delete(itemId);
        processingRef.current = false;
      });
  }, [queue, onUploaded]);

  function cancelItem(id: string) {
    const handle = activeHandlesRef.current.get(id);
    if (handle) {
      handle.abort();
      activeHandlesRef.current.delete(id);
    } else {
      setQueue((prev) =>
        prev.map((it) => (it.id === id && it.status === 'queued' ? { ...it, status: 'cancelled' } : it))
      );
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    enqueueFiles(e.dataTransfer.files);
  }

  const hasActiveUploads = queue.some((q) => q.status === 'uploading' || q.status === 'queued');

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Upload Foto & Video"
    >
      <div className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl max-h-[90dvh] flex flex-col safe-bottom">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <UploadCloud className="w-5 h-5 text-amber-400" />
            <h2 className="text-base font-semibold text-white">Upload Foto & Video</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-4">
          {storage?.lowSpace && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span>
                Sisa ruang penyimpanan saat ini {formatBytes(storage.availableBytes)} (di bawah batas minimum{' '}
                {storage.minFreeGb} GB). Upload akan ditolak oleh server.
              </span>
            </div>
          )}

          {/* Target folder picker */}
          <div className="space-y-2">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
              <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
              Folder Tujuan
            </label>
            <select
              value={selectedTarget}
              onChange={(e) => setSelectedTarget(e.target.value)}
              disabled={hasActiveUploads}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none disabled:opacity-60"
            >
              {targets.map((t) => (
                <option key={t.path} value={t.path}>
                  {t.label}
                </option>
              ))}
            </select>

            <input
              type="text"
              value={customSubfolder}
              onChange={(e) => setCustomSubfolder(e.target.value)}
              disabled={hasActiveUploads}
              placeholder="Subfolder opsional (misal: Liburan-2026)"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none disabled:opacity-60"
            />
            <p className="text-[11px] text-slate-400">
              Disimpan ke: <span className="text-amber-300 font-mono">{effectiveTargetDir}</span> (file nama sama
              otomatis diberi suffix)
            </p>
          </div>

          {/* Dropzone / Mobile picker */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${
              dragging
                ? 'border-amber-400 bg-amber-500/10'
                : 'border-slate-700 bg-slate-950/50 hover:border-slate-600'
            }`}
          >
            <FileUp className="w-8 h-8 text-amber-400 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-200">
              Tarik & lepas file ke sini
            </p>
            <p className="text-xs text-slate-400 mt-0.5 mb-3">
              atau pilih banyak foto/video sekaligus (streaming langsung ke disk)
            </p>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,video/*,.mkv,.avi,.mov,.heic"
              className="hidden"
              onChange={(e) => {
                enqueueFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors cursor-pointer"
            >
              Pilih File
            </button>
          </div>

          {/* Queue list */}
          {queue.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Antrean Upload ({queue.length})</span>
                {!hasActiveUploads && (
                  <button
                    type="button"
                    onClick={() => setQueue([])}
                    className="text-slate-300 hover:text-white cursor-pointer"
                  >
                    Bersihkan
                  </button>
                )}
              </div>

              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {queue.map((item) => {
                  const pct =
                    item.total > 0 ? Math.min(100, Math.round((item.loaded / item.total) * 100)) : 0;
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-slate-100">{item.file.name}</p>
                          <p className="text-[11px] text-slate-400">
                            {formatBytes(item.loaded)} / {formatBytes(item.total)}
                            {item.status === 'uploading' && ` · ${pct}%`}
                            {item.status === 'queued' && ' · Menunggu'}
                            {item.status === 'done' && ' · Selesai'}
                            {item.status === 'cancelled' && ' · Dibatalkan'}
                            {item.status === 'error' && ` · ${item.error}`}
                          </p>
                        </div>

                        <div className="shrink-0 flex items-center gap-1.5">
                          {item.status === 'done' && (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                          )}
                          {item.status === 'error' && (
                            <AlertCircle className="w-4 h-4 text-rose-400" />
                          )}
                          {item.status === 'cancelled' && (
                            <Ban className="w-4 h-4 text-slate-500" />
                          )}
                          {item.status === 'uploading' && (
                            <Loader2 className="w-4 h-4 text-amber-400 animate-spin" />
                          )}
                          {(item.status === 'uploading' || item.status === 'queued') && (
                            <button
                              type="button"
                              onClick={() => cancelItem(item.id)}
                              className="rounded-lg bg-slate-800 hover:bg-rose-500/20 hover:text-rose-300 px-2 py-1 text-[11px] text-slate-300 cursor-pointer"
                            >
                              Batal
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full transition-all duration-150 ${
                            item.status === 'done'
                              ? 'bg-emerald-500'
                              : item.status === 'error'
                              ? 'bg-rose-500'
                              : item.status === 'cancelled'
                              ? 'bg-slate-600'
                              : 'bg-amber-500'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
