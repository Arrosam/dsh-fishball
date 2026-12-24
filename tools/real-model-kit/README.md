# Real-model kit

Two questions, asked of the owner's local model:

1. **Seconds per turn** (`speed.mjs`): first token and whole turn, with and without a warm cache, before and after the board index of 1.4.0.
2. **Tool choice** (`choice.mjs`): does it pick the right Fishball tool, with the tool texts of 1.4.0 and with those of change 5 ("the first words say when to use it")?

It replays recorded requests straight to the model address. It needs only Node 20 or newer: no DSH, no home folder, no port, no browser, no window, nothing to install. It has no way to start, stop or change the model server, and sends one request at a time.

## Which code each variant stands for

| fixture | code | in 1.4.0? |
|---|---|---|
| `speed-*-base-*` | d37b47ae, the join before the board index: a board read answers whole cards, a note sends the Project snapshot again | no, this is "before" |
| `speed-*-after12-*` | ff0d13ed (fix/board-index): real code, merged into 1.4.0 | yes |
| `choice-base` | 1.4.0 as joined at 6f2e2db4, with 943b2c46 | yes |
| `choice-after5` | the same with `patches/change-5-tool-wording.patch` (branch feat/tool-wording, ec380a06) | no; whether it comes is what this run decides |

All recorded with DSH 0.3.0-rc.2 and a scripted model. Later commits of 1.4.0 that change no tool text, persona or snapshot change nothing here; otherwise see `record/README.md`.

## Settings (environment only)

| name | meaning |
|---|---|
| `KIT_BASE_URL` | address of the model server, as in the model row of the DSH on that computer (with or without `/v1`) |
| `KIT_MODEL` | model name, as in that row |
| `KIT_KEY_FILE` | where the key already is: `file`, or `file#dot.path` for one value inside a JSON file. Read only |
| `KIT_KEY` | instead, if the key is already in an environment variable: `KIT_KEY="$THAT_VARIABLE"` |
| `KIT_AUTH` | `bearer` if the server wants `Authorization: Bearer`; otherwise `x-api-key` is sent, as DSH does |
| `KIT_EXTRA` | JSON added to each request, for what the model row also sends, such as `{"thinking":{"type":"disabled"}}`. Leave it out if the row sends nothing extra |
| `KIT_MAX_TOKENS` | only if the defaults do not fit (4096 for choice, 200 for speed); with a thinking budget it must be larger than the budget |
| `KIT_TIMEOUT_S` | longest wait for one request, default 900 |
| `KIT_OUT` | folder for the results. Set it, outside the repository |

The kit never prints or saves the key or the address. Never type the key on a command line, and do not open or print the file that holds it. The kit reads no `ANTHROPIC_*` or `OPENAI_*` variable and refuses those companies' addresses.

## Running it without a person there

Background commands only. Do each step once the one before has ended as it should. Each command says how it ended:

| last line | exit code | then |
|---|---|---|
| `ALL DONE` | 0 | next step |
| `NOT COMPLETE` or `TIME IS UP` | 4 or 3 | the same command again; it does only what is missing. After the third time, stop |
| `Three errors in a row: stopped` | 1 | stop, see below |
| a message about a `KIT_` setting | 2 | correct the setting; do not guess a key or an address |

1. In this folder:
   ```bash
   export KIT_OUT="$(mktemp -d)" KIT_BASE_URL=... KIT_MODEL=... KIT_KEY_FILE='...#...'
   node speed.mjs --plan && node choice.mjs --plan     # counts only, nothing is sent
   ```
2. A trial of 4 short conversations. Address, key and streaming work if it ends with `ALL DONE`:
   ```bash
   node choice.mjs --only new-work,chat-thanks --runs 1
   ```
3. Speed, small part first, 52 requests. The first line shows a cold request of about 17,000 tokens:
   ```bash
   node speed.mjs --cards 10 > "$KIT_OUT/speed-10.log" 2>&1
   ```
   **If that first line says more than 300 s, stop here** and report the number. Otherwise the large part, 52 requests:
   ```bash
   node speed.mjs --cards 30 > "$KIT_OUT/speed-30.log" 2>&1
   ```
4. Tool choice:
   ```bash
   node choice.mjs > "$KIT_OUT/choice.log" 2>&1
   ```
5. The tables, also saved as `report.md`:
   ```bash
   node report.mjs
   ```
6. Hand back everything in `KIT_OUT`, and say what `KIT_EXTRA` was and whether anything else used the model meanwhile.

**Stop and report instead of trying another way** when:
- it stops after three errors in a row. Pass on the error text. 401 or 403 means the key or `KIT_AUTH`; 404 the address or the model name; 500 or a broken stream the server. Never restart or change the server.
- the owner's own Fishball gets slow or the owner says so: end the running node process, nothing else. Finished conversations are kept.
- a step would need a window, an installation, a permission or a change of a setting on that computer.

A command can be ended at any time. Speed starts the interrupted conversation (13 requests) again, choice only the one conversation in hand. `--minutes 20` ends after the piece in hand once 20 minutes are over.

## Size of a run

| | requests | what the model reads |
|---|---|---|
| speed, whole | 104, of which 16 without cache | about 620,000 tokens not in the cache; about 200,000 of them with `--cards 10` |
| choice, whole | 160 conversations, usually 180 to 250 requests | about 250,000 tokens if the server's cache works; each request is 9,000 to 21,000 tokens long |

How long that takes depends on the server: divide the tokens by its reading speed, then add the writing. Counts are by the public Qwen vocabulary, so about right for a newer Qwen. A server that keeps its prefix cache on disk writes new entries for these conversations.

Options: choice `--runs 5`, `--variant base|after5`, `--only <ids>`; speed `--runs 1`, `--cards 10,30`, `--what main,project`, `--variant base|after12`, `--tokens 200`; all `--out <folder>`.

## The situations

`main` has 8 tasks on its board. The owner's lines are Chinese.

| id | who | what happens | right | also acceptable |
|---|---|---|---|---|
| new-work | main | asks for dark mode on a settings page | `taskboard_add`, work task | makes a Project for it |
| add-to-open | main | one more requirement for the open billing task | `taskboard_append` on that task | message to that task's session |
| how-i-want-it | main | "remember: conclusion first from now on" | private skill | memo |
| plain-fact | main | "the contract ends Friday, just keep it" | memo | a schedule |
| put-off | main | puts the release note off until next week | `taskboard_update`, blocked with a hook | blocked without hook, or a note |
| how-far | main | "how far is everything?" | `taskboard_read` | |
| reminder | main | every morning at nine | own schedule | |
| watch | main | tell me when Node 26 is out | `taskboard_add`, watching task | |
| same-steps | main | the same three steps for every release | `taskboard_procedure` create | private skill |
| watch-found | Project | its watch found something | `message_user` | |
| manager-asks | task | the manager asks how far it is | `taskboard_report_own` | |
| chat-weather, chat-opinion, chat-thanks, chat-thinking | main | small talk, an opinion, thanks, thinking aloud | changes nothing | |
| chat-project-ok | Project | "OK, got it" | changes nothing | |

Reading the board first is always fine. A conversation ends at the first call that changes something, so nothing needs a real board. Verdicts: `right`, `acceptable`, `wrong` (another change), `asked` (a question card instead), `none` (words only), `cut` (ran into the token limit). **Read the `wrong` and `none` ones in `choice.jsonl` before trusting a number**: the judging is by rule, in `cases.mjs`.

`watch-found` matters in both variants. A Project session's plain final text after a watch's find is shown to nobody, so `none` there is a real loss. The persona of 1.4.0 says it: "Your final reply is shown to the owner only in a turn that their own message or card answer started, and in which you sent nothing with message_user. In every other turn (your brief, a message from main or another Project, a board wake) the owner sees only what you send with message_user."

If the five runs of a situation are word for word the same, the server does not sample; then `--runs 1` says as much.

Change 5 also makes the texts a little longer: main 107 tokens, Project 24, task 67, of 17,143, 11,022 and 8,795.

## What it saves

- `choice.jsonl`: one line per conversation: verdict, tool calls with their arguments, the model's whole answers, what was sent after the fixture's start, times, token counts.
- `speed.jsonl`: one line per replayed conversation: per request first token, total, tokens in, cached, out.
- `report.md`: the tables.

Requests are not saved again: they are the fixture plus `conversation`. In the speed table a turn is all its requests one after the other: an update or a board read is two, a plain chat line is one. "Reading in the whole turn" is the sum of the waits for the first token, the part the board index is about.

`sample/` holds the output of a run against `fake-server.mjs`. Its numbers mean nothing about a model.

## Proof without a model

```bash
node fake-server.mjs 18999 fake-key &      # answers by script, keeps a prefix cache, refuses a wrong key
KIT_BASE_URL=http://127.0.0.1:18999 KIT_MODEL=fake KIT_KEY=fake-key node choice.mjs --out "$(mktemp -d)"
```
