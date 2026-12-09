import Script from "next/script";
import { SAMPLE_LEADS } from "@/lib/samples";
import { SampleLeads } from "./sample-leads";

const input =
  "w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-[15px] text-zinc-900 placeholder:text-zinc-400 transition-colors focus:border-zinc-900 focus:outline-none";
const label = "mb-1 block text-sm font-medium text-zinc-700";

// A plain HTML form on purpose: Doorman's embed.js wires it up exactly the way
// it would wire up a form on any other website. The 4 fields match Roboflow's
// Talk to Sales form; embed.js sends `message` as the lead's need, and the
// phone number stays on the page. method="post" keeps typed values out of the
// URL if someone submits before the script loads.
export function DemoForm() {
  return (
    <>
      <form id="talk-to-sales-form" data-doorman="roboflow-talk-to-sales" method="post" className="space-y-4" noValidate>
        <div>
          <label htmlFor="name" className={label}>Full name</label>
          <input id="name" name="name" required autoComplete="name" className={input} />
        </div>
        <div>
          <label htmlFor="email" className={label}>Email</label>
          <input id="email" name="email" type="email" required autoComplete="email" className={input} />
        </div>
        <div>
          <label htmlFor="phone" className={label}>Phone</label>
          <input id="phone" name="phone" type="tel" autoComplete="tel" className={input} />
        </div>
        <div>
          <label htmlFor="message" className={label}>Message</label>
          <textarea id="message" name="message" rows={3} className={input} />
        </div>
        {/* Honeypot: hidden from people, tempting to bots. */}
        <div aria-hidden="true" className="hidden">
          <label htmlFor="website">Website</label>
          <input id="website" name="website" data-doorman-honeypot tabIndex={-1} autoComplete="off" />
        </div>
        <button
          type="submit"
          className="w-full rounded-md bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-60"
        >
          Submit
        </button>
      </form>
      <SampleLeads formId="talk-to-sales-form" samples={SAMPLE_LEADS.map(({ expect, form }) => ({ expect, form }))} />
      <Script src="/embed.js" />
    </>
  );
}
