import { readValidatedBody } from 'h3'
import { spaceDeletionRequestSchema } from '../../../shared/api-contract'
import { defineApiHandler } from '../../utils/api-error'
import { removeSpace } from '../../utils/space-deletion'

export default defineApiHandler(async event => {
  const { spaceId } = await readValidatedBody(event, spaceDeletionRequestSchema.parse)
  return removeSpace(event, spaceId, false)
})
