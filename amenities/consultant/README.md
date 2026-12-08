# Fishball Consultant

An independent Fishball amenity for advisory-only second opinions. Fishball stays responsible for
checking the advice, deciding and acting. It comes with `fishball-core` (which depends on and bundles
it) or installs as a standalone bundle, not both. Without a compatible Fishball core it registers no manager tool; its settings page
still opens. First published in `1.1.0-alpha.1` ([recovered releases](<../../docs/recovered-releases.md>)).

## How a consultation works

The consultant is a subagent of Fishball's own manager session, inside the Fishball DSH. It is not a
session in the main DSH and does not use the connector.

1. Fishball calls `consultant_ask({ subject?, question, evidence? })` (through `run_code` in PTC mode,
   directly otherwise). `subject` is an optional short label.
2. The amenity starts one fresh subagent (DSH's `spawn` provider) on the configured consultant model.
   Its only message is a fixed advisory instruction, the question and the evidence; it sees none of
   Fishball's conversation.
3. The call waits for the answer and returns `{ ok: true, advice }`. The subagent is then disposed of
   (reclaimed), whatever the outcome, and also when the call is cancelled.

There are no saved threads, approvals or limits. A follow-up is a new ask whose evidence includes the
earlier advice. Errors: `INVALID_INPUT`, `CONFIGURE_MODEL` (no model set: "Configure the consultant
model in Plugins → fishball-consultant."), `UNAVAILABLE` (the subagent could not be started) and
`CONSULTATION_FAILED` (it stopped without completing; partial advice and DSH's diagnostic are included)
and `EMPTY_ADVICE` (it finished without any advice text: "The consultant gave no advice; you can ask
again.").
Nothing is retried automatically. A consultation can take minutes, so Fishball is told to pass a longer
`timeoutMs` to `run_code`; that deadline (or cancelling the turn) disposes of the subagent. In
native (non-PTC) mode there is no deadline: the call waits until the consultant answers or the user
stops the turn.

## Read-only consultant

The subagent runs under this package's own agent preset, `fishball-consultant` (inserted by the
patch). The preset has no tool plugins, and its one plugin (`src/advisor.js`) hides every tool the
subagent would inherit from the host. Fishball's manager tools are registered on the manager's own
scope, which a spawned child does not inherit. The subagent also inherits Fishball's read-only
sandbox, and DSH rejects any approval request from a delegated child.

A disposed subagent stops and releases its slot, but DSH keeps what it keeps for any subagent: the
child's session log and a `subagent/catalog` entry (`agent-N`) in Fishball's session (DSH has no
session deletion API). With fishball-ui, which turns off DSH's subagent UI, neither is shown.

## Settings

Open the Consultant row in Plugins. Choose the consultant model from this Fishball DSH's own model
catalog, and a reasoning effort when the model offers one. There is no default; clearing the model
turns the consultant off. A blank effort sends none: DSH lays the consultant's options over Fishball's
own, so on the same provider and model as Fishball the consultant runs at Fishball's current
reasoning effort, and on another route at that model's default. Choose an effort to fix it. A stored
value the setting cannot read, such as the previous design's `provider/model` string, reads as unset:
choose the model again.

## Installing and removing

The standalone tarball has its own patch and client. `fishball-core` installs it as a pinned bundled
member, its patch inserts the same rows (the amenity and its preset) and the same client loads, keyed
for both origins (`fishball-consultant#…` and `fishball-core#…`). Do not activate both insert sources.
Under `fishball-core`, **disable the row** to turn it off; core cannot drop one member. Install or update it through the main DSH, which
restarts the hosted Fishball child.

The consultant preset appears in DSH's preset list, because DSH presets have no hidden flag. It is
never the default, and a session started on it simply has no tools.
