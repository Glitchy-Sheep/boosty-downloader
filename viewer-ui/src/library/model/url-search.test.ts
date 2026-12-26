import { describe, expect, it } from 'vitest'

import {
  filtersSearchParams,
  NO_FILTERS,
  parseFilters,
  toPostFilters,
} from '@/library/model/filters'
import { mediaSearchParams, parseMediaSearch, toMediaFilters } from '@/library/model/media-filters'
import { parseViewerSearch, stringifyViewerSearch } from '@/library/model/url-search'

describe('flat viewer search parameters', () => {
  it('round trips repeated choices and preserves exact tag text in both API formats', () => {
    const tag = ['1.0', 'Плюс + % / #', 'a,b']
    const values = ['videos', 'files']
    const parsed = parseFilters(
      parseViewerSearch(stringifyViewerSearch({ kind: values, tag, q: '001' })),
    )
    expect(toPostFilters(parsed)).toMatchObject({ kind: values, tag, q: '001' })
    expect(filtersSearchParams(parsed).getAll('kind')).toEqual(values)
    expect(filtersSearchParams(parsed).getAll('tag')).toEqual(tag)
    const search = parseMediaSearch(
      parseViewerSearch(stringifyViewerSearch({ view: values, tag, open: 'sample' })),
    )
    expect(toMediaFilters(search)).toMatchObject({ view: values, tag })
    expect(mediaSearchParams(search).getAll('view')).toEqual(values)
    expect(mediaSearchParams(search).getAll('tag')).toEqual(tag)
    expect(mediaSearchParams(search).has('open')).toBe(false)
  })

  it('drops invalid elements and deduplicates choices without coercing nested objects', () => {
    expect(
      parseFilters({ kind: ['videos', 'videos', 'other'], tag: [{}, ['xyz'], '001', '001'] }),
    ).toMatchObject({ kind: 'videos', tag: '001' })
    expect(parseMediaSearch({ view: ['all', 'unknown'], tag: [[], null] })).toMatchObject({
      view: undefined,
      tag: undefined,
    })
    expect(
      stringifyViewerSearch({ kind: ['files', null, [], {}], tag: ['', {}, 'ok'], q: ['a', 'b'] }),
    ).toBe('?kind=files&tag=ok')
  })
  it.each(['1.0', '001', 'null', 'true', 'false', '"foo"', 'шейдер + 100% / ? & #'])(
    'round trips literal text %s',
    (value) => {
      expect(parseViewerSearch(stringifyViewerSearch({ q: value, tag: value }))).toEqual({
        q: value,
        tag: value,
      })
    },
  )

  it('decodes spaces, plus signs and percent escapes exactly once', () => {
    expect(parseViewerSearch('?q=a+b%2Bc&tag=%252F')).toEqual({ q: 'a b+c', tag: '%2F' })
    expect(stringifyViewerSearch({ q: 'a b+c', tag: '%2F' })).toBe('?q=a+b%2Bc&tag=%252F')
  })

  it('keeps repeated choices and discards repeated scalar fields', () => {
    const parsed = parseViewerSearch(
      '?q=first&q=second&q=third&kind=files&kind=videos&unseen=1&unseen=0',
    )
    expect(parsed).toEqual({
      q: ['first', 'second', 'third'],
      kind: ['files', 'videos'],
      unseen: ['1', '0'],
    })
    expect(parseFilters(parsed)).toEqual({ ...NO_FILTERS, kind: ['files', 'videos'] })
  })

  it('preserves flat parameters for other viewer routes', () => {
    expect(parseViewerSearch('?view=images&open=piece-1&order=oldest')).toEqual({
      view: 'images',
      open: 'piece-1',
      order: 'oldest',
    })
    expect(stringifyViewerSearch({ view: 'images', open: 'piece-1', order: 'oldest' })).toBe(
      '?view=images&open=piece-1&order=oldest',
    )
  })

  it('omits absent and non-scalar values without producing a lone question mark', () => {
    expect(
      stringifyViewerSearch({ q: undefined, tag: null, a: [], b: {}, c: NaN, d: Infinity }),
    ).toBe('')
    expect(stringifyViewerSearch({ q: '', unseen: 1, fav: false })).toBe('?q=&unseen=1&fav=false')
    expect(parseViewerSearch('')).toEqual({})
    expect(parseViewerSearch('?')).toEqual({})
  })

  it('treats object property names as data without changing prototypes', () => {
    const parsed = parseViewerSearch('?__proto__=one&__proto__=two&constructor=value&toString=text')
    expect(Object.getPrototypeOf(parsed)).toBeNull()
    expect(parsed.__proto__).toEqual(['one', 'two'])
    expect(parsed.constructor).toBe('value')
    expect(parsed).toHaveProperty('toString', 'text')
    expect(parseViewerSearch(stringifyViewerSearch(parsed))).toEqual({
      constructor: 'value',
      toString: 'text',
    })
  })
})
