# Task Board v2 case inventory

The expected behavior comes from the [v2 design](../../../docs/design/taskboard-v2.md) and the current owner decisions. Tests drive public tools and routes where possible; the pure manual transition rules have a separate decision table.

| Area | Cases |
|---|---|
| Tool scope and inventory | Manager-only tools; inert without core; start via attach; verified target selection; running flags and subagent-only work; explicit detach; release from inventory. |
| Status and blockers | Rules across seven statuses and session mixes; waiting overrides running; native answer settles only after all sources are known; typed dependency validation and cycles; Done, not Dropped, resolves a dependency. |
| Review | Structured submission; cannot bypass pending owner decision; Send back preserves the binding and does not start the worker; stale ID/version; Approve closes and detaches with released, stopped, or failed outcomes; stale runs/assignments and unsupported peers do not clean up or consume the card. |
| Other owner actions | Drop and Reopen validation, version and instruction boundaries, status/activity, child independence, pause and retired Reopen; conditional cleanup for running, waiting, unavailable, and reassigned workers. |
| Dispatch and reports | Bootstrap and repeated merged stop-cycle nudges; late due work waits for next cycle; bound return interception vs ordinary unbound delivery; updater parsing, bounds, stale binding and current-turn checks. |
| Migration | Verified older source vs private sibling, preserved source data and holds; authoritative v1 cutover, exclusive claim conflict, legacy review/block, inert routine outbox, restart. |
| Native sidebar | Summary, status disclosure, settings, quote boundary, owner controls and feedback retained on a stale decision. |
