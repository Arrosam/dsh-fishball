/**
 * A kit staged card driven as a user does (shared by the settings-page and amenities-settings areas): type into
 * its fields, Save or Discard through the card's footer (data-settings-save / -discard), and read the phrases
 * shown under its fields and the ops each Save wrote to one namespace.
 */
import assert from 'node:assert/strict'
import { WORLD } from './settings-constants.mjs'

/** @param v - a mounted view; @param k - the card's copy key; @param field - `(card, name) => input` */
export function stagedCard(w, v, k, ns, field) {
  const card = () => v.card(k)
  const control = (mark) => v.byAttr(mark, undefined, card()).find((n) => v.shown(n))
  const self = {
    card,
    input: (name) => field(card(), name),
    async type(name, text) { await v.type(self.input(name), text); await v.blur(self.input(name)) },
    async save() { const save = control(WORLD.mark.save); assert.ok(save, 'no Save shown: the card is not dirty'); await v.press(save) },
    async discard() { await v.press(control(WORLD.mark.discard)) },
    dirty: () => Boolean(control(WORLD.mark.save)),
    phrases: () => v.alerts(card()),
    saved: () => v.saved(card()),
    /** The ops of every write to `ns` so far, one list per write. */
    writes: () => w.writes(ns).map((m) => m.ops),
  }
  return self
}

/** A set op and an unset op at a path. */
export const set = (path, value) => ({ op: WORLD.op.set, path: [...path], value })
export const unset = (path) => ({ op: WORLD.op.unset, path: [...path] })
