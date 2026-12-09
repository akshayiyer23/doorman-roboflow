import { DemoForm } from "./demo-form";

// An unofficial demo: Doorman behind the same four fields as Roboflow's Talk to
// Sales form. No Roboflow logo or branding, on purpose.
const REPO_URL = "https://github.com/akshayiyer23/doorman-roboflow";

const navLink = "text-sm text-zinc-600 transition-colors hover:text-zinc-900";

const steps = [
  {
    title: "Enrich",
    body: "Doorman looks up the person and company in Apollo by email, and caches the answer for 90 days. Personal and .edu emails skip this step.",
  },
  {
    title: "Read the message",
    body: "Rules add 5 points when the message mentions things like defects, inspection, or cameras. Claude Haiku notes the use case and buying signal for sales, but never changes the decision.",
  },
  {
    title: "Route",
    body: "Rules in one YAML file score the lead from 0 to 100. A great fit gets a booking calendar, an okay fit gets a thank-you, and a bad fit gets the free tier and docs.",
  },
];

export default function Home() {
  return (
    <main className="flex-1 bg-white text-zinc-900">
      <p className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-sm text-amber-900">
        Unofficial demo built by Akshay Iyer. Not affiliated with Roboflow.
      </p>

      <header className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4 sm:px-8">
        <span className="text-sm font-semibold tracking-tight">Doorman × Roboflow</span>
        <nav className="flex items-center gap-6">
          <a href="#how-it-works" className={navLink}>How it works</a>
          <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className={navLink}>GitHub</a>
        </nav>
      </header>

      <section className="mx-auto grid max-w-6xl gap-10 px-5 pb-16 pt-6 sm:px-8 lg:grid-cols-[1fr_minmax(0,30rem)] lg:items-start lg:gap-16 lg:pt-10">
        <div className="lg:pt-6">
          <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Doorman × Roboflow: unofficial demo</h1>
          <p className="mt-5 max-w-lg text-base leading-relaxed text-zinc-600">
            This form has the same four fields as Roboflow&apos;s Talk to Sales form. Submit it, or try a sample lead, and
            Doorman turns the form into the right next step in about a second.
          </p>
          <ul className="mt-6 max-w-lg space-y-2 text-sm text-zinc-600">
            <li><span className="font-medium text-zinc-900">Great fit:</span> a booking calendar, and an alert to sales.</li>
            <li><span className="font-medium text-zinc-900">Okay fit:</span> a thank-you, and a follow-up by email.</li>
            <li><span className="font-medium text-zinc-900">Bad fit:</span> a link to the free tier and the docs.</li>
          </ul>
        </div>

        <div id="demo" className="scroll-mt-4 rounded-xl border border-zinc-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="demo-intro">
            <h2 className="text-xl font-semibold tracking-tight">Talk to sales</h2>
            <p className="mb-4 mt-1 text-sm text-zinc-500">Tell us what you&apos;re working on.</p>
          </div>
          <DemoForm />
        </div>
      </section>

      <section id="how-it-works" className="scroll-mt-4 border-t border-zinc-200 bg-zinc-50">
        <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">What happens when you submit</h2>
          <ol className="mt-8 grid gap-8 md:grid-cols-3">
            {steps.map((step, i) => (
              <li key={step.title} className="border-t border-zinc-300 pt-5">
                <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">Step {i + 1}</p>
                <h3 className="mt-2 text-lg font-semibold">{step.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-zinc-600">{step.body}</p>
              </li>
            ))}
          </ol>
          <p className="mt-10 text-sm text-zinc-600">
            Doorman is an open-source lead router.{" "}
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-zinc-900">
              Read the code on GitHub
            </a>
            .
          </p>
        </div>
      </section>

      <footer className="mx-auto w-full max-w-6xl px-5 py-8 text-xs text-zinc-500 sm:px-8">
        Unofficial demo built by Akshay Iyer. Not affiliated with or endorsed by Roboflow.
      </footer>
    </main>
  );
}
