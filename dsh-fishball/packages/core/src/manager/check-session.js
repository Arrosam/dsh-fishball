/**
 * One check of a board watch (docs/design/simple-watch): a new Session that reads the watch's prompt, looks, and answers with one
 * tool call. It is no board role: it holds no card, no work-session, question or message tools, and nobody hears from it but the
 * board, which decides when a check runs (fishball-taskboard prompt-watch.js, check-runner.js).
 *
 * How it is made and kept is CHECK_PROFILE and `create` below alone: an ordinary stored Session through the shared factory (task-session.js), marked
 * as a child so that DSH's sidebar leaves it out, gives it no title and never resumes it after a restart. DSH deletes no Session,
 * so each check stays in its log. What it may use is the preset `fishball-check` through the allowlist of its tool root
 * (tool-registry.js applyCheck): file reading, commands, its result, and the connected tools the owner named. It may change no file, and whatever needs a permission is refused at once: nobody is there to ask.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { freezeMessage } from '@deepseek-ai/dsh-llm'
import { applyCheck } from '../tool-registry.js'
import { CHECK_SESSION } from './check-constants.js'
import { TASK_SESSION_PROFILE, createOrdinarySessionFactory } from './task-session.js'

const { status: STATUS } = CHECK_SESSION
const CHECK_TEXT = Object.freeze({
  rules: [
    `This session exists for this one check and remembers no earlier one. Look now, with your tools; you can read files, run commands and open web pages with them, but change no file, and everything that would need a permission is refused: do not try another way. Then call ${CHECK_SESSION.tool} exactly once and end the turn. Nobody reads anything else you write here.`,
    `- What the prompt waits for has happened: {status: "${STATUS.found}", text}. The text goes to the session that tells the owner, so write what happened with every link, number and name it needs. The watch then stops.`,
    `- It has not, or only what was already reported: {status: "${STATUS.nothing}"}.`,
    `- note (optional, with either): what the next check should compare with, such as "price was 42". It replaces the note above; without one that note stays.`,
    `If you could not look at all, do not call ${CHECK_SESSION.tool}; say why in one line. The check then counts as failed, and the next one runs on time.`,
  ].join('\n'),
  description: 'End this check with its result. Call it exactly once, as the last thing you do.',
  status: `"${STATUS.found}" when what the prompt waits for has happened, else "${STATUS.nothing}".`,
  text: `Required with ${STATUS.found}: what happened, 1–${CHECK_SESSION.textChars} characters.`,
  note: `Optional: a note for the next check, up to ${CHECK_SESSION.noteChars} characters.`,
  recorded: 'Recorded. End the turn now.',
  invalid: `Not recorded: ${STATUS.found} needs a text of 1–${CHECK_SESSION.textChars} characters, and a note has at most ${CHECK_SESSION.noteChars}. Call the tool again.`,
})

const CHECK_PROFILE = Object.freeze({
  ...TASK_SESSION_PROFILE,
  preset: CHECK_SESSION.preset, sessionPrefix: CHECK_SESSION.sessionPrefix, origin: CHECK_SESSION.origin, sandbox: CHECK_SESSION.sandbox, approval: CHECK_SESSION.approval,
})

const within = (value, max) => typeof value === 'string' && value.trim() !== '' && [...value].length <= max
/** The answer of a `watch_result` call, or undefined when it is not usable. */
function answerOf({ status, text, note }) {
  if (status === STATUS.found ? !within(text, CHECK_SESSION.textChars) : status !== STATUS.nothing) return undefined
  const left = typeof note === 'string' && note.trim() !== '' ? note : undefined
  if (left !== undefined && !within(left, CHECK_SESSION.noteChars)) return undefined
  return Object.freeze({ status, ...(status === STATUS.found ? { text } : {}), ...(left === undefined ? {} : { note: left }) })
}
/** The one way out of a check. The first usable answer stands. */
const resultTool = (answer) => defineTool({
  name: CHECK_SESSION.tool, description: CHECK_TEXT.description,
  parameters: {
    status: { type: 'string', enum: [STATUS.nothing, STATUS.found], required: true, description: CHECK_TEXT.status },
    text: { type: 'string', description: CHECK_TEXT.text }, note: { type: 'string', description: CHECK_TEXT.note },
  },
  output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
  async execute(args) {
    const given = answerOf(args)
    if (given === undefined) return CHECK_TEXT.invalid
    answer.given ??= given
    return CHECK_TEXT.recorded
  },
})

const codeOf = (error) => (typeof error?.code === 'string' && error.code !== '' ? error.code : CHECK_SESSION.code.failed)
const failed = (code) => Object.freeze({ status: STATUS.failed, code })

/**
 * @param {object} ctx - core main's row context; it owns the check Sessions.
 * @param {{model: Function, follow(agentCtx: object, live: object): Promise<void>, directory(taskId: string): string, named?: () => string[], limitMs?: number, closeMs?: number}} options
 *   `model`/`follow`: the task-session model (task-model.js); `directory`: the task's own folder, where a check starts;
 *   `named`: the owner's connected tools for checks (settings `checkTools`).
 * @returns {(request: {taskId: string, text: string, signal?: AbortSignal}) => Promise<{status: string, text?: string, note?: string, code?: string}>}
 *   One check, never rejected: a Session that could not be made, a failed turn, no answer, the time limit and `signal` all answer
 *   `{status: 'failed', code}`. It settles once the Session is closed, so the caller's count of running checks is true.
 */
export function createChecks(ctx, { model, follow, directory, named, limitMs = CHECK_SESSION.limitMs, closeMs = CHECK_SESSION.closeMs }) {
  return async function runCheck({ taskId, text, signal } = {}) {
    const answer = {}
    const over = new AbortController()
    const ended = Promise.withResolvers()
    const stop = (code) => { over.abort(); ended.resolve(failed(code)) }
    const cancelled = () => stop(CHECK_SESSION.code.cancelled)
    const timer = setTimeout(() => stop(CHECK_SESSION.code.timeout), limitMs)
    if (signal?.aborted) cancelled()
    else signal?.addEventListener('abort', cancelled, { once: true })
    let handle
    try {
      const { create } = createOrdinarySessionFactory(ctx, {
        model,
        async setup(agentCtx, live) {
          // The nearest root counts: this one adds the owner's tools to what the preset's allows.
          applyCheck(agentCtx, { named })
          await follow(agentCtx, live)
          agentCtx.tools.register(resultTool(answer))
          agentCtx.on(CHECK_SESSION.host.event, (session, event) => {
            if (session !== live.session || event.type !== CHECK_SESSION.host.turnEnd) return
            const reason = event.data?.reason
            ended.resolve(failed(reason?.kind === CHECK_SESSION.host.completed ? CHECK_SESSION.code.noResult : codeOf(reason?.error)))
          })
        },
      }, CHECK_PROFILE)
      ;({ handle } = await create({ taskId, cwd: directory(taskId), signal: over.signal }))
      const { agent } = handle
      if (!over.signal.aborted) agent.followup(freezeMessage({ id: agent.id + ':' + CHECK_SESSION.sourceKind, role: 'user', content: [{ type: 'text', text: text + '\n\n' + CHECK_TEXT.rules }], source: { kind: CHECK_SESSION.sourceKind, taskId } }))
      const end = await ended.promise
      // An answer that was given stands, whatever became of the turn after it; one of a check nobody wants any more does not.
      return end.code === CHECK_SESSION.code.cancelled ? end : answer.given ?? end
    } catch (error) {
      return over.signal.aborted ? await ended.promise : failed(codeOf(error))
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancelled)
      if (handle !== undefined) await close(handle, closeMs)
    }
  }
}
/** Ends the Session; a tool that never returns must not hold the watch, so only `closeMs` is waited for. */
async function close(handle, closeMs) {
  handle.agent.cancel(CHECK_SESSION.cancel)
  const late = Promise.withResolvers()
  const timer = setTimeout(late.resolve, closeMs)
  await Promise.race([Promise.resolve(handle.dispose()).catch(() => {}), late.promise])
  clearTimeout(timer)
}
