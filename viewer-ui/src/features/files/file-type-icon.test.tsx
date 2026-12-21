import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'

import { FileTypeIcon } from '@/features/files/file-type-icon'
import type { MediaItem } from '@/library/model/api.gen'

type IconCase = [MediaItem['file_type'], string, string, string, string]

const iconCases: IconCase[] = [
  ['pdf', 'PDF', '#ff706e', 'page.pdf', 'PDF'],
  ['document', 'Document', '#68aaff', 'lyrics.DocX', 'DOCX'],
  ['book', 'Book', '#5adcbc', 'book.epub', 'EPUB'],
  ['slides', 'Presentation', '#ff9952', 'slides.odp', 'ODP'],
  ['sheet', 'Spreadsheet', '#53d792', 'sheet.csv', 'CSV'],
  ['image', 'Image', '#ba94ff', 'image.jpg', 'JPG'],
  ['audio', 'Audio', '#52d5f6', 'mix.m4a', 'M4A'],
  ['video', 'Video', '#fc79ad', 'clip.mp4', 'MP4'],
  ['archive', 'Archive', '#ffd168', 'bundle.zip', 'ZIP'],
  ['model', '3D model', '#92d867', 'part.stl', 'STL'],
  ['code', 'Code', '#ffbc62', 'code.json', 'JSON'],
  ['font', 'Font', '#cfabff', 'font.ttf', 'TTF'],
  ['program', 'Program', '#84b0ff', 'launcher.desktop', 'APP'],
  ['script', 'Script', '#63e6be', 'run.command', 'SH'],
  ['other', 'File', '#a8b5c9', 'README', 'FILE'],
]

test.each(iconCases)(
  'renders the accessible %s icon with its own color and extension',
  (type, label, tone, name, badge) => {
    render(<FileTypeIcon type={type} name={name} />)
    const icon = screen.getByRole('img', { name: label })
    expect(icon).toHaveAttribute('fill', tone)
    expect(icon).toHaveAttribute('viewBox', '0 0 36 36')
    expect(icon).toHaveAttribute('data-page-generated', 'true')
    expect(icon.querySelector('path')).toHaveAttribute('d', expect.stringMatching(/^M/))
    expect(icon.querySelector('rect')).toHaveAttribute('width', badge.length === 4 ? '34' : '29')
    expect(icon.querySelector('text')).toHaveAttribute('aria-hidden', 'true')
    expect(icon).toHaveTextContent(badge)
  },
)

test('accepts layout classes without dropping its type color', () => {
  render(<FileTypeIcon type="pdf" name="page.pdf" className="size-12 rounded-xl" />)
  const icon = screen.getByRole('img', { name: 'PDF' })
  expect(icon).toHaveTextContent('PDF')
  expect(icon).toHaveClass('size-12', 'rounded-xl')
  expect(icon).toHaveAttribute('fill', '#ff706e')
})
