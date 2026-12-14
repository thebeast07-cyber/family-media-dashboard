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

// Jumlah upload yang jalan barengan. 3 aman buat HP: lebih dari ini storage I/O Android gampang macet.
const MAX_CONCURRENT_UPLOADS = 3;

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
  // id item yang sudah pernah di-start, supaya effect yang jalan ulang tidak start dua kali
  const startedRef = useRef<Set<string>>(new Set());
  const activeCountRef = useRef(0);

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

  // Jalankan antrean paralel, maksimal MAX_CONCURRENT_UPLOADS file barengan
  // (dibatasi supaya CPU/RAM & flash I/O HP tetap lancar)
  useEffect(() => {
    const toStart: QueueItem[] = [];
    let slots = MAX_CONCURRENT_UPLOADS - activeCountRef.current;

    for (const item of queue) {
      if (slots <= 0) break;
      if (item.status !== 'queued' || startedRef.current.has(item.id)) continue;
      toStart.push(item);
      slots -= 1;
    }
    if (toStart.length === 0) return;

    for (const next of toStart) {
      const itemId = next.id;
      startedRef.current.add(itemId);
      activeCountRef.current += 1;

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
              it.id === itemId ? { ...it, status: 'done', loaded: it.total } : it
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
          activeCountRef.current -= 1;
          // Paksa effect jalan lagi supaya slot yang kosong langsung diisi file berikutnya
          setQueue((prev) => [...prev]);
        });
    }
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
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-ink/55 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Upload Foto & Video"
    >
      <div className="w-full sm:max-w-lg rounded-t-lg sm:rounded-lg border border-line-strong bg-paper shadow-[0_20px_60px_-20px_rgba(27,36,56,0.6)] max-h-[90dvh] flex flex-col safe-bottom">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-line">
          <div className="flex items-center gap-2">
            <UploadCloud className="w-5 h-5 text-ink" strokeWidth={1.75} />
            <h2 className="font-display text-lg font-semibold text-ink">Unggah berkas</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="p-1.5 rounded-sm text-ink-2 hover:text-ink hover:bg-paper-2"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-4">
          {storage?.lowSpace && (
            <div className="rounded-md border border-clay/50 bg-clay-soft px-3.5 py-2.5 text-sm text-clay flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-clay" />
              <span>
                Sisa ruang penyimpanan saat ini {formatBytes(storage.availableBytes)} (di bawah batas minimum{' '}
                {storage.minFreeGb} GB). Upload akan ditolak oleh server.
              </span>
            </div>
          )}

          {/* Target folder picker */}
          <div className="space-y-2">
            <label className="flex items-center gap-1.5 text-sm font-medium text-ink">
              <FolderOpen className="w-3.5 h-3.5 text-lamp-deep" />
              Simpan ke folder
            </label>
            <select
              value={selectedTarget}
              onChange={(e) => setSelectedTarget(e.target.value)}
              disabled={hasActiveUploads}
              className="w-full rounded-md border border-line-strong bg-card px-3 py-2 text-sm text-ink focus:border-ink focus:outline-none disabled:opacity-60"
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
              placeholder="Subfolder (opsional), misal Liburan-2026"
              className="w-full rounded-md border border-line-strong bg-card px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-ink focus:outline-none disabled:opacity-60"
            />
            <p className="text-xs text-muted">
              Disimpan ke: <span className="text-ink font-mono">{effectiveTargetDir}</span> (nama sama otomatis diberi
              akhiran)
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
            className={`rounded-md border-2 border-dashed p-6 text-center transition-colors ${
              dragging
                ? 'border-ink bg-paper-2'
                : 'border-line-strong bg-card hover:border-ink'
            }`}
          >
            <FileUp className="w-8 h-8 text-ink-2 mx-auto mb-2" strokeWidth={1.5} />
            <p className="text-sm font-medium text-ink">
              Tarik berkas ke sini
            </p>
            <p className="text-sm text-muted mt-0.5 mb-3">
              atau pilih beberapa sekaligus: foto, video, dokumen
            </p>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.mkv,.avi,.mov,.heic"
              className="hidden"
              onChange={(e) => {
                enqueueFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-md bg-ink hover:bg-ink/90 px-4 py-2 text-sm font-semibold text-paper"
            >
              Pilih berkas
            </button>
          </div>

          {/* Queue list */}
          {queue.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm text-ink-2">
                <span>Antrean unggah ({queue.length})</span>
                {!hasActiveUploads && (
                  <button
                    type="button"
                    onClick={() => setQueue([])}
                    className="text-ink underline underline-offset-2"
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
                      className="rounded-md border border-line bg-card p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-ink">{item.file.name}</p>
                          <p className="text-xs text-muted">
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
                            <CheckCircle2 className="w-4 h-4 text-moss" />
                          )}
                          {item.status === 'error' && (
                            <AlertCircle className="w-4 h-4 text-clay" />
                          )}
                          {item.status === 'cancelled' && (
                            <Ban className="w-4 h-4 text-muted" />
                          )}
                          {item.status === 'uploading' && (
                            <Loader2 className="w-4 h-4 text-ink-2 animate-spin" />
                          )}
                          {(item.status === 'uploading' || item.status === 'queued') && (
                            <button
                              type="button"
                              onClick={() => cancelItem(item.id)}
                              className="rounded-sm border border-line-strong hover:bg-clay-soft hover:text-clay px-2 py-1 text-xs text-ink-2"
                            >
                              Batal
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="h-1 w-full rounded-full bg-paper-2 overflow-hidden">
                        <div
                          className={`h-full transition-all duration-150 ${
                            item.status === 'done'
                              ? 'bg-moss'
                              : item.status === 'error'
                              ? 'bg-clay'
                              : item.status === 'cancelled'
                              ? 'bg-line-strong'
                              : 'bg-lamp'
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
