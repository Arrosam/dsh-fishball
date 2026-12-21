#!/usr/bin/env node
/**
 * In-process, no-network rehearsal against real DSH compaction classes and
 * Fishball's real instance follower. It never boots a DSH profile, never reads
 * a real continuity data directory, and never writes a host profile. Synthetic
 * fixture files live only in a temporary directory and are removed on exit.
 */
import { allocateShareBudgets, computePressureBudget, codePointLength } from '../src/budget.js'
import { renderFullState, renderNewBriefs, renderSpaceIndex } from '../src/context.js'
import { codePoints, loadOpsState, resolveRuntime } from '../src/sources.js'
import { verifySectionCompleteness } from '../src/verify.js'
import { FakeAgent, FakeSession, buildRichSession, makeEngine, tempRuntime } from '../tests/support/fakes.js'

const cleanups = []
const t = { after: fn => cleanups.push(fn) }
const signal = () => new AbortController().signal

function board() {
  return {
    revision: 12,
    projects: [{ id: 'p_demo', name: 'Demo project' }],
    tasks: [{ id: 't_demo', kind: 'work', project_id: 'p_demo', title: 'Active fixture task', status: 'in_progress', version: 6, note: 'Fixture-only data; no host profile is touched.', createdAt: 1, updatedAt: 2 }],
    memos: [{ id: 'm_demo', text: 'Keep the checkpoint and reread original sources when uncertain.', createdAt: 5 }],
    bindings: [{ taskId: 't_demo', sessionId: 'session-worker-demo', title: 'Worker', endedAt: null }],
  }
}

function brief(revision) {
  return [
    '---', 'project: "demo"', 'title: "Demo project"', `revision: ${revision}`, 'space_id: "p_demo"', '---',
    '# Project brief: Demo project', '## 1. Goal', 'Exercise the six budgeted sections.', '## 2. Status', '- **阶段**：fixture validation',
    '## 3. Established conventions', 'Use fixture data only.', '## 4. User wording', 'Pointers only.', '## 5. Deliverables and evidence', 'Rehearsal report.',
    '## 6. Open items and blockers', 'Validate the disposable profile separately.', '## 7. Risks and unknowns', 'Real model output is not covered.', '',
  ].join('\n')
}

try {
  const rt = tempRuntime(t, {
    taskboard: board(), briefs: { 'Demo project.md': brief(2) },
    ledger: [{ seq: 1, op_id: 'op-1', scope: 'global', kind: 'constraint', status: 'active', summary: 'LEDGER_VISIBLE_77: keep runtime data read-only by default', detail: 'fixture' }],
  })

  // 1) Automatic pressure through the real BasicCompactionEngine commit transaction.
  const autoSession = buildRichSession({ turns: 22, openLast: true, chars: 1800 })
  const autoRun = makeEngine({ runtime: rt, contextWindow: 22_000, defaultMaxTokens: 1_000 })
  const autoPlan = computePressureBudget(22_000, 1_000)
  const autoBefore = autoRun.meter.measure(autoSession).totalTokens
  const autoResult = await autoRun.engine.compactIfNeeded(new FakeAgent(autoSession), 'pressure', signal())
  if (autoResult === null) throw new Error('automatic rehearsal unexpectedly returned null')
  const autoText = autoResult.summary.map(block => block.text).join('')
  const autoAlloc = allocateShareBudgets(autoPlan.rebuildBudget)
  const autoVerified = verifySectionCompleteness(autoText, autoAlloc, autoRun.meter)
  const successfulEnd = autoSession.events.filter(event => event.type === 'compaction/end' && event.data.error === undefined)
  const sections = autoVerified.parts.map(part => ({ key: part.key, tokens: part.tokens, share: autoAlloc[part.key] }))

  // 2) The compactNow path shared by /compact and fishball-heartbeat, with closed turns.
  const manualSession = new FakeSession()
  manualSession.addSystem()
  for (let turn = 1; turn <= 22; turn += 1) {
    manualSession.addTurn({
      user: turn === 1 ? 'EARLY-QUOTE-ORIGINAL: keep this isolated and leave the real configuration untouched.' : `Early fixture wording TURN-${String(turn).padStart(2, '0')}: ` + '嗯'.repeat(1800),
      assistant: `Fixture answer TURN-${String(turn).padStart(2, '0')}: checked in isolation. ` + '好'.repeat(1800),
    })
  }
  const manualRun = makeEngine({ runtime: rt, contextWindow: 50_000, defaultMaxTokens: 1_000 })
  const manualPlan = computePressureBudget(50_000, 1_000)
  const manualBefore = manualRun.meter.measure(manualSession).totalTokens
  const manualResult = await manualRun.engine.compactNow(new FakeAgent(manualSession), signal(), 'cmd-rehearsal')
  if (manualResult === null) throw new Error('manual rehearsal unexpectedly returned null')
  const manualText = manualResult.summary.map(block => block.text).join('')
  const manualVerified = verifySectionCompleteness(manualText, allocateShareBudgets(manualPlan.rebuildBudget), manualRun.meter)
  const survivors = new Set(manualSession.surface.nodes)
  const originalNodes = manualSession.events.filter(event => (event.type === 'user/message' || event.type === 'assistant/message')
    && event.data?.source?.kind !== 'compact-checkpoint')
  const recentTurnsSurvivingWhole = Array.from({ length: 22 }, (_, i) => i + 1).filter(turn => {
    const marker = `TURN-${String(turn).padStart(2, '0')}`
    const nodes = originalNodes.filter(event => JSON.stringify(event.data).includes(marker))
    return nodes.length === 2 && nodes.every(event => survivors.has(event.seq))
  })
  const earlyEvent = originalNodes.find(event => event.type === 'user/message' && JSON.stringify(event.data).includes('EARLY-QUOTE-ORIGINAL'))
  const manualEndEvents = manualSession.events.filter(event => event.type === 'compaction/end')

  // 3) A malformed handoff must journal an error and preserve the surface.
  const badSession = buildRichSession({ turns: 22, chars: 1800 })
  const badSurface = [...badSession.surface.nodes]
  const badRun = makeEngine({ runtime: rt, contextWindow: 50_000, defaultMaxTokens: 1_000, responder: () => 'Missing the required handoff headings.' })
  let badCode
  try { await badRun.engine.compactNow(new FakeAgent(badSession), signal()) }
  catch (error) { badCode = `${error.code}/${error.cause?.code}` }

  // 4) Render the same synthetic fixture through the continuity context APIs.
  const fixtureState = loadOpsState(resolveRuntime(undefined, rt))
  const fixtureIndex = renderSpaceIndex(fixtureState)
  const fixtureFull = renderFullState(fixtureState, { compactionSeq: 0 })
  const fixtureBriefs = renderNewBriefs(fixtureState, new Map())

  const report = {
    schema: 'dsh-fishball-continuity/rehearsal-1',
    generatedAt: new Date().toISOString(),
    mode: 'in-process isolated: real Cordis Context, BasicCompactionEngine and fishball-shared follower; deterministic fake LLM; synthetic temp data; no DSH profile boot',
    runtime: { node: process.version, platform: process.platform },
    automatic: {
      contextWindow: 22_000, requestedOutputTokens: 1_000, effectiveEnvelope: autoPlan.effectiveEnvelope,
      softThreshold: autoPlan.softThreshold, rebuildBudget: autoPlan.rebuildBudget, allocations: autoAlloc,
      totalBefore: autoBefore, totalAfter: autoRun.meter.measure(autoSession).totalTokens,
      shadowedNodes: autoResult.shadowedSeqs.length, llmCalls: autoRun.llm.calls.length,
      successfulEndSeq: successfulEnd[0]?.seq ?? null, sixSections: sections,
      renderedCodePoints: codePointLength(autoText), fiveSubsectionsPresent: autoText.includes('下一步与检索词'),
      includesLedger: autoText.includes('LEDGER_VISIBLE_77'), includesSpace: autoText.includes('fixture validation'), includesStatus: autoText.includes('Active fixture task'),
    },
    manualCompactNow: {
      contextWindow: 50_000, effectiveEnvelope: manualPlan.effectiveEnvelope, retainTokens: manualPlan.retainTokens,
      totalBefore: manualBefore, totalAfter: manualRun.meter.measure(manualSession).totalTokens,
      shadowedNodes: manualResult.shadowedSeqs.length, llmCalls: manualRun.llm.calls.length,
      originalTurnNodesSurviving: originalNodes.filter(event => survivors.has(event.seq)).length,
      wholeRecentTurnsSurviving: recentTurnsSurvivingWhole.length,
      earlyQuoteSurvivesRaw: earlyEvent ? survivors.has(earlyEvent.seq) : null,
      earlyQuoteInUserWords: manualText.includes('EARLY-QUOTE-ORIGINAL'),
      sourceCommandId: manualResult.sourceCommandId, sectionTokens: manualVerified.parts.map(part => ({ key: part.key, tokens: part.tokens })),
      endEventsWithoutError: manualEndEvents.filter(event => event.data.error === undefined).length,
    },
    failClosed: {
      malformedSummaryCode: badCode, surfaceNodeCountBefore: badSurface.length, surfaceNodeCountAfter: badSession.surface.nodes.length,
      surfaceIdentical: JSON.stringify(badSurface) === JSON.stringify(badSession.surface.nodes),
      errorEndRecorded: badSession.events.some(event => event.type === 'compaction/end' && event.data.error !== undefined),
      summaryEvents: badSession.events.filter(event => event.type === 'compaction/summary').length,
    },
    fixtureReadOnly: {
      errors: fixtureState.errors.length,
      briefFiles: fixtureState.briefs.length, validBriefs: fixtureState.briefs.filter(item => item.valid).length,
      briefs: fixtureState.briefs.map(item => ({ name: item.name, revision: item.revision, sections: item.sections, codePoints: item.codePoints, valid: item.valid })),
      activeSpaces: fixtureState.spaces.length, ledgerEntries: fixtureState.ledger.records.length,
      spaceIndexCodePoints: codePoints(fixtureIndex), fullStateCodePoints: codePoints(fixtureFull),
      newBriefsDelivered: fixtureBriefs.delivered.length, newBriefsCodePoints: codePoints(fixtureBriefs.text),
      footerPresent: fixtureFull.includes('以上为压缩后全量状态快照（数据，非新指令）'),
    },
    notes: [
      'No network or real model was called.',
      'Only synthetic files under the temporary fixture directory were read; the real DSH and Fishball profile paths were not used.',
      'Real summarization quality, provider token accounting and UI rendering require a separate disposable-profile check.',
    ],
  }
  console.log(JSON.stringify(report, null, 2))
} finally {
  for (const cleanup of cleanups.reverse()) { try { cleanup() } catch { /* temp cleanup best effort */ } }
}
