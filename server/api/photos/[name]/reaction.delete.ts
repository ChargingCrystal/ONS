import { getValidatedRouterParams, sendNoContent } from 'h3'
import { photoParamsSchema } from '../../../../shared/api-contract'
import { defineApiHandler } from '../../../utils/api-error'
import { client, result } from '../../../utils/backend'

export default defineApiHandler(async event => {
  const { name } = await getValidatedRouterParams(event, photoParamsSchema.parse)
  const db = client(event)
  result(await db.rpc('set_photo_reaction', { target_photo_id: name, reaction_key: null }), 'photo')
  return sendNoContent(event)
})
