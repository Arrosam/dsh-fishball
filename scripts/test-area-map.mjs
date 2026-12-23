/**
 * Which test area owns each test file, and which areas each source file selects (TESTING.md, "Test areas").
 * Data only; test-areas.mjs reads and checks it.
 *
 * Lists are space-separated. `x*` is a prefix (subfolders included), `x/` a folder, anything else one exact name.
 * The first row that matches owns the file, so put the narrower row first.
 *
 * - `tests`: names under tests/, without `.test.mjs`. To add an area, add a row here and name it in `sources`.
 * - `sources`: every other file, relative to the package. `/x` is another package's file, from the repository
 *   root, that this package's tests read. Without such a row, a package this one uses selects every area.
 *   A folder does not cover the README.md, USE-CASES.md or LICENSE in it; name one that a test reads.
 * - `fast`: test files that start no DSH and finish in about a second. Time one before adding it.
 */
export const ALL = 'all'

export const TEST_AREAS = Object.freeze({
  'fishball-taskboard': {
    tests: {
      watch: 'a0* acceptance-watching poll-* v4-watch-hook watch-*',
      procedure: 'b07-* parallel-steps procedure-* step-*',
      review: 'acceptance-review-actions approved-review review-* send-back',
      project: 'l00-project-delete-prune project-* projects ps1* tb2*',
      suggestions: 'suggestions-*',
      view: 'acceptance-board-* board-roots home-* host-binding main-theme sidebar-* tab-* taskboard-* tbui-* u12-report-view u13-report-open-view view',
      wake: 'b05-* v4-wakes wake* w0*',
      session: 'l03-* l06-* l07 l08-* l09-* l10-* l11/* l13-* main-session-change s0* t06-* task-session* u1* work-*',
      owner: 'acceptance-block-* c0* own-* owner-* p01-* required-start-wording',
      board: 'b04-* b06-* board caps close* fresh-install inert l00-closing-admission l02-* l04-* no-rewrite q04-* required-task-* role-* rules status-* task-note-* v4-* waiting',
    },
    sources: [
      { files: 'src/watch/fixtures.js src/watch/trusted-provider-ids.js', areas: 'watch' },
      { files: 'examples/poll-holiday.sh', areas: 'watch' },
      { files: 'src/watch/ src/watch-routes.js src/watch-runner.js src/watches.js', areas: 'watch board wake project owner session view review' },
      { files: 'src/procedures.js src/procedure-service.js src/updater.js src/updater-constants.js', areas: 'procedure board review session owner wake project view' },
      { files: 'src/reviews.js', areas: 'review owner board session procedure project wake view' },
      { files: 'src/project-icon.js', areas: 'project view board' },
      { files: 'src/suggestions.js src/constants/suggestions.js', areas: 'suggestions board project view wake' },
      // One row: the page loads every chunk together, and each chunk edit restamps client.js (client-stamps.mjs).
      // These are the areas with a test that renders it.
      { files: 'client*', areas: 'view review project session watch suggestions' },
      // The shared lifecycle. Files are named one by one so that a new one has to choose its areas.
      { files: 'src/project-entries.js src/project-exchange.js src/project-handoff.js src/project-prompt.js src/project-reclaim.js src/project-service.js src/project-start.js src/project-tools.js src/projects.js', areas: ALL },
      { files: 'src/owner.js src/owner-words.js src/blocks.js src/close.js src/whole-close.js src/exchanges.js src/failures.js src/handoff.js src/manager-rules.js src/sessions.js src/task-entries.js src/task-lead.js src/scheduler.js src/stall.js src/wake.js', areas: ALL },
      { files: 'src/board.js src/board-context.js src/config.js src/constants.js src/constants/ src/input.js src/language.js src/limits.js src/migration.js src/model.js src/panels.js', areas: ALL },
      { files: 'src/prompt.js src/prune.js src/routes.js src/rules.js src/service.js src/store.js src/tasks.js src/tools.js src/view.js', areas: ALL },
      { files: 'index.js package.json cordis.patch.yml assets/', areas: ALL },
      { files: 'tests/watch-slice-a/', areas: 'watch' },
      { files: 'tests/', areas: ALL },
      { files: '/dsh-fishball/packages/core/src/wake-queue/ /dsh-fishball/packages/core/src/task-admission.js', areas: 'project watch' },
      { files: '/dsh-fishball/packages/core/cordis.patch.yml /dsh-fishball/docs/plugins/fishball-taskboard.md', areas: 'watch' },
    ],
    fast: 'rules watch-contract review-regressions*',
  },
  'fishball-core': {
    tests: {
      cards: 'asks* c0* dsh-escalation-reason native-ask-* question-* status-lights-system u13* project/card* project/ps1-asks-*',
      project: 'project/*',
      tasks: 'a03* b05* l0* l13* main-task-* restart-* s0* t06* targets-runtime-* task* work-tools',
      wake: 'events* journal-* legacy-* notify-* p01-pending-* pending-* q0* retire-* w0* wake-*',
      manager: 'direct-reply f06a* manager* native-calls own-* owner-* p01-role-* persona private-* role-* scoped-* session-* skills* standard-*',
      link: 'bridge* exposure identity link* wire',
      settings: 'icons native-fishball-* project-icon project-icon-look settings* start-* status',
      surface: 'child-* contracts members package ui-*',
    },
    sources: [
      { files: 'src/exposure/probe.js', areas: 'link' },
      { files: 'src/exposure/ src/main-icon/ client*', areas: 'link settings surface' },
      { files: 'src/skills/ src/manager/skills* src/manager/standard-skills.js src/persona.js', areas: 'manager tasks project cards surface wake link' },
      { files: 'src/asks/ src/events/ src/wake-queue/ src/manager/project-* src/manager/task-* src/project-tool-registry.js src/task-* src/board-tools.js', areas: 'cards project tasks wake manager link surface' },
      { files: 'src/bridge/ src/identity/ src/link/ src/targets/ src/settings/ src/status/ src/main/ src/http/ src/guards/ src/page/ src/session/ src/model/ src/schedule/ src/manager/', areas: ALL },
      { files: 'src/refusal.js src/tool-* contracts/ package.json cordis.patch.yml assets/ screenshots.json THIRD_PARTY_NOTICES.md', areas: ALL },
      { files: 'contracts/README.md', areas: 'surface' },
      { files: 'tests/asks/', areas: 'cards tasks manager project wake link' },
      { files: 'tests/', areas: ALL },
      // tests/project/ps1-world.mjs loads the real ask-card model.
      { files: '/dsh-fishball/packages/core/ui/client.asks-model.js /dsh-fishball/packages/core/ui/client.asks-resources.js', areas: 'cards project' },
      // The members test scans every shipped task board file; the rest of the task board selects every area.
      { files: '/amenities/taskboard/client* /amenities/taskboard/src/watch/fixtures.js /amenities/taskboard/src/watch/trusted-provider-ids.js', areas: 'surface' },
    ],
    fast: 'skills-reader',
  },
})
