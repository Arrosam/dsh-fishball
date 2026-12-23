# fishball-core tests: persona bold-text rule (R-B4)

The persona (`src/persona.js`, its `PERSONA_ROLE` data export) tells Fishball to put Chinese punctuation
outside `**` markers, because DSH's chat renderer shows `**还在进行中：**dsh` with its asterisks and renders
`**还在进行中**：dsh` bold. Entry file: [persona.test.mjs](<../persona.test.mjs>), on the current DSH.

- [dsh-markdown.mjs](<dsh-markdown.mjs>) cuts DSH's own chat markdown parser verbatim out of the current
  DSH's shipped web frontend bundle (`dsh-web-frontend/dist/assets/index-*.js` and its vendor chunk) into
  a temp folder (fishball-test-helpers/temp-dirs, removed once imported) and imports it: no other markdown library. The chat's parser is the bundle's parser
  function with the most extensions (0.2.2-rc.5 has a plain one and the chat's, with math).
- "Bold" = the parse holds a `strong` node; "asterisks shown" = a literal `**` left in plain text.
- PBR-01 (the bug's form), PBR-02 (the rule's form), PBR-03 (DT: form × what follows the mark), PBR-04
  (every Chinese mark), PBR-05 (in context), PBR-06 (the persona's own example line behaves as it says).
  One check (`assertForms`) serves PBR-03 and PBR-04; their common row (the example's `：` followed by
  "dsh") is PBR-01's and PBR-02's text, so it is one row named `PBR-01 PBR-02 PBR-03 PBR-04 latin`.

## Required task start (PTS-*)

[task-start-cases.mjs](<task-start-cases.mjs>) reads the Task persona (`TASK_PERSONA_ROLE`) and the
fishball-task-dispatch skill's text: both state that `session_start` requires `taskId`, that `stepId` is
optional but needed by an unfinished procedure, that the start attaches the session (nothing to attach
afterwards), and that `board-not-loaded` is retryable with no replacement session in another folder
(PTS-01); neither names `taskboard_attach`, which a Task is not offered (PTS-02); the other rules stay
(PTS-03); the persona row still carries the persona text (PTS-04); main's and the Project persona hold no
part of the rule and the skill sends a manager to the task's session (PTS-05). These cases were written by the implementing
agent, as no test subagent was available.

The old suite ran on the two bundles of 0.2.1-rc.3 / 0.2.1-rc.2; it now runs on the current DSH only (the
release matrix covers the other versions).
