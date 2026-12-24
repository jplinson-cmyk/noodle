import { z } from 'zod'

/** What the server gave for a file that was sent to /api/upload. In a form: uploads: uploads(5). */
export const upload = z.string().max(4000)
export const uploads = (most: number) => z.array(upload).max(most, `Choose at most ${most} ${most === 1 ? 'file' : 'files'}.`)

export const pictures = ['jpg', 'jpeg', 'png', 'gif', 'webp']
export const media = ['mp3', 'm4a', 'wav', 'ogg', 'mp4', 'webm', 'mov']
export const documents = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'md', 'csv']
/** Every kind of file that people can upload, by its ending. */
export const allowed = [...documents, ...pictures, ...media, 'zip']

export type FileKind = 'image' | 'pdf' | 'audio' | 'video' | 'other'

/** What a browser can do with it: show an image or pdf, play audio or video, or only save it. */
export function kindOf(mime: string): FileKind {
  if (['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(mime)) return 'image'
  if (mime === 'application/pdf') return 'pdf'
  if (mime.startsWith('audio/') || mime === 'application/ogg') return 'audio'
  if (mime.startsWith('video/') || mime === 'application/mp4') return 'video'
  return 'other'
}

/** 'docx' of 'Essay.DOCX', or ''. */
export const endingOf = (name: string): string => /[^.]\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''

export const typeLabel = (name: string): string => endingOf(name).toUpperCase()

/** The name of an icon for lists of files. */
export function iconOf({ name, mime }: { name: string; mime: string }) {
  const kind = kindOf(mime)
  const ending = endingOf(name)
  if (kind === 'image') return 'photo'
  if (kind === 'audio') return 'musical-note'
  if (kind === 'video') return 'film'
  if (ending === 'zip') return 'archive-box'
  if (['xls', 'xlsx', 'ods', 'csv'].includes(ending)) return 'table-cells'
  if (['ppt', 'pptx', 'odp'].includes(ending)) return 'presentation-chart-bar'
  return 'document-text'
}

export function sizeLabel(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${Math.round((bytes / 1024 ** 3) * 10) / 10} GB`
  if (bytes >= 1024 ** 2) return `${Math.round((bytes / 1024 ** 2) * 10) / 10} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}
