export type UserRole = 'admin' | 'member';

export interface User {
  username: string;
  role: UserRole;
}

export interface FolderItem {
  name: string;
  path: string;
  mtimeMs?: number;
}

export type FileKind = 'image' | 'video' | 'document' | 'other';

export interface MediaItem {
  name: string;
  path: string;
  kind: FileKind;
  playable: boolean;
  mimeType: string;
  size: number;
  mtimeMs: number;
}

export interface Breadcrumb {
  name: string;
  path: string;
}

export interface BrowseResponse {
  path: string;
  breadcrumbs: Breadcrumb[];
  folders: FolderItem[];
  items: MediaItem[];
  totalFiles: number;
  page: number;
  limit: number;
  hasMore: boolean;
}

export interface StorageInfo {
  totalBytes: number;
  freeBytes: number;
  availableBytes: number;
  minFreeBytes: number;
  minFreeGb: number;
  maxUploadBytes: number;
  lowSpace: boolean;
  canAcceptUpload: boolean;
  ffmpegAvailable: boolean;
}

export interface UploadTarget {
  path: string;
  label: string;
  isDefault: boolean;
}

export type SortField = 'date' | 'name' | 'size';
export type SortOrder = 'asc' | 'desc';
export type MediaFilter = 'all' | 'image' | 'video' | 'document';
export type ViewMode = 'grid' | 'list';

export interface TrashItem {
  id: string;
  name: string;
  originalPath: string;
  kind: FileKind;
  size: number;
  mtimeMs: number;
  deletedAt: number;
  deletedBy: string | null;
  expiresAt: number;
  daysLeft: number;
}

export interface TrashListResponse {
  items: TrashItem[];
  totalBytes: number;
  retentionDays: number;
}

export interface DeleteResult {
  deleted: string[];
  trashed: { path: string; id: string }[];
  failed: { path: string; error: string }[];
  retentionDays: number;
}
