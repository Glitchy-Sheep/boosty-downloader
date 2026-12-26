import type { Author } from '@/library/model/api.gen'

export function authorTitle(author: Author): string {
  return author.title || author.name
}

export function compareAuthors(first: Author, second: Author): number {
  return (
    authorTitle(first).localeCompare(authorTitle(second)) || first.name.localeCompare(second.name)
  )
}
