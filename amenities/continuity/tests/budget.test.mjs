import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_REBUILD_TOKENS,
  SECTION_KEYS,
  SECTION_SHARES,
  allocateShareBudgets,
  computePressureBudget,
  fitSection,
  fitTextToBudget,
  priceText,
  wrapSection,
} from '../src/budget.js'
import { SUMMARY_HEADINGS, fitSummaryToBudget, parseSummarySections, verifySectionCompleteness } from '../src/verify.js'
import { FakeTokenMeter, defaultSummary } from './support/fakes.js'

const meter = new FakeTokenMeter()

test('effective envelope, 0.6E soft line, capped output reserve and 25k rebuild cap are exact', () => {
  assert.deepEqual(computePressureBudget(1_000, 500), {
    contextWindow: 1_000,
    requestedOutputTokens: 500,
    outputReserve: 250,
    effectiveEnvelope: 750,
    softThreshold: 450,
    rebuildBudget: 90,
    replacementHardCap: 360,
    retainTokens: 165,
  })
  const normal = computePressureBudget(1_000_000, 8_192)
  assert.equal(normal.effectiveEnvelope, 991_808)
  assert.equal(normal.softThreshold, 595_084)
  assert.equal(normal.rebuildBudget, MAX_REBUILD_TOKENS)
  assert.equal(normal.replacementHardCap, Math.floor(0.8 * normal.softThreshold))
  assert.equal(normal.retainTokens, Math.floor(0.22 * normal.effectiveEnvelope))
  assert.throws(() => computePressureBudget(0, 1), /positive safe integer/)
  assert.throws(() => computePressureBudget(10, -1), /non-negative safe integer/)
})

test('six shares are 30/22/20/10/10/8 and integer apportionment always sums to B', () => {
  assert.deepEqual(SECTION_SHARES, { summary: 30, recentTurns: 22, userWords: 20, ledger: 10, spaces: 10, status: 8 })
  assert.deepEqual(SECTION_KEYS, ['summary', 'recentTurns', 'userWords', 'ledger', 'spaces', 'status'])
  assert.deepEqual(allocateShareBudgets(25_000), { summary: 7_500, recentTurns: 5_500, userWords: 5_000, ledger: 2_500, spaces: 2_500, status: 2_000 })
  for (let budget = 0; budget <= 2_000; budget += 1) {
    const shares = allocateShareBudgets(budget)
    assert.equal(Object.values(shares).reduce((sum, value) => sum + value, 0), budget)
    for (const key of SECTION_KEYS) assert.ok(shares[key] >= 0)
  }
})

test('CJK conservative floor is max(tokenMeter heuristic, 0.8 × CJK code points)', () => {
  const chinese = '中'.repeat(100)
  assert.equal(priceText(meter, chinese), 80)
  const ascii = 'a'.repeat(400)
  assert.equal(priceText(meter, ascii), meter.estimateMessage({ role: 'user', content: [{ type: 'text', text: ascii }] }))
  assert.equal(priceText(meter, '中a'.repeat(50)) >= 40, true)
  assert.equal(priceText(meter, '🙂'.repeat(20)), meter.estimateMessage({ role: 'user', content: [{ type: 'text', text: '🙂'.repeat(20) }] }))
})

test('budget trimming is measured, keeps surrogate pairs intact, and section markers stay bounded', () => {
  const text = '标题🙂' + '中'.repeat(500) + '尾'
  const trimmed = fitTextToBudget(meter, text, 120)
  assert.ok(priceText(meter, trimmed) <= 120)
  assert.equal(trimmed.includes('\uFFFD'), false)
  assert.match(trimmed, /按预算截断/)
  for (const [index, key] of SECTION_KEYS.entries()) {
    const body = `${key}：` + '证据😀'.repeat(100 + index)
    const budget = 110 + index * 13
    const section = fitSection(meter, key, body, budget)
    assert.ok(priceText(meter, section) <= budget)
    assert.match(section, new RegExp(`part="${key}"`))
    assert.ok(section.endsWith('</fishball-continuity-section>'))
  }
})

test('five handoff subsections are mandatory and summary trimming preserves the final retrieval block', () => {
  assert.equal(parseSummarySections(defaultSummary()).length, 5)
  const raw = [
    '### 1. 目标与原话指针',
    '甲'.repeat(3000),
    '### 2. 已完成与证据',
    '乙'.repeat(1500),
    '### 3. 进行中与写集合',
    '丙'.repeat(1000),
    '### 4. 等待与未验',
    '丁'.repeat(500),
    '### 5. 下一步与检索词',
    '检索词：CONTEXT_VERIFY_42 /compact continuity',
  ].join('\n')
  const fitted = fitSummaryToBudget(meter, raw, 420)
  assert.equal(fitted.trimmed, true)
  assert.ok(priceText(meter, fitted.text) <= 420)
  for (const heading of SUMMARY_HEADINGS) assert.ok(fitted.text.includes(heading))
  assert.match(fitted.text, /CONTEXT_VERIFY_42/)
  assert.match(fitted.text, /按摘要预算截断/)
  assert.doesNotMatch(fitted.text, /\*\*\*/)
  assert.throws(() => fitSummaryToBudget(meter, raw.replace('### 5. 下一步与检索词', '### 随便'), 2000), error => error.code === 'SUMMARY_SUBSECTIONS_MISSING')
})

test('six-section completeness rejects missing, empty, over-budget and trailing content', () => {
  const budgets = allocateShareBudgets(1_500)
  const text = SECTION_KEYS.map(key => fitSection(meter, key, `${key}：可核对内容`, budgets[key])).join('\n')
  const checked = verifySectionCompleteness(text, budgets, meter)
  assert.equal(checked.parts.length, 6)
  assert.ok(checked.totalTokens <= checked.budgetTokens)
  assert.throws(() => verifySectionCompleteness(text.replace(/<fishball-continuity-section part="status"[\s\S]*/, ''), budgets, meter), error => error.code === 'MISSING_SECTION')
  assert.throws(() => verifySectionCompleteness(text.replace('ledger：可核对内容', '   '), budgets, meter), error => error.code === 'EMPTY_SECTION')
  assert.throws(() => verifySectionCompleteness(text + '\nextra', budgets, meter), error => error.code === 'TRAILING_SECTION')
  const tiny = { ...budgets, status: 1 }
  assert.throws(() => verifySectionCompleteness(text, tiny, meter), error => error.code === 'SECTION_OVER_BUDGET')
})
