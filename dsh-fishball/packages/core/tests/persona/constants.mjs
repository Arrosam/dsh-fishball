/**
 * Vocabulary for the persona bold-text rule cases (R-B4; README.md beside this file).
 *
 * The requirement: in bold text, Chinese punctuation goes outside the `**` markers, because DSH's
 * chat renderer leaves `**还在进行中：**dsh` unclosed (asterisks shown) and renders
 * `**还在进行中**：dsh` bold. The persona (core's src/persona.js, its PERSONA_ROLE data export) carries
 * the rule line with both forms of the example. Every value here is the requirement's example or
 * fixture text, or the shape of DSH's own shipped web frontend bundle.
 */
import path from 'node:path'

/** fishball-core's folder (tests/persona/ is two levels below it). */
const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')

export const PERSONA_BOLD = Object.freeze({
  /** The persona module as the plugin ships it (data exports only are read). */
  module: path.join(PACKAGE_DIR, 'src', 'persona.js'),
  roleExport: 'PERSONA_ROLE',
  lineBreak: '\n',
  /** The bold marker, and the two forms of the requirement's example: to write, and not to write. */
  marker: '**',
  asterisk: '*',
  /** The example's words and its Chinese punctuation mark (the full-width colon, U+FF1A). */
  words: '还在进行中',
  punct: '：',
  good: '**还在进行中**：',
  bad: '**还在进行中：**',
})


/** The mdast node types the bold checks read. */
export const MDAST = Object.freeze({ text: 'text', strong: 'strong' })

/** Characters that may follow the punctuation, by class (the renderer decides by what follows a closing marker). */
export const AFTER_PUNCT = Object.freeze({
  latin: 'dsh',
  upper: 'DSH',
  digit: '1',
  accented: 'é',
  cyrillic: 'ж',
  chinese: '好',
  space: ' dsh',
  end: '',
  asciiPunct: '.',
})
/** After which the unclosed form stays unclosed (a letter or digit follows the closing marker), and after which it closes. */
export const AFTER_WORD = Object.freeze(['latin', 'upper', 'digit', 'accented', 'cyrillic'])
export const AFTER_NON_WORD = Object.freeze(['chinese', 'space', 'end', 'asciiPunct'])

/** Chinese (full-width and CJK) punctuation marks: the persona rule covers these. */
export const CHINESE_PUNCT = Object.freeze(['，', '。', '！', '？', '；', '：', '、', '）', '」', '”', '…', '—', '（', '【', '》'])
/** Texts for the sentence-level cases. */
export const BOLD_SENTENCES = Object.freeze({
  midLine: Object.freeze({ text: '状态：**还在进行中**：dsh 继续', strong: Object.freeze(['还在进行中']) }),
  twoBold: Object.freeze({ text: '**还在进行中**：dsh 和 **另一个**：abc', strong: Object.freeze(['还在进行中', '另一个']) }),
  list: Object.freeze({ text: '- **还在进行中**：dsh\n- **完成**：x', strong: Object.freeze(['还在进行中', '完成']) }),
})
