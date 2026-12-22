# Red Tag

When a decision turns out wrong, recall it like a faulty product: find every ticket built on it, tag each one, and track until every one is cleared or reworked.

Red Tag is an Atlassian Forge app for Jira Cloud. It is for the engineering lead who reverses a technical decision mid-project and has to stop people building on the old one.

- **Trace.** From the decision ticket, it follows links, sub-tasks and children up to 4 steps out, and says why each ticket is included: "SHOP-3 blocks SHOP-4, which has sub-task SHOP-8".
- **Tag.** Every ticket in the trace shows a red hang tag in Jira: what was wrong, what to do instead, and two answers, "Not affected" or "Reworked".
- **Track.** The recall will not close until every ticket has an answer. Finished tickets that nobody answered for come first, as "Escaped".
- **Ask Rovo.** The Red Tag agent answers "Is this ticket safe to work on?" from the same data. It can only read.

## Install and test

If you were given an installation link, open it, choose your site, and skip to step 2.

1. **Install.** You need Node 22 or newer, the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/) and a Jira Cloud site.

   ```sh
   npm ci && npm run build
   forge login
   forge register "Red Tag"   # replaces the app id in manifest.yml with your own
   forge deploy
   forge install --product jira
   ```

2. **Add it to the project.** Open a Jira project, press **+** at the end of its tabs, choose **Apps > Red Tag**, then **Add to navigation**. Until then the page's address shows "view does not exist in this board".
3. **Load a story.** Open the **Red Tag** tab and choose **Load a sample project story**. It lists the 14 tickets it will create before it creates them.
4. **Recall the decision.** Press **Recall the sample decision**, check the trace, and start the recall. Answer the tickets and close it.

To see the tag on a ticket, open the ticket and choose **Red Tag** from its apps button. Jira shows a new panel only after it has been opened once on that ticket. A Jira admin can use **Show for all work items** in the panel's menu to show it everywhere.

To try the agent, open Rovo chat, pick **Red Tag**, and ask "Is SHOP-8 safe to work on?" with one of your own keys. This needs Rovo on the site.

Red Tag never deletes tickets. To remove the sample, search for the label `red-tag-sample` and delete the results.

## How each number is computed

| Number | Where it comes from |
| --- | --- |
| "Jira shows **N** linked tickets" | The different tickets in the decision's issue links plus its sub-tasks, read from Jira when you open the screen. Duplicates and clones count here, because Jira shows them. |
| "Red Tag found **M**" | The tickets in a full trace run at that moment. It leaves out the decision itself, text-only mentions, and tickets you cannot see. |
| "**x** of **y** answered" | y is every ticket in the recall, including mentions to check. x is those marked reworked, not affected or not related, or deleted in Jira. |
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

Every Jira request runs as the person using the app, including those from Rovo, so nobody sees a ticket through Red Tag that they could not open in Jira. Answering needs permission to edit that ticket. Starting, rescanning and closing need permission to edit the decision ticket. The server checks this each time; the buttons are only a hint.

The app has no server of its own, sends nothing outside Atlassian, and calls no AI model. The Rovo agent runs on Atlassian's Rovo.

## Limits

- **500 calls a day on each site.** Opening a Red Tag screen, pressing a button and asking the agent each use one or more calls. After that, Red Tag says "Red Tag has reached today's free limit on this site. It resets at 00:00 UTC." A refused call changes nothing, and open recalls stay as they are. This keeps hosting costs down. Forge storage belongs to one installation, so the limit is per site, not a total across all sites. The number is `DAILY_CALL_LIMIT` in `src/service/quota.ts`.
- Red Tag gives up on a slow Jira after about 15 seconds and asks you to try again.
- 4 steps and 200 tickets per trace, and 50 mentions per scan.
- Links are followed in both directions and "relates to" counts, so a loosely linked project gives a wide trace. That is deliberate: clearing a ticket is quicker than missing one.
- Jira may leave out links to tickets you cannot see. Those cannot be counted, so the hidden count is a minimum.
- Mentions in custom fields are not checked. Only the comments Jira returns with a search result are read, which may not be all of them on a long ticket.
- A new ticket can take a few seconds to reach Jira's search. Rescan if one is missing. Closing always scans once more.
- A recall belongs to the project of its decision ticket, though the trace crosses projects.
- Jira may take up to 3 minutes to report a deleted ticket.
- The interface is in English.

## Develop

```sh
npm run check         # types, tests, production build, manifest
npm run mock          # every screen in a browser, against an in-memory Jira
npm run test:browser  # the whole story in Chrome, and every screen inside a Jira-like iframe
npm run shots         # screenshots of every screen, light and dark, into ../shots
```

The mock runs the real resolver code. It is not part of the production build. See [SPEC.md](SPEC.md) for the design and [PRIVACY.md](PRIVACY.md) for what is stored.

Fonts: Saira Stencil One and Barlow Condensed, both under the SIL Open Font License, bundled in `static/main/src/fonts`.
