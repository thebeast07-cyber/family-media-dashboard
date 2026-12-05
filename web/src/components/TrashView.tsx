import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Loader2, RotateCcw, Trash2 } from 'lucide-react';
import type { TrashItem } from '../types';
import { emptyTrash, getTrash, getTrashThumbUrl, purgeTrash, restoreTrash } from '../api';
import { formatBytes, formatDate } from '../utils/format';
import { FileGlyph } from './FileGlyph';

interface TrashViewProps {
  onBack: () => void;
  onChanged: () => void;
  onNotify: (message: string, tone?: 'info' | 'error') => void;
}

export function TrashView({ onBack, onChanged, onNotify }: TrashViewProps) {
  const [items, setItems] = useState<TrashItem[]>([]);
  const [totalBytes, setTotalBytes] = useState(0);
  const [retentionDays, setRetentionDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<'selected' | 'all' | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getTrash();
      setItems(res.items);
      setTotalBytes(res.totalBytes);
      setRetentionDays(res.retentionDays);
      setSelected((prev) => new Set([...prev].filter((id) => res.items.some((it) => it.id === id))));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat sampah', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const targetIds = selected.size > 0 ? [...selected] : [];
  const allSelected = items.length > 0 && selected.size === items.length;

  async function handleRestore() {
    if (targetIds.length === 0) return;
    setBusy(true);
    try {
      const res = await restoreTrash(targetIds);
      if (res.failed.length > 0) {
        onNotify(
          `${res.restored.length} dipulihkan, ${res.failed.length} gagal: ${res.failed[0].error}`,
          'error'
        );
      } else {
        onNotify(`${res.restored.length} file dipulihkan ke folder asalnya`);
      }
      setSelected(new Set());
      onChanged();
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memulihkan', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handlePurge() {
    setBusy(true);
    try {
      if (confirm === 'all') {
        const res = await emptyTrash();
        onNotify(`${res.purged} file dihapus permanen`);
      } else {
        const res = await purgeTrash(targetIds);
        onNotify(`${res.purged.length} file dihapus permanen`);
      }
      setSelected(new Set());
      setConfirm(null);
      onChanged();
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghapus permanen', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 pt-5 pb-32">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-sm text-ink-2 hover:text-ink -ml-1 px-1 py-1"
      >
        <ArrowLeft className="w-4 h-4" />
        Kembali ke arsip
      </button>

      <div className="mt-3 flex items-end justify-between gap-3 border-b border-line pb-3">
        <div>
          <h2 className="font-display text-2xl font-semibold text-ink leading-tight">Sampah</h2>
          <p className="text-sm text-muted mt-0.5">
            File dibuang permanen setelah {retentionDays} hari.
            {items.length > 0 && ` ${items.length} file · ${formatBytes(totalBytes)}`}
          </p>
        </div>
        {items.length > 0 && (
          <button
            type="button"
            onClick={() => setConfirm('all')}
            disabled={busy}
            className="shrink-0 whitespace-nowrap text-sm font-medium text-clay hover:underline underline-offset-2 disabled:opacity-50"
          >
            Kosongkan sampah
          </button>
        )}
      </div>

      {loading ? (
        <div className="py-20 flex justify-center text-muted">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      ) : items.length === 0 ? (
        <div className="py-20 text-center">
          <Trash2 className="w-8 h-8 mx-auto text-line-strong" strokeWidth={1.5} />
          <p className="mt-3 text-ink-2">Sampah kosong.</p>
          <p className="text-sm text-muted">File yang kamu hapus akan mampir di sini dulu.</p>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between py-2.5 text-sm">
            <button
              type="button"
              onClick={() => setSelected(allSelected ? new Set() : new Set(items.map((i) => i.id)))}
              className="text-ink-2 hover:text-ink underline underline-offset-2"
            >
              {allSelected ? 'Batalkan semua' : 'Pilih semua'}
            </button>
            <span className="text-muted">{selected.size > 0 ? `${selected.size} dipilih` : 'Ketuk untuk memilih'}</span>
          </div>

          <ul className="divide-y divide-line border-y border-line">
            {items.map((item) => {
              const isSel = selected.has(item.id);
              const visual = item.kind === 'image' || item.kind === 'video';
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => toggle(item.id)}
                    aria-pressed={isSel}
                    className={`w-full flex items-center gap-3 py-2.5 px-2 text-left transition-colors ${
                      isSel ? 'bg-paper-2' : 'hover:bg-card'
                    }`}
                  >
                    <span
                      className={`w-5 h-5 shrink-0 rounded-sm border flex items-center justify-center ${
                        isSel ? 'bg-ink border-ink text-paper' : 'border-line-strong bg-card'
                      }`}
                      aria-hidden
                    >
                      {isSel && (
                        <svg viewBox="0 0 12 12" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M2.5 6.2 5 8.6 9.5 3.6" />
                        </svg>
                      )}
                    </span>
                    <span className="w-12 h-12 shrink-0 rounded-sm overflow-hidden bg-paper-2 border border-line flex items-center justify-center">
                      {visual ? (
                        <img
                          src={getTrashThumbUrl(item.id)}
                          alt=""
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <FileGlyph name={item.name} className="w-6 h-6" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.95rem] font-medium text-ink">{item.name}</span>
                      <span className="block truncate text-xs text-muted">
                        dari {item.originalPath.includes('/') ? item.originalPath.slice(0, item.originalPath.lastIndexOf('/')) : item.originalPath}
                      </span>
                      <span className="block text-xs text-muted">
                        {formatBytes(item.size)} · dihapus {formatDate(item.deletedAt)}
                        {item.deletedBy ? ` oleh ${item.deletedBy}` : ''}
                      </span>
                    </span>
                    <span
                      className={`shrink-0 text-xs font-medium tabular-nums ${
                        item.daysLeft <= 3 ? 'text-clay' : 'text-muted'
                      }`}
                    >
                      {item.daysLeft} hr lagi
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {(selected.size > 0 || confirm) && (
        <div className="fixed bottom-0 inset-x-0 z-40 border-t border-line-strong bg-card safe-bottom">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3">
            {confirm ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm font-medium text-clay">
                  {confirm === 'all'
                    ? `Hapus permanen semua ${items.length} file di sampah? Tidak bisa dibatalkan.`
                    : `Hapus permanen ${selected.size} file? Tidak bisa dibatalkan.`}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirm(null)}
                    disabled={busy}
                    className="rounded-md border border-line-strong px-3.5 py-2 text-sm text-ink hover:bg-paper-2"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={handlePurge}
                    disabled={busy}
                    className="rounded-md bg-clay px-3.5 py-2 text-sm font-semibold text-paper disabled:opacity-60"
                  >
                    {busy ? 'Menghapus…' : 'Hapus permanen'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm text-ink-2">{selected.size} dipilih</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirm('selected')}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 rounded-md border border-clay/50 px-3.5 py-2 text-sm font-medium text-clay hover:bg-clay-soft"
                  >
                    <Trash2 className="w-4 h-4" />
                    Hapus permanen
                  </button>
                  <button
                    type="button"
                    onClick={handleRestore}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3.5 py-2 text-sm font-semibold text-paper disabled:opacity-60"
                  >
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
                    Pulihkan
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
