import { getValidatedRouterParams, readValidatedBody, sendNoContent } from 'h3'
import { photoParamsSchema, setPhotoReactionRequestSchema } from '../../../../shared/api-contract'
import { defineApiHandler } from '../../../utils/api-error'
import { client, result } from '../../../utils/backend'

export default defineApiHandler(async event => {
  const { name } = await getValidatedRouterParams(event, photoParamsSchema.parse)
  const { reaction } = await readValidatedBody(event, setPhotoReactionRequestSchema.parse)
  const db = client(event)
  result(await db.rpc('set_photo_reaction', { target_photo_id: name, reaction_key: reaction }), 'photo')
  return sendNoContent(event)
})
