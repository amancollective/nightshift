# Contributing to Nightshift

Thanks for helping. Nightshift is for managers hiring hourly staff who can't answer every applicant the evening they apply. It texts people in the employer's name, so changes that keep it polite, fair and within the law are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install from npm: Nightshift uses only what comes with Node.

```bash
npm run dev     # the dashboard at http://localhost:8080
npm test        # screening, booking, reminders, STOP and the Twilio webhook
npm run build   # after changing src/, copy it into the demo
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the dashboard, apply pages, the applicant webhook, Twilio's webhook and the interview calendar. |
| `src/screen.js` | A job's screening script, and how Nightshift reads replies: yes or no, a number, a time. |
| `src/core.js` | Applicants, texting, quiet hours, booking, reminders, reports and the dashboard's routes. |
| `src/slots.js` | Free interview times from each location's hours. |
| `src/send.js` | Sending texts with Twilio, and checking Twilio's signature on replies. |
| `src/sim.js` | A made-up restaurant group, for the demo and the tests. |
| `site/app/` | The dashboard. Also the demo. |
| `test/` | Tests using Node's built-in test runner. |

## Guidelines

- **Consent first.** Only people who agreed to texts get them, and STOP ends them for good.
- **A person decides.** An answer that doesn't fit sends the applicant to a person, unless the employer chooses a polite "not this time".
- **Every text comes from the script.** Nightshift doesn't make up messages.
- **No dependencies.** Nightshift uses only Node.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
