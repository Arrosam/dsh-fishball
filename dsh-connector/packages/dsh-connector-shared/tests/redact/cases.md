# R-FIX-REDACT: the redactor (`dsh-connector-shared/redact`)

Source: the R-FIX-REDACT requirements relayed with the task (2026-11-18). Expected outputs come from
them only, never from `redact.js`. The rows are data in [constants.mjs](<constants.mjs>) (`REDACT_ROWS`);
[cases.mjs](<cases.mjs>) registers them for each SDK. Each test name is `<case id> <row> [SDK x] <title>`.

Every row checks three things: the exact output; every planted secret substring is absent from the
output; and `redact(output) === output` (idempotence). The mask text is exactly `[redacted]`.

## Requirements under test

| # | Rule |
| --- | --- |
| R1 | A name is a bare identifier or a quoted one (`"…"`, `'…'`, or escaped JSON `\"…\"`). It is split at camelCase, acronym and non-alphanumeric boundaries. It is sensitive if any component is exactly token, key, secret, password, credential or authorization, or that word plus `s`. `APIKEY` and `apikey` are one component, so they stay unchanged (a known limitation). |
| R2 | The separator is `:` or `=` straight after the name. After a quoted name (`'…'`, `"…"`, `\"…\"`) `=>` is one too, for util.inspect's Map entries. After a bare name `=>` is an arrow function, so it is not a separator (the second review, 2026-11-18). The separator is with optional spaces or tabs on either side and no newlines. A name with no separator masks nothing. |
| R3a | A quoted value has its contents masked and keeps its delimiters. Escapes are honoured, one level of escaped JSON included. An empty value stays as it is. An unterminated value is masked to the end of its line. |
| R3b | A container (`[` or `{`) is masked whole, and the brackets inside strings do not count. A container may span lines. An unbalanced container is masked to the end of the text. Inside a container, a `'`, `"` or `` ` `` opens a string only when an unescaped closing quote follows on the same line. A quote with no closer on its line is an ordinary character (the second review, 2026-11-18). There is one exception: a string that runs to the end of the text still opens (the third review, F2, the shape the F4 cut's head can end in). An escaped quote (`\'`, `` \` ``, `\"`) opens no string (F1). After an escaped key (`\"name\"`), the container is read in escaped mode: its strings are `\"…\"` (an inner `\\\"` does not end them), and a raw `"` also ends the container. An escaped string not closed by `\"` ends at the raw `"` or at its line end, and counting resumes on the next line. With no raw `"`, an unbalanced escaped container still runs to the end of the text (the review, 2026-11-18). |
| R3c | An Authorization name with an unquoted value is masked to the end of the line, scheme included. |
| R3d | Any other sensitive name with an unquoted value has its run masked. The run ends at whitespace, `"`, `'`, `,`, `;`, `&` or the end of the text. A leading `Bearer` or `Basic` (any case) is masked together with the next run. |
| R5 | A backtick is a quote wherever a quote is: in quoted values and in strings inside containers. util.inspect uses it for a string that holds both `'` and `"` (the second review). |
| R8 | About 64 KiB of adversarial input (quotes, nesting) redacts in under one second (the second review). |
| R4 | A standalone `Bearer <run>` keeps its scheme and masks the run. Only spaces or tabs may come before the run, never a newline. A standalone `Basic` is not masked. |
| R5 | A run of 32 or more characters from `[A-Za-z0-9_+=-]` is masked. `/` and `.` split runs. |
| R6 | Overlapping or touching masks merge into one. |
| R7 | The function is pure and stateless. Unrelated text comes back unchanged, and several credentials in one text are all masked. |

## Surviving contracts

| Id | Observable outcome |
| --- | --- |
| RED-EP-01/02/03 | Mask all six sensitive words (Authorization is tested below), with case, plural, acronym, underscore, hyphen, dot and quoted-name examples; leave substring matches, the one-component APIKEY limitation and sensitive words only in values alone. |
| RED-BVA-01 | Accept colon/equals with horizontal spacing; refuse missing separators, newlines on either side and missing values. Quoted Map entries accept `=>` (including a container and an adjacent plain entry); a bare JavaScript arrow parameter does not. |
| RED-DT-01 a | Mask single/double/backtick values without changing delimiters; include escape handling, empty and one-character boundaries, unterminated line/EOF, escaped JSON and quoted Authorization. |
| RED-DT-01 b | Mask nested, unbalanced and escaped containers while preserving suffix text. Quoted brackets do not close containers; lone quotes at a line end differ from quotes running to EOF; raw quotes and line ends terminate escaped strings as specified. |
| RED-DT-01 c/d | Authorization masks through end of line, including arbitrary schemes and punctuation; ordinary names stop at the specified run terminators. Basic/Bearer join the next run only; a scheme alone is still masked under a sensitive name. |
| RED-EP-04, RED-BVA-02 | Standalone Bearer keeps its written scheme; Basic, missing credentials and a following line do not match. Opaque runs check 31/32/33, the extended character class, and dot/slash splitting. |
| RED-EP-05/06, RED-ST-01 | Coincident, overlapping and touching regions produce one mask. Multiple secrets mask independently; ordinary diagnostics, Unicode and empty text stay unchanged. Calls do not share state. |
| RED-PERF-01 | Retain all seven adversarial scans with explicit output and time budget. |
| RFI-F03 | For each fixture, all line-boundary splits including one piece match an independent exact oracle; no planted secret appears in a piece. Check carry open/closed, default carry, a piece wholly inside a container, and continuation into later ordinary text. |

Total: 117 tests per SDK (101 data rows, 7 performance cases, 8 continuation cases, 1 statelessness case).
