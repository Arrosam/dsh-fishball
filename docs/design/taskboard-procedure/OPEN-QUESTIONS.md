# Open questions for the owner

Each question has a recommended answer. The [design](README.md) follows the recommendation until you decide otherwise.

**Owner's answers (2026-12-04):** Q1 yes (one wake per settled stop until a session is attached). Q7 skip and redo happen in chat, not on the board. Every other question: the recommendation.

<a id="q1"></a>**Q1. Does Blocked between steps wake Fishball on its own?** v3 says Blocked never wakes by itself; you said the step gate "keeps waking Fishball".
*Recommend:* yes, only for the step gate (`next_step`). It wakes once per settled stop, like unattended In progress, and stops when a session is attached. If Fishball adds an authored hook to defer the step, the gate stays quiet until that hook resolves.

<a id="q2"></a>**Q2. Do Project procedures apply to subprojects?**
*Recommend:* yes. A task can use the procedures of its Project, every ancestor and the global library, matching how folders already roll up.

<a id="q3"></a>**Q3. Is the final "user review" a step?**
*Recommend:* no. Every procedure ends in the task's own Awaiting review (a fixed end node in the editor), so an owner-written "user review" step is not needed and the owner is not asked twice.

<a id="q4"></a>**Q4. Parallel stage: when does Blocked end?**
*Recommend:* at the first session attached in the stage, as you described ("until a session is attached"). Steps still without a session stay listed on the card and in every wake. If the staffed steps finish while one is still unstaffed, the gate returns.
*Superseded (the owner, m06828–m06870):* each step is an internal task with its own status, and the task's status is derived from its steps; see [§0](README.md#0-steps-as-task-like-units-the-owner-2026-12-06-m06828-m06860-m06865-m06870).

<a id="q5"></a>**Q5. May Fishball mark a procedure task Done itself?**
*Recommend:* no. A procedure task ends through Awaiting review and your Approve. Drop always stays available.

<a id="q6"></a>**Q6. Which loops are supported?**
*Recommend:* only (a) a step's owner-review loop and (b) an explicit **redo** by Fishball, which can rewind to an earlier step. Conditional branches, automatic back-edges (for example "tests fail → Develop") and step-level dependencies are left for later.

<a id="q7"></a>**Q7. Can you skip or redo a step from the board?**
*Recommend:* not in this release. Quote the task in chat and Fishball calls `taskboard_step`, which keeps the board read-only apart from your existing actions plus procedure editing and step Approve.

<a id="q8"></a>**Q8. How does a step's owner-review loop look?**
*Recommend:* it reuses the Task review row in Waiting for you, labelled *Step review*, with the same Approve / Send back. The task is Blocked (`step_review`), not Awaiting review, which is reserved for the end (your rule). Approve finishes the step. Send back reopens it and returns the task to To do with your feedback, as a task Send back does.
*Superseded (the owner, 2026-12-06):* a step in review is `awaiting_review` and so is its task (derived); see [§0](README.md#0-steps-as-task-like-units-the-owner-2026-12-06-m06828-m06860-m06865-m06870).

<a id="q9"></a>**Q9. Limits.**
*Recommend:* 1–20 stages, 1–5 parallel steps per stage, names up to 200 characters, step instruction up to 2,000, and at most 100 procedures per board.

<a id="q10"></a>**Q10. Upgrade.**
*Recommend:* under the alpha policy, a destructive reset. The current v3 board is wiped once (new storage domain) and starts empty with Default Project. No migration code.

<a id="q11"></a>**Q11. What happens to a finished step's session?**
*Recommend:* it is stopped, detached and released to you, exactly as when a task closes, because the next step must use a new session. A review step's session stays attached while you review, so Send back can reuse it for rework.
