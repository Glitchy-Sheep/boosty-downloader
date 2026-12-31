import { X } from 'lucide-react'

export type AppliedChoice = {
  key: string
  label: string
  text: string
  remove: () => void
}

export function AppliedChoices({ items, clear }: { items: AppliedChoice[]; clear: () => void }) {
  if (!items.length) return null
  return (
    <div className="applied-choices">
      {items.map(({ key, label, text, remove }) => (
        <button type="button" key={key} aria-label={`Remove ${label}`} onClick={remove}>
          <span className="truncate">{text}</span>
          <X aria-hidden="true" size={12} className="shrink-0" />
        </button>
      ))}
      {items.length > 1 && (
        <button type="button" data-clear="" onClick={clear}>
          Clear filters
        </button>
      )}
    </div>
  )
}
