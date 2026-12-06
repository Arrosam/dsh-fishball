/**
 * Add or remove the spike's rows in a lab child profile's patch file. DSH rewrites that file as YAML
 * flow rows after a config save, so it is read with DSH's own `yaml` dependency and written as JSON
 * (a YAML subset).
 * Usage: node lab-patch.mjs <patch file> add <phase> <out> | remove. Keeps a one-time backup beside it.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { RUNTIME } from '../../packages/test-helpers/runtime.mjs'
import { spikeRows } from './rows.mjs'

const MARK = Object.freeze({ backup: '.history-spike.bak', probe: 'history-spike-probe', preset: 'preset-history-spike', search: 'session-query-sqlite' })
const [file, verb, phase, out] = process.argv.slice(2)
if (!fs.existsSync(file + MARK.backup)) fs.copyFileSync(file, file + MARK.backup)
const ours = (row) => row.id === MARK.search || row.insert?.some((r) => r.id === MARK.probe || r.id === MARK.preset)
const { parse } = await import(pathToFileURL(path.join(RUNTIME, 'yaml', 'dist', 'index.js')).href)
const rows = parse(fs.readFileSync(file, 'utf8')).filter((row) => !ours(row))
if (verb === 'add') rows.push(...spikeRows({ phase, out }))
fs.writeFileSync(file, JSON.stringify(rows, null, 2) + '\n')
console.log(JSON.stringify({ rows: rows.length, verb, phase: phase ?? null }))