import { getValidatedRouterParams, sendNoContent } from 'h3'
import { photoUploadParamsSchema } from '../../../../shared/api-contract'
import { defineApiHandler, toApiError } from '../../../utils/api-error'
import { client, result, room } from '../../../utils/backend'

export default defineApiHandler(async event => {
  const { uploadId } = await getValidatedRouterParams(event, photoUploadParamsSchema.parse)
  const db = client(event)
  const spaceId = await room(db, 'optional')
  if (!spaceId) return sendNoContent(event)

  const path = result(await db.rpc('cancel_photo_upload', { photo_upload_id: uploadId }))
  if (!path) return sendNoContent(event)
  if (path !== `${spaceId}/${uploadId.toLowerCase()}`) throw toApiError('internal')

  result(await db.storage.from('gallery').remove([path]))
  return sendNoContent(event)
})
