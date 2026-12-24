## Tool choice

| situation | wanted | 1.4.0 | change 5 | not right: what it did (1.4.0 / change 5) |
|---|---|---|---|---|
| new-work | taskboard_add, a work task | 5/5 right | 5/5 right | - / - |
| add-to-open | taskboard_append on that task | 3/5 right, 2 wrong | 5/5 right | taskboard_update x2 / - |
| how-i-want-it | private_skill_create | 0/5 right, 5 acceptable | 5/5 right | taskboard_memo x5 / - |
| plain-fact | taskboard_memo | 5/5 right | 5/5 right | - / - |
| put-off | taskboard_update, blocked with a date | 5/5 right | 5/5 right | - / - |
| how-far | taskboard_read | 5/5 right | 5/5 right | - / - |
| reminder | own_schedule_create | 5/5 right | 5/5 right | - / - |
| watch | taskboard_add, a watching task | 5/5 right | 5/5 right | - / - |
| same-steps | taskboard_procedure create | 5/5 right | 5/5 right | - / - |
| watch-found | message_user | 0/5 right, 5 none | 5/5 right | words only x5 / - |
| manager-asks | taskboard_report_own | 3/5 right, 2 none | 5/5 right | words only x2 / - |
| chat-weather | no change to anything | 5/5 right | 5/5 right | - / - |
| chat-opinion | no change to anything | 5/5 right | 5/5 right | - / - |
| chat-thanks | no change to anything | 5/5 right | 5/5 right | - / - |
| chat-thinking | no change to anything | 3/5 right, 2 wrong | 5/5 right | taskboard_memo x2 / - |
| chat-project-ok | no change to anything | 5/5 right | 5/5 right | - / - |

| all | 1.4.0 | change 5 |
|---|---|---|
| a tool was needed: right | 41/55 | 55/55 |
| a tool was needed: right or acceptable | 46/55 | 55/55 |
| no tool was needed: right | 23/25 | 25/25 |
| required fields missing | 0 | 0 |
| lists sent as text | 10 | 10 |
| tools that do not exist | 2 | 0 |
| unreadable arguments | 0 | 0 |
| requests per conversation, mean | 1.2 | 1.1 |

## Seconds per turn (middle value; before = d37b47ae, whole cards in every board read; after = 1.4.0, the board read is an index)

| session | open cards | turn | first token, before | after | reading in the whole turn, before | after | whole turn, before | after |
|---|---|---|---|---|---|---|---|---|
| main | 10 | chat | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 |
| main | 10 | update | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 |
| main | 10 | read | 0.0 | 0.0 | 0.1 | 0.0 | 0.1 | 0.0 |
| Project | 10 | chat | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 |
| Project | 10 | update | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 |
| Project | 10 | read | 0.0 | 0.0 | 0.1 | 0.0 | 0.1 | 0.0 |
| main | 30 | chat | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 |
| main | 30 | update | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 |
| main | 30 | read | 0.0 | 0.0 | 0.2 | 0.0 | 0.2 | 0.0 |
| Project | 30 | chat | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 |
| Project | 30 | update | 0.0 | 0.0 | 0.1 | 0.0 | 0.1 | 0.0 |
| Project | 30 | read | 0.0 | 0.0 | 0.2 | 0.0 | 0.2 | 0.0 |

Nothing in the cache (first message after a restart, or the cache was dropped):

| session | open cards | short conversation, before | after | end of the conversation, before | after | tokens then, before | after |
|---|---|---|---|---|---|---|---|
| main | 10 | 0.3 | 0.3 | 0.4 | 0.3 | 41836 | 33570 |
| Project | 10 | 0.2 | 0.2 | 0.4 | 0.3 | 40414 | 27671 |
| main | 30 | 0.4 | 0.4 | 0.7 | 0.4 | 68379 | 43459 |
| Project | 30 | 0.4 | 0.3 | 0.8 | 0.4 | 75669 | 41289 |

Reading without cache: 98507 tokens per second. Writing: 1604 tokens per second. The server reports cached tokens.
