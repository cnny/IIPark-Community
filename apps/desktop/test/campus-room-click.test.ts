import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { handleRoomClick } from '../src/renderer/campus/campusScene.js'

describe('Campus canvas room clicks', () => {
  const studio = { type: 'room', roomId: 'studio-a' } as const

  it('ignores repeated room hits on the selected studio, preserving camera and task focus', () => {
    // The painted monitor and bare floor both fall through to a plain room hit.
    const selections: (string | undefined)[] = []
    for (let i = 0; i < 3; i++) {
      handleRoomClick(studio, studio.roomId, id => selections.push(id))
    }
    assert.deepEqual(selections, [])
  })

  it('enters and switches rooms and still requests the overview on empty canvas', () => {
    const selections: (string | undefined)[] = []
    const select = (id?: string) => selections.push(id)
    handleRoomClick(studio, undefined, select)
    handleRoomClick({ type: 'room', roomId: 'studio-b' }, studio.roomId, select)
    handleRoomClick(null, 'studio-b', select)
    assert.deepEqual(selections, ['studio-a', 'studio-b', undefined])
  })
})
