/**
 * Worker of REMOTE-LOOPBACK (remote-page-cases.mjs; readWithWorker, Node's own acorn): the string
 * elements of every array under a `loopbackHostnames` property of each file read.
 */
import { parse, walk } from 'dsh-connector-test-helpers/static/acorn'
import { analyzeFiles } from 'dsh-connector-test-helpers/static/worker'
import { REMOTE } from './constants.mjs'

analyzeFiles((source) => {
  const lists = []
  walk.simple(parse(source), {
    Property({ key, value }) {
      if ((key.name ?? key.value) !== REMOTE.clientLoopbackKey) return
      walk.simple(value, { ArrayExpression: (node) => { lists.push(node.elements.map((element) => element.value)) } })
    },
  })
  return { lists }
}, () => ({ lists: [] }))
