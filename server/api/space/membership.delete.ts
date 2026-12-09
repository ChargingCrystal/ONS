import { defineApiHandler } from '../../utils/api-error'
import { removeSpace } from '../../utils/space-deletion'

export default defineApiHandler(event => removeSpace(event, null, true))
