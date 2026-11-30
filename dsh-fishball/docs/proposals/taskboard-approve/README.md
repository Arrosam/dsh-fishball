# Approve a task — proposal for review

[Static mock](board.html) · [Browser screenshot](approval.png). One design, shown before and after the owner accepts **Release notes**. Completed is expanded on the right to show the result; approval need not open it.

| Question | Recommendation |
| --- | --- |
| Where? | Put a labeled **Approve** immediately left of the existing Drop icon, only on an owner’s awaiting-review cards. Keep Drop in its usual trailing slot, with its existing session-stop/release confirmation. Once done, the task offers Reopen instead. |
| Confirm or add a note? | Neither. Approve means “I accept this work”; one click marks this task done. For feedback instead, quote the task and write in chat. No new view, popover, detail page or edit mode. Settings → Close and Drop/Reopen → Cancel retain their exact trigger positions. |
| What gets quoted? | The card body or title still quotes. Approve is a separate native button, outside the title button. The existing card click guard ignores buttons, including clicks on their descendants. Enter/Space activates only the focused control; approval leaves the composer draft untouched. If approval removes the focused button, move focus to the board heading rather than another action. |
| Tell Fishball? | Yes, once on successful approval: “Owner approved Release notes. Task is done.” Informational only, not a request to do more work. Show the owner “Approved: Release notes.” on the board. On refusal, show the board’s error, not a success notice. |
| Undo? | No extra Undo button. On the done row, Reopen with a **required one-line instruction** returns the task to **To do**, not Awaiting review. This starts more work rather than retracting the original acceptance. Staging currently labels the instruction optional; this proposal follows the brief without changing production. |
| Several waiting? | Per-task only. No Approve all: the owner may accept the release notes while still checking the guide. Only the accepted task leaves the open-task counts and average. |

**Scope:** Inert HTML, synthetic tasks, no API calls. [Board CSS](board.css) is the stylesheet emitted by the staging taskboard client at `caa3a0f`, with line breaks added. [Mock CSS](mock.css) supplies standalone light-theme tokens, the presentation frame and the proposed button.
