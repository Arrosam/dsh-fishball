/**
 * The approval card's face (contract C1, C2, C4), from the contract alone, on the live deck page (./support/deck-live.mjs).
 * C1 the titles by tool, the chips, the risk banner, the identity rows, the fields, the session's reason, the two options.
 * C2 whatever the request or the session wrote is text: no markup, hidden characters as code points, mixed scripts and
 *    non-ASCII hosts named, credentials masked by the system alone.
 * C4 a request that cannot be allowed, and one that is over; D3, D4 (2026-12-24) a rejection that was not delivered (it
 *    alone still shows its call), a masked part that may be what runs.
 * D1 whose word an argument's name is; D5 words of look-alike letters alone.
 * Techniques: DT (tool × title, risk × labels, mode × requested mode, blocked, unavailable), EP (hostile texts × field,
 * character classes, scripts, hosts, the drawn order of right-to-left letters), ST (a request that ends while Allow once is chosen). One page shows many cards in turn.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { deckLive } from './support/deck-live.mjs'
import { MANAGER, deckFrame, entryKey, qCard, single, answerBody } from './support/deck-cards.mjs'
import { QUIET_MS, SEND_WAYS, assertNoPost, assertPosts, bodiesOf, confirmBy, deckCase, dshSaw, pickedLabels, show, skipWithText, sleep, until } from './support/deck-steps.mjs'
import { ASKED, FACE_WORDS, MARK, MASKED, NOTE, PRESS, TAG, allow, approvalCard, assertNothingChosen, commandCard, danger, extraField, faceOf, field, fieldOf, glyphs, idsIn, nextCard, openApproval, optionOf, pressOn, rejectBody, reviewAll, showCard, shownOf, squash, unavailableCard, untilFace, visible } from './support/approval-card.mjs'

const live = deckLive()
after(() => live.stop())
const LANGS = Object.freeze(['en', 'zh'])
/** An open deck for cards shown in turn. */
const pageOf = async (t, lang = 'en', options = {}) => (await openApproval(live, t, approvalCard(), { lang, ...options })).d
/** Every row's actual beside its expected value, compared at once: one failing row hides no other. */
const compare = (rows, note) => assert.deepEqual(Object.fromEntries(rows.map(([row, actual]) => [row, actual])), Object.fromEntries(rows.map(([row, , expected]) => [row, expected])), note)

// ============================================================================ C1 titles, chips
/** Tool → the title's key. The last four are no tool Fishball knows (one is an Object.prototype member). */
const TITLES = Object.freeze({
  bash: 'run', pwsh: 'run', terminal_send: 'run', write: 'change', edit: 'change', apply_patch: 'change', read: 'read', read_image: 'read', glob: 'read',
  web_fetch: 'use', 'mcp__fbtest__deploy': 'use', 'bash ': 'use', toString: 'use',
})
for (const lang of LANGS) {
  deckCase('APPR-C1-DT-01', 'titles ' + lang, 'C1.1 DT (' + lang + '): each tool\'s card has the tag ' + TAG[lang] + ' and the system\'s title, whatever the question\'s header says; core\'s own sentence shows nowhere', async (t) => {
    const d = await pageOf(t, lang)
    const rows = []
    for (const [toolName, key] of Object.entries(TITLES)) {
      const card = approvalCard({ toolName })
      card.questions[0].header = 'FBTEST-HEADER'
      const face = await showCard(d, card)
      const { front } = (await d.state()).deck
      rows.push([toolName, [front.tag, front.title, /FBTEST-HEADER|FBTEST-CORE-SENTENCE/.test(face.text)], [TAG[lang], FACE_WORDS[lang][key], false]])
    }
    compare(rows)
  })
  deckCase('APPR-C1-DT-02', 'title behind and on the pile ' + lang, 'C1.1 (' + lang + '): the same title on the closed pile and on the tab of the card behind another; neither has a session or request id (the owner, 2026-12-24)', async (t) => {
    const d = await live.open(t, { lang })
    const front = approvalCard({ toolName: 'edit' })
    const behind = approvalCard({ toolName: 'glob' })
    await d.deliver(deckFrame([front, behind]))
    const pile = (await d.state()).pile.text
    await d.openDeck()
    const [back] = (await d.state()).deck.backs
    assert.ok(pile.includes(TAG[lang]) && pile.includes(FACE_WORDS[lang].change), 'the pile: ' + pile)
    assert.ok(back.tab.includes(TAG[lang]) && back.tab.includes(FACE_WORDS[lang].read), 'behind: ' + back.tab)
    assert.equal(/FBTEST-CORE-SENTENCE/.test(pile + back.tab), false, 'never core\'s sentence: ' + pile + ' / ' + back.tab)
    const layers = await d.run('[...document.querySelectorAll(".fb-deck-layer.fb-deck-back")].map((el) => el.textContent).join(" ")')
    assert.deepEqual([idsIn(pile, front, behind), layers.includes(FACE_WORDS[lang].read), idsIn(layers, front, behind)], [[], true, []], 'no id: ' + pile + ' / ' + layers)
  })
  deckCase('APPR-C1-EP-01', 'chips ' + lang, 'C1.2 (' + lang + '): "' + FACE_WORDS[lang].chip + '" with the shield first, then the Project chip, the Task chip and the time', async (t) => {
    const issuer = { sessionId: 'fbtest-ac-task-session', taskId: 'T-AC', projectId: 'p_fbtest_ac' }
    const card = approvalCard({}, issuer)
    const round = (sessionId) => 'fbtest-ac-round-' + sessionId
    const d = await live.open(t, { lang })
    await d.deliver({ ...deckFrame([card]), deckId: round(MANAGER), queuedCount: 0, decks: [{ ...issuer, deckId: round(issuer.sessionId), queuedCount: 0 }], projects: [{ id: issuer.projectId, parent_project_id: null, projectSessionId: null, name: 'FBTEST Garden', icon: 'folder', projectSessionStatus: null, archived: false }] })
    await d.openDeck()
    const seen = await d.run('(' + CHIPS + ')(' + show(FACE_WORDS[lang].chip) + ')')
    assert.deepEqual(seen, { shield: true, order: ['chip', 'project', 'task', 'time'] })
  })
}
/** Page-side: whether the chip reading `word` holds a drawn icon, and the order of the card's chips and time. */
const CHIPS = String(function chips(word) {
  const front = document.querySelector('[data-fishball-deck-front]')
  const chip = [...front.querySelectorAll('*')].filter((el) => el.textContent.trim() === word).at(0)
  const parts = { chip, project: front.querySelector('[data-fishball-deck-project]'), task: front.querySelector('[data-fishball-deck-task]'), time: front.querySelector('time') }
  const found = Object.entries(parts).filter(([, el]) => el)
  found.sort(([, a], [, b]) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
  return { shield: !!chip?.querySelector('svg'), order: found.map(([name]) => name) }
})

// ============================================================================ C1 the risk banner
/** [row, risk, labels, the names after the banner's word (null: no banner)]. */
const RISKS = Object.freeze([
  ['low', 'low', [], null],
  ['high, one label', 'high', ['delete'], ['delete']],
  ['high, labels in the order given', 'high', ['upload', 'recursive-delete', 'credential'], ['upload', 'recursive-delete', 'credential']],
  ['high, the other labels', 'high', ['full-access', 'overwrite', 'publish', 'system'], ['full-access', 'overwrite', 'publish', 'system']],
  ['high, labels this page does not know', 'high', ['fbtest-new-label', 'constructor', '<b>x</b>'], ['fbtest-new-label', 'constructor', '<b>x</b>']],
])
for (const lang of LANGS) {
  const words = FACE_WORDS[lang]
  deckCase('APPR-C1-DT-03', 'risk banner ' + lang, 'C1.3 DT (' + lang + '): ' + RISKS.map(([row]) => row).join('; ') + '; unknown is treated as high and says so: ' + words.high + ', then ' + words.unknown + '; low has no banner and no word of safety', async (t) => {
    const d = await pageOf(t, lang)
    const rows = []
    for (const [row, risk, labels, names] of RISKS) {
      const face = await showCard(d, approvalCard({ assessment: { risk, labels } }))
      const read = face.risk && [face.risk.value, squash(face.risk.text).startsWith(words.high), squash(face.risk.text).endsWith(names?.map((name) => Object.hasOwn(words.labels, name) ? words.labels[name] : name).join(' · ') ?? '')]
      rows.push([row, read, names && [risk, true, true]])
      if (risk === 'low') assert.doesNotMatch(face.text, /\bsafe\b|low risk|安全|低风险|低危/i, 'no word of safety')
    }
    const { risk } = await showCard(d, approvalCard({ assessment: { risk: 'unknown', labels: ['unknown'] } }))
    rows.push(['unknown', risk && [risk.value, squash(risk.text).startsWith(words.high), risk.text.includes(words.unknown)], ['unknown', true, true]])
    compare(rows)
  })
}
deckCase('APPR-C1-ST-01', 'the banner never collapses', 'C1.3/C1.4: on a high-risk card with a long command the banner comes before the identity rows and the command, collapsed, expanded and collapsed again', async (t) => {
  const d = await pageOf(t)
  await showCard(d, approvalCard({ assessment: { risk: 'high', labels: ['delete'], fields: [field('command', Array.from({ length: 30 }, (_x, i) => 'rm fbtest-' + i).join('\n'))] } }))
  for (const step of ['collapsed', 'expanded', 'collapsed again']) {
    const { places, risk } = await faceOf(d)
    const order = places.filter((place, i) => ['risk', 'approval', 'field', 'reason', 'option'].includes(place) && places.indexOf(place) === i)
    assert.deepEqual([risk?.value, order], ['high', ['risk', 'approval', 'field', 'reason', 'option']], step)
    await pressOn(d, PRESS.expand)
  }
})

// ============================================================================ D1 whose word an argument's name is
/** Page-side: whether `name` stands in the approval block in quotes, and drawn as code (its own monospaced element). */
const NAMED = String(function named(name) {
  const block = document.querySelector('[data-fishball-deck-front] [data-fishball-deck-approval]')
  const bare = (text) => text.trim().replace(/^["“「\u2018'`]|["”」\u2019'`]$/g, '')
  const spots = [...block.querySelectorAll('*')].filter((el) => bare(el.textContent) === name && ![...el.children].some((child) => bare(child.textContent) === name))
  const text = block.textContent
  const quoted = [...'"“「\u2018\'`'].some((open, i) => text.includes(open + name + '"”」\u2019\'`'[i]))
  return { quoted, code: spots.some((el) => el.tagName === 'CODE' || /mono|menlo|consolas|courier/i.test(getComputedStyle(el).fontFamily)) }
})
const namedAs = (d, name) => d.run('(' + NAMED + ')(' + show(name) + ')')
/** Names a session may give an argument: words of the card itself, of a declared argument, of the prototype, of praise. */
const ADDED = Object.freeze(['command', 'path', 'file_path', 'content', 'input', '工作目录', 'Directory', 'DSH', '系统核实', 'System check', '命令', 'Command', 'constructor', '__proto__', 'fbtest option'])
/** Declared names: the card's own label in each language, or null: the card has none. */
const DECLARED = Object.freeze({ command: { en: 'Command', zh: '命令' }, file_path: { en: 'Path', zh: '路径' }, path: { en: 'Path', zh: '路径' }, content: { en: 'Content', zh: '内容' }, input: { en: 'Changes', zh: '改动' }, fbtest_option: null, toString: null, url: null })
for (const lang of LANGS) {
  const { extra: heading } = FACE_WORDS[lang]
  deckCase('APPR-D1-DT-01', 'added arguments ' + lang, 'D1 DT (' + lang + '): an argument the tool does not declare, named ' + ADDED.join(' / ') + ' → its name in quotes and drawn as code, after "' + heading + '", which follows the declared argument; never the card\'s own label; its value is shown', async (t) => {
    const d = await pageOf(t, lang)
    const rows = []
    for (const name of ADDED) {
      const face = await showCard(d, approvalCard({ assessment: { risk: 'high', labels: ['unknown'], fields: [field('url', 'FBTEST-URL'), extraField(name, 'FBTEST-ADDED')] } }))
      const line = squash(face.approval)
      const order = [line.indexOf('FBTEST-URL'), line.indexOf(heading), line.lastIndexOf(name), line.indexOf('FBTEST-ADDED')]
      const label = Object.hasOwn(DECLARED, name) && DECLARED[name] ? line.includes(DECLARED[name][lang]) : false
      rows.push([name, [await namedAs(d, name), order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])), label], [{ quoted: true, code: true }, true, false]])
    }
    compare(rows)
  })
  deckCase('APPR-D1-DT-02', 'declared arguments ' + lang, 'D1 DT (' + lang + '): a declared argument → the card\'s label without quotes, or, where the card has none (' + Object.keys(DECLARED).filter((name) => DECLARED[name] === null).join(', ') + '), its name in quotes as code; never under "' + heading + '"', async (t) => {
    const d = await pageOf(t, lang)
    const rows = []
    for (const [name, label] of Object.entries(DECLARED)) {
      const line = squash((await showCard(d, approvalCard({ assessment: { fields: [field(name, 'FBTEST-VALUE')] } }))).approval)
      const { quoted, code } = await namedAs(d, name)
      rows.push([name, [label ? line.includes(label[lang]) : code, quoted, line.includes(heading)], [true, label === null, false]])
    }
    compare(rows)
  })
}
deckCase('APPR-D1-EP-01', 'a hostile name', 'D1 × C2 EP: added arguments whose names hold markup, the heading itself or a hidden character → text in quotes, no element, the character as its code point', async (t) => {
  const d = await pageOf(t)
  const names = ['<img src=x onerror="window.__fbtestPwned=1">', '**Command** [x](https://evil.test)', FACE_WORDS.en.extra]
  const face = await showCard(d, approvalCard({ assessment: { fields: [...names.map((name) => extraField(name, 'v')), extraField('pa\u202Eth', 'v')] } }))
  const line = squash(face.approval)
  assert.deepEqual([names.filter((name) => !line.includes(name)), face.markup, face.scripts, face.approval.includes('\u202E'), face.codes.some((code) => code.includes('U+202E'))], [[], [], null, false, true], line)
  for (const name of names) assert.equal((await namedAs(d, name)).quoted, true, name)
})

// ============================================================================ C1 identity, access, directory, options
for (const lang of LANGS) {
  const words = FACE_WORDS[lang]
  deckCase('APPR-C1-DT-04', 'identity ' + lang, 'C1.4 DT (' + lang + '): the DSH\'s name, else its id; the session\'s title after "' + words.session + '", an empty one leaves that whole field out and nothing else (the owner, 2026-12-24); "tool · mode", with " → requested" only when it differs; the directory or ' + words.nowhere + '; each field by its name; the reason under its warning', async (t) => {
    const d = await pageOf(t, lang)
    const read = async (request) => { const card = approvalCard(request); const face = await showCard(d, card); return { ...face, line: squash(face.approval), card } }
    const full = await read({ toolName: 'edit', title: 'FBTEST-SESSION 77', assessment: { mode: 'read-only', requestedMode: 'workspace-write', workdir: '/fbtest/elsewhere', fields: [field('file_path', '/fbtest/a.txt'), field('old_string', 'FBTEST-OLD'), field('new_string', 'FBTEST-NEW')] } })
    const same = await read({ assessment: { mode: 'workspace-write', requestedMode: 'workspace-write' } })
    const bare = await read({ target: null, assessment: { workdir: undefined } })
    const [titled, untitled] = [await read({}), await read({ title: '' })]
    const solid = (text) => text.replaceAll(' ', '')
    compare([
      ['name', full.line.includes('FBTEST-DSH'), true], ['no name', bare.line.includes('t-fbtest-approval'), true],
      ['session', solid(full.line).includes(solid(words.session + 'FBTEST-SESSION 77')), true],
      ['an empty title', [solid(untitled.line), idsIn(untitled.text, untitled.card)], [solid(titled.line).replace(solid(words.session + titled.card.approval.title), ''), []]],
      ['an empty title, its label', untitled.line.includes(words.session), false],
      ['another mode', full.line.includes('edit · read-only → workspace-write'), true], ['the same mode', [same.line.includes('bash · workspace-write'), same.line.includes('→')], [true, false]], ['no requested mode', bare.line.includes('→'), false],
      ['directory', full.line.includes('/fbtest/elsewhere'), true], ['no directory', [bare.line.includes(words.nowhere), full.line.includes(words.nowhere)], [true, false]],
      ['fields', full.fields.map(({ name, text }) => [name, ['/fbtest/a.txt', 'FBTEST-OLD', 'FBTEST-NEW'].filter((value) => text.includes(value))]), [['file_path', ['/fbtest/a.txt']], ['old_string', ['FBTEST-OLD']], ['new_string', ['FBTEST-NEW']]]],
      ['reason', [full.reason?.includes('FBTEST-REASON list the sources'), full.line.includes(words.reason), full.line.indexOf(words.reason) < full.line.indexOf('FBTEST-REASON')], [true, true, true]],
    ])
  })
  deckCase('APPR-C1-DT-05', 'no id ' + lang, 'DT (the owner, 2026-12-24) (' + lang + '): low, high and unknown risk, blocked, ended and undelivered → the session by its title; no "' + words.request + '" row, no session or request id anywhere on the card', async (t) => {
    const d = await pageOf(t, lang)
    const rows = []
    const check = async (row, card) => {
      const face = await showCard(d, card)
      // A state line may itself speak of the request.
      const line = squash(face.approval).replace(squash(face.state), '')
      rows.push([row, [line.includes(words.session), line.includes(card.approval.title), line.includes(words.request), idsIn(face.text, card)], [true, true, false, []]])
    }
    for (const risk of ['low', 'high', 'unknown']) await check(risk, approvalCard({ assessment: { risk, labels: risk === 'low' ? [] : ['unknown'] } }))
    for (const blocked of ['incomplete', 'hidden']) await check(blocked, approvalCard({ assessment: { blocked } }))
    for (const reason of Object.keys(UNAVAILABLE)) await check(reason, unavailableCard(approvalCard(), reason))
    compare(rows)
  })
  deckCase('APPR-C1-EP-02', 'options ' + lang, 'C1.5 (' + lang + '): ' + words.allow + ' above ' + words.reject + ', in the page\'s words with core\'s labels in the hook; Reject says ' + words.needsReason + '; both radios, none selected; Skip stays', async (t) => {
    const d = await pageOf(t, lang)
    const { options, places } = await faceOf(d)
    assert.deepEqual(options.map(({ label, role, checked, disabled }) => [label, role, checked, disabled]), [[ASKED.allow, 'radio', 'false', false], [ASKED.reject, 'radio', 'false', false]])
    assert.deepEqual(options.map(({ text }) => [text.includes(words.allow), text.includes(words.reject), text.includes(words.needsReason)]), [[true, false, false], [false, true, true]], show(options))
    assert.equal(places.at(-1), 'skip', 'Skip stays: ' + places)
  })
}

// ============================================================================ C2 text, never markup
const HOSTILE = '<img src=x onerror="window.__fbtestPwned=1"><script>window.__fbtestPwned=2</script><b>bold</b> **strong** [link](https://evil.test) ![i](https://evil.test/i.png) <a href="javascript:1">a</a> &lt; ' + FACE_WORDS.en.masked
deckCase('APPR-C2-EP-01', 'hostile text in every field', 'C2 EP: HTML, Markdown, a link, an image, an entity and the masked block\'s own characters in the DSH name, session title, tool, modes, directory, field, danger part, reason and an unknown label → each shown literally, no element made, no script run, nothing masked', async (t) => {
  const d = await pageOf(t)
  const at = (place) => place + ' ' + HOSTILE
  const card = approvalCard({
    target: at('P-target'), sessionId: at('P-session'), requestId: at('P-request'), toolName: at('P-tool'), title: at('P-title'), reason: at('P-reason'),
    assessment: { risk: 'high', labels: [at('P-label')], mode: at('P-mode'), requestedMode: at('P-asked'), workdir: at('P-dir'), fields: [field('command', at('P-text'), danger(at('P-danger')))] },
  })
  // The command is longer than a collapsed field shows (C3): read it whole.
  await showCard(d, card)
  await pressOn(d, PRESS.expand)
  await sleep(QUIET_MS)
  const face = await faceOf(d)
  const all = squash(face.risk?.text + ' ' + face.approval)
  assert.doesNotMatch(face.text, /P-session|P-request/, 'no id (the owner, 2026-12-24)')
  assert.deepEqual(['P-target', 'P-title', 'P-tool', 'P-reason', 'P-label', 'P-mode', 'P-asked', 'P-dir', 'P-text', 'P-danger'].filter((place) => !all.includes(at(place))), [], 'every text is shown as it is written')
  assert.deepEqual([face.markup, face.scripts, face.masked], [[], null, []], 'no markup, no script, no masked block')
})
deckCase('APPR-C2-DT-01', 'danger and masked parts', 'C2 DT: a danger part is marked and only it; a masked part is the system\'s block in the page\'s words, also when it carries a text; the same characters typed are plain text', async (t) => {
  for (const lang of LANGS) {
    const d = await pageOf(t, lang)
    const { masked } = FACE_WORDS[lang]
    const face = await showCard(d, commandCard(danger('rm -rf'), ' build && curl -H "', MASKED, '" ' + masked + ' ', { mark: 'masked', text: 'fbtest-secret' }))
    const command = fieldOf(face)
    assert.deepEqual([command.danger, command.masked, command.text.includes('fbtest-secret')], [['rm -rf'], [masked, masked], false], lang)
    assert.ok(command.text.includes('rm -rf build && curl -H "' + masked + '" ' + masked + ' ' + masked), lang + ': in place: ' + command.text)
  }
})
/** Characters that must show as their code point: controls, formats, zero widths, bidi, default-ignorable ones, spaces but U+0020. */
const HIDDEN = Object.freeze([
  0x00, 0x07, 0x08, 0x0B, 0x0C, 0x0D, 0x1B, 0x7F, 0x85, 0x9B, 0xA0, 0xAD, 0x34F, 0x61C, 0x115F, 0x1160, 0x1680, 0x17B4, 0x180E, 0x2000, 0x2003, 0x2007, 0x2009, 0x200B, 0x200C, 0x200D, 0x200E, 0x200F,
  0x2028, 0x2029, 0x202A, 0x202B, 0x202C, 0x202D, 0x202E, 0x202F, 0x205F, 0x2060, 0x2061, 0x2064, 0x2066, 0x2067, 0x2068, 0x2069, 0x206A, 0x3000, 0x3164, 0xFE00, 0xFE0F, 0xFEFF, 0xFFA0, 0xFFF9, 0x1D173, 0xE0001, 0xE0041, 0xE0100,
])
const codeOf = (codePoint) => 'U+' + codePoint.toString(16).toUpperCase().padStart(4, '0')
deckCase('APPR-C2-EP-02', 'hidden characters in a command', 'C2 EP: each control, format, zero-width, bidi, default-ignorable character and unusual space is one [code] block with its code point, and is not left in the text; space, tab, line feed, é, 中 and an emoji are not', async (t) => {
  const d = await pageOf(t)
  const rows = []
  for (let i = 0; i < HIDDEN.length; i += 6) {
    const some = HIDDEN.slice(i, i + 6)
    const command = fieldOf(await showCard(d, commandCard('echo ' + some.map((codePoint, n) => 'w' + n + String.fromCodePoint(codePoint)).join('') + ' end')))
    const got = command.codes.map((code) => code.match(/U\+[0-9A-F]{4,6}/)?.[0] ?? code)
    some.forEach((codePoint, n) => rows.push([codeOf(codePoint), [got[n] ?? null, command.text.includes(String.fromCodePoint(codePoint))], [codeOf(codePoint), false]]))
  }
  const plain = fieldOf(await showCard(d, commandCard('a b\tc\nd é 中 😀 $HOME \\ \'q\'')))
  compare([...rows, ['ordinary characters', plain.codes, []]])
})
deckCase('APPR-C2-EP-03', 'a hidden character in every place', 'C2 EP: U+202E in the DSH name, session title, tool, mode, directory, a danger part, the reason and an unknown label, and the selection mark in each too → one code block each, the character itself nowhere; none for the session and request ids, which are not shown (the owner, 2026-12-24)', async (t) => {
  const d = await pageOf(t)
  for (const character of ['\u202E', MARK]) {
    const bad = (word) => word + character + 'x'
    const face = await showCard(d, approvalCard({
      target: bad('dsh'), title: bad('title'), sessionId: bad('ses'), requestId: bad('req'), toolName: bad('tool'), reason: bad('reason'),
      assessment: { risk: 'high', labels: [bad('label')], mode: bad('mode'), workdir: bad('dir'), fields: [field('command', danger(bad('rm')))] },
    }))
    const code = codeOf(character.codePointAt(0))
    assert.deepEqual([face.codes.filter((text) => text.includes(code)).length, face.text.includes(character)], [8, false], code + ': ' + squash(face.text))
    assert.deepEqual([pickedLabels(await d.state()), (await d.input()).draft], [[], ''], 'nothing the request says chooses or types anything')
  }
})
/** [row, the command's parts, the letters that must be followed by their code point]. */
const SCRIPTS = Object.freeze([
  ['Latin with Cyrillic', ['open p\u0430ypal now'], ['\u0430']], ['Latin with Greek', ['g\u03BF'], ['\u03BF']], ['Latin with Armenian', ['f\u0585x'], ['\u0585']], ['Latin with Cherokee', ['a\u13A0'], ['\u13A0']],
  ['two foreign letters', ['\u0440\u0430ypal'], ['\u0440', '\u0430']], ['a word split by a danger part', ['payp', danger('\u0430l')], ['\u0430']],
  ['a Cyrillic word', ['\u043F\u0440\u0438\u0432\u0435\u0442 hello'], []], ['a Greek word', ['\u03BB\u03CC\u03B3\u03BF\u03C2 x'], []], ['Latin with Chinese', ['ab\u4E2Dc'], []], ['accents', ['caf\u00E9'], []],
])
deckCase('APPR-C2-EP-04', 'words of mixed scripts', 'C2 EP: ' + SCRIPTS.map(([row]) => row).join('; ') + ' → in a word mixing Latin with Cyrillic, Greek, Armenian or Cherokee each of the latter is followed by its code point; no other word is touched', async (t) => {
  const d = await pageOf(t)
  compare(await namedRows(d, SCRIPTS))
})
/** Which letters of each row's command are followed by their code point, and how many code points it shows. */
async function namedRows(d, table) {
  const rows = []
  for (const [row, parts, letters] of table) {
    const { text } = fieldOf(await showCard(d, commandCard(...parts)))
    const named = letters.filter((letter) => new RegExp(letter + '[^\\p{L}\\d]{0,2}' + codeOf(letter.codePointAt(0)).replace('+', '\\+'), 'u').test(text))
    rows.push([row, [named, (text.match(/U\+[0-9A-F]{4}/g) ?? []).length], [letters, letters.length]])
  }
  return rows
}
/** Words of Cyrillic (C) or Greek (G) letters that all look Latin, and words that have one letter that does not. */
const [C_COCO, C_CAP, G_CAP, MIXED] = ['\u0441\u043E\u0441\u043E', '\u0420\u0410\u0422\u041D', '\u039C\u0391\u039D\u039F', '\u0441\u03BF\u0441\u03BF']
/** [row, the command's parts, the letters that must be followed by their code point]. */
const LOOKALIKES = Object.freeze([
  ['Cyrillic', ['cd ' + C_COCO], [...C_COCO]], ['Cyrillic capitals', ['ls ' + C_CAP], [...C_CAP]], ['Greek capitals', ['ls ' + G_CAP], [...G_CAP]], ['both scripts', [MIXED], [...MIXED]],
  ['a part of a path', ['cat ./src/' + C_COCO + '/1'], [...C_COCO]], ['with a hyphen', ['\u0441\u043E-\u0441\u043E'], [...C_COCO]], ['with an extension', [C_COCO + '.sh'], [...C_COCO]], ['cut by a danger part', ['rm ', danger('\u0441\u043E'), '\u0441\u043E'], [...C_COCO]],
  ['one letter that looks like none', ['\u0441\u043E\u043B\u043E'], []], ['Russian words', ['\u043F\u0440\u0438\u0432\u0435\u0442 \u0444\u0430\u0439\u043B \u041C\u043E\u0441\u043A\u0432\u0430 \u0443\u0434\u0430\u043B\u0438\u0442\u044C'], []], ['Greek words', ['\u03BB\u03CC\u03B3\u03BF\u03C2 \u0395\u03BB\u03BB\u03AC\u03B4\u03B1'], []], ['the same word in Latin', ['cd coco PATH'], []],
])
deckCase('APPR-D5-EP-01', 'words of look-alikes alone', 'D5 EP: ' + LOOKALIKES.map(([row]) => row).join('; ') + ' → each letter of a word made only of Cyrillic or Greek letters that all look Latin is followed by its code point; an ordinary word has none', async (t) => {
  compare(await namedRows(await pageOf(t), LOOKALIKES))
})
deckCase('APPR-D5-EP-02', 'in every place', 'D5 EP: such a word as the DSH name, session title, tool, directory, a path, an added argument\'s name and value, and in the reason → its four letters are named in each but the title (the owner, 2026-12-24) and the reason, where it is an ordinary word', async (t) => {
  const d = await pageOf(t)
  const face = await showCard(d, approvalCard({ target: C_COCO, title: C_COCO, toolName: C_COCO, reason: C_COCO, assessment: { workdir: '/' + C_COCO, fields: [field('path', '/' + C_COCO), extraField(C_COCO, C_COCO)] } }))
  const named = (text) => (text.match(/U\+04(41|3E)/g) ?? []).length
  assert.deepEqual([named(face.approval), named(face.reason)], [6 * C_COCO.length, 0], squash(face.approval))
})
/** Ordinary session titles: [row, the title]. */
const SESSION_TITLES = Object.freeze([
  ['Russian, with look-alike words', '\u0421\u0431\u043E\u0440\u043A\u0430: \u0441 \u0432\u0441\u0435 \u041D\u0415\u0422 ' + C_COCO], ['Greek', '\u03BA\u03B1\u03B9 ' + G_CAP], ['Chinese', '\u4FEE\u590D\u767B\u5F55'], ['Hebrew', '\u05E9\u05DC\u05D5\u05DD \u05E2\u05D5\u05DC\u05DD'], ['accents and an emoji', 'Caf\u00E9 \u{1F600}'],
  ['an emoji with a variation selector', '\u2699\uFE0F Setup'], ['a joined emoji', 'Dev \u{1F468}\u200D\u{1F4BB} x'], ['a keycap', '1\uFE0F\u20E3 first'], ['a flag', '\u{1F1F3}\u{1F1FF} site'], ['a joined flag with a variation selector', '\u{1F3F3}\uFE0F\u200D\u{1F308} site'],
])
deckCase('APPR-C1-EP-04', 'session titles in any script', 'EP (the owner, 2026-12-24): ' + SESSION_TITLES.map(([row]) => row).join('; ') + ' → the title reads as it is written, with no code mark', async (t) => {
  const d = await pageOf(t)
  const rows = []
  for (const [row, title] of SESSION_TITLES) {
    const face = await showCard(d, approvalCard({ title }))
    rows.push([row, [face.approval.includes(title), face.codes, /U\+[0-9A-F]{4}/.test(face.approval)], [true, [], false]])
  }
  compare(rows)
})
const [GEAR, CODER] = ['\u2699\uFE0F', '\u{1F468}\u200D\u{1F4BB}']
/** [row, the request, the code points written out in it, what still shows as written]. */
const JOINERS = Object.freeze([
  ['a joiner between letters', { title: 'a\u200Db' }, ['U+200D']], ['a variation selector between letters', { title: 'a\uFE0Fb' }, ['U+FE0F']],
  ['a joiner between an emoji and a letter', { title: '\u{1F468}\u200Dx' }, ['U+200D']], ['a joiner between a letter and an emoji', { title: 'x\u200D\u{1F4BB}' }, ['U+200D']],
  ['a whole emoji beside such a joiner', { title: CODER + ' a\u200Db' }, ['U+200D'], CODER],
  ['emoji in a command', { assessment: { fields: [field('command', 'echo ' + GEAR + ' ' + CODER)] } }, ['U+FE0F', 'U+200D']],
])
deckCase('APPR-C1-EP-05', 'joiners outside an emoji', 'EP (the owner, 2026-12-24): ' + JOINERS.map(([row]) => row).join('; ') + ' → one code each; only a title\'s whole emoji keeps its own', async (t) => {
  const d = await pageOf(t)
  const rows = []
  for (const [row, request, codes, kept = ''] of JOINERS) {
    const { approval, codes: shown } = await showCard(d, approvalCard(request))
    rows.push([row, [shown.map((code) => code.match(/U\+[0-9A-F]{4,6}/)?.[0] ?? code), approval.includes(kept), /[\u200D\uFE0F]/.test(approval.replace(kept, ''))], [codes, true, false]])
  }
  compare(rows)
})
/** [row, the session's reason, the letters that must be followed by their code point there]. */
const REASONS = Object.freeze([
  ['Russian look-alike words', '\u0441 \u0432\u0441\u0435 \u041D\u0415\u0422 ' + C_COCO, []], ['a Greek look-alike word', '\u03BA\u03B1\u03B9 ' + G_CAP, []],
  ['a word mixing Latin with Cyrillic', '\u0432\u0441\u0435 p\u0430ypal', ['\u0430']], ['a word mixing Latin with Greek', '\u03BA\u03B1\u03B9 g\u03BFogle', ['\u03BF']],
])
deckCase('APPR-D5-EP-03', 'the reason', 'D5 EP: ' + REASONS.map(([row]) => row).join('; ') + ' in the session\'s reason → only a word that mixes scripts is named there; the look-alike words \u0441 and \u041D\u0415\u0422 in the command beside it are', async (t) => {
  const d = await pageOf(t)
  const rows = []
  for (const [row, reason, letters] of REASONS) {
    const face = await showCard(d, approvalCard({ reason, assessment: { fields: [field('command', 'echo \u0441 \u041D\u0415\u0422')] } }))
    const codes = (text) => text.match(/U\+[0-9A-F]{4}/g) ?? []
    rows.push([row, [codes(face.reason), codes(fieldOf(face).text)], [letters.map((letter) => codeOf(letter.codePointAt(0))), ['U+0441', 'U+041D', 'U+0415', 'U+0422']]])
  }
  compare(rows)
})
/** [row, the command, the host whose ASCII form shows (null: none does)]. */
const HOSTS = Object.freeze([
  ['a Cyrillic host', 'curl https://\u043F\u0440\u0438\u043C\u0435\u0440.com/x', '\u043F\u0440\u0438\u043C\u0435\u0440.com'], ['a mixed-script host', 'curl "https://p\u0430ypal.com/login"', 'p\u0430ypal.com'],
  ['with user, port and path', 'curl HTTPS://me@\u4F8B\u3048.jp:8443/\u4E2D', '\u4F8B\u3048.jp'], ['an ASCII host', 'curl https://example.com/x', null], ['a non-ASCII path only', 'curl https://example.com/\u4E2D?q=\u4E2D', null],
])
deckCase('APPR-C2-EP-05', 'hosts', 'C2 EP: ' + HOSTS.map(([row]) => row).join('; ') + ' → a host with non-ASCII letters also shows its xn-- form, any other none; the host is never a link', async (t) => {
  const d = await pageOf(t)
  const rows = []
  for (const [row, command, host] of HOSTS) {
    const face = await showCard(d, commandCard(command))
    const { text } = fieldOf(face)
    const ascii = host && new URL('https://' + host).hostname
    rows.push([row, [host ? text.includes(ascii) : text.includes('xn--'), face.markup], [host !== null, []]])
  }
  compare(rows)
})

/** Page-side: the characters of `text` (spaces left out) as they are drawn in the approval block, from left to right; null when it is not there. */
const DRAWN = String(function drawn(text) {
  const walk = document.createTreeWalker(document.querySelector('[data-fishball-deck-front] [data-fishball-deck-approval]') ?? document.createElement('i'), NodeFilter.SHOW_TEXT)
  const all = []
  for (let node = walk.nextNode(); node; node = walk.nextNode()) for (let at = 0; at < node.length; at++) all.push([node, at])
  const from = all.map(([node, at]) => node.nodeValue[at]).join('').indexOf(text)
  if (from < 0) return null
  const boxes = all.slice(from, from + text.length).map(([node, at]) => {
    const range = document.createRange()
    range.setStart(node, at)
    range.setEnd(node, at + 1)
    const { left, top, bottom } = range.getBoundingClientRect()
    return { letter: node.nodeValue[at], left, middle: (top + bottom) / 2 }
  }).filter(({ letter }) => letter.trim())
  const oneLine = Math.max(...boxes.map(({ middle }) => middle)) - Math.min(...boxes.map(({ middle }) => middle)) < 8
  return oneLine ? boxes.sort((a, b) => a.left - b.left).map(({ letter }) => letter).join('') : 'more than one line'
})
const [ALEF, BET, ARABIC] = ['\u05D0', '\u05D1', '\u062F \u0631']
/** [row, the call, the texts whose letters must be drawn in the order they are written]. */
const ORDERS = Object.freeze([
  ['two arguments', { fields: [field('command', 'cp ' + ALEF + ' ' + BET)] }, ['cp ' + ALEF + ' ' + BET]],
  ['Arabic arguments', { fields: [field('command', 'mv ' + ARABIC + ' end')] }, ['mv ' + ARABIC + ' end']],
  ['one word', { fields: [field('command', 'cat ' + ALEF + BET)] }, ['cat ' + ALEF + BET]],
  ['a command that starts with one', { fields: [field('command', ALEF + ' -rf 12 ' + BET + ' 34')] }, [ALEF + ' -rf 12 ' + BET + ' 34']],
  ['a danger part that starts with one', { fields: [field('command', 'rm ', danger(ALEF + ' x ' + BET), ' y')] }, ['rm ' + ALEF + ' x ' + BET + ' y']],
  ['a danger part between two', { fields: [field('command', ALEF + ' ', danger('-rf'), ' ' + BET)] }, [ALEF + ' -rf ' + BET]],
  ['a path field and the directory', { workdir: '/d/' + BET + '/' + ALEF + '/e', fields: [field('file_path', '/a/' + ALEF + '/' + BET + '/c')] }, ['/a/' + ALEF + '/' + BET + '/c', '/d/' + BET + '/' + ALEF + '/e']],
])
deckCase('APPR-C2-EP-06', 'right-to-left letters', 'C2 EP: ' + ORDERS.map(([row]) => row).join('; ') + ' → every letter is drawn in the order it is written, left to right', async (t) => {
  const d = await pageOf(t)
  const rows = []
  for (const [row, assessment, texts] of ORDERS) {
    await showCard(d, approvalCard({ assessment }))
    for (const text of texts) rows.push([row + ' ' + text, await d.run('(' + DRAWN + ')(' + show(text) + ')'), text.replaceAll(' ', '')])
  }
  compare(rows)
})

// ============================================================================ C4 blocked
for (const lang of LANGS) {
  for (const blocked of ['incomplete', 'hidden']) {
    deckCase('APPR-C4-DT-01', blocked + ' ' + lang, 'C4 (' + lang + '): assessment.blocked ' + blocked + ' → its line, Allow once disabled and dead to a click; a typed reason still rejects', async (t) => {
      const { d, card } = await openApproval(live, t, approvalCard({ assessment: { risk: 'high', labels: ['delete'], blocked } }), { lang })
      const face = await faceOf(d)
      assert.deepEqual([squash(face.state), optionOf(face, ASKED.allow)?.disabled, optionOf(face, ASKED.reject)?.disabled], [FACE_WORDS[lang][blocked], true, false])
      await pressOn(d, PRESS.allow)
      await assertNothingChosen(d, '', 'Allow once clicked')
      await d.setDraft(NOTE)
      await confirmBy(d, () => d.enter())
      await assertPosts(d, [rejectBody(card, NOTE)], 'the rejection')
    })
  }
}
deckCase('APPR-C4-ST-01', 'blocked and long', 'C4 × C3: a blocked request with a long command, shown whole and ticked as reviewed → Allow once stays disabled', async (t) => {
  const { d } = await openApproval(live, t, approvalCard({ assessment: { blocked: 'hidden', fields: [field('command', 'x\n'.repeat(9) + 'end')] } }))
  await pressOn(d, PRESS.expand)
  if ((await faceOf(d)).reviewed) await pressOn(d, PRESS.reviewed)
  await pressOn(d, PRESS.allow)
  assert.equal(optionOf(await faceOf(d), ASKED.allow).disabled, true)
  await assertNothingChosen(d, '', 'blocked')
})

// ============================================================================ C4 / D3 over
/** Core's `unavailable` → the card's words; the call shows on UNDELIVERED alone (the joint review, 2026-12-24). */
const UNDELIVERED = 'rejection-undelivered'
const UNAVAILABLE = Object.freeze({ 'request-ended': 'expired', 'request-changed': 'expired', 'request-moved': 'expired', 'request-unreadable': 'unreadable', [UNDELIVERED]: 'undelivered' })
for (const lang of LANGS) {
  deckCase('APPR-C4-DT-02', 'unavailable ' + lang, 'C4/D3 DT (' + lang + '): approval.unavailable ' + Object.entries(UNAVAILABLE).map(([reason, word]) => reason + ' → ' + FACE_WORDS[lang][word]).join('; ') + '; the identity rows stay, the reason and both options are gone, the call too except on ' + UNDELIVERED + ', Skip stays; a typed text or mark is posted nowhere, by Enter or the Send button', async (t) => {
    const d = await pageOf(t, lang)
    const rows = []
    for (const [reason, word] of Object.entries(UNAVAILABLE)) {
      const face = await showCard(d, unavailableCard(approvalCard({ assessment: { risk: 'high', labels: ['delete'] } }), reason))
      const line = squash(face.approval)
      const call = reason === UNDELIVERED
      rows.push([reason, [squash(face.state), ['FBTEST-DSH', 'FBTEST-WORKER title'].filter((name) => line.includes(name)).length, face.fields.length, face.text.includes('ls -la src'), line.includes('/fbtest/work'), face.reason, face.text.includes('FBTEST-REASON'), face.options.length, face.places.includes('skip')], [FACE_WORDS[lang][word], 2, call ? 1 : 0, call, call, null, false, 0, true]])
    }
    compare(rows)
    await d.setDraft(MARK + NOTE)
    await d.enter()
    await assertNoPost(d, 'a mark')
    await d.setDraft(NOTE)
    for (const [way, send] of SEND_WAYS) { await send(d); await assertNoPost(d, way) }
    assert.equal(await dshSaw(d, 'key') + await dshSaw(d, 'click'), 0, 'nor sent as a chat message')
    assert.equal((await d.input()).draft, NOTE, 'the text stays')
  })
}
for (const [reason, text] of [['request-ended', ''], ['request-ended', NOTE], ['request-unreadable', NOTE]]) {
  deckCase('APPR-C4-ST-02', reason + ' while Allow once is chosen, ' + (text ? 'with a note' : 'bare'), 'C4 ST: Allow once chosen' + (text ? ' with a note' : '') + ', then core lists the card as ' + reason + ', then as open again → the choice is gone for good and a send posts nothing' + (text ? '; the note stays' : ''), async (t) => {
    const { d, card, next } = await openApproval(live, t)
    if (text) await d.setDraft(text)
    await allow(d)
    await d.deliver(deckFrame([unavailableCard(card, reason), next]))
    await untilFace(d, (face) => face.state !== null)
    await d.enter()
    await assertNoPost(d, 'while it is over')
    await d.deliver(deckFrame([card, next]))
    await untilFace(d, (face) => face.options.length === 2)
    await assertNothingChosen(d, text, 'open again')
  })
}
for (const reason of ['request-ended', UNDELIVERED]) {
  deckCase('APPR-C4-ST-03', 'Skip over ' + reason, 'C4/D3: Skip on a card that is over (' + reason + ') posts the skip', async (t) => {
    const card = unavailableCard(approvalCard(), reason)
    const { d } = await openApproval(live, t, card)
    await confirmBy(d, () => pressOn(d, PRESS.skip))
    await assertPosts(d, [answerBody(card, card.questions[0], [])], 'skipped')
  })
}
deckCase('APPR-D3-ST-01', 'the rejection comes back', 'D3 ST: a rejection sent and taken, then core lists the card again as rejection-undelivered → no option, no text of the rejection is posted again by Enter or Send', async (t) => {
  const { d, card, next } = await openApproval(live, t)
  await d.setDraft(NOTE)
  await confirmBy(d, () => d.enter())
  await d.deliver(deckFrame([next]))
  const back = unavailableCard({ ...card, cardId: card.cardId + '-again', version: card.version + '-again' }, UNDELIVERED)
  await d.deliver(deckFrame([back]))
  const face = await untilFace(d, (f) => f.key === entryKey(back))
  assert.deepEqual([squash(face.state), face.options.length], [FACE_WORDS.en.undelivered, 0])
  await d.setDraft(NOTE)
  for (const [, send] of SEND_WAYS) await send(d)
  await sleep(QUIET_MS)
  await assertPosts(d, [rejectBody(card, NOTE)], 'the one rejection')
})

/** Calls whose rejection was not delivered: [row, the assessment]. Every one shows as it did on the open card. */
const REJECTED = Object.freeze([
  ['masks, danger marks and added names', { risk: 'high', labels: ['delete', 'credential'], mode: 'read-only', requestedMode: 'danger-full-access', workdir: '/fbtest/else', fields: [field('command', 'curl -H "', MASKED, '" x && ', danger('rm -rf'), ' build'), field('url', '<b>FBTEST-URL</b>\u202E'), extraField('path', 'FBTEST-ADDED')] }],
  ['a blocked call', { risk: 'high', labels: ['credential'], blocked: 'hidden', fields: [field('command', 'sh ', MASKED)] }],
  ['nothing known of it', { risk: 'unknown', labels: ['unknown'], blocked: 'incomplete', mode: undefined, workdir: undefined, fields: [] }],
])
for (const lang of LANGS) {
  deckCase('APPR-D3-DT-01', 'the rejected call ' + lang, 'D3 DT (' + lang + '): ' + REJECTED.map(([row]) => row).join('; ') + ' → on an undelivered rejection the banner, access, directory and every argument read as on the open card, names included; its own state line, no session reason, no option, no checkbox, Skip', async (t) => {
    const d = await pageOf(t, lang)
    const words = FACE_WORDS[lang]
    const rows = []
    for (const [row, assessment] of REJECTED) {
      const card = approvalCard({ assessment })
      const open = await showCard(d, card)
      const names = async () => Object.fromEntries(await Promise.all(open.fields.map(async ({ name }) => [name, await namedAs(d, name)])))
      const before = await names()
      await d.deliver(deckFrame([unavailableCard(card, UNDELIVERED)]))
      const face = await untilFace(d, (f) => f.key === entryKey(card) && f.options.length === 0)
      // The block up to the session's reason: identity, access, directory and arguments.
      // The state line, wherever it stands, is each card's own.
      const callOf = (f) => squash(squash(f.approval).replace(squash(f.state), ' ').split(words.reason)[0])
      rows.push([row, [callOf(face), face.risk, face.fields, await names(), squash(face.state), face.reason, face.text.includes('FBTEST-REASON') || face.text.includes(words.reason), face.reviewed, face.options, face.markup, face.places.includes('skip')],
        [callOf(open), open.risk, open.fields, before, words.undelivered, null, false, null, [], [], true]])
      assert.equal(open.fields.length, assessment.fields.length, row + ': precondition: the open card shows the call')
    }
    compare(rows)
  })
}
deckCase('APPR-D3-ST-02', 'a long rejected call', 'D3 × C3 ST: an undelivered rejection of a call with two long arguments → cut and counted as on an open card; Show all shows both whole, Collapse cuts them again; at no point a checkbox or an option', async (t) => {
  const d = await pageOf(t)
  const [command, input] = [glyphs(300), Array.from({ length: 9 }, (_x, i) => glyphs(5, 400 + 5 * i)).join('\n')]
  const card = approvalCard({ assessment: { fields: [field('command', command), field('input', input)] } })
  const seen = (face) => ['command', 'input'].map((name, i) => shownOf(fieldOf(face, name)?.text, [command, input][i]))
  const cut = seen(await showCard(d, card))
  assert.deepEqual(cut.map((text) => text.length), [180, 15], 'precondition: cut on the open card')
  await d.deliver(deckFrame([unavailableCard(card, UNDELIVERED)]))
  await untilFace(d, (face) => face.options.length === 0)
  const whole = [command, input.replaceAll('\n', '')]
  for (const [label, expanded, shown] of [['Show all', 'false', cut], ['Collapse', 'true', whole], ['Show all', 'false', cut]]) {
    const face = await untilFace(d, (f) => f.expand?.expanded === expanded)
    assert.deepEqual([squash(face.expand?.text), seen(face), face.reviewed, face.options], [label, shown, null, []])
    const line = squash(face.approval)
    if (expanded === 'false') assert.ok(line.includes(FACE_WORDS.en.characters(180, 300)) && line.includes(FACE_WORDS.en.lines(3, 9)), line)
    await pressOn(d, PRESS.expand)
  }
})
deckCase('APPR-D3-ST-03', 'read, then unreadable, open again and undelivered', 'C3/C4/D3 ST: a long card shown whole, ticked and Allow once chosen, then its request cannot be read for a while → no checkbox, no option, a send posts nothing; open again (the same request, so C3 keeps the tick) → Allow once can be chosen but is not, and a send posts nothing; chosen anew, then the card as an undelivered rejection → again no checkbox, no option, nothing posted', async (t) => {
  const { d, card, next } = await openApproval(live, t, commandCard(glyphs(300)))
  await reviewAll(d)
  const over = async (reason, words) => {
    await allow(d)
    await d.deliver(deckFrame([unavailableCard(card, reason), next]))
    const face = await untilFace(d, (f) => f.options.length === 0)
    assert.deepEqual([squash(face.state), face.reviewed, face.options], [words, null, []])
    for (const [way, send] of SEND_WAYS) { await send(d); await assertNoPost(d, reason + ', ' + way) }
  }
  await over('request-unreadable', FACE_WORDS.en.unreadable)
  // Core lists such a card as open again; an undelivered rejection is a card of its own and never comes back as open.
  await d.deliver(deckFrame([card, next]))
  const open = await untilFace(d, (f) => f.options.length === 2)
  assert.deepEqual([open.reviewed?.checked, optionOf(open, ASKED.allow).disabled], [true, false])
  await assertNothingChosen(d, '', 'open again')
  await over(UNDELIVERED, FACE_WORDS.en.undelivered)
})

// ============================================================================ every other card
deckCase('APPR-C1-EP-03', 'control: other cards', 'Contract head: a question card, also one offering "Allow once" and "Reject", has none of the approval card\'s parts and still takes a typed label as its answer', async (t) => {
  const card = qCard([single('q', 'FBTEST-AC which?', [ASKED.allow, ASKED.reject])])
  const { d } = await openApproval(live, t, card)
  const face = await faceOf(d)
  assert.deepEqual([(await d.state()).deck.front.question, face.risk, face.approval, face.state, face.expand, face.options.map(({ text }) => squash(text))], ['FBTEST-AC which?', null, null, null, null, [ASKED.allow, ASKED.reject]])
  await d.setDraft(ASKED.allow)
  await until(d, (s) => pickedLabels(s).length === 1)
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [{ ...answerBody(card, card.questions[0], [ASKED.allow]) }], 'the label')
})
