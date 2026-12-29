import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  findVerbatimQuote,
  hasValidOwnerQuote,
  normalizeQuoteText
} from '../src/shared/quote-match.js'

describe('shared/quote-match', () => {
  describe('normalizeQuoteText', () => {
    it('normalizes NFKC, strips all quote marks, unifies CJK/ASCII punctuation, and collapses whitespace', () => {
      assert.equal(
        normalizeQuoteText('  记住：以后汇报，尽量“先说结论”！  不要啰嗦。 '),
        '记住:以后汇报,尽量先说结论!不要啰嗦.'
      )
      assert.equal(
        normalizeQuoteText('「说人话」、『别堆术语』、《接口文档》、〈摘要〉'),
        '说人话,别堆术语,接口文档,摘要'
      )
      assert.equal(
        normalizeQuoteText('ＡＢＣ１２３ — 方案–B… ( 详见 [注释] )'),
        'ABC123 - 方案-B...(详见[注释])'
      )
      assert.equal(
        normalizeQuoteText('Please   use   "JSON" ,  \'YAML\' ,  `TOML`  !'),
        'Please use JSON,YAML,TOML!'
      )
      assert.equal(normalizeQuoteText('  ""  “”  「」  '), '')
    })
  })

  describe('findVerbatimQuote', () => {
    it('matches exact substrings, unwraps outer quotes, and maps normalized slices back to verbatim text', () => {
      const msg = '记住：以后汇报，尽量“先说结论”！  不要啰嗦。'
      assert.equal(findVerbatimQuote(msg, '尽量“先说结论”'), '尽量“先说结论”')
      assert.equal(findVerbatimQuote(msg, '“不要啰嗦”'), '不要啰嗦')
      assert.equal(findVerbatimQuote(msg, '「不要啰嗦」'), '不要啰嗦')
      assert.equal(findVerbatimQuote(msg, '尽量"先说结论"'), '尽量“先说结论”')
      assert.equal(findVerbatimQuote(msg, '尽量"先说结论"! 不要啰嗦'), '尽量“先说结论”！  不要啰嗦')
      assert.equal(findVerbatimQuote(msg, '记住:以后汇报,尽量"先说结论"!'), '记住：以后汇报，尽量“先说结论”！')
      assert.equal(findVerbatimQuote(msg, '记住: 以后汇报, 尽量"先说结论"!'), '记住：以后汇报，尽量“先说结论”！')
    })

    it('falls back to quote-stripping match when the quote adds marks absent from the source text', () => {
      const msg = '以后回复请说人话，不要堆砌术语'
      const hit = findVerbatimQuote(msg, '“说人话”, 不要堆砌术语')
      assert.equal(hit, '说人话，不要堆砌术语')
      assert.ok(hit && msg.includes(hit))

      const withEllipsis = '先看摘要…再展开细节'
      const ellipsisHit = findVerbatimQuote(withEllipsis, '先看摘要...再展开细节')
      assert.equal(ellipsisHit, '先看摘要…再展开细节')
      assert.ok(ellipsisHit && withEllipsis.includes(ellipsisHit))

      const withEmoji = '咖啡☕️🚀只喝“美式”，不要加糖！'
      const emojiHit = findVerbatimQuote(withEmoji, '只喝"美式",不要加糖!')
      assert.equal(emojiHit, '只喝“美式”，不要加糖！')
      assert.ok(emojiHit && withEmoji.includes(emojiHit))
      const emojiFullHit = findVerbatimQuote(withEmoji, '🚀只喝"美式",不要加糖!')
      assert.equal(emojiFullHit, '🚀只喝“美式”，不要加糖！')
      assert.ok(emojiFullHit && withEmoji.includes(emojiFullHit))
    })

    it('enforces maxLen and rejects empty, quote-only, or hallucinated quotes', () => {
      const msg = '记住：以后汇报，尽量“先说结论”！  不要啰嗦。'
      assert.equal(findVerbatimQuote(msg, '完全捏造的句子'), undefined)
      assert.equal(findVerbatimQuote(msg, '""'), undefined)
      assert.equal(findVerbatimQuote(msg, '“”'), undefined)
      assert.equal(findVerbatimQuote(msg, '   '), undefined)
      assert.equal(findVerbatimQuote('', '先说结论'), undefined)
      assert.equal(findVerbatimQuote(msg, '先说结论', 0), undefined)

      const longText = 'a'.repeat(300)
      assert.equal(findVerbatimQuote(longText, 'a'.repeat(241)), undefined)
      assert.equal(findVerbatimQuote(longText, 'a'.repeat(240)), 'a'.repeat(240))
      assert.equal(findVerbatimQuote('hello   world', 'hello world', 12), undefined)
      assert.equal(findVerbatimQuote('hello   world', 'hello world', 13), 'hello   world')

      // If an earlier normalized match exceeds maxLen, a later shorter match within maxLen succeeds.
      const repeated = 'foo        bar and foo bar'
      assert.equal(findVerbatimQuote(repeated, 'foo  bar', 8), 'foo bar')
    })

    it('matches Hangul Jamo NFD/NFC consistently and rejects partial slices inside multi-char NFKC expansions', () => {
      // Hangul Jamo NFD <-> NFC consistency between hasValidOwnerQuote and findVerbatimQuote
      assert.equal(hasValidOwnerQuote('안녕 가세요', '안녕 \u1100\u1161세요'), true)
      assert.equal(findVerbatimQuote('안녕 가세요', '안녕 \u1100\u1161세요'), '안녕 가세요')
      assert.equal(hasValidOwnerQuote('안녕 \u1100\u1161세요', '안녕 가세요'), true)
      assert.equal(findVerbatimQuote('안녕 \u1100\u1161세요', '안녕 가세요'), '안녕 \u1100\u1161세요')
      assert.equal(hasValidOwnerQuote('결과 각 항목 확인', '\u1100\u1161\u11A8 항목'), true)
      assert.equal(findVerbatimQuote('결과 각 항목 확인', '\u1100\u1161\u11A8 항목'), '각 항목')
      assert.equal(findVerbatimQuote('결과 가\u11A8 항목 확인', '각 항목'), '가\u11A8 항목')

      // Reject cutting into the middle of single-character NFKC multi-char expansions (`ﬁ`, `…`, `㍿`)
      assert.equal(findVerbatimQuote('Check the ﬁle now', 'ile now'), undefined)
      assert.equal(findVerbatimQuote('Check the ﬁle now', 'Check the f'), undefined)
      assert.equal(findVerbatimQuote('Check the ﬁle now', 'file now'), 'ﬁle now')
      assert.equal(findVerbatimQuote('ﬁle now and ile now', 'ile now'), 'ile now')

      assert.equal(findVerbatimQuote('先看摘要…再展开细节', '先看摘要.'), undefined)
      assert.equal(findVerbatimQuote('先看摘要…再展开细节', '先看摘要..'), undefined)
      assert.equal(findVerbatimQuote('先看摘要…再展开细节', '先看摘要...'), '先看摘要…')
      assert.equal(findVerbatimQuote('先看摘要…再展开细节', '先看摘要...再展开细节'), '先看摘要…再展开细节')

      assert.equal(findVerbatimQuote('联系 ㍿ 客服', '会社'), undefined)
      assert.equal(findVerbatimQuote('联系 ㍿ 客服', '株式会社'), '㍿')

      // Fullwidth period and ellipsis still normalize identically via NFKC
      assert.equal(normalizeQuoteText('foo．bar…baz'), 'foo.bar...baz')
    })
  })

  describe('hasValidOwnerQuote', () => {
    it('accepts substantive CJK/non-CJK verbatim quotes and full-message matches across punctuation differences', () => {
      assert.equal(hasValidOwnerQuote('以后回复请说人话，不要堆砌术语', '“说人话”, 不要堆砌术语'), true)
      assert.equal(hasValidOwnerQuote('以后回复请说人话，不要堆砌术语', '「说人话」'), true)
      assert.equal(hasValidOwnerQuote('以后汇报简短一点！', '简短'), true)
      assert.equal(hasValidOwnerQuote('请先给结论，再展开细节。', '先给结论,再展开细节.'), true)
      assert.equal(hasValidOwnerQuote('Please   use   JSON   output.', '"use JSON"'), true)
      assert.equal(hasValidOwnerQuote('Always return JSON payloads.', 'JSON'), true)
      assert.equal(hasValidOwnerQuote('以后请abc格式输出', '请abc'), true)
      assert.equal(hasValidOwnerQuote('OK', 'OK'), true)
      assert.equal(hasValidOwnerQuote('好', '好'), true)
    })

    it('rejects single-char CJK, short ASCII, punctuation-only, empty, and hallucinated quotes', () => {
      assert.equal(hasValidOwnerQuote('以后回复请说人话，不要堆砌术语', '请'), false)
      assert.equal(hasValidOwnerQuote('以后回复请说人话，不要堆砌术语', '请a'), false)
      assert.equal(hasValidOwnerQuote('以后回复请说人话！！', '！！'), false)
      assert.equal(hasValidOwnerQuote('Please always use concise bullets.', 'a'), false)
      assert.equal(hasValidOwnerQuote('Please always use concise bullets.', 'use'), false)
      assert.equal(hasValidOwnerQuote('Please always use concise bullets.', '....'), false)
      assert.equal(hasValidOwnerQuote('以后回复请说人话', '完全编造的理由'), false)
      assert.equal(hasValidOwnerQuote('以后回复请说人话', '""'), false)
      assert.equal(hasValidOwnerQuote('以后回复请说人话', '   '), false)
      assert.equal(hasValidOwnerQuote('', '说人话'), false)
    })
  })
})
