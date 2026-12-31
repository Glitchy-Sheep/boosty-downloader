import type { MediaItem } from '@/library/model/api.gen'

type FileType = MediaItem['file_type']
type ExecutionLabel = 'Program' | 'Script'
type FileExecution = { label: ExecutionLabel; hint: string }
type FilePresentation = {
  label: string
  noun: string
  execution?: FileExecution
}
type FileNameParts = { stem: string; suffix: string }

const FILE_PRESENTATION: Record<FileType, FilePresentation> = {
  pdf: { label: 'PDF', noun: 'document' },
  document: { label: 'Document', noun: 'document' },
  book: { label: 'Book', noun: 'book' },
  slides: { label: 'Presentation', noun: 'presentation' },
  sheet: { label: 'Spreadsheet', noun: 'spreadsheet' },
  image: { label: 'Image', noun: 'image' },
  audio: { label: 'Audio', noun: 'audio' },
  video: { label: 'Video', noun: 'video' },
  archive: { label: 'Archive', noun: 'archive' },
  model: { label: '3D model', noun: '3D model' },
  code: { label: 'Code', noun: 'file' },
  font: { label: 'Font', noun: 'font' },
  program: {
    label: 'Program',
    noun: 'program',
    execution: { label: 'Program', hint: 'The program starts' },
  },
  script: {
    label: 'Script',
    noun: 'script',
    execution: { label: 'Script', hint: 'The script may run' },
  },
  other: { label: 'File', noun: 'file' },
}

const DIRECTION_CONTROLS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
const LINE_AND_CONTROL_CHARACTERS = /[\p{Cc}\u2028\u2029]/gu
const MAX_VISIBLE_SUFFIX_LENGTH = 24

/** Use the stored basename without decoding or changing the filesystem path. */
export function fileNameOnDisk(item: Pick<MediaItem, 'path'>): string {
  return item.path.slice(item.path.lastIndexOf('/') + 1)
}

/** Preserve spaces while preventing controls from reordering or breaking the name. */
export function displayFileName(name: string): string {
  return name.replace(DIRECTION_CONTROLS, '').replace(LINE_AND_CONTROL_CHARACTERS, '\ufffd')
}

export function fileNameParts(name: string): FileNameParts {
  const displayName = displayFileName(name)
  // Windows ignores trailing dots and spaces when deciding the file's suffix.
  const suffixStart = displayName.replace(/[ .]+$/, '').lastIndexOf('.')
  const suffix = suffixStart > 0 ? displayName.slice(suffixStart) : ''
  if (!suffix || suffix.length > MAX_VISIBLE_SUFFIX_LENGTH || suffix.trimEnd().includes(' ')) {
    return { stem: displayName, suffix: '' }
  }
  return { stem: displayName.slice(0, suffixStart), suffix }
}

export function fileTypeLabel(type: FileType): string {
  return FILE_PRESENTATION[type].label
}

export function fileExecutionLabel(type: FileType): ExecutionLabel | null {
  return FILE_PRESENTATION[type].execution?.label ?? null
}

export function fileExecutionHint(type: FileType): string | null {
  return FILE_PRESENTATION[type].execution?.hint ?? null
}

function fileExtension(name: string): string {
  return fileNameParts(name)
    .suffix.replace(/[ .]+$/, '')
    .slice(1)
    .toUpperCase()
}

/** Never shorten an extension to a different file format. */
export function fileBadge(name: string, type: FileType): string {
  if (type === 'other') return 'FILE'
  const extension = fileExtension(name)
  if (/^[A-Z0-9]{1,4}$/.test(extension)) return extension
  if (type === 'program') return 'APP'
  if (type === 'script') return 'SH'
  return 'FILE'
}

/** Name the kind like a file manager, for example "ZIP archive" or "EXE program". */
export function fileKind(name: string, type: FileType): string {
  const suffix = fileExtension(name)
  const { noun } = FILE_PRESENTATION[type]
  return suffix ? `${suffix} ${noun}` : noun.charAt(0).toUpperCase() + noun.slice(1)
}
