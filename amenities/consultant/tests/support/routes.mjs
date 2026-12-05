/**
 * Saved model routes and how the consultant reads them, shared by the request suite (consultant_ask)
 * and the settings-page suite, so the page and the consultant are held to one table.
 */
export const ROUTE = Object.freeze({ provider: 'review-provider', model: 'review-model' })
const PAD = '  '
const EFFORT = 'high'
/** Saved values the consultant cannot run: unset, empty, the retired string form, partial, wrong types. */
export const INCOMPLETE_ROUTES = Object.freeze([undefined, {}, ROUTE.provider + '/' + ROUTE.model, { provider: ROUTE.provider }, { model: ROUTE.model },
  { provider: 1, model: ROUTE.model }, { ...ROUTE, reasoningEffort: 5 }])
/** [saved, as run]: trimmed, a blank effort omitted. */
export const NORMALIZED_ROUTES = Object.freeze([
  [{ provider: PAD + ROUTE.provider + PAD, model: PAD + ROUTE.model, reasoningEffort: EFFORT + PAD }, { ...ROUTE, reasoningEffort: EFFORT }],
  [{ ...ROUTE, reasoningEffort: PAD }, ROUTE],
])
