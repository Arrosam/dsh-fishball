/**
 * The active setup wizard over a changing instance state (client.onboarding.js through client.js in
 * ./page.mjs), from the requirement: failed, disabled and stopped show the shared instance status
 * (with its reason; Retry for failed) above the step's content and no waiting text; ready and starting
 * show no status element, and starting shows the waiting text.
 *
 * Techniques: decision table over the five states on the first step; EP over the later steps (failed);
 * state transition failed → Retry → starting → ready on the same step. Blocked states before the
 * wizard is active are ONBOARD-UI-DT-02 (ui.test.mjs).
 */
import assert from 'node:assert/strict'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { INSTANCE_ROUTES, INSTANCE_STATUS, TERMINAL_INSTANCE_STATES, UI_ATTR, UI_STEP } from './constants.mjs'
import { advanceTo, openOnboardingPage } from './page.mjs'

const { attr, ready, starting, failed } = INSTANCE_STATUS
/** The first element of each step's own content. */
const CONTENT = Object.freeze({ [UI_STEP.fishballModel]: UI_ATTR.syncButton, [UI_STEP.memory]: UI_ATTR.memoryItem, [UI_STEP.welcome]: UI_ATTR.welcome })
/** Status polls that start after a change: when the second starts, the first one's answer is in. */
const POLLS = 2

const statusOf = (state) => ({ state, code: TERMINAL_INSTANCE_STATES.includes(state) ? INSTANCE_STATUS.code : null, detail: null, notice: null, busy: false })

/** The instance turns to `state` and the page has seen it. */
async function turnTo(page, state) {
  page.world.status = statusOf(state)
  page.world.state = { ...page.world.state, childReady: state === ready }
  const polls = () => page.requestsOf('GET', INSTANCE_ROUTES.status).length
  const before = polls()
  await page.until(() => polls() >= before + POLLS)
}

/** The active wizard on `step`, its instance ready. */
async function wizardOn(t, sdk, step) {
  const page = await openOnboardingPage(t, sdk, {
    respond: (method, pathname, body, world) => {
      if (method !== 'POST' || pathname !== INSTANCE_ROUTES.retry) return undefined
      world.status = statusOf(starting)
      return world.status
    },
  })
  await page.mountGate()
  await advanceTo(page, step)
  return page
}

function assertBlocked(page, step, state) {
  assert.equal(page.byAttr(UI_ATTR.step, step).length, 1, 'the wizard left its step')
  assert.equal(page.byAttr(attr.state, state).length, 1, 'no instance status in the wizard: ' + page.text())
  const order = page.find((n) => n.props[attr.state] !== undefined || n.props[CONTENT[step]] !== undefined)
  assert.equal(order[0].props[attr.state], state, 'the status is not above the step\'s content')
  assert.match(page.text(), INSTANCE_STATUS.reason)
  assert.doesNotMatch(page.text(), INSTANCE_STATUS.waiting)
  assert.equal(page.byAttr(attr.retry).length, state === failed ? 1 : 0, 'Retry buttons')
}

function assertUnblocked(page, step, waiting) {
  assert.equal(page.byAttr(UI_ATTR.step, step).length, 1, 'the wizard left its step')
  assert.equal(page.byAttr(attr.state).length, 0, 'an instance status element is shown')
  assert.equal(INSTANCE_STATUS.waiting.test(page.text()), waiting, page.text())
}

eachSdk((sdk) => {
  for (const state of TERMINAL_INSTANCE_STATES) {
    caseTest(sdk, 'ONBOARD-STATUS-DT-01', state, 'the active wizard shows the instance status and its reason above the step, without the waiting text', async (t) => {
      const page = await wizardOn(t, sdk, UI_STEP.fishballModel)
      await turnTo(page, state)
      assertBlocked(page, UI_STEP.fishballModel, state)
      assert.deepEqual(page.world.errors, [])
    })
  }
  for (const [state, waiting] of [[ready, false], [starting, true]]) {
    caseTest(sdk, 'ONBOARD-STATUS-DT-02', state, 'no status element in the wizard; waiting text: ' + waiting, async (t) => {
      const page = await wizardOn(t, sdk, UI_STEP.fishballModel)
      await turnTo(page, state)
      assertUnblocked(page, UI_STEP.fishballModel, waiting)
    })
  }
  for (const step of [UI_STEP.memory, UI_STEP.welcome]) {
    caseTest(sdk, 'ONBOARD-STATUS-EP-03', step, 'a failed instance shows its status above the later steps too', async (t) => {
      const page = await wizardOn(t, sdk, step)
      await turnTo(page, failed)
      assertBlocked(page, step, failed)
    })
  }
  caseTest(sdk, 'ONBOARD-STATUS-ST-04', 'failed, Retry, starting, ready', 'Retry posts the retry; the status goes once it starts, and the ready wizard is still on its step', async (t) => {
    const page = await wizardOn(t, sdk, UI_STEP.memory)
    await turnTo(page, failed)
    const [retry] = page.byAttr(attr.retry)
    assert.ok(retry, 'no Retry in the wizard')
    await page.press(retry)
    assert.equal(page.requestsOf('POST', INSTANCE_ROUTES.retry).length, 1)
    await page.until(() => page.byAttr(attr.state).length === 0)
    await turnTo(page, ready)
    assertUnblocked(page, UI_STEP.memory, false)
    assert.deepEqual(page.world.errors, [])
  })
})
