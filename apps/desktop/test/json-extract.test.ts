import assert from 'node:assert/strict'
import test from 'node:test'
import { extractJsonObject } from '../src/main/agents/json-extract.js'

test('extractJsonObject parses valid raw JSON containing markdown code fences in string values', () => {
  const payload = {
    title: '修复 IIParkCalcDemo 折扣计算',
    summary: '已修复折后金额计算及范围校验',
    next: {
      kind: 'deliver',
      content: [
        '### 验证结果',
        '```text',
        '$ node test/calc.test.js',
        'ALL_CALC_TESTS_PASSED',
        '```',
        '### Diff',
        '```diff',
        '- return price * (percent / 100)',
        '+ return price * ((100 - percent) / 100)',
        '```'
      ].join('\n')
    }
  }
  const raw = JSON.stringify(payload)
  assert.deepEqual(extractJsonObject(raw), payload)
})

test('extractJsonObject parses outer ```json fence containing escaped inner fences', () => {
  const payload = {
    kind: 'reply',
    reply: '测试输出如下：\n```text\nALL_CALC_TESTS_PASSED\n```\n已通过。'
  }
  const raw = '```json\n' + JSON.stringify(payload, null, 2) + '\n```'
  assert.deepEqual(extractJsonObject(raw), payload)
})

test('extractJsonObject handles prose before and after raw JSON with embedded fences', () => {
  const payload = {
    kind: 'deliver',
    content: '命令输出：\n```bash\nnode test/calc.test.js\n```'
  }
  const raw = `以下是最终交付 JSON：\n${JSON.stringify(payload)}\n请查收。`
  assert.deepEqual(extractJsonObject(raw), payload)
})

test('extractJsonObject scans multiple fenced blocks when prose contains braces', () => {
  const raw = [
    '说明：请参考 {context}，先看日志：',
    '```text',
    'not a json block',
    '```',
    '再看结构化结果：',
    '```json',
    '{"ok":true,"count":2}',
    '```'
  ].join('\n')
  assert.deepEqual(extractJsonObject(raw), { ok: true, count: 2 })
})

test('extractJsonObject returns null for empty, invalid, primitive, and array payloads', () => {
  assert.equal(extractJsonObject(''), null)
  assert.equal(extractJsonObject('   \n  '), null)
  assert.equal(extractJsonObject('not json at all'), null)
  assert.equal(extractJsonObject('[1, 2, 3]'), null)
  assert.equal(extractJsonObject('```json\n["a","b"]\n```'), null)
  assert.equal(extractJsonObject('"hello"'), null)
  assert.equal(extractJsonObject('123'), null)
  assert.equal(extractJsonObject('null'), null)
  assert.equal(extractJsonObject('{invalid json}'), null)
})
