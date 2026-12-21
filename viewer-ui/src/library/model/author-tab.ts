export type AuthorTab = 'posts' | 'media'

export function authorTab(pathname: string): AuthorTab {
  return /^\/a\/[^/]+\/media\/?$/.test(pathname) ? 'media' : 'posts'
}

export function isAuthorPosts(pathname: string, author: string): boolean {
  const root = `/a/${encodeURIComponent(author)}`
  return pathname === root || pathname === `${root}/` || pathname.startsWith(`${root}/p/`)
}
