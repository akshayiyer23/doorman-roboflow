# Doorman × Roboflow: unofficial demo

Not affiliated with or endorsed by Roboflow. Built by Akshay Iyer.

**Live demo:** https://doorman-roboflow.vercel.app

## The problem

Roboflow already sorts leads by email after someone submits the Talk to Sales form.
But the page shows the same "Thank you" to everyone, so great-fit buyers wait for a rep to reach out and book a call.

## What it does

Doorman decides the next step in about a second, while the visitor is still on the page.

- **Same 4 fields** as Roboflow's form: full name, email, phone, message.
- **Apollo enrichment:** looks up the person and company by email. Personal and .edu emails skip the lookup.
- **Message reader:** Claude Haiku notes the use case and a buying signal (high, medium, low) for sales. It never decides the route; the rules do.
- **Rules in [`icp.yaml`](icp.yaml):** five signals (company size, industry, seniority, job title, funding) score each lead 0–100, and a few hard rules cap a path (for example, interns can't be great).
- **3 paths:**
  - **Great fit (80+):** a booking calendar on the page, and a Slack alert to sales.
  - **Okay fit (40–79):** a thank-you, and a follow-up by email.
  - **Bad fit:** a link to the free tier and the docs.

## Results

I labeled real leads great, okay, or bad by hand before running anything, then compared Doorman's routes to my labels.

| Run | Accuracy | Leads |
|---|---|---|
| Baseline | 62% (18/29) | First run, before tuning |
| Tuned | 100% (29/29) | Same leads. Optimistic, since the rules were tuned on them |
| **Holdout** | **100% (15/15)** | New leads from new companies, labeled before running, rules frozen |

**Caveats:**

- Small samples: in the holdout, one lead is about 7 points of accuracy.
- One holdout lead scored exactly 80, right on the great line.
- Leads were scored on Apollo data only. None had a message, so the message bonus never applied.

**The 3 rule changes after the baseline, and which misses each fixed:**

1. **Big companies count as mature without VC funding.** At 1,000+ employees, unknown or debt funding now scores like a public company. This fixed 3 great leads routed okay: computer vision engineers at 2,200–4,200-person manufacturers that Apollo had no funding round for (scores 78–79, now 88).
2. **The 201–1,000 employee band went from 20 points to 15.** This fixed 5 okay leads routed great: ML engineers at 320-person companies that scored exactly 80 (now 75).
3. **10 or fewer employees is always bad,** like the existing local business rule. This fixed 3 bad leads routed okay: founders and directors at 2–8 person marketing agencies (scores 40–53).

## How I'd take this to production

- **Label by real outcomes:** 200–500 past leads from Salesforce, labeled by what actually happened (meeting, opportunity, closed), not by hand.
- **Back up Apollo:** add a second data source, plus a check of the company's website, for when Apollo's data is wrong or missing.
- **Shadow mode first:** run for 2–4 weeks next to the current form, logging what Doorman would have done without changing what visitors see.
- **Eval in CI:** re-run the eval on every change to `icp.yaml` and block any change that drops accuracy.
- **Monitoring:** log every decision and alert when the share of great, okay, or bad leads shifts.
- **Feedback loop:** a "Wrong route?" button in the Slack alert that saves a new label, feeding a monthly retune.

## Next steps

- **Plug into Roboflow's existing lead buckets:** send each decision to Salesforce and Customer.io, so the routes match how sales already works.
- **Enterprise free-tier signups:** a daily Slack list of enterprise companies signing up for the free tier.

## Run it locally

1. `npm install`, then copy `.env.example` to `.env.local` and fill in Supabase, Apollo, and (optionally) Anthropic, Slack, and Cal.com.
2. Run each file in [`supabase/migrations/`](supabase/migrations) in order in the Supabase SQL editor.
3. `npm run dev`, open http://localhost:3000, and click a sample lead.
4. `npm test` runs the tests. `npm run eval -- --base http://localhost:3000 --file <your labeled CSV> --out data/results.md` runs the eval.
