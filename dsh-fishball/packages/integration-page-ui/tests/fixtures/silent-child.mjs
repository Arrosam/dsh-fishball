// A connected IPC child that never answers: it reads every message and exits only when disconnected.
process.on('message', () => {})
process.once('disconnect', () => process.exit(0))
