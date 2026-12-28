import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SUPPORTED_LOCALES } from '@iipark/protocol'
import { strollDirector } from '../src/renderer/campus/edition-scene.js'
import { buildPublicWalks } from '../src/renderer/campus/publicWalk.js'
import { IdleStrolls, type StrollDirector } from '../src/renderer/campus/stroll.js'
import { languageClient } from '../src/renderer/state/i18n.js'
import { campusMessages } from '../src/shared/messages/campus.js'

const pair: [string, string] = ['a', 'b']

function encounter(director: StrollDirector) {
  const park = buildPublicWalks([{ roomId: 'boss', kind: 'boss', u: 0, v: 0 }], [])
  const walkers = pair.map((botId, index) => ({ botId, x: index ? 24 : -24, y: 74 }))
  const strolls = new IdleStrolls()
  for (const dt of [0, 5, 8]) {
    strolls.begin(dt, park, pair)
    for (const id of pair) strolls.plan(id, true, true)
  }
  strolls.meet(walkers, park, director)
  return (dt = 0) => {
    strolls.begin(dt, park, pair)
    return strolls.meet(walkers, park, director)?.turn
  }
}

test('only local stroll bubbles follow language changes, including during a live turn', async context => {
  const root = { lang: '', dir: '' }
  let revision = languageClient.getSnapshot().revision
  context.after(languageClient.connect({
    get: async () => ({ preference: 'system', locale: 'en', revision }),
    set: async preference => ({ preference, locale: preference === 'system' ? 'en' : preference, revision: ++revision }),
    onChange: () => () => {}
  }, root))
  const place = 'A & B {{name}} $& · مسار'
  const scripts = [
    ['Air', 'Lap', 'Bye'], ['Count', 'JustOut', 'Chance'], ['Quiet', 'Leisure'],
    ['Coffee', 'Later'], ['Too', 'Place', 'View']
  ] as const
  let choice = 0
  context.mock.method(Math, 'random', () => choice)
  const turns = scripts.flatMap((script, i) => {
    choice = i === 4 ? 0 : i / 4
    const result = strollDirector.begin(pair, i === 4 ? place : undefined)
    assert.ok(result && Array.isArray(result.turns))
    assert.equal(result.turns.length, script.length)
    assert.equal(result.finish, undefined)
    return result.turns.map((turn, index) => {
      assert.equal(turn.speaker, pair[index % 2])
      assert.equal(turn.seconds, 2.1)
      return { turn, row: campusMessages[`campus.stroll${script[index]}` as const] }
    })
  })
  choice = 0
  const current = encounter(strollDirector)
  const original = current()
  assert.ok(original)
  const literal = campusMessages['campus.strollAir']['zh-CN']
  const external = encounter({
    begin: () => ({ turns: Promise.resolve([{ speaker: pair[0], line: literal, expression: 'smile', seconds: 2.1 }]) })
  })
  for (const { code, dir } of SUPPORTED_LOCALES) {
    await languageClient.setLanguage(code)
    assert.equal(root.dir, dir)
    assert.equal(current(), original)
    assert.equal(original.line, campusMessages['campus.strollAir'][code])
    assert.equal(external()?.line, literal)
    for (const { turn, row } of turns) {
      assert.equal(turn.line, row[code].replace('{{name}}', () => '\u2068' + place + '\u2069'))
    }
  }
  assert.equal(current(2), original)
  assert.equal(current(0.2)?.speaker, pair[1])
  await languageClient.setLanguage('system')
  assert.equal(current()?.line, campusMessages['campus.strollLap'].en)
})
