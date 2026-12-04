import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Folder,
  Upload,
  LogOut,
  Grid2x2,
  List,
  Search,
  CheckSquare,
  Square,
  Download,
  Trash2,
  HardDrive,
  Play,
  Home,
  ChevronRight,
  Image as ImageIcon,
  Film,
  Loader2,
  RefreshCw,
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
  triggerZipDownload,
} from './api';
import { formatBytes, formatDate } from './utils/format';
import { LoginView } from './components/LoginView';
import { MediaLightbox } from './components/MediaLightbox';
import { UploadModal } from './components/UploadModal';

type SortOption = 'date-desc' | 'date-asc' | 'name-asc' | 'size-desc';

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

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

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
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState(false);
  const [deletingBulk, setDeletingBulk] = useState(false);

  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);

  const sentinelRef = useRef<HTMLDivElement>(null);

  // Check initial session
  useEffect(() => {
    getMe()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setAuthChecked(true));
  }, []);

  // Debounce search input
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

  // Reload directory when path, filter, sort, query, or user changes
  useEffect(() => {
    if (!user) return;
    setSelectedPaths(new Set());
    setBulkDeleteConfirm(false);
    loadDirectory(1, false);
  }, [user, loadDirectory]);

  // Lazy load more when scrolling near bottom
  useEffect(() => {
    if (!hasMore || loading || loadingMore) return;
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
  }, [hasMore, loading, loadingMore, page, loadDirectory]);

  function openFolder(folderPath: string) {
    setSelectMode(false);
    setSelectedPaths(new Set());
    setLightboxIndex(null);
    setCurrentPath(folderPath);
  }

  function toggleSelectPath(relPath: string) {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(relPath)) next.delete(relPath);
      else next.add(relPath);
      return next;
    });
  }

  async function handleLogout() {
    await logout().catch(() => {});
    setUser(null);
    setCurrentPath('');
    setItems([]);
    setFolders([]);
  }

  async function handleDeleteSingle(item: MediaItem) {
    await deleteMediaFiles([item.path]);
    setItems((prev) => prev.filter((it) => it.path !== item.path));
    setTotalFiles((c) => Math.max(0, c - 1));
    setLightboxIndex((idx) => {
      if (idx === null) return null;
      const nextLen = items.length - 1;
      if (nextLen <= 0) return null;
      return Math.min(idx, nextLen - 1);
    });
    refreshStorage();
  }

  async function handleBulkDelete() {
    const paths = Array.from(selectedPaths);
    if (paths.length === 0) return;
    setDeletingBulk(true);
    try {
      await deleteMediaFiles(paths);
      const removed = new Set(paths);
      setItems((prev) => prev.filter((it) => !removed.has(it.path)));
      setTotalFiles((c) => Math.max(0, c - paths.length));
      setSelectedPaths(new Set());
      setSelectMode(false);
      setBulkDeleteConfirm(false);
      refreshStorage();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus file');
    } finally {
      setDeletingBulk(false);
    }
  }

  if (!authChecked) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-slate-950 text-slate-300">
        <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
      </div>
    );
  }

  if (!user) {
    return <LoginView onSuccess={(u) => setUser(u)} />;
  }

  const selectedCount = selectedPaths.size;

  return (
    <div className="min-h-dvh flex flex-col bg-slate-950 text-slate-100">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md safe-top">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => openFolder('')}
            className="flex items-center gap-2 text-left min-w-0 cursor-pointer"
          >
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0 text-amber-400">
              <ImageIcon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-semibold text-white truncate">
                Family Media
              </h1>
              <p className="text-[10px] text-slate-400 hidden sm:block">
                {user.username} · <span className="uppercase">{user.role}</span>
              </p>
            </div>
          </button>

          <div className="flex items-center gap-2">
            {/* Storage indicator */}
            {storage && (
              <div
                title={`Tersedia ${formatBytes(storage.availableBytes)} dari ${formatBytes(
                  storage.totalBytes
                )} (batas minimum upload: ${storage.minFreeGb} GB)`}
                className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                  storage.lowSpace
                    ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                    : 'border-slate-700 bg-slate-900 text-slate-300'
                }`}
              >
                <HardDrive className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                <span>Free {formatBytes(storage.availableBytes)}</span>
              </div>
            )}

            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 active:bg-amber-600 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Upload</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              title={`Keluar (${user.username})`}
              className="p-2 rounded-xl border border-slate-800 bg-slate-900 hover:bg-slate-800 text-slate-300 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Toolbar & Breadcrumbs */}
      <div className="border-b border-slate-800/60 bg-slate-900/40">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2.5 space-y-2.5">
          {/* Breadcrumbs */}
          <div className="flex items-center justify-between gap-2">
            <nav className="flex items-center gap-1 overflow-x-auto text-xs sm:text-sm py-0.5">
              <button
                type="button"
                onClick={() => openFolder('')}
                className={`flex items-center gap-1 rounded-lg px-2 py-1 shrink-0 cursor-pointer ${
                  currentPath === ''
                    ? 'bg-slate-800 text-amber-300 font-medium'
                    : 'text-slate-300 hover:bg-slate-800/70'
                }`}
              >
                <Home className="w-3.5 h-3.5" />
                <span>Media</span>
              </button>
              {breadcrumbs.map((bc, i) => (
                <div key={bc.path} className="flex items-center gap-1 shrink-0">
                  <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
                  <button
                    type="button"
                    onClick={() => openFolder(bc.path)}
                    className={`rounded-lg px-2 py-1 cursor-pointer ${
                      i === breadcrumbs.length - 1
                        ? 'bg-slate-800 text-amber-300 font-medium'
                        : 'text-slate-300 hover:bg-slate-800/70'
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
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 shrink-0 cursor-pointer"
              title="Muat ulang"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {/* Filter, Search, Sort, View & Select */}
          {currentPath !== '' && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-xl bg-slate-900 border border-slate-800 p-1">
                {(
                  [
                    { id: 'all', label: 'Semua' },
                    { id: 'image', label: 'Foto' },
                    { id: 'video', label: 'Video' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      filter === tab.id
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial justify-end">
                <div className="relative flex-1 sm:w-44 sm:flex-initial">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Cari nama..."
                    className="w-full rounded-xl border border-slate-800 bg-slate-900 pl-8 pr-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                  />
                </div>

                <select
                  value={sortOption}
                  onChange={(e) => setSortOption(e.target.value as SortOption)}
                  className="rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 focus:border-amber-500 focus:outline-none"
                >
                  <option value="date-desc">Terbaru</option>
                  <option value="date-asc">Terlama</option>
                  <option value="name-asc">Nama A-Z</option>
                  <option value="size-desc">Ukuran</option>
                </select>

                <div className="flex items-center rounded-xl border border-slate-800 bg-slate-900 p-0.5">
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    className={`p-1.5 rounded-lg cursor-pointer ${
                      viewMode === 'grid' ? 'bg-slate-800 text-amber-400' : 'text-slate-400'
                    }`}
                    title="Tampilan Grid"
                  >
                    <Grid2x2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    className={`p-1.5 rounded-lg cursor-pointer ${
                      viewMode === 'list' ? 'bg-slate-800 text-amber-400' : 'text-slate-400'
                    }`}
                    title="Tampilan List"
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                </div>

                {items.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectMode((s) => !s);
                      setSelectedPaths(new Set());
                      setBulkDeleteConfirm(false);
                    }}
                    className={`rounded-xl border px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                      selectMode
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                        : 'border-slate-800 bg-slate-900 text-slate-300 hover:text-white'
                    }`}
                  >
                    {selectMode ? 'Batal Pilih' : 'Pilih'}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 pb-24 space-y-5">
        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
            {error}
          </div>
        )}

        {(loading || !hasLoadedDir) && items.length === 0 && folders.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-400">
            <Loader2 className="w-7 h-7 animate-spin text-amber-400" />
            <span className="text-xs">Memuat media...</span>
          </div>
        ) : (
          <>
            {/* Folders */}
            {folders.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Folder ({folders.length})
                </h2>
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2.5">
                  {folders.map((folder) => (
                    <button
                      key={folder.path}
                      type="button"
                      onClick={() => openFolder(folder.path)}
                      className="flex items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-900/70 hover:bg-slate-800/80 hover:border-slate-700 p-3 text-left transition-colors cursor-pointer"
                    >
                      <Folder className="w-5 h-5 text-amber-400 shrink-0" />
                      <span className="truncate text-sm font-medium text-slate-100">
                        {folder.name}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Empty State */}
            {!loading && hasLoadedDir && folders.length === 0 && items.length === 0 && (
              <div className="py-16 text-center space-y-2">
                <ImageIcon className="w-10 h-10 text-slate-700 mx-auto" />
                <p className="text-sm text-slate-400">
                  {currentPath === ''
                    ? 'Belum ada folder media yang tersedia di ALLOWED_DIRS.'
                    : 'Tidak ada foto atau video di folder ini.'}
                </p>
              </div>
            )}

            {/* Media Items */}
            {items.length > 0 && (
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Media ({items.length} dari {totalFiles})
                  </h2>
                  {selectMode && (
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedCount === items.length) {
                          setSelectedPaths(new Set());
                        } else {
                          setSelectedPaths(new Set(items.map((it) => it.path)));
                        }
                      }}
                      className="text-xs text-amber-400 hover:text-amber-300 cursor-pointer"
                    >
                      {selectedCount === items.length ? 'Batalkan Semua' : 'Pilih Semua yang Tampil'}
                    </button>
                  )}
                </div>

                {viewMode === 'grid' ? (
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-1.5 sm:gap-2.5">
                    {items.map((item, idx) => {
                      const isSelected = selectedPaths.has(item.path);
                      return (
                        <div
                          key={item.path}
                          onClick={() => {
                            if (selectMode) toggleSelectPath(item.path);
                            else setLightboxIndex(idx);
                          }}
                          className={`group relative aspect-square rounded-xl overflow-hidden bg-slate-900 border cursor-pointer ${
                            isSelected
                              ? 'border-amber-400 ring-2 ring-amber-400/50'
                              : 'border-slate-800/80 hover:border-slate-700'
                          }`}
                        >
                          <img
                            src={getThumbUrl(item.path)}
                            alt={item.name}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                          />

                          {item.kind === 'video' && (
                            <div className="absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-xs">
                              <Play className="w-3 h-3 fill-white" />
                              {!item.playable && <span>EXT</span>}
                            </div>
                          )}

                          {selectMode && (
                            <div className="absolute top-1.5 left-1.5 rounded-md bg-black/60 p-0.5 text-amber-400">
                              {isSelected ? (
                                <CheckSquare className="w-4 h-4" />
                              ) : (
                                <Square className="w-4 h-4 text-slate-300" />
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800/70 rounded-2xl border border-slate-800 bg-slate-900/50 overflow-hidden">
                    {items.map((item, idx) => {
                      const isSelected = selectedPaths.has(item.path);
                      return (
                        <div
                          key={item.path}
                          onClick={() => {
                            if (selectMode) toggleSelectPath(item.path);
                            else setLightboxIndex(idx);
                          }}
                          className={`flex items-center gap-3 p-2.5 sm:p-3 hover:bg-slate-800/60 cursor-pointer ${
                            isSelected ? 'bg-amber-500/10' : ''
                          }`}
                        >
                          {selectMode && (
                            <div className="text-amber-400 shrink-0">
                              {isSelected ? (
                                <CheckSquare className="w-4 h-4" />
                              ) : (
                                <Square className="w-4 h-4 text-slate-500" />
                              )}
                            </div>
                          )}

                          <div className="relative w-12 h-12 rounded-lg overflow-hidden bg-slate-950 shrink-0 border border-slate-800">
                            <img
                              src={getThumbUrl(item.path)}
                              alt={item.name}
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              {item.kind === 'video' ? (
                                <Film className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              ) : (
                                <ImageIcon className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                              )}
                              <p className="truncate text-sm font-medium text-slate-100">
                                {item.name}
                              </p>
                            </div>
                            <p className="text-xs text-slate-400 mt-0.5">
                              {formatBytes(item.size)} · {formatDate(item.mtimeMs)}
                            </p>
                          </div>

                          {!selectMode && (
                            <a
                              href={getFileUrl(item.path, true)}
                              download={item.name}
                              onClick={(e) => e.stopPropagation()}
                              className="p-2 rounded-lg text-slate-400 hover:text-amber-400 hover:bg-slate-800 shrink-0"
                              title="Download"
                            >
                              <Download className="w-4 h-4" />
                            </a>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Pagination sentinel + manual Load More */}
                {hasMore && (
                  <div ref={sentinelRef} className="pt-4 flex justify-center">
                    <button
                      type="button"
                      onClick={() => loadDirectory(page + 1, true)}
                      disabled={loadingMore}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200 cursor-pointer"
                    >
                      {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      {loadingMore ? 'Memuat...' : 'Muat lebih banyak'}
                    </button>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </main>

      {/* Multi-select floating action bar */}
      {selectMode && selectedCount > 0 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1.5rem)] max-w-md rounded-2xl border border-slate-700 bg-slate-900/95 px-4 py-3 shadow-2xl backdrop-blur-md safe-bottom">
          {bulkDeleteConfirm ? (
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-rose-200 font-medium">
                Hapus {selectedCount} file permanen?
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBulkDeleteConfirm(false)}
                  disabled={deletingBulk}
                  className="rounded-lg bg-slate-800 px-3 py-1.5 text-slate-200 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleBulkDelete}
                  disabled={deletingBulk}
                  className="rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white cursor-pointer"
                >
                  {deletingBulk ? 'Menghapus...' : 'Ya, Hapus'}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-slate-200">
                {selectedCount} file dipilih
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => triggerZipDownload(Array.from(selectedPaths))}
                  className="flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 px-3 py-1.5 text-xs font-semibold text-slate-950 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download ZIP
                </button>
                {user.role === 'admin' && (
                  <button
                    type="button"
                    onClick={() => setBulkDeleteConfirm(true)}
                    className="flex items-center gap-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 px-3 py-1.5 text-xs font-semibold text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Hapus
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Lightbox */}
      {lightboxIndex !== null && items[lightboxIndex] && (
        <MediaLightbox
          items={items}
          index={lightboxIndex}
          userRole={user.role}
          onClose={() => setLightboxIndex(null)}
          onChangeIndex={(nextIdx) => setLightboxIndex(nextIdx)}
          onDelete={handleDeleteSingle}
        />
      )}

      {/* Upload Modal */}
      {uploadOpen && (
        <UploadModal
          username={user.username}
          currentPath={currentPath}
          storage={storage}
          onClose={() => setUploadOpen(false)}
          onUploaded={() => {
            loadDirectory(1, false);
            refreshStorage();
          }}
        />
      )}
    </div>
  );
}

export default App;
