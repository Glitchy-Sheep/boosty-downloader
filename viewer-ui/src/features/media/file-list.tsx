import { FileRow } from '@/features/media/file-row'
import { FILE_ROW_HEIGHT, mediaPost } from '@/features/media/model/media-layout'
import { MediaSection } from '@/features/media/removed-media'
import { useMediaList, type MediaListProps } from '@/features/media/use-media-list'

export function FileList(props: MediaListProps) {
  const { author, page, active } = props
  const list = useMediaList(props, FILE_ROW_HEIGHT)
  return (
    <div
      data-file-list=""
      inert={!active}
      className="relative w-full"
      style={{ height: list.height }}
    >
      {list.rows.map(({ key, start, row }) => {
        const style = { transform: `translateY(${start}px)` }
        if (row.kind !== 'item')
          return <MediaSection key={key} row={row} style={style} ruled={false} />
        return (
          <FileRow
            key={key}
            author={author}
            item={row.item}
            post={mediaPost(page, row.item)}
            active={active}
            style={{ ...style, height: FILE_ROW_HEIGHT }}
          />
        )
      })}
    </div>
  )
}
