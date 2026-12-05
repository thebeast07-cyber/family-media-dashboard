import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  Download,
  Folder,
  Grid2x2,
  HardDrive,
  List,
  Loader2,
  LogOut,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  Breadcrumb,
  FolderItem,
  MediaFilter,
  MediaItem,
  SortField,
  SortOrder,
  StorageInfo,
  User,
  ViewMode,
} from './types';
import {
  browseMedia,
  deleteMediaFiles,
  getFileUrl,
  getMe,
  getStorage,
  getThumbUrl,
  logout,
  restoreTrash,
  triggerZipDownload,
} from './api';
import { APP_NAME } from './brand';
import { extLabel, isVisual } from './utils/fileType';
import { formatBytes, formatDate } from './utils/format';
import { FileGlyph } from './components/FileGlyph';
import { LoginView } from './components/LoginView';
import { Logo } from './components/Logo';
import { MediaLightbox } from './components/MediaLightbox';
import { PressTarget } from './components/PressTarget';
import { Toast, type ToastState } from './components/Toast';
import { TrashView } from './components/TrashView';
import { UploadModal } from './components/UploadModal';

type SortOption = 'date-desc' | 'date-asc' | 'name-asc' | 'size-desc';

const FILTER_TABS: { id: MediaFilter; label: string }[] = [
  { id: 'all', label: 'Semua' },
  { id: 'image', label: 'Foto' },
  { id: 'video', label: 'Video' },
  { id: 'document', label: 'Dokumen' },
];

function parseSortOption(opt: SortOption): { sort: SortField; order: SortOrder } {
  switch (opt) {
    case 'date-asc':
      return { sort: 'date', order: 'asc' };
    case 'name-asc':
      return { sort: 'name', order: 'asc' };
    case 'size-desc':
      return { sort: 'size', order: 'desc' };
    case 'date-desc':
    default:
      return { sort: 'date', order: 'desc' };
  }
}

function SelectMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={`w-5 h-5 shrink-0 rounded-sm border flex items-center justify-center ${
        checked ? 'bg-ink border-ink text-paper' : 'border-paper/90 bg-ink/35 text-transparent'
      }`}
    >
      <svg viewBox="0 0 12 12" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M2.5 6.2 5 8.6 9.5 3.6" />
      </svg>
    </span>
  );
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [screen, setScreen] = useState<'files' | 'trash'>('files');

  const [currentPath, setCurrentPath] = useState('');
  const [breadcrumbs, setBreadcrumbs] = useState<Breadcrumb[]>([]);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [totalFiles, setTotalFiles] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [hasLoadedDir, setHasLoadedDir] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [filter, setFilter] = useState<MediaFilter>('all');
  const [sortOption, setSortOption] = useState<SortOption>('date-desc');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [deletingBulk, setDeletingBulk] = useState(false);
  const anchorRef = useRef<number | null>(null);

  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const sentinelRef = useRef<HTMLDivElement>(null);
  const isAdmin = user?.role === 'admin';

  const notify = useCallback((message: string, tone: 'info' | 'error' = 'info') => {
    setToast({ id: Date.now(), message, tone });
  }, []);

  useEffect(() => {
    getMe()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchInput.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const refreshStorage = useCallback(() => {
    if (!user) return;
    getStorage()
      .then(setStorage)
      .catch(() => {});
  }, [user]);

  useEffect(() => {
    refreshStorage();
  }, [refreshStorage]);

  const loadDirectory = useCallback(
    async (targetPage: number, append: boolean) => {
      if (!user) return;
      const { sort, order } = parseSortOption(sortOption);
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        const res = await browseMedia({
          path: currentPath,
          page: targetPage,
          limit: 60,
          sort,
          order,
          type: filter,
          q: debouncedQuery,
        });
        setBreadcrumbs(res.breadcrumbs);
        if (!append) {
          setFolders(res.folders);
          setItems(res.items);
        } else {
          setItems((prev) => [...prev, ...res.items]);
        }
        setTotalFiles(res.totalFiles);
        setPage(res.page);
        setHasMore(res.hasMore);
      } catch (err) {
        if ((err as { status?: number })?.status === 401) {
          setUser(null);
          return;
        }
        setError(err instanceof Error ? err.message : 'Gagal memuat folder');
      } finally {
        setLoading(false);
        setLoadingMore(false);
        setHasLoadedDir(true);
      }
    },
    [user, currentPath, sortOption, filter, debouncedQuery]
  );

  useEffect(() => {
    if (!user || screen !== 'files') return;
    setSelectedPaths(new Set());
    setBulkConfirm(false);
    anchorRef.current = null;
    loadDirectory(1, false);
  }, [user, screen, loadDirectory]);

  useEffect(() => {
    if (!hasMore || loading || loadingMore || screen !== 'files') return;
    const node = sentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasMore && !loadingMore) {
          loadDirectory(page + 1, true);
        }
      },
      { rootMargin: '240px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, page, loadDirectory, screen]);

  function exitSelectMode() {
    setSelectMode(false);
    setSelectedPaths(new Set());
    setBulkConfirm(false);
    anchorRef.current = null;
  }

  function openFolder(folderPath: string) {
    exitSelectMode();
    setLightboxIndex(null);
    setScreen('files');
    setCurrentPath(folderPath);
  }

  function toggleAt(idx: number) {
    const path = items[idx]?.path;
    if (!path) return;
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
    anchorRef.current = idx;
  }

  function selectRange(from: number, to: number) {
    const [a, b] = from <= to ? [from, to] : [to, from];
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      for (let i = a; i <= b; i += 1) {
        if (items[i]) next.add(items[i].path);
      }
      return next;
    });
    anchorRef.current = to;
  }

  function handleTap(idx: number, shiftKey: boolean) {
    if (!selectMode) {
      setLightboxIndex(idx);
      return;
    }
    if (shiftKey && anchorRef.current !== null) selectRange(anchorRef.current, idx);
    else toggleAt(idx);
  }

  // Long-press: starts select mode with this item; when already selecting, selects the range from the last pick
  function handleLongPress(idx: number) {
    if (!selectMode) {
      setSelectMode(true);
      setSelectedPaths(new Set([items[idx].path]));
      anchorRef.current = idx;
      return;
    }
    if (anchorRef.current !== null) selectRange(anchorRef.current, idx);
    else toggleAt(idx);
  }

  async function handleLogout() {
    await logout().catch(() => {});
    setUser(null);
    setCurrentPath('');
    setItems([]);
    setFolders([]);
    setScreen('files');
    exitSelectMode();
  }

  async function undoDelete(ids: string[]) {
    try {
      const res = await restoreTrash(ids);
      if (res.failed.length > 0) notify(`Gagal memulihkan: ${res.failed[0].error}`, 'error');
      else notify(`${res.restored.length} file dikembalikan`);
      await loadDirectory(1, false);
      refreshStorage();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memulihkan', 'error');
    }
  }

  function reportDelete(result: Awaited<ReturnType<typeof deleteMediaFiles>>) {
    const ids = result.trashed.map((t) => t.id);
    if (result.failed.length > 0 && ids.length === 0) {
      notify(`Gagal menghapus: ${result.failed[0].error}`, 'error');
      return;
    }
    const failNote = result.failed.length > 0 ? ` (${result.failed.length} gagal)` : '';
    setToast({
      id: Date.now(),
      message: `${ids.length} file dipindah ke Sampah${failNote}`,
      tone: result.failed.length > 0 ? 'error' : 'info',
      actionLabel: 'Urungkan',
      onAction: () => undoDelete(ids),
    });
  }

  async function handleDeleteSingle(item: MediaItem) {
    const result = await deleteMediaFiles([item.path]);
    const removed = new Set(result.deleted);
    setItems((prev) => prev.filter((it) => !removed.has(it.path)));
    setTotalFiles((c) => Math.max(0, c - removed.size));
    setLightboxIndex((idx) => {
      if (idx === null) return null;
      const nextLen = items.length - removed.size;
      if (nextLen <= 0) return null;
      return Math.min(idx, nextLen - 1);
    });
    reportDelete(result);
    refreshStorage();
  }

  async function handleBulkDelete() {
    const paths = Array.from(selectedPaths);
    if (paths.length === 0) return;
    setDeletingBulk(true);
    try {
      const result = await deleteMediaFiles(paths);
      const removed = new Set(result.deleted);
      setItems((prev) => prev.filter((it) => !removed.has(it.path)));
      setTotalFiles((c) => Math.max(0, c - removed.size));
      // Keep failed ones selected so they can be retried or inspected
      const failedSet = new Set(result.failed.map((f) => f.path));
      if (failedSet.size === 0) exitSelectMode();
      else {
        setSelectedPaths(new Set([...selectedPaths].filter((p) => failedSet.has(p))));
        setBulkConfirm(false);
      }
      reportDelete(result);
      refreshStorage();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus file', 'error');
    } finally {
      setDeletingBulk(false);
    }
  }

  if (!authChecked) {
    return (
      <div className="min-h-dvh flex items-center justify-center text-muted">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  if (!user) {
    return <LoginView onSuccess={(u) => setUser(u)} />;
  }

  const selectedCount = selectedPaths.size;
  const allShownSelected = items.length > 0 && selectedCount === items.length;
  const showFilters = currentPath !== '';

  return (
    <div className="min-h-dvh flex flex-col">
      <header className="sticky top-0 z-30 border-b border-line bg-paper/95 backdrop-blur-sm safe-top">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => openFolder('')}
            className="flex items-center gap-2.5 min-w-0"
            aria-label={`${APP_NAME}, ke beranda`}
          >
            <Logo className="w-7 h-7 text-ink shrink-0" />
            <span className="font-display text-xl font-semibold text-ink leading-none">{APP_NAME}</span>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {storage && (
              <span
                title={`Tersedia ${formatBytes(storage.availableBytes)} dari ${formatBytes(
                  storage.totalBytes
                )} (batas minimum upload: ${storage.minFreeGb} GB)`}
                className={`hidden sm:inline-flex items-center gap-1.5 text-xs tabular-nums px-2 py-1 rounded-sm border ${
                  storage.lowSpace
                    ? 'border-clay text-clay bg-clay-soft'
                    : 'border-line text-ink-2 bg-card'
                }`}
              >
                <HardDrive className="w-3.5 h-3.5" strokeWidth={1.75} />
                Sisa {formatBytes(storage.availableBytes)}
              </span>
            )}

            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-2 text-sm font-semibold text-paper hover:bg-ink/90"
            >
              <Upload className="w-4 h-4" />
              <span>Unggah</span>
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  exitSelectMode();
                  setLightboxIndex(null);
                  setScreen(screen === 'trash' ? 'files' : 'trash');
                }}
                title="Sampah"
                aria-label="Sampah"
                aria-pressed={screen === 'trash'}
                className={`p-2 rounded-md border ${
                  screen === 'trash'
                    ? 'border-ink bg-ink text-paper'
                    : 'border-line-strong text-ink-2 hover:text-ink hover:bg-paper-2'
                }`}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={handleLogout}
              title={`Keluar (${user.username})`}
              aria-label="Keluar"
              className="p-2 rounded-md border border-line-strong text-ink-2 hover:text-ink hover:bg-paper-2"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {screen === 'trash' ? (
        <TrashView
          onBack={() => setScreen('files')}
          onChanged={refreshStorage}
          onNotify={notify}
        />
      ) : (
        <>
          <div className="border-b border-line">
            <div className="max-w-6xl mx-auto px-4 sm:px-6">
              <div className="flex items-center justify-between gap-2 py-2.5">
                <nav aria-label="Lokasi" className="flex items-center gap-0.5 overflow-x-auto text-sm min-w-0">
                  <button
                    type="button"
                    onClick={() => openFolder('')}
                    className={`shrink-0 px-1.5 py-1 rounded-sm ${
                      currentPath === '' ? 'font-semibold text-ink' : 'text-ink-2 hover:text-ink hover:bg-paper-2'
                    }`}
                  >
                    Arsip
                  </button>
                  {breadcrumbs.map((bc, i) => (
                    <div key={bc.path} className="flex items-center shrink-0">
                      <ChevronRight className="w-3.5 h-3.5 text-line-strong" />
                      <button
                        type="button"
                        onClick={() => openFolder(bc.path)}
                        className={`px-1.5 py-1 rounded-sm ${
                          i === breadcrumbs.length - 1
                            ? 'font-semibold text-ink'
                            : 'text-ink-2 hover:text-ink hover:bg-paper-2'
                        }`}
                      >
                        {bc.name}
                      </button>
                    </div>
                  ))}
                </nav>

                <button
                  type="button"
                  onClick={() => {
                    loadDirectory(1, false);
                    refreshStorage();
                  }}
                  className="p-1.5 rounded-sm text-ink-2 hover:text-ink hover:bg-paper-2 shrink-0"
                  title="Muat ulang"
                  aria-label="Muat ulang"
                >
                  <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                </button>
              </div>

              {showFilters && (
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-x-4 gap-y-2 pb-2.5">
                  <div role="tablist" aria-label="Jenis file" className="flex items-center gap-5 overflow-x-auto shrink-0">
                    {FILTER_TABS.map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={filter === tab.id}
                        onClick={() => setFilter(tab.id)}
                        className={`py-1.5 text-sm border-b-2 -mb-px ${
                          filter === tab.id
                            ? 'border-lamp text-ink font-semibold'
                            : 'border-transparent text-ink-2 hover:text-ink'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2 sm:flex-initial justify-between sm:justify-end min-w-0">
                    <div className="relative flex-1 min-w-0 sm:w-44 sm:flex-initial">
                      <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="search"
                        value={searchInput}
                        onChange={(e) => setSearchInput(e.target.value)}
                        placeholder="Cari nama"
                        aria-label="Cari nama file"
                        className="w-full rounded-md border border-line-strong bg-card pl-8 pr-2.5 py-1.5 text-sm text-ink placeholder:text-muted focus:border-ink focus:outline-none"
                      />
                    </div>

                    <select
                      value={sortOption}
                      onChange={(e) => setSortOption(e.target.value as SortOption)}
                      aria-label="Urutkan"
                      className="rounded-md border border-line-strong bg-card px-2 py-1.5 text-sm text-ink focus:border-ink focus:outline-none shrink-0 max-w-[6.5rem] sm:max-w-none"
                    >
                      <option value="date-desc">Terbaru</option>
                      <option value="date-asc">Terlama</option>
                      <option value="name-asc">Nama A–Z</option>
                      <option value="size-desc">Terbesar</option>
                    </select>

                    <div className="flex items-center rounded-md border border-line-strong overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setViewMode('grid')}
                        aria-label="Tampilan kotak"
                        aria-pressed={viewMode === 'grid'}
                        className={`p-1.5 ${viewMode === 'grid' ? 'bg-ink text-paper' : 'bg-card text-ink-2 hover:text-ink'}`}
                      >
                        <Grid2x2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode('list')}
                        aria-label="Tampilan daftar"
                        aria-pressed={viewMode === 'list'}
                        className={`p-1.5 ${viewMode === 'list' ? 'bg-ink text-paper' : 'bg-card text-ink-2 hover:text-ink'}`}
                      >
                        <List className="w-4 h-4" />
                      </button>
                    </div>

                    {items.length > 0 && (
                      <button
                        type="button"
                        onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
                        aria-pressed={selectMode}
                        className={`rounded-md border px-3 py-1.5 text-sm font-medium shrink-0 ${
                          selectMode
                            ? 'border-ink bg-ink text-paper'
                            : 'border-line-strong bg-card text-ink hover:bg-paper-2'
                        }`}
                      >
                        {selectMode ? 'Selesai' : 'Pilih'}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 pb-32 space-y-7">
            {error && (
              <p role="alert" className="text-sm text-clay border-l-2 border-clay pl-3 py-1">
                {error}
              </p>
            )}

            {(loading || !hasLoadedDir) && items.length === 0 && folders.length === 0 ? (
              <div className="py-20 flex flex-col items-center gap-2 text-muted">
                <Loader2 className="w-6 h-6 animate-spin" />
                <span className="text-sm">Membuka arsip…</span>
              </div>
            ) : (
              <>
                {folders.length > 0 && (
                  <section aria-label="Folder">
                    {currentPath !== '' && (
                      <h2 className="text-sm font-semibold text-ink-2 mb-2.5">Folder</h2>
                    )}
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5">
                      {folders.map((folder) => (
                        <button
                          key={folder.path}
                          type="button"
                          onClick={() => openFolder(folder.path)}
                          className="flex items-center gap-2.5 rounded-md border border-line bg-card hover:border-ink px-3 py-3 text-left transition-colors"
                        >
                          <Folder className="w-5 h-5 text-lamp-deep shrink-0" strokeWidth={1.5} />
                          <span className="truncate text-[0.95rem] font-medium text-ink">{folder.name}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                {!loading && hasLoadedDir && folders.length === 0 && items.length === 0 && (
                  <div className="py-16 text-center">
                    <Logo className="w-10 h-10 mx-auto text-line-strong" dot="var(--color-line-strong)" />
                    <p className="mt-3 text-ink-2">
                      {currentPath === ''
                        ? 'Belum ada folder yang diizinkan.'
                        : debouncedQuery || filter !== 'all'
                        ? 'Tidak ada yang cocok dengan filter ini.'
                        : 'Folder ini masih kosong.'}
                    </p>
                    {currentPath === '' && (
                      <p className="text-sm text-muted mt-1">Atur ALLOWED_DIRS di server/.env.</p>
                    )}
                  </div>
                )}

                {items.length > 0 && (
                  <section aria-label="Berkas">
                    <div className="flex items-center justify-between mb-2.5 min-h-6">
                      <h2 className="text-sm font-semibold text-ink-2">
                        {items.length < totalFiles ? `${items.length} dari ${totalFiles} berkas` : `${totalFiles} berkas`}
                      </h2>
                      {selectMode && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPaths(allShownSelected ? new Set() : new Set(items.map((it) => it.path)));
                          }}
                          className="text-sm text-ink underline underline-offset-2"
                        >
                          {allShownSelected ? 'Batalkan semua' : 'Pilih semua yang tampil'}
                        </button>
                      )}
                    </div>

                    {selectMode && selectedCount === 0 && (
                      <p className="text-xs text-muted mb-2.5">
                        Ketuk untuk memilih. Tahan satu berkas untuk memilih rentang dari pilihan terakhir.
                      </p>
                    )}

                    {viewMode === 'grid' ? (
                      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-1.5 sm:gap-2">
                        {items.map((item, idx) => {
                          const isSelected = selectedPaths.has(item.path);
                          const visual = isVisual(item.kind);
                          return (
                            <PressTarget
                              key={item.path}
                              label={item.name}
                              onTap={(e) => handleTap(idx, 'shiftKey' in e && e.shiftKey)}
                              onLongPress={() => handleLongPress(idx)}
                              className={`group relative aspect-square overflow-hidden rounded-sm border bg-paper-2 cursor-pointer ${
                                isSelected ? 'border-ink outline outline-2 -outline-offset-2 outline-ink' : 'border-line'
                              }`}
                            >
                              {visual ? (
                                <img
                                  src={getThumbUrl(item.path)}
                                  alt=""
                                  loading="lazy"
                                  decoding="async"
                                  draggable={false}
                                  className={`w-full h-full object-cover ${isSelected ? 'scale-[0.92]' : ''} transition-transform`}
                                />
                              ) : (
                                <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 p-2 bg-card">
                                  <FileGlyph name={item.name} className="w-8 h-8" />
                                  <span className="text-[0.7rem] font-semibold tracking-wide text-ink-2">
                                    {extLabel(item.name)}
                                  </span>
                                  <span className="w-full truncate text-center text-xs text-muted">{item.name}</span>
                                </div>
                              )}

                              {item.kind === 'video' && (
                                <span className="absolute bottom-1 right-1 inline-flex items-center gap-1 rounded-sm bg-ink/80 px-1.5 py-0.5 text-[0.65rem] font-medium text-paper">
                                  <Play className="w-2.5 h-2.5 fill-paper" />
                                  {!item.playable && <span>unduh</span>}
                                </span>
                              )}

                              {selectMode && (
                                <span className="absolute top-1.5 left-1.5">
                                  <SelectMark checked={isSelected} />
                                </span>
                              )}
                            </PressTarget>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="divide-y divide-line border-y border-line">
                        {items.map((item, idx) => {
                          const isSelected = selectedPaths.has(item.path);
                          const visual = isVisual(item.kind);
                          return (
                            <PressTarget
                              key={item.path}
                              label={item.name}
                              onTap={(e) => handleTap(idx, 'shiftKey' in e && e.shiftKey)}
                              onLongPress={() => handleLongPress(idx)}
                              className={`flex items-center gap-3 py-2 px-2 cursor-pointer ${
                                isSelected ? 'bg-paper-2' : 'hover:bg-card'
                              }`}
                            >
                              {selectMode && (
                                <span
                                  aria-hidden
                                  className={`w-5 h-5 shrink-0 rounded-sm border flex items-center justify-center ${
                                    isSelected ? 'bg-ink border-ink text-paper' : 'border-line-strong bg-card text-transparent'
                                  }`}
                                >
                                  <svg viewBox="0 0 12 12" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2">
                                    <path d="M2.5 6.2 5 8.6 9.5 3.6" />
                                  </svg>
                                </span>
                              )}

                              <span className="relative w-12 h-12 shrink-0 rounded-sm overflow-hidden bg-paper-2 border border-line flex items-center justify-center">
                                {visual ? (
                                  <img
                                    src={getThumbUrl(item.path)}
                                    alt=""
                                    loading="lazy"
                                    draggable={false}
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <FileGlyph name={item.name} className="w-6 h-6" />
                                )}
                              </span>

                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[0.95rem] font-medium text-ink">{item.name}</span>
                                <span className="block text-xs text-muted">
                                  {formatBytes(item.size)} · {formatDate(item.mtimeMs)}
                                </span>
                              </span>

                              {!selectMode && (
                                <a
                                  href={getFileUrl(item.path, true)}
                                  download={item.name}
                                  onClick={(e) => e.stopPropagation()}
                                  onPointerDown={(e) => e.stopPropagation()}
                                  className="p-2 rounded-sm text-ink-2 hover:text-ink hover:bg-paper-2 shrink-0"
                                  title="Unduh"
                                  aria-label={`Unduh ${item.name}`}
                                >
                                  <Download className="w-4 h-4" />
                                </a>
                              )}
                            </PressTarget>
                          );
                        })}
                      </div>
                    )}

                    {hasMore && (
                      <div ref={sentinelRef} className="pt-5 flex justify-center">
                        <button
                          type="button"
                          onClick={() => loadDirectory(page + 1, true)}
                          disabled={loadingMore}
                          className="inline-flex items-center gap-2 rounded-md border border-line-strong bg-card hover:bg-paper-2 px-4 py-2 text-sm font-medium text-ink"
                        >
                          {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          {loadingMore ? 'Memuat…' : 'Muat lebih banyak'}
                        </button>
                      </div>
                    )}
                  </section>
                )}
              </>
            )}
          </main>

          {selectMode && (
            <div className="fixed bottom-0 inset-x-0 z-40 border-t border-line-strong bg-card safe-bottom">
              <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3">
                {bulkConfirm ? (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm font-medium text-ink">
                      Pindahkan {selectedCount} file ke Sampah?
                      <span className="font-normal text-muted"> Bisa dipulihkan selama 30 hari.</span>
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setBulkConfirm(false)}
                        disabled={deletingBulk}
                        className="rounded-md border border-line-strong px-3.5 py-2 text-sm text-ink hover:bg-paper-2"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        onClick={handleBulkDelete}
                        disabled={deletingBulk}
                        className="inline-flex items-center gap-2 rounded-md bg-clay px-3.5 py-2 text-sm font-semibold text-paper disabled:opacity-60"
                      >
                        {deletingBulk && <Loader2 className="w-4 h-4 animate-spin" />}
                        {deletingBulk ? 'Memindahkan…' : 'Pindahkan'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm text-ink">
                      <span className="inline-block min-w-6 text-center rounded-sm bg-lamp px-1.5 font-semibold tabular-nums">
                        {selectedCount}
                      </span>{' '}
                      dipilih
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={selectedCount === 0}
                        onClick={() => triggerZipDownload(Array.from(selectedPaths))}
                        className="inline-flex items-center gap-1.5 rounded-md border border-line-strong px-3.5 py-2 text-sm font-medium text-ink hover:bg-paper-2 disabled:opacity-40"
                      >
                        <Download className="w-4 h-4" />
                        ZIP
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          disabled={selectedCount === 0}
                          onClick={() => setBulkConfirm(true)}
                          className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3.5 py-2 text-sm font-semibold text-paper disabled:opacity-40"
                        >
                          <Trash2 className="w-4 h-4" />
                          Hapus
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {lightboxIndex !== null && (
        <MediaLightbox
          items={items}
          index={lightboxIndex}
          userRole={user.role}
          onClose={() => setLightboxIndex(null)}
          onChangeIndex={setLightboxIndex}
          onDelete={handleDeleteSingle}
        />
      )}

      {uploadOpen && (
        <UploadModal
          username={user.username}
          currentPath={currentPath}
          storage={storage}
          onClose={() => setUploadOpen(false)}
          onUploaded={() => {
            refreshStorage();
            loadDirectory(1, false);
          }}
        />
      )}

      <Toast toast={toast} onDismiss={() => setToast(null)} raised={selectMode && screen === 'files'} />
    </div>
  );
}

export default App;
