/**
 * What hooks see and what they may answer (design note "Boundary", "Validation and isolation"):
 * dispatch steps 1–4 (name, input schema, payload rules) refuse before any hook, so hooks never see
 * invalid input; arguments a `before` returns are checked again against K1's input schema and payload
 * rules, and an answer a hook or replacement returns must fit K1's output schema. A value that fails
 * is a hook failure (here with `failure: 'closed'`, so it shows as `operation-failed`; the open
 * policy's fallback is isolation.test.mjs's). A value that passes is used as it is.
 * Techniques: Equivalence Partitioning (valid / schema-invalid / payload-invalid arguments; valid
 * success / valid refusal / invalid answer), Boundary Value Analysis (one item over the input limit).
 */
import assert from 'node:assert/strict'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FIXTURE, K1, OVERRIDE } from './constants.mjs'
import { assertOperationFailed, overrideCase, overridesWorld, staging, startArgs, wrapping } from './world.mjs'

const ID = Object.freeze({ input: 'OVR-VAL-INPUT', args: 'OVR-VAL-ARGS', answer: 'OVR-VAL-ANSWER' })
const { named, start } = FIXTURE.tool
const { REFUSAL } = K1
const closed = Object.freeze({ failure: OVERRIDE.failure.closed })

/** EP: calls refused before any hook: [label, tool, args, code]. */
const REFUSED_INPUT = Object.freeze([
  ['set_name name of the wrong type', named, { name: 5 }, REFUSAL.invalidArguments],
  ['set_name with an undeclared argument', named, { name: FIXTURE.name, extra: true }, REFUSAL.invalidArguments],
  ['set_name with no name', named, {}, REFUSAL.invalidArguments],
  ['session_start with an empty folder (payload rule)', start, startArgs({ folder: '' }), REFUSAL.invalidArguments],
  ['session_start with an empty preset (payload rule)', start, startArgs({ preset: '' }), REFUSAL.invalidArguments],
  ['session_start over the tool-input element limit', start, startArgs({ attachments: Array.from({ length: FIXTURE.overLimitItems }, (_, i) => String(i)) }), REFUSAL.limitExceeded],
])

/** EP over what a before hook returns: [label, tool, returned args, accepted]. */
const BEFORE_RETURNS = Object.freeze([
  ['set_name: a valid name', named, { name: FIXTURE.inner }, true],
  ['set_name: name null (the schema allows it)', named, { name: null }, true],
  ['set_name: name of the wrong type', named, { name: 5 }, false],
  ['set_name: an undeclared argument', named, { name: FIXTURE.inner, extra: 1 }, false],
  ['set_name: no name', named, {}, false],
  ['set_name: null instead of arguments', named, null, false],
  ['set_name: a string instead of arguments', named, FIXTURE.inner, false],
  ['session_start: an empty folder (payload rule)', start, startArgs({ folder: '' }), false],
  ['session_start: an empty model (payload rule)', start, startArgs({ model: '' }), false],
  ['session_start: another title', start, startArgs({ title: FIXTURE.inner }), true],
])

/**
 * EP over what an after hook returns for set_name: [label, answer, accepted]. A refusal's optional
 * `message` is left out: the envelope step (dispatch step 5/6, unchanged) decides which refusal
 * fields reach the client, for a body's answer as for a hook's.
 */
const AFTER_RETURNS = Object.freeze([
  ['another name', { ok: true, name: FIXTURE.inner }, true],
  ['a K1 refusal', { ok: false, code: REFUSAL.forbidden }, true],
  ['success without name', { ok: true }, false],
  ['success with an undeclared field', { ok: true, name: FIXTURE.inner, extra: 1 }, false],
  ['name of the wrong type', { ok: true, name: 5 }, false],
  ['no ok', { name: FIXTURE.inner }, false],
  ['null', null, false],
  ['a string', FIXTURE.inner, false],
])

forEachVersion((sdk) => {
  for (const [label, tool, args, code] of REFUSED_INPUT) {
    overrideCase(sdk, ID.input, label, `${label} → ${code} before any hook: no before, replace, after or stage runs, the body is not reached`, async (t) => {
      const world = await overridesWorld(t, sdk)
      await world.add(FIXTURE.pkg.alpha, (c) => [wrapping(world, c.namespace, { tool }), staging(world, c.namespace)].filter((def, i) => i === 0 || tool === start))
      const answer = await world.answer(tool, args)
      assert.deepEqual([answer.ok, answer.code], [false, code], JSON.stringify(answer).slice(0, 300))
      assert.deepEqual(world.trace(), [])
      assert.deepEqual([world.ports.setNames, world.ports.starts], [[], []])
    })
  }

  for (const [label, tool, returned, accepted] of BEFORE_RETURNS) {
    overrideCase(sdk, ID.args, label, `before returns ${label} → ${accepted ? 'the body runs on it' : 'a hook failure (closed: operation-failed), the body not run on it'}`, async (t) => {
      const world = await overridesWorld(t, sdk)
      await world.add(FIXTURE.pkg.alpha, () => [{ tool, before: () => structuredClone(returned), ...closed }])
      const answer = await world.answer(tool, tool === named ? { name: FIXTURE.name } : startArgs())
      const received = tool === named ? world.ports.setNames.map((s) => ({ name: s.name })) : world.ports.starts.map((s) => s.args)
      if (accepted) {
        assert.equal(answer.ok, true, JSON.stringify(answer))
        assert.deepEqual(received, [returned])
      } else {
        assertOperationFailed(answer)
        assert.ok(!received.some((r) => JSON.stringify(r) === JSON.stringify(returned)), 'the body ran on refused arguments')
      }
    })
  }

  for (const [label, returned, accepted] of AFTER_RETURNS) {
    overrideCase(sdk, ID.answer, 'after ' + label, `after returns ${label} → ${accepted ? 'answered as it is' : 'a hook failure (closed: operation-failed)'}`, async (t) => {
      const world = await overridesWorld(t, sdk)
      await world.add(FIXTURE.pkg.alpha, () => [{ tool: named, after: () => structuredClone(returned), ...closed }])
      const result = await world.call(named, { name: FIXTURE.name })
      if (!accepted) return assertOperationFailed(result.structuredContent)
      assert.deepEqual(result.structuredContent, returned)
      assert.equal(result.isError, returned.ok !== true)
    })
  }

  for (const [label, returned, accepted] of AFTER_RETURNS) {
    overrideCase(sdk, ID.answer, 'replace ' + label, `a replacement answering ${label} (no next) → ${accepted ? 'answered as it is, the built-in never run' : 'a hook failure (closed: operation-failed)'}`, async (t) => {
      const world = await overridesWorld(t, sdk)
      await world.add(FIXTURE.pkg.alpha, () => [{ tool: named, replace: () => structuredClone(returned), ...closed }])
      const answer = await world.answer(named, { name: FIXTURE.name })
      if (!accepted) return assertOperationFailed(answer)
      assert.deepEqual(answer, returned)
      assert.deepEqual(world.ports.setNames, [])
    })
  }
})
