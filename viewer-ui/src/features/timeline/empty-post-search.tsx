import { SearchX } from 'lucide-react'

import { plural } from '@/library/ui/format'

type EmptyPostSearchProps = {
  query: string | undefined
  total: number
  onClearSearch: () => void
  onReset: () => void
}

export function EmptyPostSearch({ query, total, onClearSearch, onReset }: EmptyPostSearchProps) {
  const term = query?.trim()
  const hint = term
    ? 'Search looks in titles and post text. Try another word, or reset the filters'
    : 'Try a different selection or reset the filters'
  return (
    <div className="min-w-0 shrink-0 px-4 pt-[clamp(24px,6dvh,46px)] pb-5 text-center @max-[768px]/sidebar:mt-[3px] @max-[768px]/sidebar:border-t md:min-h-0 md:flex-1 md:overflow-y-auto md:pt-[clamp(24px,30dvh-150px,120px)] md:pb-8">
      <div className="mx-auto max-w-[270px] md:max-w-[380px]">
        <SearchX aria-hidden="true" className="mx-auto mb-4 size-10 text-muted-foreground" />
        <h2 aria-live="polite" className="text-lg leading-normal font-semibold wrap-anywhere">
          {term ? `No posts match “${term}”` : 'No posts match these filters'}
        </h2>
        <p className="mt-2 mb-5 text-sm leading-normal text-balance text-muted-foreground">
          {hint} to see all {plural(total, 'post')}.
        </p>
        <div className="flex flex-wrap justify-center gap-2 text-[12.5px] font-medium">
          {term && (
            <button
              type="button"
              className="empty-post-action border-transparent bg-primary-soft text-primary"
              onClick={onClearSearch}
            >
              Clear search
            </button>
          )}
          <button
            type="button"
            className="empty-post-action border-(--control-border) bg-background"
            onClick={onReset}
          >
            Reset all filters
          </button>
        </div>
      </div>
    </div>
  )
}
