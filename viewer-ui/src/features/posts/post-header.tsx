import { ArrowUpRight, CalendarDays, FolderOpen, Lock } from 'lucide-react'

import { FileActionButton, usePostFolderAction } from '@/features/files'
import { tagText } from '@/features/filters'
import { SeenButton } from '@/features/posts/seen-button'
import { isPostUnread } from '@/library/marks/post-marks'
import type { PostDetail } from '@/library/model/api.gen'
import { formatDate } from '@/library/model/dates'
import { displayedPostTitle, safeHttpUrl } from '@/library/model/post-presentation'
import { choices } from '@/library/model/url-search'
import { FavoriteButton } from '@/library/ui/favorite-button'
import { UpdatedBadge } from '@/library/ui/updated-badge'

type PostHeaderProps = {
  author: string
  post: PostDetail
  selectedTag?: string | string[] | undefined
  favoritePending: boolean
  favoriteError: string | null
  onFavorite: () => void
  seenPending: boolean
  seenError: string | null
  onSeen: () => void
  onTag: (tag: string) => void
}

export function PostHeader({
  author,
  post,
  selectedTag,
  favoritePending,
  favoriteError,
  onFavorite,
  seenPending,
  seenError,
  onSeen,
  onTag,
}: PostHeaderProps) {
  const boostyUrl = safeHttpUrl(post.boosty_url)
  const folder = usePostFolderAction(author, post)
  const errors = [...new Set([favoriteError, seenError].filter((error) => error !== null))]

  return (
    <header className="flex flex-col gap-2.5 @2xl/main:gap-4">
      <h1 className="text-[23px] leading-[1.22] font-semibold tracking-[-0.015em] wrap-anywhere text-balance @2xl/main:text-[28px] @2xl/main:leading-[1.2] @2xl/main:font-[650] @2xl/main:tracking-tight">
        {displayedPostTitle(post.title)}
      </h1>
      {post.updated && <UpdatedBadge className="self-start" />}
      <div className="contents text-[13px] text-muted-foreground @2xl/main:flex @2xl/main:flex-wrap @2xl/main:items-center @2xl/main:gap-2 @2xl/main:text-xs">
        <div className="order-first flex min-h-6 items-center gap-2 @2xl/main:contents">
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays aria-hidden="true" className="size-3.5" />
            <time dateTime={post.created_at}>{formatDate(post.created_at)}</time>
          </span>
          {boostyUrl && (
            <a
              href={boostyUrl}
              target="_blank"
              rel="noreferrer"
              className="-my-2.5 ml-auto inline-flex min-h-11 items-center gap-0.5 rounded-sm font-medium text-primary outline-none transition-colors hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50 @2xl/main:order-1 @2xl/main:my-0 @2xl/main:ml-0 @2xl/main:min-h-7 @2xl/main:text-muted-foreground"
            >
              Boosty <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </a>
          )}
          {folder && (
            <div className="-my-1 shrink-0 @2xl/main:order-2 @2xl/main:my-0 @2xl/main:ml-auto">
              <FileActionButton key={post.id} action={folder} icon={FolderOpen} />
            </div>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap gap-1.5 empty:hidden @2xl/main:gap-[5px]">
          {[...new Set(post.tags)].filter(Boolean).map((tag) => (
            <button
              key={tag}
              type="button"
              aria-pressed={choices(selectedTag).includes(tag)}
              onClick={() => onTag(tag)}
              className="min-h-6 max-w-full rounded-md bg-secondary px-2 py-0.5 text-[12px] wrap-anywhere outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-primary-soft aria-pressed:text-primary @2xl/main:min-h-[21px] @2xl/main:rounded-sm @2xl/main:px-1.5 @2xl/main:py-0"
            >
              {tagText(tag)}
            </button>
          ))}
        </div>
        <div
          className={`mt-1.5 grid auto-cols-fr grid-flow-col items-center gap-2.5 @2xl/main:order-3 @2xl/main:mt-0 @2xl/main:flex @2xl/main:gap-1.5 ${folder ? '' : '@2xl/main:ml-auto'}`}
        >
          {post.access === 'locked' ? (
            <span className="inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px]">
              <Lock aria-hidden="true" className="size-3.5" />
              Locked
            </span>
          ) : (
            <>
              <FavoriteButton
                favorite={post.favorite}
                pending={favoritePending}
                onToggle={onFavorite}
                shortcut
                showLabel
                className="min-h-11 rounded-lg bg-popover text-[13px] font-medium hover:bg-muted @max-[366px]/main:text-xs @max-2xl/main:aria-pressed:text-rose-500 @2xl/main:size-8 @2xl/main:min-h-8 @2xl/main:bg-transparent"
              />
              <SeenButton seen={!isPostUnread(post)} pending={seenPending} onToggle={onSeen} />
            </>
          )}
        </div>
      </div>
      {errors.map((error) => (
        <p key={error} role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ))}
    </header>
  )
}
