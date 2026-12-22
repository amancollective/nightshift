<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="assets/brand/nightshift-logo-on-light.svg">
    <img src="assets/brand/nightshift-logo.svg" alt="Nightshift" width="300">
  </picture>
</p>

<p align="center"><b>Reply to applicants while they're still looking.</b><br>Nightshift texts new job applicants within a minute, evenings and weekends included, asks your screening questions and books the interview. For hourly hiring in restaurants, warehouses, care and retail. You host it.</p>

<p align="center">
  <a href="https://amancollective.github.io/nightshift/app/"><b>Try the demo</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#how-a-conversation-goes">How a conversation goes</a> ·
  <a href="#texting-rules">Texting rules</a>
</p>

![Nightshift's applicant page for Maya Rodriguez, Line Cook: texts sent at 11:42 PM on a Friday asking three questions, her answers, two interview times, and the booking for Tuesday at 10 AM, beside her answers and the Hired button.](docs/example.png)

## What it does

Hourly workers apply after their shift. You call back on Monday, and by then the good ones have taken another job. Nightshift answers at once:

1. **Someone applies**, on the job's apply page in Nightshift, or through a job board or form tool that sends them to Nightshift's webhook, or you add them by hand.
2. **Nightshift texts them** from your own Twilio number, usually within a minute: "Hi Maya, thanks for applying to Harbor Kitchen for Line Cook. Got 2 minutes for 3 quick questions? Reply YES to start."
3. **It asks your questions** one at a time: yes or no, pick one from a numbered list, or their own words.
4. **If the answers fit, it offers two interview times** from that location's interview hours, and books the one they pick. Booked times can't be booked twice.
5. **It reminds them** at 6 PM the evening before and 2 hours before (you can change both).
6. **You decide.** The dashboard shows who needs you, every conversation, each applicant's answers, and Hired, Not hired, Withdrew and Didn't show buttons. Reports show applicants, interviews and hires per job, how many applied after hours, and how fast the first text went.

**It leaves the decisions to people.** If an answer doesn't match what the job needs, Nightshift doesn't turn them down: it texts that the hiring manager will look at their answers, and puts them under **Needs you**. You can choose instead to send a polite "not this time" text, job by job. Words like pay, wage, benefits or accommodation, a reply it doesn't understand twice, or a text after the conversation is over also go to you. Take over any conversation and text them yourself; Nightshift stays quiet until you hand back.

**What it doesn't do.** Nightshift doesn't post your jobs, read résumés, rank applicants or make video calls. It only reads replies with plain rules, so "maybe" or a long message goes to you instead of being guessed at. It doesn't read your calendar's busy times: interviews go into the hours you set for each location, and you can subscribe to them in your calendar app. Applicants from a job board reach it only if that board (or a tool such as Zapier) can send a webhook.

**Tested how.** Screening, booking, reminders, quiet hours, STOP, the apply page, the webhook and Twilio's signature check are tested in [test/](test/), with texts captured instead of sent. The Twilio requests follow Twilio's documentation. **It hasn't been run against a real Twilio number yet.** Apply to one of your own jobs first, and please [open an issue](https://github.com/amancollective/nightshift/issues) with what you find.

[Try the demo](https://amancollective.github.io/nightshift/app/). It runs the real code in your browser, with a made-up restaurant group. Apply as yourself and answer the texts, take over a conversation, book someone by hand and mark them hired. Nothing is sent.

## How a conversation goes

```
Nightshift  Hi Maya, thanks for applying to Harbor Kitchen for Line Cook.
            Got 2 minutes for 3 quick questions? Reply YES to start.
Maya        yes!
Nightshift  Can you work weekend evenings? Reply YES or NO.
Maya        yes
Nightshift  Do you have a food handler card? Reply YES or NO.
Maya        Yes I have it
Nightshift  When could you start?
            1) Right away
            2) In 2 weeks
            3) Later than that
Maya        1
Nightshift  Thanks, Maya. Pick an interview time:
            1) Tue 10 AM
            2) Tue 1 PM
            3) Another time
Maya        1
Nightshift  Booked. See you Tuesday December 15 at 10 AM at Harbor Kitchen
            Harbourfront, 207 Queens Quay W, Toronto. Reply here if anything changes.
```

Every text comes from the job's script, which you can change: the first text, the questions, the booked, review and "not this time" texts, the nudge, the reminder, and what it says when asked if it's a bot ("This is Harbor Kitchen's automated hiring assistant. A person reads every conversation."). If someone doesn't reply, it nudges once after 24 hours and stops after 72.

**Ask only what the job needs.** Availability, location, travel and certificates are fine. Don't ask about age, health, family, religion, nationality or anything else that hiring law protects where you are, in your questions or in your own texts.

## Texting rules

- **Consent.** The apply page has an unticked box: "Text me about this job…". Without it, the applicant is saved as **Call them** and gets no texts. The webhook texts someone only when it's sent `sms_consent: true`. People you add by hand are texted only if you tick the box for them.
- **STOP.** A reply of STOP (or STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT) ends texts to that person for good, and Twilio sends the confirmation. Nightshift won't let you text them by hand either.
- **Quiet hours.** By default, from 9 PM to 8 AM at each job's location, Nightshift holds nudges and reminders, and first texts to people who applied more than 30 minutes ago. Someone who applied a minute ago is texted straight away, because they're waiting for it; you can turn that off.
- **Registration.** In the US and Canada, register your Twilio number for business texting (A2P 10DLC), or use a verified toll-free number, or carriers may block your texts.
- **The rules where you are.** Laws on texting (such as the TCPA in the US and CASL in Canada) and on hiring differ by place. Nightshift's consent, STOP and quiet-hours handling helps, but whether your texts and questions are allowed depends on what you send and to whom.

## Install it

You need [Node.js](https://nodejs.org) 22 or newer. Nightshift has no other dependencies.

**To try it on your own computer:**

```bash
git clone https://github.com/amancollective/nightshift.git
cd nightshift
npm start
```

Open [http://localhost:8080](http://localhost:8080). Without a password, the dashboard only answers on that computer. Twilio can't reach your computer, so to get replies you need it on a server.

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. Set `NIGHTSHIFT_PUBLIC_URL` to the address Render gives you (or your own domain). Your applicants and texts are kept on a disk, which needs one of Render's paid plans. Sign in with the `NIGHTSHIFT_PASSWORD` that Render made for you, under **Environment**.

**With Docker:**

```bash
docker build -t nightshift .
docker run -d -p 8080:8080 -v nightshift-data:/data \
  -e NIGHTSHIFT_PASSWORD='choose-a-long-password' \
  -e NIGHTSHIFT_PUBLIC_URL='https://hiring.yourcompany.com' \
  nightshift
```

Put it on `https` behind your usual proxy (set `NIGHTSHIFT_TRUST_PROXY=1` if the proxy is on another machine).

**Then:**

1. Under **Settings**, enter your Twilio account SID, auth token and number (or messaging service SID).
2. In Twilio, set your number's **A message comes in** webhook to `https://<your Nightshift>/twilio/sms`, HTTP POST. Nightshift checks Twilio's signature on every text, using the address in `NIGHTSHIFT_PUBLIC_URL`, so the two must match exactly.
3. Under **Locations**, add each location with its interview days and hours.
4. Under **Jobs**, add each job and change its questions. Link its apply page from your job posts, with `?source=indeed` (or any name) to see where applicants come from.
5. Optional: have a job board or form tool send applicants as JSON to the webhook address under **Settings**, with `job` (the apply page address), `name`, `phone`, `email`, `source` and `sms_consent`.

## Settings

| Setting | What it does |
| --- | --- |
| `NIGHTSHIFT_PASSWORD` | Your dashboard password. Needed on any server. Without it, the dashboard only answers on the computer Nightshift runs on. |
| `NIGHTSHIFT_PUBLIC_URL` | The `https` address of Nightshift, exactly as Twilio calls it. Texts that don't carry a matching Twilio signature are turned away. |
| `NIGHTSHIFT_SECRET` | Optional. Encrypts the Twilio token and signs sign-ins. Set a long random value; without it Nightshift makes one and keeps it in the data folder. |
| `NIGHTSHIFT_DATA_DIR` | Where your applicants are kept. Default `./data`. |
| `NIGHTSHIFT_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

**What's kept.** In the data folder, `nightshift.json` holds your locations, jobs, applicants, their answers and texts, and your Twilio token, encrypted. It's personal information about job applicants, so keep the folder private, and delete applicants (on their page) once the rules where you are say you no longer need them.

## Making changes

```bash
npm test        # screening, booking, reminders, STOP and the Twilio webhook
npm run build   # copy src/ into the demo after you change it
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Want help?

Nightshift is made by **Aman Dudeja**. If you'd like it set up for your locations and job boards, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Nightshift is released under the [GNU Affero General Public Licence, version 3](LICENSE). If you offer a changed version to others as a service, you must share your changes under the same licence.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The demo's company, people and texts are made up. Twilio is a trademark of its owner; Nightshift isn't made by Twilio or connected with it. The Nightshift name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
