# Red Tag privacy policy

Last updated: 22 December 2026

Red Tag is an app for Jira Cloud. It runs entirely on Atlassian Forge, Atlassian's own hosting. It has no servers of its own, no analytics and no advertising, and it sends nothing to third parties.

## What is stored

- **Recalls:** the id and key of the decision ticket, the project's id, the "what was wrong" and "what to do instead" texts, dates, and the Atlassian account ids of the people who started and closed the recall.
- **Tickets in a recall:** each ticket's id and key, its state, the chain of ticket ids, keys and link wording that explains why it is included, and any answer: the account id of the person who gave it, the date and the note.
- **History:** who did what and when, by account id, with any note.
- **Account updates:** if Atlassian says an account has changed, that account id and the date Red Tag renewed it.
- **Housekeeping:** the address of the project page, the ids and keys of sample tickets, short-lived locks, and a count of the day's calls that does not say who made them.

An Atlassian account id is a code that identifies a person's Atlassian account, so it is personal data. Notes and recall texts are kept as written, so leave out passwords and personal details.

## What is not stored

People's names, email addresses and pictures are not stored. Neither are ticket titles, descriptions, comments and statuses. Red Tag reads names and ticket details from Jira when it needs to show or check them. Error logs hold the name of the step and the kind of error, never ticket text or account ids.

## Where it is stored

In Forge storage, which Atlassian hosts, separately for each site that installs the app.

## Who can see it

Red Tag asks Jira as you. If you cannot open a ticket in Jira, Red Tag shows you no key, title or note for it, only that one exists. If you cannot open the decision ticket, you do not see why it was recalled.

- The recall texts are shown to anyone who can open the decision ticket.
- A note is shown to anyone who can open both the decision ticket and the ticket it is about, and in that ticket's own sidebar.
- The state beside "Red Tag" in the sidebar, such as HELD, is shown to anyone who can open the ticket.

If you ask the Red Tag agent a question, Atlassian's Rovo processes your question and the app's answer under Atlassian's own terms.

Once a week, Red Tag sends Atlassian the account ids it holds, with the date each was stored. Atlassian requires this so that it can say which accounts have been closed or changed.

## How long it is kept

- **Recalls, answers and history** are kept while the app is installed, including after a recall is closed. They are the record of what was decided.
- **Account ids of closed accounts** are erased after Atlassian reports the account as closed, normally in the next weekly run. If a run fails, the next one tries again. The recall stays and shows "A former user" instead.
- **Daily call counts** are set to expire after 2 days.

## How to delete it

- **Everything:** a site administrator can uninstall Red Tag. Atlassian says Forge storage is kept for 28 days after an app is uninstalled. The app cannot read it in that time.
- **One person:** closing the Atlassian account leads to its id being erased, as described above.
- **One recall:** there is no button for this.

Text that somebody typed into a note stays when an account id is erased.

Sample tickets are ordinary Jira tickets. Search for the label `red-tag-sample` to find and delete them.

## Contact

Open an issue at https://github.com/safwaankira/red-tag/issues. Issues are public, so leave out personal details and anything confidential from your Jira site.

Changes to this policy are made in this file, and its history shows what changed.
