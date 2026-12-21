import { createPortal } from 'react-dom'

import { FileActions, FileTypeIcon, useMediaFileActions, fileMetadata } from '@/features/files'
import type { PostAttachment } from '@/features/posts/body/post-attachments'
import {
  displayFileName,
  fileExecutionLabel,
  fileNameOnDisk,
} from '@/library/model/file-presentation'

/** Attachment cards keep their text selectable and their actions separate. */
export function FileCard({ author, attachment }: { author: string; attachment: PostAttachment }) {
  const { item } = attachment
  const name = fileNameOnDisk(item)
  const { actions } = useMediaFileActions(author, item)
  const execution = fileExecutionLabel(item.file_type)
  return (
    <>
      {createPortal(<FileTypeIcon type={item.file_type} name={name} />, attachment.icon)}
      {createPortal(
        execution && <span className="attachment-execution">{execution}</span>,
        attachment.badge,
      )}
      {createPortal(fileMetadata(item), attachment.metadata)}
      {createPortal(
        <FileActions actions={actions} mode="file" label={displayFileName(name)} />,
        attachment.actions,
      )}
    </>
  )
}
