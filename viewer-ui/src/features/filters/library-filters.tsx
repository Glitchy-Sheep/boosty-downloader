import { useQuery } from '@tanstack/react-query'
import {
  BookOpen,
  ChevronDown,
  Circle,
  File,
  Heart,
  Image,
  Layers,
  LoaderCircle,
  Lock,
  Music,
  Tag,
  TriangleAlert,
  Video,
  type LucideIcon,
} from 'lucide-react'
import { useRef, useState } from 'react'

import { KIND_LABELS, STATUS_LABELS, tagText } from '@/features/filters/model/filter-labels'
import { facetsQuery } from '@/library/data/queries'
import type { TagCount } from '@/library/model/api.gen'
import {
  filtersSearchParams,
  KINDS,
  statusPatch,
  type Filters,
  type Kind,
  type Status,
} from '@/library/model/filters'
import {
  mediaSearchParams,
  type MediaFilterUpdate,
  type MediaSearch,
} from '@/library/model/media-filters'
import { choices, toggleChoice } from '@/library/model/url-search'
import { plural } from '@/library/ui/format'
import { AppliedChoices, type AppliedChoice } from '@/ui-kit/applied-choices'
import { ChoiceMenu } from '@/ui-kit/choice-menu'
import { useTabActive } from '@/ui-kit/tab-activity'

const KIND_ICONS: Record<Kind, LucideIcon> = {
  videos: Video,
  images: Image,
  files: File,
  audio: Music,
}
const STATUS_ICONS: Record<Status, { Icon: LucideIcon; className?: string }> = {
  unseen: { Icon: Circle, className: 'fill-primary text-primary size-2 mx-[3.5px]' },
  fav: { Icon: Heart, className: 'text-(--favorite)' },
  locked: { Icon: Lock },
  incomplete: { Icon: TriangleAlert, className: 'text-(--warning-icon)' },
}
const MEDIA_STATUS: Status[] = ['unseen', 'fav']
const POST_STATUS: Status[] = [...MEDIA_STATUS, 'locked', 'incomplete']

type Change = (previous: Filters) => Filters
type FilterGroupsProps = {
  author: string
  scope: 'post' | 'media'
  params: URLSearchParams
  filters: Filters
  tags?: TagCount[]
  onChange: (change: Change) => void
}

function FilterGroups({ author, scope, params, filters, tags, onChange }: FilterGroupsProps) {
  const [menu, setMenu] = useState<'kind' | 'status' | 'tag' | null>(null)
  const tabActive = useTabActive()
  if (!tabActive && menu) setMenu(null)
  const kindTrigger = useRef<HTMLButtonElement>(null)
  const statusTrigger = useRef<HTMLButtonElement>(null)
  const tagTrigger = useRef<HTMLButtonElement>(null)
  const facets = useQuery({
    ...facetsQuery(author, scope, params),
    enabled: tabActive && menu !== null,
    subscribed: tabActive,
    placeholderData: (data, old) => (old?.queryKey[1] === author ? data : undefined),
  })
  // Keep the focused tag mounted while counts for the next combination load.
  const counts = facets.isPlaceholderData ? undefined : facets.data
  const options = facets.data?.tags ?? tags ?? []
  const kinds = choices(filters.kind)
  const statuses = scope === 'post' ? POST_STATUS : MEDIA_STATUS
  const active = statuses.filter((key) => filters[key])
  const selectedTags = choices(filters.tag)
  const setKind = (kind: Kind | undefined) =>
    onChange((previous) => ({ kind: toggleChoice(previous.kind, kind) }))
  const setTag = (tag: string | undefined) =>
    onChange((previous) => ({ tag: toggleChoice(previous.tag, tag) }))
  const items: AppliedChoice[] = [
    ...kinds.map((kind) => ({
      key: 'kind-' + kind,
      label: KIND_LABELS[kind],
      text: KIND_LABELS[kind],
      remove: () => {
        setKind(kind)
        kindTrigger.current?.focus()
      },
    })),
    ...active.map((key) => ({
      key: 'status-' + key,
      label: STATUS_LABELS[key],
      text: STATUS_LABELS[key],
      remove: () => {
        onChange(() => ({ [key]: undefined }))
        statusTrigger.current?.focus()
      },
    })),
    ...selectedTags.map((tag) => ({
      key: 'tag-' + tag,
      label: tag,
      text: tagText(tag),
      remove: () => {
        setTag(tag)
        tagTrigger.current?.focus()
      },
    })),
  ]
  const controls = (id: NonNullable<typeof menu>) => ({
    open: tabActive && menu === id,
    onOpenChange: (open: boolean) =>
      setMenu((current) => (open && tabActive ? id : current === id ? null : current)),
    loading: facets.isFetching,
    notice: facets.isError && (
      <p role="alert" className="p-2 text-muted-foreground">
        Counts unavailable.{' '}
        <button
          type="button"
          className="text-primary underline"
          onClick={() => void facets.refetch()}
        >
          Retry
        </button>
      </p>
    ),
  })
  return (
    <>
      <div
        role="group"
        aria-label={scope === 'post' ? 'Post filters' : 'Media filters'}
        className="choice-group"
      >
        <ChoiceMenu
          {...controls('kind')}
          label="Media type"
          all="All media"
          multiple
          align="start"
          icon={<Layers size={14} aria-hidden="true" />}
          triggerRef={kindTrigger}
          total={counts?.kinds.all}
          selected={kinds}
          onChoose={setKind}
          choices={KINDS.map((value) => {
            const Icon = KIND_ICONS[value]
            const label = KIND_LABELS[value]
            return {
              value,
              label,
              icon: <Icon aria-hidden="true" size={15} />,
              count: counts?.kinds[value],
            }
          })}
        />
        <ChoiceMenu
          {...controls('status')}
          label="Status"
          all="Any status"
          align="center"
          icon={<BookOpen size={14} aria-hidden="true" />}
          triggerRef={statusTrigger}
          total={counts?.statuses.all}
          selected={active}
          onChoose={(key) => onChange(() => statusPatch(key))}
          choices={statuses.map((value) => {
            const { Icon, className } = STATUS_ICONS[value]
            const label = STATUS_LABELS[value]
            return {
              value,
              label,
              icon: <Icon aria-hidden="true" size={15} className={className} />,
              count: counts?.statuses[value],
            }
          })}
        />
        <ChoiceMenu
          {...controls('tag')}
          label="Tags"
          all="All tags"
          multiple
          align="end"
          search={{ label: 'Search tags', empty: 'No matching tags' }}
          icon={<Tag size={14} aria-hidden="true" />}
          triggerRef={tagTrigger}
          total={counts?.total_tags}
          selected={selectedTags}
          onChoose={setTag}
          choices={options.map(({ tag, count }) => ({
            value: tag,
            label: tag,
            text: tagText(tag),
            count: counts ? count : undefined,
          }))}
        />
      </div>
      <AppliedChoices
        items={items}
        clear={() => {
          onChange(() => ({ ...statusPatch(undefined), kind: undefined, tag: undefined }))
          kindTrigger.current?.focus()
        }}
      />
    </>
  )
}

export function PostFiltersBar({
  author,
  filters,
  tags,
  onChange,
}: {
  author: string
  filters: Filters
  tags: TagCount[]
  onChange: (patch: Filters) => void
}) {
  return (
    <div className="@container/choices flex flex-col gap-2">
      <FilterGroups
        author={author}
        scope="post"
        filters={filters}
        tags={tags}
        params={filtersSearchParams(filters)}
        onChange={(change) => onChange(change(filters))}
      />
    </div>
  )
}

export function SortOrder({
  oldest,
  onChange,
}: {
  oldest: boolean
  onChange: (oldest: boolean) => void
}) {
  return (
    <div className="relative flex items-center text-[12.5px] text-muted-foreground hover:text-foreground">
      <select
        aria-label="Sort order"
        value={oldest ? 'oldest' : 'newest'}
        onChange={(event) => onChange(event.target.value === 'oldest')}
        className="min-h-9 cursor-pointer appearance-none rounded-md bg-transparent py-[3px] pr-[19px] pl-1 focus-visible:outline-2 focus-visible:outline-ring md:min-h-7"
      >
        <option value="newest">Newest first</option>
        <option value="oldest">Oldest first</option>
      </select>
      <ChevronDown aria-hidden="true" size={13} className="pointer-events-none absolute right-px" />
    </div>
  )
}

export function MediaFiltersBar({
  author,
  filters,
  onChange,
  total,
  updating,
}: {
  author: string
  filters: MediaSearch
  onChange: (update: MediaFilterUpdate) => void
  total: number | undefined
  updating: boolean
}) {
  const patch = (change: Change) =>
    onChange((previous) => {
      const {
        kind: view,
        fav,
        unseen,
        tag,
      } = { ...previous, kind: previous.view, ...change({ ...previous, kind: previous.view }) }
      return { view, fav, unseen, tag }
    })
  return (
    <div className="shrink-0 border-b bg-background">
      <div className="@container/choices mx-auto flex min-h-[96px] w-full max-w-[1400px] flex-wrap items-center gap-x-3.5 gap-y-2 p-2 md:min-h-[58px] md:px-6 md:py-[11px] [&_.choice-group]:w-full md:[&_.choice-group]:w-[328px]">
        <FilterGroups
          author={author}
          scope="media"
          filters={{ ...filters, kind: filters.view }}
          params={mediaSearchParams(filters)}
          onChange={patch}
        />
        <div className="flex flex-1 items-center justify-between gap-2.5 text-[13px] text-muted-foreground">
          <span role="status" className="flex items-center gap-2 whitespace-nowrap tabular-nums">
            {total !== undefined && plural(total, 'item')}
            {updating && (
              <LoaderCircle
                aria-label="Updating media"
                role="img"
                className="size-4 motion-safe:animate-spin"
              />
            )}
          </span>
          <div className="rounded-lg border border-(--post-field-border) px-1">
            <SortOrder
              oldest={filters.order === 'oldest'}
              onChange={(oldest) => onChange({ order: oldest ? 'oldest' : undefined })}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
