import { describe, expect, it } from 'vitest'

import { MATCH_ROW_HEIGHT, POST_ROW_HEIGHT, rowMetrics } from '@/features/timeline/model/sidebar'

describe('sidebar row geometry', () => {
  it('only compresses thumbnails and spacing below the default width', () => {
    expect(rowMetrics(0)).toEqual(rowMetrics(260))
    expect(rowMetrics(260)).toEqual({ coverWidth: 64, gap: 10, padX: 12 })
    expect(rowMetrics(310)).toEqual({ coverWidth: 80, gap: 11, padX: 14 })
    expect(rowMetrics(360)).toEqual({ coverWidth: 96, gap: 12, padX: 16 })
    for (const width of [361, 385, 510, 640]) {
      expect(rowMetrics(width)).toEqual(rowMetrics(360))
    }
  })

  it('reserves the same two title lines with or without a search excerpt', () => {
    expect(POST_ROW_HEIGHT).toBe(77)
    expect(MATCH_ROW_HEIGHT - POST_ROW_HEIGHT).toBe(4 + 2 * 16)
  })
})
