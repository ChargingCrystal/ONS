import { sendNoContent, setResponseStatus, type H3Event } from 'h3'
import { spaceDeletionPendingResponseSchema } from '../../shared/api-contract'
import { toApiError } from './api-error'
import { client, result, room } from './backend'

const deletionPlanSchema = spaceDeletionPendingResponseSchema.extend({
  retryAt: spaceDeletionPendingResponseSchema.shape.retryAt.nullable(),
}).nullable()

async function removeGallery(db: ReturnType<typeof client>, spaceId: string) {
  const bucket = db.storage.from('gallery')
  const prefix = `${spaceId}/`
  let cursor: string | undefined
  do {
    const page = result(await bucket.listV2({ prefix, cursor, limit: 1000, with_delimiter: false }))
    if (!page) throw toApiError('internal')
    const paths = page.objects.map(object => object.key ?? object.name)
    if (paths.some(path => !path.startsWith(prefix))) {
      throw toApiError('internal')
    }
    if (paths.length) {
      result(await bucket.remove(paths))
    }
    if (page.hasNext && (!page.nextCursor || page.nextCursor === cursor)) {
      throw toApiError('internal')
    }
    cursor = page.hasNext ? page.nextCursor : undefined
  } while (cursor)
}

export async function removeSpace(event: H3Event, targetSpaceId: string | null, leaveOnly: boolean) {
  const db = client(event)
  const plan = deletionPlanSchema.parse(result(await db.rpc('prepare_space_deletion', {
    target_space_id: targetSpaceId,
    leave_only: leaveOnly,
  })))
  if (!plan) return sendNoContent(event)
  if (plan.retryAt) {
    setResponseStatus(event, 202)
    return { spaceId: plan.spaceId, retryAt: plan.retryAt }
  }

  if (await room(db, 'optional') === plan.spaceId) {
    await removeGallery(db, plan.spaceId)
    result(await db.rpc('delete_space', { target_space_id: plan.spaceId }))
  }
  return sendNoContent(event)
}
