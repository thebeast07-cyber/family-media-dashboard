import type {
  BrowseResponse,
  DeleteResult,
  MediaFilter,
  SortField,
  SortOrder,
  StorageInfo,
  TrashListResponse,
  UploadTarget,
  User,
} from './types';

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });

  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore non-json error
    }
    throw new ApiError(msg, res.status);
  }

  return res.json() as Promise<T>;
}

export async function login(username: string, password: string): Promise<{ user: User }> {
  return requestJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

export async function logout(): Promise<void> {
  await requestJson('/api/auth/logout', { method: 'POST' });
}

export async function getMe(): Promise<{ user: User }> {
  return requestJson('/api/auth/me');
}

export async function getStorage(): Promise<StorageInfo> {
  return requestJson('/api/storage');
}

export async function browseMedia(params: {
  path: string;
  page?: number;
  limit?: number;
  sort?: SortField;
  order?: SortOrder;
  type?: MediaFilter;
  q?: string;
}): Promise<BrowseResponse> {
  const sp = new URLSearchParams();
  sp.set('path', params.path);
  if (params.page) sp.set('page', String(params.page));
  if (params.limit) sp.set('limit', String(params.limit));
  if (params.sort) sp.set('sort', params.sort);
  if (params.order) sp.set('order', params.order);
  if (params.type) sp.set('type', params.type);
  if (params.q) sp.set('q', params.q);
  return requestJson(`/api/browse?${sp.toString()}`);
}

export async function getUploadTargets(): Promise<{
  defaultTarget: string;
  targets: UploadTarget[];
}> {
  return requestJson('/api/upload-targets');
}

/** Moves files to the trash (admin only). Reports per-file results. */
export async function deleteMediaFiles(paths: string[]): Promise<DeleteResult> {
  return requestJson('/api/file', {
    method: 'DELETE',
    body: JSON.stringify({ paths }),
  });
}

export async function getTrash(): Promise<TrashListResponse> {
  return requestJson('/api/trash');
}

export async function restoreTrash(
  ids: string[]
): Promise<{ restored: { id: string; path: string }[]; failed: { id: string; error: string }[] }> {
  return requestJson('/api/trash/restore', { method: 'POST', body: JSON.stringify({ ids }) });
}

export async function purgeTrash(
  ids: string[]
): Promise<{ purged: string[]; failed: { id: string; error: string }[] }> {
  return requestJson('/api/trash/purge', { method: 'POST', body: JSON.stringify({ ids }) });
}

export async function emptyTrash(): Promise<{ purged: number }> {
  return requestJson('/api/trash/empty', { method: 'POST', body: JSON.stringify({}) });
}

export function getTrashThumbUrl(id: string): string {
  return `/api/trash/thumb?id=${encodeURIComponent(id)}`;
}

export function triggerZipDownload(paths: string[]): void {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = '/api/download-zip';
  form.style.display = 'none';

  const input = document.createElement('input');
  input.type = 'hidden';
  input.name = 'payload';
  input.value = JSON.stringify({ paths });

  form.appendChild(input);
  document.body.appendChild(form);
  form.submit();
  setTimeout(() => form.remove(), 1000);
}

export function getThumbUrl(relPath: string): string {
  return `/api/thumb?path=${encodeURIComponent(relPath)}`;
}

export function getFileUrl(relPath: string, download = false): string {
  const base = `/api/file?path=${encodeURIComponent(relPath)}`;
  return download ? `${base}&download=1` : base;
}

export interface UploadHandle {
  promise: Promise<{ name: string; path: string; size: number }>;
  abort: () => void;
}

export function uploadSingleFile(
  file: File,
  targetDir: string,
  onProgress: (loaded: number, total: number) => void
): UploadHandle {
  const xhr = new XMLHttpRequest();

  const promise = new Promise<{ name: string; path: string; size: number }>((resolve, reject) => {
    const url = `/api/upload?targetDir=${encodeURIComponent(targetDir)}`;
    xhr.open('POST', url, true);
    xhr.withCredentials = true;

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        onProgress(ev.loaded, ev.total);
      } else {
        onProgress(ev.loaded, file.size);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText);
          if (data.uploaded && data.uploaded.length > 0) {
            resolve(data.uploaded[0]);
            return;
          }
          reject(new Error(data.error || 'Upload gagal'));
        } catch {
          reject(new Error('Respons server tidak valid'));
        }
      } else {
        try {
          const data = JSON.parse(xhr.responseText);
          reject(new Error(data.error || `Gagal (${xhr.status})`));
        } catch {
          reject(new Error(`Gagal (${xhr.status})`));
        }
      }
    };

    xhr.onerror = () => reject(new Error('Koneksi terputus saat mengunggah'));
    xhr.onabort = () => reject(new Error('Dibatalkan'));

    const formData = new FormData();
    formData.append('file', file, file.name);
    xhr.send(formData);
  });

  return {
    promise,
    abort: () => xhr.abort(),
  };
}
