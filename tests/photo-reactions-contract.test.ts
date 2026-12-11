import { describe, expect, test } from 'vitest'
import {
  photosResponseSchema,
  photosWithReactionsResponseSchema,
  setPhotoReactionRequestSchema,
} from '../shared/api-contract'

const firstMember = '2a25f433-e77c-44ae-a120-b573c60840b0'
const secondMember = 'b77a61bb-234e-4858-8ba1-ce08d6919af4'
const photo = {
  name: 'ca646858-82e8-4074-9b25-933b20525126',
  createdAt: '2026-12-10T12:00:00Z',
  url: null,
  mime: 'image/png',
  size: 1024,
  uploadedBy: firstMember,
}

describe('photo reactions contract', () => {
  test.each(['heart', 'laugh', 'wow', 'sad', 'thumbs_up'])('accepts the reaction key %s', (reaction) => {
    expect(setPhotoReactionRequestSchema.parse({ reaction })).toEqual({ reaction })
  })

  test.each([
    { reaction: '❤️' },
    { reaction: '👍🏾' },
    { reaction: 'thumbs-up' },
    { reaction: 'heart', userId: firstMember },
    { emoji: 'heart' },
    {},
  ])('rejects invalid keys and caller-supplied identity in %j', (body) => {
    expect(setPhotoReactionRequestSchema.safeParse(body).success).toBe(false)
  })

  test('accepts earlier list responses through the compatible schema and requires reactions in the current response', () => {
    expect(photosResponseSchema.parse([photo])).toEqual([photo])
    expect(photosWithReactionsResponseSchema.safeParse([photo]).success).toBe(false)
  })

  test('accepts an empty list and one reaction per partner', () => {
    const empty = { ...photo, reactions: [] }
    const reacted = {
      ...photo,
      reactions: [{ userId: firstMember, reaction: 'heart' }, { userId: secondMember, reaction: 'laugh' }],
    }
    expect(photosWithReactionsResponseSchema.parse([empty, reacted])).toEqual([empty, reacted])
  })

  test('rejects duplicate reactions from the same user and invalid actor IDs', () => {
    const duplicate = [{ userId: firstMember, reaction: 'heart' }, { userId: firstMember, reaction: 'laugh' }]
    expect(photosWithReactionsResponseSchema.safeParse([{ ...photo, reactions: duplicate }]).success).toBe(false)
    const invalid = [{ userId: 'unknown', reaction: 'heart' }]
    expect(photosWithReactionsResponseSchema.safeParse([{ ...photo, reactions: invalid }]).success).toBe(false)
  })
})
