# Red Tag: specification

## Goal

When a decision turns out wrong, recall it like a faulty product: find every ticket built on it, tag each one, and track until every one is cleared or reworked.

Entry for Codegeist 2026, Apps for Software Teams, with a Rovo agent. Judges install it on their own site, so nothing may depend on a prepared one.

Why it is new: suspect links flag any edit and stop at a notification, and decision logs only mark a decision "superseded". Red Tag follows the full chain, shows why each ticket is included, and keeps the recall open until each ticket has an answer.

## Architecture

```
static/main/src   Custom UI (React). One bundle; the module type picks page or panel.
      | invoke()
src/index.ts      Forge wiring: resolver, Rovo actions, delete trigger, weekly report, KVS adapter
src/app.ts        Joins the services; turns expected errors into plain messages
src/service       jira.ts (REST, as the user), store.ts (KVS), tracer.ts (loads the graph),
                  recalls.ts, sample.ts, rovo.ts, quota.ts, privacy.ts
src/core          Pure: trace.ts, mentions.ts, recall.ts. No Forge imports.
mock              In-memory Jira and KVS, shared by the tests and the mock page
```

`trace()` never fetches. It walks the graph it has and returns the keys it still `needs`; the loader fetches those and calls it again. The rules therefore live in one tested place.

### Storage

| Key | Value |
| --- | --- |
| `recall:{project}:{recall}` | The recall and its list of ticket ids |
| `issue:{issue}:{recall}` | One ticket in one recall: state, evidence path, answer |
| `hist:{recall}:{event}` | One history entry, written once. Only erasing a closed account changes it |
| `open:{issue}` | The open recall of a decision, written only if absent |
| `quota:{day}:{n}` | One per counted call that day, written only if absent; removed after 2 days |
| `account:{account}` | When an account id was last renewed, after Atlassian reported it as updated |
| `lock:…`, `page:{project}`, `sample:{project}` | Housekeeping |

Each ticket has its own key, so a value never nears the 240 KiB limit and two people answering different tickets do not overwrite each other. The recall is saved last, so a start that dies half-way leaves nothing visible and the next try reuses its id.

## Decisions

- **Duplicates and clones are not followed**, matched on the type's name and wording, because admins rename types.
- **Closing scans once more**, inside the lock. A ticket linked a minute earlier cannot slip through.
- **Escaped is computed on every read.** Storing it would let it go stale.
- **A deleted ticket is resolved by Jira's own delete event.** To the app, a deleted ticket looks the same as a hidden one. Without the event it would block closing for ever; letting people wave hidden tickets through would defeat the gate.
- **An answer can be taken back** ("Put back on hold"). The history keeps both steps.
- **An unreadable held ticket still blocks closing.** The message says how many the viewer cannot see.
- **The ticket view is `jira:issueContext`, and the only one.** It is in the right sidebar of every ticket without setup. The earlier `jira:issuePanel` stayed hidden on a ticket until somebody opened it there, so a held ticket looked safe. It showed the same content and was removed.
- **The sidebar state comes from `dynamicProperties`, not an issue property.** Setting status through a property is documented for Connect apps only. The function also needs no writes, so there is no badge to go stale, fail half-way or clean up, and ESCAPED follows the live status. Atlassian's page says it runs when the panel is first expanded; [measured by a developer in December 2026](https://community.developer.atlassian.com/t/jira-issuecontext-dynamicproperties-function-is-called-3-times-per-panel-on-each-issue-open/104959), it runs on each ticket view while collapsed, and again on collapse. Our live check agrees: HELD showed without opening the row.
- **A badge failure never looks clear.** No state means no recall, so a storage failure says NOT CHECKED. If only Jira fails, it says HELD.
- **The badge is outside the daily limit.** It reads storage and makes at most one Jira call. Counting it would take more storage calls than answering. So nothing caps these runs: the daily limit is not a full cost cap.
- **Start works inside the ticket sidebar.** Forge documents `module` navigation for Confluence only. The link to the project page uses the address learned from a real visit, or the documented URL shape until then.
- **Sample loading resumes.** A resolver has 25 seconds, so progress is saved per ticket and the page keeps calling until it is done.
- **Fresh sample tickets are passed as `reconcileIssues`**, so a trace started at once does not wait for Jira's search index.
- **A daily call limit per site**, 500, checked in one wrapper (`guard` in `src/app.ts`) before any other work. Each call claims a numbered key that can be written once, because Forge storage has no atomic increment. If the count cannot be read, the call is refused. Refused calls still start a function, so the page stops calling once it has been told.
- **Delete events pass the limit uncounted.** They make no Jira calls, and dropping one would keep a recall open for ever.
- **Account ids are reported to Atlassian weekly**, following the [Forge privacy guide](https://developer.atlassian.com/platform/forge/user-privacy-guidelines/), which requires the scope `report:personal-data`. Reports hold at most 90 ids, are sent one at a time, and each response is acted on before the next is sent. Each id goes with the oldest date it was stored.
- **A closed account is replaced by a marker, not removed**, so recalls and history stay whole and show "A former user". The records are read again inside the recall's lock, so an answer given during the run is kept. The run also covers records left by a half-finished start.
- **An updated account only gets a new date.** No names or profile data are stored, so there is nothing to fetch again.
- **A failed report is tried 3 times**, waiting as long as Atlassian asks after a 429. If it still fails, the run is marked failed and the ids go into the next weekly run. Forge does not repeat a failed run itself.
- **The report runs about 5 minutes after a deploy that changes the schedule**, then weekly. Such a deploy can therefore report an id again within 7 days. The other choice was to skip that run, which could leave a gap longer than 7 days.
- **The `Cycle-Period` header is not followed.** `privacy.reportPersonalData` does not return it, so the schedule keeps to the default 7 days.
- **Memory is 256 MB.** Forge ignores `timeoutSeconds` for resolvers and actions, so the 15-second stop is in the code.
- **The app scrolls itself.** Jira owns the iframe's height, `jira:projectPage` has no `viewportSize`, and on a live team-managed project content below the frame was out of reach. `static/main/src/frame.ts` scrolls inside the frame and still reports the true height, so a host that grows the frame can. `npm run test:browser` checks each screen in three kinds of host.
- **Runtime is nodejs22.x**, as asked. Forge also supports nodejs24.x and nodejs26.x and recommends the latter.

## Acceptance

"Tested" means automated tests or the mock in a browser. On 22 December 2026 the sample, the trace (4 against 8), a recall, an answer, scrolling, the Rovo agent and HELD in the collapsed sidebar row also worked on a live team-managed project, with the development version. The same day, on a live company-managed project with the production version, these worked: loading the sample, the trace (4 against 8, down to 4 steps), starting a recall, the refusal to close while tickets were open, HELD in the sidebar of ticket 9 and its opened tag, the Rovo agent answering "Not safe to work on as written" for that ticket, answering all 9 tickets (reworked and not related), and closing the recall. Other sidebar states and a second person have not been confirmed live.

| Requirement | Status |
| --- | --- |
| Trace: both directions, all types, sub-tasks, children, depth 4, 200 tickets, cycles | Tested |
| Evidence path in words | Tested |
| Exact key matching in text | Tested |
| Hidden tickets shown as a count only | Tested against the fake; real Jira may omit such links |
| A cut trace is never shown as complete | Tested |
| Reason required to clear or rework | Tested |
| Close refused on the server while anything is open | Tested |
| Rescan and "Caught later" | Tested |
| Append-only history, apart from erasing a closed account | Tested |
| Daily limit: at the limit, overlapping calls, reset at 00:00 UTC | Tested |
| Personal data report: closed, updated, batches of 90, empty site, rate limit, failed batch | Tested against a fake of Atlassian's answers; no real account has been reported as closed or updated |
| Double clicks: start, answer, sample | Tested |
| Edit permission checked before every change | Tested |
| User and project taken from Forge context | Tested with mocked Forge packages |
| 429 with Retry-After, pagination | Tested; not under real limits |
| Sample on sites with other issue and link types | Tested on two shapes; live on one team-managed and one company-managed project |
| Sidebar state: every state, several recalls, close, failures | Tested; HELD confirmed live with the row collapsed |
| Project page, and ticket sidebar at 300 px, light and dark | Checked in screenshots of the mock |
| Keyboard use and focus | Main path tested in the browser; no screen reader test |
| Rovo agent and its three actions | Actions tested; the agent worked live. Its wording comes from Rovo and is not covered by a test |
| Manifest | Valid against Forge's schema; `forge lint` finds no issues |
| Bundles with Forge's bundler | Checked locally |
| Deploy and install on a fresh site | Done in the development environment |

## Check first on a live site

1. The wording of new links: "SHOP-3 blocks SHOP-4", not the reverse. The trace is the same either way.
2. "See the whole recall" from a ticket, before and after opening the project page.
3. The first use by a person who has not yet allowed the app access.
4. The Rovo agent reading a ticket key from the page it is opened on, without the key in the question.
