/**
 * The ask deck's pure model (client.asks-model.js) loaded in this realm through its chunk loader, over
 * client.asks-resources.js's ASKS_UI part. No DOM, no React, nothing of core runs.
 */
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { UI } from './ui-page.mjs'

const CHUNK = Object.freeze({ resources: 'client.asks-resources.js', model: 'client.asks-model.js' })
/** One chunk's part(kit): the chunk registers through window.__ModuleLoader__.load({factory}); factory() answers {part}. */
function partOf(file, kit) {
  let registered
  const window = { __ModuleLoader__: { load(entry) { registered = entry } } }
  vm.runInThisContext('(function (window) {' + readFileSync(UI.file(file), 'utf8') + '\n})', { filename: file })(window)
  return registered.factory(() => { throw new Error('fbtest: the chunk required a module') }).part(kit)
}
let resourcesOnce
let modelOnce
/** The resources part: ASKS_UI, LAYOUT, MOTION, HOVER, IMAGE, COPY. */
export const asksResources = () => (resourcesOnce ??= partOf(CHUNK.resources))
/** The model part: entriesOf, roundsOf, roundIdOf, queuedOf, viewerOf, wireAnswerOf, heldOf, answerBodyOf, … */
export const asksModel = () => (modelOnce ??= partOf(CHUNK.model, { ASKS_UI: asksResources().ASKS_UI }))
