import type { PostMarkTarget } from '@/library/marks/post-marks'
import { usePostMarks } from '@/library/marks/use-post-marks'

/** Share the page heart with other views without replacing the retained post detail. */
export function useFavorite(author: string, target: PostMarkTarget) {
  return usePostMarks(author, target).favorite
}
