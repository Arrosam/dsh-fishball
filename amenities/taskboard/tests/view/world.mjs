import { exportPath } from 'fishball-test-helpers/packages'
import { createWorld } from 'fishball-test-helpers/scripted-page'
import { PAGE_STREAM, RIGHT_SIDEBAR, TASKBOARD } from './constants.mjs'

export function taskboardWorld({ pageStream, services, ...options } = {}) {
  const world = createWorld({
    ...options,
    clients: [{ id: TASKBOARD.moduleId, file: exportPath(TASKBOARD.package, TASKBOARD.clientExport) }],
    services: {
      [RIGHT_SIDEBAR.controller]: { openTab() {}, openResource() {} },
      [RIGHT_SIDEBAR.tabs]: { register: () => () => {} },
      [PAGE_STREAM.client]: pageStream,
      ...services,
    },
  })
  // The shared scripted renderer handles functions only. Adapt class rendering for markup and
  // action assertions; real layout, focus and animation need the browser regression environment.
  const create = world.React.createElement
  class Component { constructor(props) { this.props = props } }
  const adapters = new WeakMap()
  Object.assign(world.React, {
    Component, createRef: () => ({ current: null }),
    createElement(type, props, ...children) {
      if (type?.prototype instanceof Component) {
        const Class = type
        if (!adapters.has(Class)) adapters.set(Class, (props) => new Class(props).render())
        type = adapters.get(type)
      }
      return create(type, props, ...children)
    },
  })
  return world
}
