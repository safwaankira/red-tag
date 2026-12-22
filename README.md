# Red Tag

Red Tag recalls a wrong decision in Jira like a faulty product: it finds every ticket built on it, tags each one, and stays open until every one is cleared or reworked.

**[Watch the 68-second demo](https://youtu.be/8FCPry-Z4fU)** · **[Devpost entry](https://devpost.com/software/red-tag-5pxhzy)** · **[Install on your Jira site](https://developer.atlassian.com/console/install/438462d4-a4e3-4ed7-aeaf-88bb0ce5e013?signature=AYABeJaS9jMBx3FxSEn2iIzziwUAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBV%2F11C6GGj%2BVPlKdAeOH19QAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDG1tEZmHpm5VmO39VQIBEIA7OgPzFTKSqaHnV5gadyd9%2BNqvaonV1nce85GtwxVScV%2FAgLzBvv7QRDARKLN9ibTr8hRj2WIzPJvki1kAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgERwmBBSjVUFjALUZKB6uMTAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM1Nbx4iXCBmGK2s6CAgEQgDutNVw7NyQaUsdHDSWuuLxMd4UAnowxgPksQSdE4FyfMI%2Fg0b%2BkX6%2F0Iz%2B3wMsdvvwSnpT0fAxK0%2Bk31gAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAU7GHLmYYmKopMcrrZQuoJQAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxufRX295geMLnRTJMCARCAO2cdqaoECZwRQ3dLWYBP1ftfuyAyShsxDJ9hhPNailktyLc%2BVT0hNQm2zba1w7T1skJh9%2FfwV4qML7zqAgAAAAAMAAAQAAAAAAAAAAAAAAAAAFm90g1fQFhhYYzba9uK3%2Fv%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKMBK7IEPO2SWYeIGTU9SGTbfwm40csdYOnCAa1u0ryA6ccBtjCE%2FyFwS1PV8%2BWSibRTVzPoKwmHDnmtO4SvyIorls%3D&product=jira)**

[![Jira shows 4 linked tickets. Red Tag found 8.](docs/trace.jpg)](https://youtu.be/8FCPry-Z4fU)

| ![A Jira ticket's sidebar with a red HELD tag saying what was wrong, what to do instead and why the ticket is included](docs/held-tag.jpg) | ![The Rovo agent answering that WEB-9 is not safe to work on as written, and why](docs/rovo-agent.jpg) |
| --- | --- |
| The hold is on the ticket itself | The Rovo agent answers from the same record. It can only read. |

It is an Atlassian Forge app for Jira Cloud, for the engineering lead who reverses a technical decision mid-project and has to stop people building on the old one. Entry for Codegeist 2026, Apps for Software Teams, with a Rovo agent.

- **Trace.** From the decision ticket, it follows links, sub-tasks and children up to 4 steps out, and says why each ticket is included: "SHOP-3 blocks SHOP-4, which has sub-task SHOP-8".
- **Tag.** Every ticket in the trace says **HELD** beside "Red Tag" in its right sidebar, with nothing to set up. Open it for the hang tag: what was wrong, what to do instead, and two answers, "Not affected" or "Reworked".
- **Track.** The recall will not close until every ticket has an answer. Finished tickets that nobody answered for come first, as "Escaped".
- **Ask Rovo.** The Red Tag agent answers "Is this ticket safe to work on?" from the same data. It can only read.

## What is real

- **Real:** the trace, tags, answers, closing check, sidebar state and Rovo actions all work on your site's own tickets and permissions. Nothing on screen is typed in.
- **Sample:** the story behind **Load a sample project story** is invented, but it creates ordinary Jira tickets, and Red Tag treats them like any others.
- **Mock:** `mock/` is an in-memory Jira for the tests and screenshots. It is not in the installed app.
- **Confirmed by hand on a live site:**
  - On a team-managed project, with the development version: the sample, the trace, starting a recall, an answer, HELD in the sidebar and the Rovo agent.
  - On a company-managed project, with the production version: loading the sample; the trace (Jira shows 4 linked tickets, Red Tag finds 8, down to 4 steps); starting a recall; the recall refusing to close while tickets were open; HELD in the sidebar of ticket 9 and its opened tag; the Rovo agent answering "Not safe to work on as written" for that ticket; answering all 9 tickets, as reworked or not related; and closing the recall.
  - On a brand-new Jira Cloud site, installed through the public install link, with the production version, on a team-managed Kanban project created after the install, in dark mode: the Red Tag tab already in the project, with no "+" step and no extra permission prompt; loading the sample; the trace (4 against 8); starting a recall; the recall refusing to close; and HELD in the sidebar row of ticket 9, which opened correctly.
- **Not confirmed live:** the other sidebar states, a second person with fewer permissions, a screen reader, and the erasing of a closed account. All but the screen reader are covered by automated tests to some extent; [SPEC.md](SPEC.md) says how far.

## How judges can test it

Use a new, empty Jira project if you can, so that the ticket numbers match. You need permission to create, edit and link tickets.

1. **Install.** Use the install link at the top of this page and choose your site. To run your own copy instead, see [Install from source](#install-from-source).
2. **Add it to the project.** Open the project. If the **Red Tag** tab is already there, as it is in projects created after installing, go straight to step 3. Otherwise press **+** at the end of the tabs, choose **Apps > Red Tag**, then **Add to navigation**. Until then the page's address shows "view does not exist in this board".
3. **Load a story.** Open the **Red Tag** tab, allow access if Jira asks, and choose **Load a sample project story**. It lists the 14 tickets it will create before it creates them.
4. **Recall the decision.** Press **Recall the sample decision**, then **Trace what is built on it**. Jira shows 4 linked tickets; Red Tag finds 8. Press **Start the recall**.
5. **See it on a ticket.** Open ticket 9 of the project, "Bring back abandoned carts after sign-in". Scroll down the right sidebar to the **Red Tag** row, which says **HELD**. Expand the row to see why, and answer. Collapse it and the state updates.
6. **Ask Rovo.** Open Rovo chat, pick **Red Tag**, and ask "Is SHOP-9 safe to work on?" with your own key. This needs Rovo on the site.
7. **Close it.** Back in the tab, answer the other tickets. **Close recall** stays disabled until every ticket has an answer.

| Sidebar | Meaning |
| --- | --- |
| HELD | Built on the recalled decision. Nobody has answered yet. |
| ESCAPED | The same, but the ticket is already done. |
| CHECK | Only mentions the decision or a tagged ticket. Someone needs to look. |
| REWORKED, CLEARED | Answered. The recall is still open. |
| Nothing | No open recall touches this ticket. |
| NOT CHECKED | Red Tag could not find out. Open the row or reload. |

Until you have allowed Red Tag access to Jira, a finished ticket says HELD instead of ESCAPED.

Red Tag never deletes tickets. To remove the sample, search for the label `red-tag-sample` and delete the results.

## Where the hard parts are

| Problem | Code |
| --- | --- |
| Follow links in both directions, sub-tasks and children, survive cycles, and keep the reason for each ticket | `src/core/trace.ts:29` |
| Load only the tickets the trace still needs | `src/service/tracer.ts:17` |
| Find exact ticket keys in text, so SHOP-1 is not SHOP-12 | `src/core/mentions.ts:14` |
| Refuse to close while anything is open, after one last scan | `src/service/recalls.ts:441`, `src/core/recall.ts:59` |
| Stop two people overwriting each other in shared storage | `src/service/store.ts:175` |
| Show the state on a closed sidebar row, and never look clear by mistake | `src/index.ts:111`, `src/service/recalls.ts:481` |
| Count calls without an atomic counter | `src/service/quota.ts:27` |
| Erase a closed account but keep the recall, even if someone answers meanwhile | `src/service/privacy.ts:62`, `src/service/store.ts:214` |
| Keep every screen reachable in an iframe whose height Jira controls | `static/main/src/frame.ts:16` |

## How each number is computed

| Number | Where it comes from |
| --- | --- |
| "Jira shows **N** linked tickets" | The different tickets in the decision's issue links plus its sub-tasks, read from Jira when you open the screen. Duplicates and clones count here, because Jira shows them. |
| "Red Tag found **M**" | The tickets in a full trace run at that moment. It leaves out the decision itself, text-only mentions, and tickets you cannot see. |
| "**x** of **y** answered" | y is every ticket in the recall, including mentions to check. x is those marked reworked, not affected or not related, or deleted in Jira. |
| Sidebar state | Worked out each time Jira shows a ticket, from the recall and the ticket's status. With several recalls, the most urgent state wins. Nothing is written to the ticket. |
| Escaped | Held tickets whose Jira status is in the Done category right now. This is never stored. |
| "**k** connected tickets you cannot see" | Tickets the trace reached that Jira would not return to whoever ran the last scan. |

If a limit is hit, the screen says "at least" and explains what was cut.

## What counts as built on

- **Tagged:** reached by a link in either direction, a sub-task or a child. All link types are followed except those whose name or wording says duplicate or clone.
- **Suspect:** not linked, but the title, description or comments contain the exact key of the decision or a tagged ticket. SHOP-1 does not match SHOP-12. A person confirms or dismisses each one.
- **Unknown:** connected, but hidden from you. You get a count and nothing else.

## Permissions

| Scope | Why |
| --- | --- |
| `read:jira-work` | Read tickets, links, statuses and your own permissions. Also needed to hear that a ticket was deleted, so that it does not keep a recall open for ever. |
| `write:jira-work` | Only for **Load a sample project story**: create, link and move those tickets. Recalls never edit your tickets. |
| `read:jira-user` | Show names instead of account ids in "recalled by" and the history. |
| `storage:app` | Keep recalls, answers and history in Forge storage. |
| `report:personal-data` | Report the stored account ids to Atlassian once a week, as Atlassian requires, and erase those of closed accounts. |

Every Jira request runs as the person using the app, including those from Rovo, so nobody sees a ticket through Red Tag that they could not open in Jira. Answering needs permission to edit that ticket. Starting, rescanning and closing need permission to edit the decision ticket. The server checks this each time; the buttons are only a hint.

The app has no server of its own, sends nothing outside Atlassian, and calls no AI model. The Rovo agent runs on Atlassian's Rovo.

## Limits

- **500 calls a day on each site.** Opening a Red Tag screen, pressing a button and asking the agent each use one or more calls. After that, Red Tag says "Red Tag has reached today's free limit on this site. It resets at 00:00 UTC." A refused call changes nothing, and open recalls stay as they are. This keeps hosting costs down. Forge storage belongs to one installation, so the limit is per site, not a total across all sites. The number is `DAILY_CALL_LIMIT` in `src/service/quota.ts`. The sidebar state is not counted, because Jira asks for it on every ticket view and browsing would use up the day. It keeps working at the limit, and nothing caps it, so the limit does not cover all of the app's function use.
- Red Tag gives up on a slow Jira after about 15 seconds and asks you to try again.
- 4 steps and 200 tickets per trace, and 50 mentions per scan.
- Links are followed in both directions and "relates to" counts, so a loosely linked project gives a wide trace. That is deliberate: clearing a ticket is quicker than missing one.
- Jira may leave out links to tickets you cannot see. Those cannot be counted, so the hidden count is a minimum.
- Mentions in custom fields are not checked. Only the comments Jira returns with a search result are read, which may not be all of them on a long ticket.
- A new ticket can take a few seconds to reach Jira's search. Rescan if one is missing. Closing always scans once more.
- A recall belongs to the project of its decision ticket, though the trace crosses projects.
- Jira may take up to 3 minutes to report a deleted ticket.
- The sidebar state does not change while you look at a ticket. Reload, or expand and collapse the row.
- Account ids are reported every 7 days, Atlassian's default. Atlassian can ask for a different period in a response header, but the Forge function for this does not pass that header on.
- The interface is in English.

## Install from source

You need Node 22 or newer, the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/) and a Jira Cloud site.

```sh
npm ci && npm run build
forge login
forge register "Red Tag"   # replaces the app id in manifest.yml with your own
forge deploy
forge install --product jira
```

## Develop

```sh
npm run check         # types, tests, production build, manifest
npm run mock          # every screen in a browser, against an in-memory Jira
npm run test:browser  # the whole story in Chrome, and every screen inside a Jira-like iframe
npm run shots         # screenshots of every screen, light and dark, into .shots
```

The mock runs the real resolver code. It is not part of the production build. See [SPEC.md](SPEC.md) for the design and [PRIVACY.md](PRIVACY.md) for the privacy policy.

## Built for this contest

Red Tag was built from scratch on 22 December 2026, during the Codegeist 2026 submission period. It was written with AI coding help (Claude Code), and directed and tested by its maker.

Third-party parts, from `package.json` and the bundled fonts:

| Part | Used for | License |
| --- | --- | --- |
| `@forge/api`, `@forge/kvs`, `@forge/resolver`, `@forge/bridge` | The app's connection to Forge, Jira and storage | [Atlassian Developer Terms](https://developer.atlassian.com/platform/marketplace/atlassian-developer-terms/) |
| `react`, `react-dom` | The screens | MIT |
| `@atlaskit/tokens` | Jira's colors and theme | Apache-2.0 |
| Saira Stencil One and Barlow Condensed fonts | Lettering | SIL Open Font License 1.1, beside the fonts in `static/main/src/fonts` |
| `typescript`, `playwright-core` | Type checks and browser tests | Apache-2.0 |
| `vite`, `@vitejs/plugin-react`, `vitest`, `ajv`, `js-yaml`, `@types/node`, `@types/react`, `@types/react-dom` | Build, tests, manifest check and type definitions | MIT |

Red Tag is released under the [MIT License](LICENSE).
