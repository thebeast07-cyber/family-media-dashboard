import type { FileKind } from '../types';

export type DocCategory = 'pdf' | 'word' | 'sheet' | 'slides' | 'text' | 'archive' | 'other';

export function getExt(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 && i < name.length - 1 ? name.slice(i + 1).toLowerCase() : '';
}

export function docCategory(name: string): DocCategory {
  switch (getExt(name)) {
    case 'pdf':
      return 'pdf';
    case 'doc':
    case 'docx':
    case 'odt':
    case 'rtf':
      return 'word';
    case 'xls':
    case 'xlsx':
    case 'ods':
    case 'csv':
      return 'sheet';
    case 'ppt':
    case 'pptx':
    case 'odp':
      return 'slides';
    case 'txt':
    case 'md':
    case 'json':
      return 'text';
    case 'zip':
    case 'rar':
    case '7z':
      return 'archive';
    default:
      return 'other';
  }
}

/** Tailwind text color class (from the theme) for an extension label. */
export const CATEGORY_COLOR: Record<DocCategory, string> = {
  pdf: 'text-clay',
  word: 'text-denim',
  sheet: 'text-moss',
  slides: 'text-lamp-deep',
  text: 'text-ink-2',
  archive: 'text-ink-2',
  other: 'text-muted',
};

/** Browsers can show these inline in a new tab. Everything else is downloaded. */
export function canPreviewInTab(name: string): boolean {
  return ['pdf', 'txt', 'md', 'csv', 'json'].includes(getExt(name));
}

export function extLabel(name: string): string {
  const ext = getExt(name);
  return (ext || 'file').slice(0, 4).toUpperCase();
}

export function isVisual(kind: FileKind): boolean {
  return kind === 'image' || kind === 'video';
}
