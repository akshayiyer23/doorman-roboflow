"use client";

type Sample = { expect: "great" | "okay" | "bad"; form: Record<string, string> };

const LABELS: Record<Sample["expect"], string> = { great: "great fit", okay: "okay fit", bad: "bad fit" };

// Fills the real form with a fake sample lead and submits it, so visitors can
// see all three paths without typing. Samples never call Apollo (see lib/samples.ts).
export function SampleLeads({ formId, samples }: { formId: string; samples: Sample[] }) {
  function trySample(sample: Sample) {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return;
    // After an earlier result, embed.js has hidden the form behind a result panel.
    const panel = form.nextElementSibling;
    if (panel instanceof HTMLElement && panel.classList.contains("doorman-panel")) panel.hidden = true;
    form.hidden = false;
    for (const [name, value] of Object.entries(sample.form)) {
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement) field.value = value;
    }
    form.requestSubmit();
  }

  return (
    <div className="mt-5 border-t border-zinc-200 pt-4">
      <p className="text-xs text-zinc-500">Try a sample lead (fake data, fills the form and submits):</p>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {samples.map((sample) => (
          <button
            key={sample.expect}
            type="button"
            onClick={() => trySample(sample)}
            className="rounded-md border border-zinc-300 px-2 py-2 text-xs text-zinc-700 transition-colors hover:border-zinc-900 hover:text-zinc-900 sm:text-sm"
          >
            <span className="font-medium">{sample.form.name.split(" ")[0]}</span> · {LABELS[sample.expect]}
          </button>
        ))}
      </div>
    </div>
  );
}
