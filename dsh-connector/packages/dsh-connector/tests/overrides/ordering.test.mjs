/**
 * Ordering and what a hook sees (design note "Ordering and ownership", "Definition", "Boundary"):
 * overrides of one tool run in namespace code-point order, never load order; `before` outer → inner,
 * the body, `after` inner → outer; the body is the first enabled replacement, else the built-in;
 * stages of every enabled override run in namespace order, after the session is managed and before
 * its first message. Without overrides, and for tools/list and contributed tools, nothing changes.
 * Techniques: Use Case (the main flows), Equivalence Partitioning (wrap / replace / stage, next with
 * and without arguments), Decision Table (replacement count × wrap).
 */
import assert from 'node:assert/strict'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FIXTURE, K1, K2, OVERRIDE, WAIT } from './constants.mjs'
import {
  P, Q, afterName, beforeName, overrideCase, overridesWorld, replacing, staging, startArgs, tagAfter, tagBefore, wrapping,
} from './world.mjs'

const ID = Object.freeze({ uc: 'OVR-ORD-UC', ep: 'OVR-ORD-EP', dt: 'OVR-ORD-DT', stage: 'OVR-ORD-STAGE' })
const { named, start, listed } = FIXTURE.tool
const NAME = FIXTURE.name
const nameArgs = (name = NAME) => ({ name })
const { mark } = FIXTURE

/** Adds the packages `pkgs` in that order, each with the definition(s) `definitions(world, namespace)`. */
async function plugins(world, pkgs, definitions) {
  const added = []
  for (const pkg of pkgs) added.push(await world.add(pkg, (c) => [definitions(world, c.namespace)].flat()))
  return added
}

forEachVersion((sdk) => {
  overrideCase(sdk, ID.uc, 'wrap order', 'three wraps loaded in reverse namespace order: before hooks outer → inner and after hooks inner → outer by namespace code points; the built-in sees the innermost arguments', async (t) => {
    const world = await overridesWorld(t, sdk)
    await plugins(world, FIXTURE.pkg.order, wrapping)
    const ns = FIXTURE.orderedNamespaces
    const answer = await world.answer(named, nameArgs())
    const inner = beforeName(NAME, ...ns)
    assert.deepEqual(world.ports.setNames, [{ principalKey: P.principalKey, name: inner }])
    assert.deepEqual(answer, { ok: true, name: afterName(inner, ...[...ns].reverse()) })
    assert.deepEqual(world.trace(), [...ns.map((n) => 'before:' + n), ...[...ns].reverse().map((n) => 'after:' + n)])
  })

  overrideCase(sdk, ID.uc, 'order is not load order', 'the same wraps loaded in the other order answer exactly the same', async (t) => {
    const answers = []
    for (const pkgs of [FIXTURE.pkg.order, [...FIXTURE.pkg.order].reverse()]) {
      const world = await overridesWorld(t, sdk)
      await plugins(world, pkgs, wrapping)
      answers.push({ answer: await world.answer(named, nameArgs()), trace: world.trace() })
    }
    assert.deepEqual(answers[0], answers[1])
  })

  // call.args is asserted in the before hook only: the note does not say whether a later hook's call.args shows earlier hooks' changes.
  overrideCase(sdk, ID.ep, 'hook view', 'a hook sees call = {tool, args, principal: {key, name}, signal}: the tool name, the validated arguments, the caller\'s principal key and current name, an AbortSignal', async (t) => {
    const world = await overridesWorld(t, sdk)
    await world.add(FIXTURE.pkg.alpha, (c) => [wrapping(world, c.namespace)])
    await world.answer(named, nameArgs(), { pair: Q })
    const [before, after] = world.journal
    assert.deepEqual(before.call.args, nameArgs())
    for (const { call } of [before, after]) {
      assert.equal(call.tool, named)
      assert.deepEqual(call.principal, { key: Q.principalKey, name: Q.name })
      assert.ok(call.signal instanceof AbortSignal, 'call.signal is not an AbortSignal')
    }
    assert.deepEqual(before.args, nameArgs())
    assert.deepEqual(after.answer, { ok: true, name: beforeName(NAME, world.journal[0].tag) })
  })

  overrideCase(sdk, ID.ep, 'undefined keeps', 'before → undefined keeps the arguments and after → undefined keeps the answer', async (t) => {
    const world = await overridesWorld(t, sdk)
    await world.add(FIXTURE.pkg.alpha, () => [{ tool: named, before: () => undefined, after: () => undefined }])
    assert.deepEqual(await world.answer(named, nameArgs()), { ok: true, name: NAME })
    assert.deepEqual(world.ports.setNames.map((s) => s.name), [NAME])
  })

  overrideCase(sdk, ID.ep, 'only before / only after', 'a before-only override changes the arguments only; an after-only override changes the answer only', async (t) => {
    const world = await overridesWorld(t, sdk)
    const { namespace: alpha } = await world.add(FIXTURE.pkg.alpha, (c) => [{ tool: named, before: tagBefore(world, c.namespace) }])
    const { namespace: beta } = await world.add(FIXTURE.pkg.beta, (c) => [{ tool: named, after: tagAfter(world, c.namespace) }])
    assert.deepEqual(await world.answer(named, nameArgs()), { ok: true, name: afterName(beforeName(NAME, alpha), beta) })
    assert.deepEqual(world.ports.setNames.map((s) => s.name), [beforeName(NAME, alpha)])
  })

  overrideCase(sdk, ID.dt, 'replace inside wraps', 'a wrap of a later namespace still wraps the replacement of an earlier one: before:wrap, replace, built-in once, after:wrap', async (t) => {
    const world = await overridesWorld(t, sdk)
    const [a] = await plugins(world, [FIXTURE.pkg.alpha], (w, ns) => [replacing(w, ns)])
    const [b] = await plugins(world, [FIXTURE.pkg.beta], wrapping)
    const answer = await world.answer(named, nameArgs())
    const inner = beforeName(NAME, b.namespace)
    assert.deepEqual(world.trace(), ['before:' + b.namespace, 'replace:' + a.namespace, 'after:' + b.namespace])
    assert.deepEqual(world.ports.setNames.map((s) => s.name), [inner])
    assert.deepEqual(answer, { ok: true, name: afterName(inner + mark.replaced + a.namespace, b.namespace) })
  })

  overrideCase(sdk, ID.dt, 'two replacements', 'two replacements: the first in namespace order is the body (loaded last); the other never runs and is listed shadowed', async (t) => {
    const world = await overridesWorld(t, sdk)
    const [b] = await plugins(world, [FIXTURE.pkg.beta], (w, ns) => [replacing(w, ns, { next: false })])
    const [a] = await plugins(world, [FIXTURE.pkg.alpha], (w, ns) => [replacing(w, ns, { next: false })])
    assert.deepEqual(await world.answer(named, nameArgs()), { ok: true, name: a.namespace })
    assert.deepEqual(world.trace(), ['replace:' + a.namespace])
    assert.deepEqual(world.ports.setNames, [], 'the built-in ran beside a replacement that never called next')
    assert.equal(world.listed(a.idOf(named)).state, OVERRIDE.state.active)
    assert.equal(world.listed(b.idOf(named)).state, OVERRIDE.state.shadowed)
    assert.deepEqual([world.listed(a.idOf(named)).mode, world.listed(b.idOf(named)).mode], [OVERRIDE.mode.replace, OVERRIDE.mode.replace])
  })

  overrideCase(sdk, ID.ep, 'next() / next(args)', 'next() runs the built-in on the current arguments; next(args) on the given ones; either answers the built-in\'s answer', async (t) => {
    const world = await overridesWorld(t, sdk)
    const seen = []
    await world.add(FIXTURE.pkg.alpha, () => [{
      tool: named,
      async replace(args, call, next) {
        seen.push(await next(args.name === NAME ? undefined : { name: FIXTURE.inner }))
        return seen.at(-1)
      },
    }])
    assert.deepEqual(await world.answer(named, nameArgs()), { ok: true, name: NAME })
    assert.deepEqual(await world.answer(named, nameArgs(FIXTURE.inner + 'x')), { ok: true, name: FIXTURE.inner })
    assert.deepEqual(world.ports.setNames.map((s) => s.name), [NAME, FIXTURE.inner])
    assert.deepEqual(seen, [{ ok: true, name: NAME }, { ok: true, name: FIXTURE.inner }])
  })

  overrideCase(sdk, ID.ep, 'answer is K1\'s', 'what a hook answers is the call\'s structured answer: the envelope carries it, isError follows ok', async (t) => {
    const world = await overridesWorld(t, sdk)
    await world.add(FIXTURE.pkg.alpha, (c) => [wrapping(world, c.namespace)])
    const result = await world.call(named, nameArgs())
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
    assert.equal(result.isError, false)
  })

  overrideCase(sdk, ID.uc, 'no overrides', 'with the overrides port and no override: every answer equals the core tools\' answer without the port', async (t) => {
    const world = await overridesWorld(t, sdk)
    for (const [tool, args] of [[named, nameArgs()], [named, { name: 5 }], [listed, {}], [FIXTURE.contributed.name, {}]]) {
      assert.deepEqual(await world.answer(tool, args), await world.plainAnswer(tool, args), tool + ' ' + JSON.stringify(args))
    }
  })

  overrideCase(sdk, ID.ep, 'tools/list', 'tools/list is K1\'s TOOLS then the contributed tools, the same before and after overrides of several tools are registered', async (t) => {
    const world = await overridesWorld(t, sdk)
    const before = await world.toolsList()
    await world.add(FIXTURE.pkg.alpha, (c) => [replacing(world, c.namespace), { tool: listed, after: () => ({ ok: true, workspaces: [] }) }, staging(world, c.namespace)])
    assert.deepEqual(await world.toolsList(), before)
    assert.deepEqual(before.tools.slice(0, K1.TOOLS.length).map((tool) => tool.name), [...K1.TOOL_NAMES])
    assert.deepEqual(before.tools.slice(K1.TOOLS.length).map((tool) => tool.name), [FIXTURE.contributed.name])
  })

  overrideCase(sdk, ID.ep, 'other tools and contributed tools', 'an override of set_name leaves workspaces_list and a contributed tool untouched (no hook runs for them)', async (t) => {
    const world = await overridesWorld(t, sdk)
    await world.add(FIXTURE.pkg.alpha, (c) => [wrapping(world, c.namespace)])
    assert.deepEqual(await world.answer(listed, {}), { ok: true, workspaces: [{ ...FIXTURE.workspace }] })
    assert.deepEqual(await world.answer(FIXTURE.contributed.name, {}), { ok: true, value: FIXTURE.contributed.value })
    assert.deepEqual(world.trace(), [])
  })

  overrideCase(sdk, ID.stage, 'after managed, before the first message', 'afterManaged({sessionId, managed: true}, call) runs once the caller manages the session and before its first message, even when it takes a while', async (t) => {
    const world = await overridesWorld(t, sdk)
    await world.add(FIXTURE.pkg.alpha, (c) => [staging(world, c.namespace, { hold: WAIT.stageHoldMs })])
    const answer = await world.answer(start, startArgs())
    assert.equal(answer.ok, true, JSON.stringify(answer))
    const [entry] = world.journal
    assert.deepEqual(entry.input, { sessionId: answer.sessionId, managed: true })
    assert.deepEqual([entry.manager, entry.firstMessageSent], [P.principalKey, false])
    assert.deepEqual([entry.call.tool, entry.call.args, entry.call.principal], [start, startArgs(), { key: P.principalKey, name: P.name }])
    assert.deepEqual(world.ports.firstMessages, [answer.sessionId])
  })

  overrideCase(sdk, ID.stage, 'managed false', 'a session another principal already manages: the stage still runs with managed: false and the start answers managed: false', async (t) => {
    const world = await overridesWorld(t, sdk)
    await world.add(FIXTURE.pkg.alpha, (c) => [staging(world, c.namespace)])
    const sessionId = world.nextSessionId()
    await world.ports.managed.manage(sessionId, Q.principalKey)
    const answer = await world.answer(start, startArgs())
    assert.deepEqual([answer.ok, answer.managed], [true, false])
    assert.deepEqual(world.journal.map((e) => e.input), [{ sessionId, managed: false }])
  })

  overrideCase(sdk, ID.stage, 'namespace order', 'the stages of every enabled override run in namespace code-point order, whatever the load order', async (t) => {
    const world = await overridesWorld(t, sdk)
    await plugins(world, FIXTURE.pkg.order, (w, ns) => [staging(w, ns)])
    assert.equal((await world.answer(start, startArgs())).ok, true)
    assert.deepEqual(world.trace(), FIXTURE.orderedNamespaces.map((ns) => OVERRIDE.stage.afterManaged + ':' + ns))
  })

  overrideCase(sdk, ID.stage, 'stage with before', 'one override with before and the stage: before changes the start\'s title, then the stage runs on the session it made and its call.args are the arguments the body ran with', async (t) => {
    const world = await overridesWorld(t, sdk)
    const title = FIXTURE.start.title + mark.before
    await world.add(FIXTURE.pkg.alpha, (c) => [staging(world, c.namespace, { extra: { before: (args) => ({ ...args, title }) } })])
    const answer = await world.answer(start, startArgs())
    assert.deepEqual(world.ports.starts.map((s) => s.args.title), [title])
    assert.deepEqual(world.journal.map((e) => e.input), [{ sessionId: answer.sessionId, managed: true }])
    assert.deepEqual(world.journal.map((e) => e.call.args), [startArgs({ title })])
  })

  overrideCase(sdk, ID.stage, 'next(args) and the stage', 'a replacement of session_start that calls next(args): the stage\'s call.args are those arguments', async (t) => {
    const world = await overridesWorld(t, sdk)
    const title = FIXTURE.start.title + mark.replaced
    await world.add(FIXTURE.pkg.alpha, (c) => [staging(world, c.namespace, { extra: { replace: (args, call, next) => next({ ...args, title }) } })])
    assert.equal((await world.answer(start, startArgs())).ok, true)
    assert.deepEqual(world.journal.map((e) => e.call.args), [startArgs({ title })])
  })

  overrideCase(sdk, ID.stage, 'shadowed replacement', 'a shadowed replacement is inactive as a whole: its stage does not run; the active replacement\'s and a wrap\'s stages do', async (t) => {
    const world = await overridesWorld(t, sdk)
    const replace = (args, call, next) => next()
    const [a, b, c] = await plugins(world, [FIXTURE.pkg.alpha, FIXTURE.pkg.beta, FIXTURE.pkg.gamma], (w, ns) => staging(w, ns, { extra: ns === K2.namespaceOf(FIXTURE.pkg.gamma) ? {} : { replace } }))
    assert.equal(world.listed(b.idOf(start)).state, OVERRIDE.state.shadowed)
    assert.equal((await world.answer(start, startArgs())).ok, true)
    assert.deepEqual(world.trace(), [a, c].map((x) => OVERRIDE.stage.afterManaged + ':' + x.namespace))
  })
})
