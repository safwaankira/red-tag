# Red Tag: specification

## Goal

When a decision turns out wrong, recall it like a faulty product: find every ticket built on it, tag each one, and track until every one is cleared or reworked.

Entry for Codegeist 2026, Apps for Software Teams, with a Rovo agent. Judges install it on their own site, so nothing may depend on a prepared one.

Why it is new: suspect links flag any edit and stop at a notification, and decision logs only mark a decision "superseded". Red Tag follows the full chain, shows why each ticket is included, and keeps the recall open until each ticket has an answer.

## Architecture

```
static/main/src   Custom UI (React). One bundle; the module type picks page or panel.
      | invoke()
src/index.ts      Forge wiring: resolver, Rovo actions, delete trigger, KVS adapter
src/app.ts        Joins the services; turns expected errors into plain messages
src/service       jira.ts (REST, as the user), store.ts (KVS), tracer.ts (loads the graph),
                  recalls.ts, sample.ts, rovo.ts
src/core          Pure: trace.ts, mentions.ts, recall.ts. No Forge imports.
mock              In-memory Jira and KVS, shared by the tests and the mock page
```

`trace()` never fetches. It walks the graph it has and returns the keys it still `needs`; the loader fetches those and calls it again. The rules therefore live in one tested place.

### Storage

| Key | Value |
| --- | --- |
| `recall:{project}:{recall}` | The recall and its list of ticket ids |
| `issue:{issue}:{recall}` | One ticket in one recall: state, evidence path, answer |
| `hist:{recall}:{event}` | One history entry, written once |
| `open:{issue}` | The open recall of a decision, written only if absent |
| `lock:…`, `page:{project}`, `sample:{project}` | Housekeeping |

Each ticket has its own key, so a value never nears the 240 KiB limit and two people answering different tickets do not overwrite each other. The recall is saved last, so a start that dies half-way leaves nothing visible and the next try reuses its id.

## Decisions

- **Duplicates and clones are not followed**, matched on the type's name and wording, because admins rename types.
- **Closing scans once more**, inside the lock. A ticket linked a minute earlier cannot slip through.
- **Escaped is computed on every read.** Storing it would let it go stale.
- **A deleted ticket is resolved by Jira's own delete event.** To the app, a deleted ticket looks the same as a hidden one. Without the event it would block closing for ever; letting people wave hidden tickets through would defeat the gate.
- **An answer can be taken back** ("Put back on hold"). The history keeps both steps.
- **An unreadable held ticket still blocks closing.** The message says how many the viewer cannot see.
- **Start works inside the issue panel.** Forge documents `module` navigation for Confluence only. The link to the project page uses the address learned from a real visit, or the documented URL shape until then.
- **Sample loading resumes.** A resolver has 25 seconds, so progress is saved per ticket and the page keeps calling until it is done.
- **Fresh sample tickets are passed as `reconcileIssues`**, so a trace started at once does not wait for Jira's search index.
- **Runtime is nodejs22.x**, as asked. Forge also supports nodejs24.x and nodejs26.x and recommends the latter.

## Acceptance

"Tested" means automated tests or the mock in a browser. **Nothing has run on a live Jira site yet.**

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
| Append-only history | Tested |
| Double clicks: start, answer, sample | Tested |
| Edit permission checked before every change | Tested |
| User and project taken from Forge context | Tested with mocked Forge packages |
| 429 with Retry-After, pagination | Tested; not under real limits |
| Sample on sites with other issue and link types | Tested on two shapes; not on real team-managed or company-managed projects |
| Project page and issue panel, light and dark, 350 px | Checked in screenshots of the mock |
| Keyboard use and focus | Main path tested in the browser; no screen reader test |
| Rovo agent and its three actions | Actions tested; the agent's answers are not |
| Manifest | Valid against Forge's schema; `forge lint` needs a login and has not run |
| Bundles with Forge's bundler | Checked locally |
| Deploy and install on a fresh site | Not done: needs an account |

## Check first on a live site

1. The wording of new links: "SHOP-3 blocks SHOP-4", not the reverse. The trace is the same either way.
2. "See the whole recall" from a ticket, before and after opening the project page.
3. The first use by a person who has not yet allowed the app access.
4. The Rovo agent reading a ticket key from the page it is opened on.
