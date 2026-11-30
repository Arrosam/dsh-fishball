#!/usr/bin/env node
import { main } from '../src/cli.js'

const io = {
  stdin: process.stdin,
  stdout: process.stdout,
  out: (text) => process.stdout.write(text + '\n'),
  err: (text) => process.stderr.write(text + '\n'),
}
process.exitCode = await main(process.argv.slice(2), io)
