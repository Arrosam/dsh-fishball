// set_project_icon host-binding rows (project-icon-host.test.mjs): the system fake core (./system/fake-core.mjs) plus the
// optional fishballInstance.mainIcon member of docs/project-icon.md. Each mainIcon.set value is appended as one JSON line
// to the file named by FBTEST_MAIN_ICON_LOG, so the test process can read what the board sent from the world process.
import fs from 'node:fs'
import * as base from './system/fake-core.mjs'
import { FAKE_CORE } from './system/constants.mjs'

export const MAIN_ICON_LOG_ENV = 'FBTEST_MAIN_ICON_LOG'
export const name = base.name

const mainIcon = Object.freeze({
  set(value) {
    const file = process.env[MAIN_ICON_LOG_ENV]
    if (file) fs.appendFileSync(file, JSON.stringify({ argCount: arguments.length, value: value === undefined ? '__undefined__' : value }) + '\n')
  },
})

export function apply(ctx) {
  // The base core provides its frozen fishballInstance through ctx.provide; this view adds mainIcon to that one value.
  const view = new Proxy(ctx, {
    get(target, key) {
      const value = Reflect.get(target, key)
      if (key === 'provide') return (service, instance, ...rest) => value.call(target, service, service === FAKE_CORE.service ? Object.freeze({ ...instance, mainIcon }) : instance, ...rest)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  return base.apply(view)
}
