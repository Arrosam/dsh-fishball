# Fishball development rules

## Git and the GitHub repo
- Commit logical units on local branches. Pushing branches to `origin` (the GitHub repo) is allowed.
- The repository has gone public on GitHub (the user confirmed this on 2026-11-02): anything pushed is visible to everyone. Never add another remote or open remote issues.
- Never publish to npm or any registry yourself. V3 is published by the user from their own terminal, with the commands `dsh-fishball/scripts/pack-v3.mjs` writes to `dsh-fishball/.runtime/release/<version>/PUBLISH.md`.
- Never rewrite, reset or delete existing branch history or tags. The old preview is kept at tag `archive/df-preview-2026-10-23`.

## Workspace and boundaries
- The root is both the npm workspace and the `dsh-fishball-bundle` package. Component packages are released separately. See the [root README](README.md) for the component map.
- Fishball talks to the connector over its public MCP surface. Sharing a checkout adds no cross-side imports.
- Use the [local test environments skill](.agents/skills/local-test-envs/SKILL.md) to open or refresh an isolated dev or staging Fishball instance. Never operate the real DSH for lab work.
- Agents must use the `browser-skill` for browser/UI testing and evidence. Do not launch a separate browser profile through CDP, MCP, Playwright or `fb-env open`. Follow the local test environments skill for profile binding and sign-in.
- While working in fishball-taskboard or fishball-core, run only the test areas the change touches: `npm run --silent test:changed -- --list` prints them with the command to run. Run each affected package in full once, before a merge: `npm run test:changed`, or one package with `npm test -w <npm-name>` (root package: `npm test -- dsh-fishball-bundle`). Packages without areas always run whole. Never run the whole repository for development or verification. Integration packages and `test:release` are release-only. Use isolated test homes, never a real DSH profile. See [Testing](TESTING.md).

## Coding principles
Follow the user's `general-coding-principle` skill for all code and test work. In short:
- Read the relevant code, callers and DSH host APIs first. Reuse existing DSH services and components before writing new ones.
- Never invent behaviour. When a requirement is missing or ambiguous, ask the user.
- No repeated code blocks. Share behaviour through functions, or through base classes for similar variants.
- No bare numbers or strings in behaviour code. Put them in feature-owned constant objects or in the plugin's typed config.
- Keep to SOLID and make surgical changes: the smallest complete change, with no unrelated refactors.
- Tests are written by a separate subagent from the requirements alone. It uses boundary values, equivalence partitions, decision tables and state transitions. While coding, do not read the test code.
- Comment non-obvious constraints and the reasons behind design choices.

## Process
- [Fishball’s DESIGN.md](dsh-fishball/DESIGN.md) is the approved plan. Change it when a spike or the user changes the design.
- Each delivery phase ends with tests, an independent code review and a local commit.
