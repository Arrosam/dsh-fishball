/**
 * The base of core's thrown tool refusals (S02's TaskToolRefusal, F06's ScheduleRefusal). Thrown, not returned:
 * DSH turns a thrown HarnessError into a failed call carrying `{name, code}` whatever the tool's output schema is,
 * whereas a returned refusal value would have to fit each tool's own output schema.
 */
import { HarnessError } from '@deepseek-ai/dsh-llm'

export class ToolRefusal extends HarnessError {
  /** @param {string} code - the refusal's stable code; @param {string} message - its model-facing text. */
  constructor(code, message) { super(message, code) }
}
