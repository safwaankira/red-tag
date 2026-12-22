# Privacy

Red Tag runs entirely on Atlassian Forge. It has no servers, analytics or third-party services, and its manifest allows no outside connections.

## What is stored, in Forge storage on your site's installation

- **Recalls:** the decision ticket's id and key, the project id, the "what was wrong" and "what to do instead" text, who started and closed it (Atlassian account ids), and dates.
- **Tickets in a recall:** each ticket's id and key, its state, the chain of ticket ids, keys and link wording that explains it, and any answer (account id, date, note).
- **History:** who did what and when, with the note.
- **Housekeeping:** the address of the project page, the ids and keys of sample tickets, short-lived locks, and a count of the day's calls, which does not say who made them.

## What is not stored

Ticket titles, descriptions, comments and statuses, and people's names, are read from Jira when needed and not kept. Error logs hold the name of the step and the kind of error, never ticket text.

Notes and the two recall texts are kept as written, so do not put secrets in them.

## Who can see it

Red Tag asks Jira as you. If you cannot open a ticket, Red Tag shows you no key, title or note for it, only that one exists. If you cannot open the decision ticket, you do not see why it was recalled.

The recall texts are shown to anyone who can open the decision ticket. A note is shown to anyone who can open both the decision ticket and the ticket it is about, and in that ticket's own sidebar. The one-word state beside "Red Tag" is shown to anyone who can open the ticket. It is worked out when Jira shows the ticket and is not saved on it.

If you use the Red Tag agent, Atlassian's Rovo processes your question and the action's answer under Atlassian's own terms.

## Keeping and deleting

Closed recalls are kept as a record. There is no button to delete one. Uninstalling the app hands its storage to Atlassian's normal Forge clean-up.

The app stores Atlassian account ids. It does not yet use Atlassian's personal data reporting API, which should be added before a public Marketplace listing.
