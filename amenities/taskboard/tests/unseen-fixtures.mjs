/** Text with characters nobody sees (the review's Low finding, 2026-12-23), for quotes and Project names. Escaped, so a reader sees them. */
/** Where they belong: [label, text] kept whole. */
export const BELONGS = Object.freeze([
  ['a joined emoji with a skin tone', 'Crew \u{1F469}\u{1F3FD}\u200D\u{1F680}'], ['a rainbow flag', '\u{1F3F3}\uFE0F\u200D\u{1F308} plans'], ['a family', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467} trip'],
  ['the flag of England', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F} trip'], ['Persian', '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645'],
  ['Hindi', '\u0915\u094D\u200D\u0937'], ['Sinhala', '\u0DC1\u0DCA\u200D\u0DBB\u0DD3'], ['Bengali', '\u09B0\u200D\u09CD\u09AF\u09BE\u09AE'], ['Arabic and Hebrew without marks', '\u0645\u0634\u0631\u0648\u0639 \u05E9\u05DC\u05D5\u05DD'], ['Chinese', '\u6625\u5B63\u9009\u9898'],
  ['a red heart and a keycap', '\u2764\uFE0F 1\uFE0F\u20E3'], ['a Han character in its chosen form', '\u845B\u{E0100}\u57CE'], ['Mongolian', '\u182E\u1823\u1829\u182D\u180B\u1823\u182F'],
])
const tags = (text) => [...text].map((c) => String.fromCodePoint(0xE0000 + c.codePointAt(0))).join('')
/** Where they do not: [label, text, the text without them]. */
export const HIDES = Object.freeze([
  ['a right-to-left override', 'invoice\u202Egpj.exe', 'invoicegpj.exe'], ['isolates', '\u2066Alpha\u2069 x', 'Alpha x'], ['direction marks', 'Al\u200Epha\u200F \u061Cx', 'Alpha x'], ['a zero-width space', 'Al\u200Bpha', 'Alpha'],
  ['U+2060', 'Al\u2060pha', 'Alpha'], ['invisible operators', 'Al\u2061\u2064pha', 'Alpha'], ['a byte order mark inside', 'Al\uFEFFpha', 'Alpha'], ['tags spelling words', 'Alpha' + tags('approve all') + ' x', 'Alpha x'],
  ['a joiner between Latin letters', 'Al\u200Dpha\u200C x', 'Alpha x'], ['tags after an ordinary emoji', '\u{1F600}' + tags('ok') + ' x', '\u{1F600} x'], ['a joiner after an emoji with nothing to join', '\u{1F600}\u200D x', '\u{1F600} x'],
  ['variation selectors after letters, digits and kana', 'Al\uFE0Fpha\u{E0100} 1\uFE0F \u3042\uFE00', 'Alpha 1 \u3042'], ['a second one after an emoji and a Han character', '\u2764\uFE0F\uFE0F \u845B\u{E0100}\u{E0101}', '\u2764\uFE0F \u845B\u{E0100}'],
  ['a second selector after a Mongolian letter', '\u1820\u180B\u180B\u180C x', '\u1820\u180B x'], ['a run of Mongolian selectors after a Latin letter', 'Al\u180B\u180B\u180Bpha', 'Alpha'],
  ['one that seems to belong until another goes', 'Al \uFE0F\u200C\u0645\u06CC', 'Al \u0645\u06CC'],
])
