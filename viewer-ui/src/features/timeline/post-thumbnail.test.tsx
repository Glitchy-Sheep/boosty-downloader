import { fireEvent, render } from '@testing-library/react'
import { expect, test } from 'vitest'

import { PostThumbnail } from '@/features/timeline/post-thumbnail'
import type { MediaCounts } from '@/library/model/api.gen'
import { savedRow } from '@/test/post-fixtures'

type ThumbnailCase = { name: string; counts: MediaCounts; icon: string; color: string }
const cases: ThumbnailCase[] = [
  {
    name: 'video',
    counts: { videos: 1, audio: 0, images: 0, files: 0 },
    icon: 'lucide-film',
    color: 'var(--video)',
  },
  {
    name: 'audio',
    counts: { videos: 0, audio: 1, images: 0, files: 0 },
    icon: 'lucide-audio-lines',
    color: 'var(--audio)',
  },
  {
    name: 'photo',
    counts: { videos: 0, audio: 0, images: 1, files: 0 },
    icon: 'lucide-image',
    color: 'var(--photo)',
  },
  {
    name: 'attachment',
    counts: { videos: 0, audio: 0, images: 0, files: 1 },
    icon: 'lucide-paperclip',
    color: 'var(--files)',
  },
  {
    name: 'text',
    counts: { videos: 0, audio: 0, images: 0, files: 0 },
    icon: 'lucide-file-text',
    color: 'var(--primary)',
  },
]

test.each(cases)(
  'an unavailable $name thumbnail shows a lock when restricted and a tinted fallback otherwise',
  ({ counts, icon, color }) => {
    const { container, rerender } = render(
      <PostThumbnail author="studio" post={{ ...savedRow, counts, access: 'locked' }} />,
    )
    const image = container.querySelector('img')!
    fireEvent.error(image)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector(`.${icon}`)).toBeNull()
    expect(container.querySelector('.lucide-lock')).toBeInTheDocument()
    rerender(
      <PostThumbnail
        author="another !#"
        post={{ ...savedRow, counts, access: 'open', cover_path: 'cover.jpg' }}
      />,
    )
    expect(container.querySelector('img')).toHaveAttribute(
      'src',
      `/thumbs/another%20%21%23/${savedRow.id}`,
    )
    expect(container.querySelector('.lucide-lock')).toBeNull()
    fireEvent.error(container.querySelector('img')!)
    const fallback = container.querySelector(`.${icon}`)
    expect(fallback).toBeVisible()
    expect(fallback?.parentElement?.style.color).toBe(color)
    expect(fallback?.parentElement?.style.backgroundColor).toContain('color-mix')
  },
)

test.each(cases)(
  'an open $name post without an indexed cover only requests possible artwork',
  ({ name, counts, icon }) => {
    const { container } = render(
      <PostThumbnail author="studio" post={{ ...savedRow, counts, cover_path: null }} />,
    )
    expect(container.querySelectorAll('img')).toHaveLength(
      ['photo', 'video'].includes(name) ? 1 : 0,
    )
    expect(container.querySelector(`.${icon}`)).toBeVisible()
  },
)
