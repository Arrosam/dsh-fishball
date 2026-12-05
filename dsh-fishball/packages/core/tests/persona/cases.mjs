/**
 * R-B4: DSH's own markdown parser, run offline, shows why the persona rule exists and that the rule's
 * form works. The parser is cut verbatim out of the current DSH's web frontend bundle
 * (dsh-markdown.mjs). "Shown as bold" means the parse holds a `strong` node; "asterisks shown" means
 * a literal `**` is left in plain text.
 *
 * | id     | technique                  | requirement                                          | expected |
 * |--------|----------------------------|------------------------------------------------------|----------|
 * | PBR-01 | EP (the reported bug)      | **还在进行中：**dsh keeps its asterisks              | no strong node; `**` left in plain text |
 * | PBR-02 | EP (the rule's form)       | **还在进行中**：dsh is bold with no asterisks        | strong "还在进行中"; plain text "：dsh" |
 * | PBR-03 | DT (form x what follows)   | after the punctuation: letter, digit, Chinese, space, end of line, ASCII punctuation | outside form: bold in every row. Inside form: asterisks shown after a letter or digit, bold otherwise |
 * | PBR-04 | EP (each Chinese mark)     | the rule covers every Chinese punctuation mark       | outside form bold; inside form with a letter after it shows asterisks |
 * | PBR-05 | EP (in context)            | a mid-line mark, two bold runs, list items           | every bold run found, no asterisks left over |
 * | PBR-06 | EP (the persona's example) | the examples the persona gives behave as it says     | the form to write is bold, the form not to write shows asterisks when a letter follows |
 */
import assert from 'node:assert/strict'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { AFTER_NON_WORD, AFTER_PUNCT, AFTER_WORD, BOLD_SENTENCES, CHINESE_PUNCT, PERSONA_BOLD } from './constants.mjs'
import { boldSummary, loadRenderer } from './dsh-markdown.mjs'

const { words: WORDS, punct: PUNCT } = PERSONA_BOLD
const outside = (words, punct, after) => PERSONA_BOLD.marker + words + PERSONA_BOLD.marker + punct + after
const inside = (words, punct, after) => PERSONA_BOLD.marker + words + punct + PERSONA_BOLD.marker + after

/** The example's own follower ("dsh"): a letter, after which the forbidden form shows its asterisks. */
const EXAMPLE_AFTER = 'latin'

let renderer
/** The renderer, built once per process (one bundle extraction for every row). */
const show = async (markdown) => boldSummary((await (renderer ??= loadRenderer())).parse(markdown))

/**
 * `**words**<punct><after>` (the rule's form) is bold with the punctuation outside; `**words<punct>**<after>`
 * (the form the rule forbids) shows its asterisks verbatim after a letter or digit, and is closed by
 * the renderer otherwise, so the rule is only needed after a letter or digit.
 */
async function assertForms(punct, name) {
  const after = AFTER_PUNCT[name]
  const closed = await show(outside(WORDS, punct, after))
  assert.deepEqual(closed.strong, [WORDS], 'the rule\'s form is bold')
  assert.equal(closed.plain, punct + after)
  const unclosed = await show(inside(WORDS, punct, after))
  if (AFTER_WORD.includes(name)) {
    assert.deepEqual(unclosed.strong, [], 'the form the rule forbids shows its asterisks')
    assert.equal(unclosed.plain, inside(WORDS, punct, after))
  } else {
    assert.ok(AFTER_NON_WORD.includes(name), name + ' is classified')
    assert.deepEqual(unclosed.strong, [WORDS + punct], 'closed by the renderer here')
  }
}

export function registerPersonaBoldCases() {
  // PBR-03 over what follows the example's mark, PBR-04 over each mark with a letter after it. Their
  // shared row (the example's mark, then "dsh") is PBR-01's text (asterisks shown) and PBR-02's (bold).
  for (const [name, after] of Object.entries(AFTER_PUNCT)) {
    const ids = name === EXAMPLE_AFTER ? 'PBR-01 PBR-02 PBR-03 PBR-04' : 'PBR-03'
    caseTest(ids, name, `${PERSONA_BOLD.bad}/${PERSONA_BOLD.good} followed by ${name} (${JSON.stringify(after)})`, () => assertForms(PUNCT, name))
  }
  for (const mark of CHINESE_PUNCT.filter((m) => m !== PUNCT)) {
    caseTest('PBR-04', undefined, 'Chinese mark ' + mark, () => assertForms(mark, EXAMPLE_AFTER))
  }

  for (const [name, { text, strong }] of Object.entries(BOLD_SENTENCES)) {
    caseTest('PBR-05', undefined, 'in context: ' + name, async () => {
      const shown = await show(text)
      assert.deepEqual(shown.strong, strong)
      assert.equal(shown.plain.includes(PERSONA_BOLD.asterisk), false, 'no asterisk left in plain text')
    })
  }

  caseTest('PBR-06', undefined, 'the persona keeps Chinese punctuation outside bold markers', async () => {
    const persona = (await importBound(PERSONA_BOLD.module))[PERSONA_BOLD.roleExport]
    const rule = persona.split(PERSONA_BOLD.lineBreak).find((line) => /\bChinese punctuation\b/i.test(line))
    assert.ok(rule, 'missing the Chinese punctuation rule')
    assert.match(rule, /\boutside\b/i)
    assert.match(rule, /\bbold\b|\*\*/i)
  })
}
