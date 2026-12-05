import { Archive, File, FileSpreadsheet, FileText, Presentation } from 'lucide-react';
import { CATEGORY_COLOR, docCategory } from '../utils/fileType';

interface FileGlyphProps {
  name: string;
  className?: string;
}

export function FileGlyph({ name, className = 'w-5 h-5' }: FileGlyphProps) {
  const cat = docCategory(name);
  const color = CATEGORY_COLOR[cat];
  const cls = `${className} ${color} shrink-0`;
  switch (cat) {
    case 'sheet':
      return <FileSpreadsheet className={cls} strokeWidth={1.5} />;
    case 'slides':
      return <Presentation className={cls} strokeWidth={1.5} />;
    case 'archive':
      return <Archive className={cls} strokeWidth={1.5} />;
    case 'pdf':
    case 'word':
    case 'text':
      return <FileText className={cls} strokeWidth={1.5} />;
    default:
      return <File className={cls} strokeWidth={1.5} />;
  }
}
