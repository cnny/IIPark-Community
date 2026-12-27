import assert from 'node:assert/strict'
import test from 'node:test'
import type { RoomSlot } from '../src/shared/company.js'
import { allocateStudio, ensurePublicRooms, vacateStudio } from '../src/main/company/people-registry.js'

test('room layout supports unlimited expansion (40 hires), vacant reuse, stable order, and rehire preference', () => {
  const rooms: RoomSlot[] = []
  const now = '2026-12-23T12:00:00.000Z'

  assert.equal(ensurePublicRooms(rooms, now), true)
  assert.equal(ensurePublicRooms(rooms, now), false)
  assert.deepEqual(rooms.map(room => room.kind), ['boss_office', 'meeting_room', 'pantry'])

  // Hire 40 employees continuously with no cap
  const assigned = new Map<string, string>()
  for (let i = 1; i <= 40; i++) {
    const botId = `bot-${i}`
    const { studioId } = allocateStudio(rooms, botId, undefined, now)
    assigned.set(botId, studioId)
  }

  const studios = rooms.filter(r => r.kind === 'studio')
  assert.equal(studios.length, 40)
  assert.equal(rooms.length, 43)
  // No two bots share a studio
  assert.equal(new Set(studios.map(r => r.botId)).size, 40)
  assert.equal(new Set(studios.map(r => r.id)).size, 40)

  // Retire bot-5 and bot-12 -> rooms become vacant, orders do NOT shift
  const s5 = assigned.get('bot-5')!
  const s12 = assigned.get('bot-12')!
  assert.equal(vacateStudio(rooms, 'bot-5').studioId, s5)
  assert.equal(vacateStudio(rooms, 'bot-12').studioId, s12)
  assert.equal(rooms.find(r => r.id === s5)?.status, 'vacant')
  assert.equal(rooms.find(r => r.id === s5)?.order, 5)
  assert.equal(rooms.find(r => r.id === s12)?.order, 12)
  assert.equal(rooms.find(r => r.id === 's040')?.order, 40)

  // New hire reuses smallest vacant order (s005)
  const hire41 = allocateStudio(rooms, 'bot-41', undefined, now)
  assert.equal(hire41.studioId, s5)
  assert.equal(rooms.filter(r => r.kind === 'studio').length, 40)

  // Rehire bot-12 prefers its original still-vacant studio (s012)
  const rehire12 = allocateStudio(rooms, 'bot-12', s12, now)
  assert.equal(rehire12.studioId, s12)

  // Rehire bot-5 whose original studio (s005) is now occupied -> appends new studio s041
  const rehire5 = allocateStudio(rooms, 'bot-5', s5, now)
  assert.equal(rehire5.studioId, 's041')
  assert.equal(rooms.find(r => r.id === 's041')?.order, 41)

  // Verify no studio is ever shared by two active employees
  const activeStudios = rooms.filter(r => r.kind === 'studio' && r.status === 'active')
  assert.equal(new Set(activeStudios.map(r => r.botId)).size, activeStudios.length)
})
