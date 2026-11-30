import fs from 'node:fs'
import { parentPort, Worker, workerData } from 'node:worker_threads'
import { WORKER } from './constants.mjs'

/** Run an analysis in the Node internals-enabled worker and return its one result. */
export function readWithWorker(entry, data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(entry, { workerData: data, execArgv: [...WORKER.execArgv] })
    worker.once('message', (m) => { resolve(m.results); worker.terminate() })
    worker.once('error', reject)
  })
}

/** Read each file independently; a failed read or analysis doesn't discard the other results. */
export function analyzeFiles(analyze, empty) {
  const results = {}
  for (const file of workerData.files) {
    try { results[file] = analyze(fs.readFileSync(file, 'utf8'), file) }
    catch (error) { results[file] = { error: error.message, ...empty() } }
  }
  parentPort.postMessage({ results })
}
