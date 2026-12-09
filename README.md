<div align="center">

<img src="docs/assets/badge.svg" alt="Doorman · Inbound lead routing for B2B demo forms" height="28">

<h1>Every demo request gets the right next step in about a second, on the form you already have.</h1>

<p>Doorman enriches each lead with Apollo and scores it against your ICP, written in one YAML file.<br>
Then it shows a booking calendar, a thank-you with follow-ups, or a polite redirect, while the visitor is still on the page.</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg">
  <img src="docs/assets/hero-light.svg" alt="1. A visitor submits your form. 2. Doorman enriches the lead with Apollo and scores it 0 to 100 against your ICP. 3. The result appears in place of the form: a calendar for great fits, a thank-you for okay fits, a redirect for bad fits." width="100%">
</picture>

<br><br>

<img src="docs/assets/demo.gif" alt="Demo: clicking the 'Great fit' sample lead on the demo form replaces the form with a booking calendar" width="420">

<br><br>

<!-- PLACEHOLDERS (comments must stay above the buttons, or GitHub splits the row):
     LOOM_URL: replace every "#LOOM_URL" in this file with your Loom video link -->
<a href="#LOOM_URL"><img src="docs/assets/btn-watch-demo.svg" alt="Watch the 2-min demo" height="40"></a>
&nbsp;
<a href="https://doorman-kappa.vercel.app"><img src="docs/assets/btn-live-demo.svg" alt="Try the live demo" height="40"></a>
&nbsp;
<a href="https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fakshayiyer23%2Fdoorman&env=SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY,APOLLO_API_KEY&envDescription=Supabase%20for%20lead%20storage%2C%20Apollo%20for%20enrichment.%20Everything%20else%20is%20optional.&envLink=https%3A%2F%2Fgithub.com%2Fakshayiyer23%2Fdoorman%2Fblob%2Fmain%2F.env.example&project-name=doorman"><img src="https://vercel.com/button" alt="Deploy with Vercel" height="40"></a>

<p><sub>✓ Free and open source &nbsp;&nbsp; ✓ Works with your existing form &nbsp;&nbsp; ✓ No Clay required &nbsp;&nbsp; ✓ Measured on real leads</sub></p>

</div>

---

## Measured on real leads

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/results-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/results-light.svg">
  <img src="docs/assets/results-light.svg" alt="Accuracy against hand labels: baseline 73 percent, tuned 90 percent on the same leads (optimistic), holdout 80 percent on new leads with the rules frozen" width="640">
</picture>
</div>

<table>
  <tr>
    <td align="center" width="33%"><h3>~1.2s</h3>median time from submit to decision<br><sub>p95 2.0s, measured from the browser</sub></td>
    <td align="center" width="33%"><h3>80%</h3>accuracy on a holdout set<br><sub>15 new leads, rules frozen</sub></td>
    <td align="center" width="33%"><h3>~0.87 credits</h3>Apollo per lead, plus ~$0.00005 of Claude<br><sub>× your price per Apollo credit = dollars</sub></td>
  </tr>
</table>

**Turning credits into dollars:** Your price per credit is your Apollo plan's monthly price divided by its monthly
credits. Multiply it by 0.87, then add the Claude cost. Repeat visitors (cached for 90 days), personal emails, and demo
sample leads use no credits, and a daily limit caps the worst case. The method is in [docs/results.md](docs/results.md).

---

## Give every lead the right next step before they leave

A "thanks, we'll be in touch" page treats your best-fit buyer and a student doing homework the same way. The buyer
waits a day for an email, the student gets one too, and sales sorts it out by hand. Doorman decides while they're
still on the page: buyers book a call on the spot, maybes get a thank-you and three drafted follow-ups, and people who
were never a fit get a link to your docs or free trial.

| | **Doorman** | Static thank-you page | Form-builder rules | Clay-based router | Custom backend |
|---|:---:|:---:|:---:|:---:|:---:|
| Free & open source | ✅ | ✅ | Depends on plan | Varies | You own it |
| Keeps your existing form | ✅ | ✅ | ❌ rebuild it | ✅ | ✅ |
| Works without Clay | ✅ | ✅ | ✅ | ⚠️ built around Clay | ✅ |
| ICP scoring built in | ✅ one YAML file | ❌ | ⚠️ typed answers only | In your Clay table | You build it |
| Measured accuracy | ✅ [published](docs/results.md) | ❌ | ❌ | Varies | You'd build an eval |
| Different action per lead | ✅ 4 actions | ❌ | ✅ | ✅ | ✅ |
| Booking calendar in place | ✅ | ❌ | Varies | ✅ | You build it |
| Slack alert for great fits | ✅ | ❌ | Via integrations | Via Clay | You build it |
| Follow-up drafts (never auto-sent) | ✅ | ❌ | ❌ | Via Clay | You build it |
| Weekly signal re-rank of okay leads | ✅ Clay CSV loop | ❌ | ❌ | Possible in Clay | You build it |
| Spend limit + enrichment cache | ✅ | n/a | n/a | Clay credits | You build it |
| Tally / Typeform | ⚠️ Tally beta, no Typeform | n/a | ✅ | ✅ both | You build it |

### Decide in about a second

The form submits, Doorman looks the person up in Apollo (cached by email, with a 3-second limit), scores them, and
swaps your form for the result in place. The median is 1.2 seconds. If Apollo is slow or down, Doorman sends the lead to
"okay" and logs why, so the visitor still sees a screen and the lead stays in your database.

### Your ICP in one YAML file

Company size bands, target industries, seniority, funding, thresholds, and hard rules like "individual contributors
are never a great fit" all live in [`icp.yaml`](icp.yaml). A broken config won't load, and the error names the line to
fix. Different forms can use different ICPs via [`forms.yaml`](forms.yaml).

### Weekly Clay signal re-rank

Once a week, `npm run clay:export` sends okay leads to a Clay table that checks for
recent funding, data hiring, new data leaders, headcount growth, and a modern data stack. The ranked CSV comes back
with `clay:import`, and `clay:digest` posts the five worth working this week to Slack. It's CSV only, so it works on
any Clay plan. [Build guide →](docs/clay-signals.md)

---

## Route your first form in 20 minutes

<table>
  <tr>
    <td valign="top" width="33%">
      <h3>1. Deploy</h3>
      Click <b>Deploy with Vercel</b> above and add your Supabase and Apollo keys. Then, in the Supabase SQL editor,
      run each file in <a href="supabase/migrations"><code>supabase/migrations/</code></a> in order.
      <br><br><sub>~10 min</sub>
    </td>
    <td valign="top" width="33%">
      <h3>2. Set your ICP</h3>
      Edit <a href="icp.yaml"><code>icp.yaml</code></a>: who counts as great, okay, and bad, plus what each path
      shows (calendar, message, redirect, or reject).
      <br><br><sub>~5 min</sub>
    </td>
    <td valign="top" width="33%">
      <h3>3. Attach your form</h3>
      Add <code>data-doorman</code> to your <code>&lt;form&gt;</code> and one script tag:
      <code>&lt;script src="https://YOUR-DOORMAN/embed.js" async&gt;</code>. Common field names are recognized
      automatically.
      <br><br><sub>~5 min</sub>
    </td>
  </tr>
</table>

```html
<form data-doorman="pricing-page" data-doorman-map-company="org">
  <input name="work_email" type="email"> <input name="org"> ...your existing fields...
</form>
<script src="https://YOUR-DOORMAN.vercel.app/embed.js" async></script>
```

To test without spending credits, use a sample lead: `dana@`, `sam@`, or `jordan@samples.doorman.example` (great,
okay, bad; Jordan stands in for a personal email). A complete unstyled page is in [`examples/plain-html/`](examples/plain-html).

<details>
<summary><b>Environment variables</b></summary>

| Variable | Needed? | What it's for |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | **Required** | Lead log, enrichment cache, spend limit |
| `APOLLO_API_KEY` | **Required** for enrichment | Without it, every lead falls back to "okay" |
| `ANTHROPIC_API_KEY` | Optional | One-line "why" notes (Claude Haiku); a template sentence is used without it |
| `SLACK_WEBHOOK_URL` | Optional | Great-fit alerts and the weekly digest. `DOORMAN_SLACK_MUTE=1` silences all posts |
| `NEXT_PUBLIC_CAL_LINK` | Optional | Your Cal.com `username/event` for the great-fit calendar |
| `DOORMAN_ALLOWED_ORIGINS` | For other sites | Comma-separated sites allowed to embed Doorman |
| `DOORMAN_SIGNING_SECRET`, `CLAY_WEBHOOK_URL`, `CLAY_WEBHOOK_AUTH` | Real-time Clay mode only | See [docs/clay-setup.md](docs/clay-setup.md) |
| `DOORMAN_EVAL_SECRET` | For the eval | Lets `scripts/eval.ts` mark its test leads |

Full list with notes: [`.env.example`](.env.example).
</details>

---

## Choose how to get started

<table>
  <tr>
    <td valign="top" width="50%">
      <h3>Self-serve</h3>
      <b>Free</b>, MIT licensed, runs on your own Vercel and Supabase.
      <ul>
        <li>Any HTML form, by attribute, with odd field names mapped</li>
        <li>Tally <i>(beta: pending a live test)</i></li>
        <li>Headless mode: <code>doorman:decided</code> events for your own UI</li>
        <li>Several forms per deployment, each with its own ICP</li>
        <li>4 actions per path: calendar, message, redirect, reject</li>
        <li>Daily spend limit and a 90-day enrichment cache</li>
        <li>Slack alerts for great fits; follow-up drafts for okay fits</li>
        <li>Weekly Clay signal re-rank (CSV, any Clay plan)</li>
        <li>An eval script with a holdout set, to measure your own ICP</li>
      </ul>
      <a href="https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fakshayiyer23%2Fdoorman&env=SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY,APOLLO_API_KEY&envDescription=Supabase%20for%20lead%20storage%2C%20Apollo%20for%20enrichment.%20Everything%20else%20is%20optional.&envLink=https%3A%2F%2Fgithub.com%2Fakshayiyer23%2Fdoorman%2Fblob%2Fmain%2F.env.example&project-name=doorman"><img src="https://vercel.com/button" alt="Deploy with Vercel" height="32"></a>
    </td>
    <td valign="top" width="50%">
      <h3>Done-with-you</h3>
      <b>Let's talk.</b> I set it up with you and prove it on your data.
      <ul>
        <li>Setup on your stack: your site, forms, and Vercel</li>
        <li>Your ICP written down, then tested on your real leads</li>
        <li>The weekly Clay signal re-rank, built in your workspace</li>
        <li>Slack and CRM wiring</li>
        <li>An accuracy report on your own data, holdout included</li>
      </ul>
      <a href="https://cal.com/akshay-iyer-uefzeh/inbound-routing-setup-intro-call"><img src="docs/assets/btn-book-call.svg" alt="Book a call" height="40"></a>
    </td>
  </tr>
</table>

---

## How it's measured

- **30 real leads, labeled by hand first.** Each was labeled great, okay, or bad from a written ICP description
  before Doorman saw it, then submitted to a deployed preview like a real visitor.
- **Buckets with traps.** 10 great, 10 okay, and 10 bad, including personal emails, tiny local businesses, and
  senior-sounding titles at the wrong companies, so a scorer can't pass by being generous.
- **A frozen-rules holdout.** Three general rules took the 73% baseline to 90%, which is optimistic because I tuned
  them on the same leads. I then ran 15 new leads once with the rules frozen, and Doorman got 80% of them right. Quote
  the 80%.
- **Limitations.** The samples are small (one lead is 3–7 points), one person labeled them, and Apollo sometimes
  describes a company wrong. Per-lead details stay private because the leads are real people.

The method, confusion matrices, and every miss by cause are in [docs/results.md](docs/results.md).

---

## FAQ

<details>
<summary><b>Do I have to replace my form?</b></summary>

No. Add `data-doorman` to the form you have and include one script tag. Your fields, styling, and validation stay the
same; after submit, Doorman swaps in the result where the form was. Unusual field names can be mapped with
attributes, or you can render your own UI from browser events.
</details>

<details>
<summary><b>Do I need Clay?</b></summary>

No. Doorman enriches with Apollo and scores leads itself. Clay is optional in two ways: the weekly CSV re-rank of okay
leads, which works on any Clay plan, and a real-time mode, which needs a Clay plan with the Webhook source and HTTP API
column.
</details>

<details>
<summary><b>What does it cost per lead?</b></summary>

In the eval, about 0.87 Apollo credits plus ~$0.00005 of Claude per lead. For dollars, multiply the credits by
your price per Apollo credit (your plan's monthly price ÷ its monthly credits). Doorman never spends more than 1
credit per lead, and leads with a personal email, repeat visitors (cached for 90 days), and demo sample leads cost
nothing. A daily limit (20 lookups by default) caps the worst case.
</details>

<details>
<summary><b>Does it store leads, and where?</b></summary>

Yes, in your own Supabase project: what the visitor typed, the enrichment (cached by email), the score, path, timings,
and cost, plus the follow-up drafts. Doorman runs on your Vercel and your Supabase, with no Doorman cloud in between. The only
outside calls are the Apollo lookup, the optional Claude note, and your Slack.
</details>

<details>
<summary><b>Is the public demo safe to leave up?</b></summary>

- The browser only ever receives the action to show. Scores, reasons, and enrichment for real emails stay on the
  server.
- The demo's sample leads carry built-in fake data, so they never call Apollo or post to Slack.
- A daily spend limit and the cache cap what a bot can cost you, and a honeypot field drops obvious bots.
- Only sites you list can call the API, and everything a visitor types is escaped before it reaches Slack.
</details>

<details>
<summary><b>Can one deployment route several forms?</b></summary>

Yes. Each form names itself (`data-doorman="pricing-page"`), and [`forms.yaml`](forms.yaml) maps form names to ICP
files. Forms that aren't listed use the default. Each form's Clay timeout and actions come from its own file.
</details>

<details>
<summary><b>What happens if Apollo is slow or down?</b></summary>

The visitor still gets an answer. Doorman waits at most 3 seconds for Apollo; after that, or on any error, the lead
goes to "okay" with the reason logged (for example `apollo_timeout`), gets the thank-you screen and follow-up drafts,
and stays in your database. The same happens when the daily spend limit is reached.
</details>

---

## Limitations and v2

- **v2 headline: fix Apollo's industry label errors.** Apollo sometimes files a company under the wrong industry,
  and in the eval one lead looked like a perfect account in Apollo's data but wasn't. The plan is a cheap Claude
  Haiku check that classifies the company's industry from its website and overrides Apollo when they disagree.
- **Typeform** is designed but not built; it needs a webhook flow ([docs/form-providers.md](docs/form-providers.md)).
  **Tally** support is built and unit-tested, but not yet tested against a live Tally form.
- **Real-time Clay mode** needs a Clay plan with the Webhook source and HTTP API column. It's built and tested against a
  local stand-in (`scripts/fake-clay.ts`), but not yet against a real Clay table.
- **One industry rule cost great leads.** "Only software companies can be great" blocked two real data buyers at
  non-software companies across the two eval sets. I recorded it and left the rule in place, because fixing it honestly
  needs a fresh holdout.

Docs: [Results](docs/results.md) · [Weekly Clay re-rank](docs/clay-signals.md) · [Real-time Clay mode](docs/clay-setup.md) ·
[Tally & Typeform](docs/form-providers.md) · [Build log: what broke and how it was fixed](docs/build-log.md)

---

<div align="center">

<h2>Give your next demo request the right next step.</h2>

<a href="#LOOM_URL"><img src="docs/assets/btn-watch-demo.svg" alt="Watch the 2-min demo" height="40"></a>
&nbsp;
<a href="https://doorman-kappa.vercel.app"><img src="docs/assets/btn-live-demo.svg" alt="Try the live demo" height="40"></a>
&nbsp;
<a href="https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fakshayiyer23%2Fdoorman&env=SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY,APOLLO_API_KEY&envDescription=Supabase%20for%20lead%20storage%2C%20Apollo%20for%20enrichment.%20Everything%20else%20is%20optional.&envLink=https%3A%2F%2Fgithub.com%2Fakshayiyer23%2Fdoorman%2Fblob%2Fmain%2F.env.example&project-name=doorman"><img src="https://vercel.com/button" alt="Deploy with Vercel" height="40"></a>

<p><sub>✓ Free and open source &nbsp;&nbsp; ✓ Works with your existing form &nbsp;&nbsp; ✓ No Clay required &nbsp;&nbsp; ✓ Measured on real leads</sub></p>

<sub>Built by <b>Akshay Iyer</b> · <a href="https://www.linkedin.com/in/akshay-iyer-ab64ba259/">LinkedIn</a> · <a href="LICENSE">MIT License</a><br>Inspired by Greenware by Elias Stråvik.</sub>

</div>
