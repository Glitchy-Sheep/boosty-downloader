import { getRouteApi, Link, useLocation, useMatch } from '@tanstack/react-router'
import { Images, Newspaper, PanelLeft } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'

import { AuthorPicker } from '@/app/author-picker'
import {
  pendingPostPlace,
  retainAuthorPlace,
  type AuthorPlaces,
  type PostsPlace,
  type ShownPlace,
} from '@/app/author-places'
import { useHeaderSlots } from '@/app/header-slots'
import { KeyboardShortcuts } from '@/app/keyboard-shortcuts'
import { MediaScreen } from '@/features/media'
import { EmptyPostList, LoadingPost, PostReader, PostsScreen } from '@/features/posts'
import { useAuthorSidebar, DOCKED_QUERY } from '@/features/timeline'
import { authorTab, type AuthorTab } from '@/library/model/author-tab'
import { NO_FILTERS } from '@/library/model/filters'
import { NO_MEDIA_FILTERS } from '@/library/model/media-filters'
import { readPostAddress } from '@/library/model/post-address'
import { LoadError } from '@/library/ui/load-error'
import { cn } from '@/ui-kit/cn'
import { ControlTooltip } from '@/ui-kit/control-tooltip'
import { useMediaQuery } from '@/ui-kit/hooks/use-media-query'
import { TabActive } from '@/ui-kit/tab-activity'

const authorRoute = getRouteApi('/a/$author')

export function AuthorShell() {
  const { author } = authorRoute.useParams()
  return <AuthorTabs key={author} author={author} />
}

function AuthorTabs({ author }: { author: string }) {
  const location = useLocation()
  const addressTab = authorTab(location.pathname)
  const incoming = useReadyPlace()
  const [firstTab] = useState(addressTab)
  const [kept, setKept] = useState<AuthorPlaces>({
    shown: null,
    posts: undefined,
    media: undefined,
  })
  const address = readPostAddress({ pathname: location.pathname, search: location.searchStr })
  const places = retainAuthorPlace(kept, pendingPostPlace(kept, incoming, address))
  if (places !== kept) setKept(places)
  const { posts, media, shown } = places
  const { start } = useHeaderSlots()
  const toggleRef = useRef<HTMLButtonElement>(null)
  const docked = useMediaQuery(DOCKED_QUERY)
  const postsActive = shown === 'posts' && addressTab === 'posts'
  const sidebar = useAuthorSidebar({ active: postsActive, docked, toggleRef })
  const sidebarLabel = sidebar.isOpen ? 'Hide sidebar' : 'Show sidebar'

  return (
    <>
      <HeaderTabs author={author} tab={addressTab} places={places} />
      {start &&
        createPortal(
          <ControlTooltip
            label={`${sidebarLabel} ([)`}
            active={postsActive && !sidebar.mobile.isOpen}
          >
            <button
              ref={toggleRef}
              type="button"
              aria-label={sidebarLabel}
              aria-expanded={sidebar.isOpen}
              aria-controls="author-post-sidebar"
              aria-keyshortcuts="["
              disabled={!postsActive}
              onClick={sidebar.toggle}
              className={cn(
                'flex h-11 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:h-7',
                !postsActive && 'invisible',
              )}
            >
              <PanelLeft aria-hidden="true" className="size-4" />
            </button>
          </ControlTooltip>,
          start,
        )}
      <div className="relative h-full overflow-clip">
        {!shown && <LoadingPost />}
        {posts && (
          <AuthorPane
            tab="posts"
            shown={shown === 'posts'}
            active={postsActive}
            slidesIn={firstTab !== 'posts'}
          >
            <PostsScreen
              author={author}
              postId={posts.postId}
              filters={posts.filters}
              sidebar={sidebar}
            >
              <PostContent author={author} place={posts} />
            </PostsScreen>
          </AuthorPane>
        )}
        {media && (
          <AuthorPane
            tab="media"
            shown={shown === 'media'}
            active={shown === 'media' && addressTab === 'media'}
            slidesIn={firstTab !== 'media'}
          >
            {media.error === undefined ? (
              <MediaScreen author={author} filters={media.filters} />
            ) : (
              <LoadError error={media.error} />
            )}
          </AuthorPane>
        )}
      </div>
    </>
  )
}

function PostContent({ author, place }: { author: string; place: PostsPlace }) {
  if (place.shows === 'loading') return <LoadingPost />
  if (place.shows === 'error') return <LoadError error={place.error} />
  if (place.shows === 'empty' || !place.postId) return <EmptyPostList filters={place.filters} />
  return (
    <PostReader key={place.postId} author={author} postId={place.postId} filters={place.filters} />
  )
}

function useReadyPlace(): ShownPlace | null {
  const media = useMatch({ from: '/a/$author/media', shouldThrow: false })
  const posts = useMatch({ from: '/a/$author/_posts', shouldThrow: false })
  const list = useMatch({ from: '/a/$author/_posts/', shouldThrow: false })
  const post = useMatch({ from: '/a/$author/_posts/p/$postId', shouldThrow: false })
  if (media) {
    if (media.isFetching || (media.status !== 'success' && media.status !== 'error')) return null
    return {
      tab: 'media',
      place: { filters: media.search, error: media.status === 'error' ? media.error : undefined },
    }
  }
  const match = post ?? list
  if (
    !match ||
    posts?.isFetching ||
    match.isFetching ||
    (match.status !== 'success' && match.status !== 'error')
  )
    return null
  return {
    tab: 'posts',
    place: {
      filters: posts?.search ?? NO_FILTERS,
      postId: post?.params.postId,
      shows: postPresentation(match.status === 'error', post !== undefined),
      error: match.status === 'error' ? match.error : undefined,
    },
  }
}

function postPresentation(failed: boolean, selected: boolean): PostsPlace['shows'] {
  if (failed) return 'error'
  return selected ? 'post' : 'empty'
}

function AuthorPane({
  tab,
  shown,
  active,
  slidesIn,
  children,
}: {
  tab: AuthorTab
  shown: boolean
  active: boolean
  slidesIn: boolean
  children: ReactNode
}) {
  const pane = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (active) return
    for (const player of pane.current?.querySelectorAll<HTMLMediaElement>('video, audio') ?? [])
      player.pause()
  }, [active])
  return (
    <div
      ref={pane}
      data-tab={tab}
      data-shown={shown ? '' : undefined}
      data-slides-in={slidesIn ? '' : undefined}
      inert={!active}
      aria-hidden={!shown}
      className="author-pane"
    >
      <TabActive value={active}>{children}</TabActive>
    </div>
  )
}

function moveTab(event: KeyboardEvent<HTMLAnchorElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const [posts, media] = event.currentTarget.parentElement!.querySelectorAll('a')
  const toPosts = event.key === 'Home' || (event.key !== 'End' && event.currentTarget === media)
  const target = toPosts ? posts : media
  target?.focus()
  if (target !== event.currentTarget) target?.click()
}

function HeaderTabs({
  author,
  tab,
  places,
}: {
  author: string
  tab: AuthorTab
  places: AuthorPlaces
}) {
  const { tabs } = useHeaderSlots()
  if (!tabs) return null
  const props = (name: AuthorTab, label: string) => ({
    onKeyDown: moveTab,
    'aria-label': label,
    'aria-current': tab === name ? ('page' as const) : undefined,
    activeOptions: { exact: true },
    className: cn(
      'relative flex h-7 items-center justify-center gap-1.5 rounded-md text-[13px] font-medium outline-none transition-colors duration-200 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-[345px]:[&_svg]:hidden max-md:before:absolute max-md:before:-inset-y-2 max-md:before:inset-x-0',
      tab === name ? 'text-foreground' : 'text-muted-foreground',
    ),
  })
  const postsLabel = (
    <>
      <Newspaper aria-hidden="true" className="size-4" />
      Posts
    </>
  )
  const search = { ...NO_FILTERS, ...places.posts?.filters }
  return createPortal(
    <>
      <AuthorPicker author={author} tab={tab} />
      <nav
        aria-label="Author"
        className="relative grid w-[164px] shrink-0 grid-cols-2 rounded-lg bg-muted p-0.5 max-[390px]:w-36 max-[345px]:w-[122px]"
      >
        <span aria-hidden="true" data-tab={tab} className="author-tab-pill" />
        {places.posts?.postId ? (
          <Link
            to="/a/$author/p/$postId"
            params={{ author, postId: places.posts.postId }}
            search={search}
            {...props('posts', 'Posts')}
          >
            {postsLabel}
          </Link>
        ) : (
          <Link to="/a/$author" params={{ author }} search={search} {...props('posts', 'Posts')}>
            {postsLabel}
          </Link>
        )}
        <Link
          to="/a/$author/media"
          params={{ author }}
          search={{ ...NO_MEDIA_FILTERS, ...places.media?.filters, open: undefined }}
          {...props('media', 'Media')}
        >
          <Images aria-hidden="true" className="size-4" />
          Media
        </Link>
      </nav>
      <KeyboardShortcuts />
    </>,
    tabs,
  )
}
