// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SOURCE = readFileSync("public/embed.js", "utf8");

type DoormanApi = {
  version: string;
  attach(form: HTMLFormElement): void;
  collectLead(form: HTMLFormElement): Record<string, string>;
  tallyLead(payload: unknown, mapping?: Record<string, string>): Record<string, string>;
};
const api = () => (window as unknown as { Doorman: DoormanApi }).Doorman;

// Loads embed.js into a fresh page, like a <script> tag served by Doorman would.
// A brand-new <html> root per test, so form watchers from earlier tests' copies
// of the script are detached (on a real page the double-load guard prevents that).
function freshDocument(head: string, body: string) {
  delete (window as unknown as { Doorman?: unknown }).Doorman;
  document.replaceChild(document.createElement("html"), document.documentElement);
  document.documentElement.innerHTML = `<head>${head}</head><body>${body}</body>`;
}

function loadPage(body: string) {
  freshDocument('<script src="https://doorman.example/embed.js"></script>', body);
  window.eval(SOURCE);
}

const decided = (path: string, type: string, extra: object = {}) =>
  new Response(JSON.stringify({ leadId: "L1", status: "decided", action: { path, type, headline: `${path}!`, ...extra } }), {
    headers: { "Content-Type": "application/json" },
  });

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(decided("okay", "message", { message: "Thanks" }));
  vi.stubGlobal("fetch", fetchMock);
});

const submit = async (form: HTMLFormElement) => {
  form.requestSubmit();
  await vi.waitFor(() => expect(form.getAttribute("aria-busy")).toBeNull());
};
const sentBody = (i = 0) => JSON.parse(fetchMock.mock.calls[i][1].body);

describe("attribute mapping", () => {
  it("auto-detects common names and joins first + last name", () => {
    loadPage(`<form data-doorman>
      <input name="first_name" value="Ada"><input name="last_name" value="Example">
      <input name="work_email" value="ada@acme.example"><input name="company_name" value="Acme">
      <input name="job_title" value="VP Data"><select name="headcount"><option selected>51-200</option></select>
      <textarea name="message">Revenue numbers disagree</textarea></form>`);
    expect(api().collectLead(document.querySelector("form")!)).toMatchObject({
      name: "Ada Example", email: "ada@acme.example", company: "Acme", role: "VP Data", team_size: "51-200", need: "Revenue numbers disagree",
    });
  });

  it("map attributes on the form beat auto-detection; data-doorman-field on an input beats both", () => {
    loadPage(`<form data-doorman data-doorman-map-company="org_name" data-doorman-map-email="contact">
      <input name="company" value="Wrong Co"><input name="org_name" value="Right Co">
      <input name="contact" value="mapped@acme.example">
      <input name="anything" data-doorman-field="email" value="field@acme.example">
      <input name="name" value="Ada"></form>`);
    expect(api().collectLead(document.querySelector("form")!)).toMatchObject({ company: "Right Co", email: "field@acme.example" });
  });

  it("falls back to the only email input when nothing else matches", () => {
    loadPage(`<form data-doorman><input type="email" name="q1" value="x@acme.example"><input name="name" value="X"></form>`);
    expect(api().collectLead(document.querySelector("form")!).email).toBe("x@acme.example");
  });

  it("only marks bots via an explicit honeypot: a real 'website' field is just data", () => {
    loadPage(`<form data-doorman><input name="email" value="a@acme.example"><input name="website" value="acme.example"></form>`);
    expect(api().collectLead(document.querySelector("form")!)).not.toHaveProperty("website");
    loadPage(`<form data-doorman><input name="email" value="a@acme.example"><input name="hp" data-doorman-honeypot value="spam"></form>`);
    expect(api().collectLead(document.querySelector("form")!).website).toBe("spam");
  });

  it("intercepts submit, shows a loading state, then replaces the form in place", async () => {
    let resolve!: (r: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    loadPage(`<form data-doorman><input name="email" value="a@acme.example"><button type="submit">Send</button></form>`);
    const form = document.querySelector("form")!;
    form.requestSubmit();
    const button = form.querySelector("button")!;
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe("One moment...");
    expect(form.getAttribute("aria-busy")).toBe("true");
    resolve(decided("bad", "reject", { message: "Try our docs", button: { label: "Docs", url: "https://d.example/docs" } }));
    await vi.waitFor(() => expect(form.hidden).toBe(true));
    const panel = form.nextElementSibling as HTMLElement;
    expect(panel.className).toBe("doorman-panel");
    expect(panel.textContent).toContain("bad!");
    expect(panel.querySelector("a.doorman-button")?.getAttribute("href")).toBe("https://d.example/docs");
    expect(button.disabled).toBe(false);
  });

  it("reject: renders the secondary link under the button, then the retry", async () => {
    fetchMock.mockResolvedValueOnce(decided("bad", "reject", {
      button: { label: "Start", url: "https://app.example/" },
      link: { label: "Read the docs", url: "https://docs.example/" },
      retry: "Try your work email",
    }));
    loadPage(`<form data-doorman><input name="email" value="a@acme.example"></form>`);
    const form = document.querySelector("form")!;
    form.requestSubmit();
    await vi.waitFor(() => expect(form.hidden).toBe(true));
    const panel = form.nextElementSibling as HTMLElement;
    const link = panel.querySelector("a.doorman-link")!;
    expect(link.textContent).toBe("Read the docs");
    expect(link.getAttribute("href")).toBe("https://docs.example/");
    expect([...panel.querySelectorAll(".doorman-button, .doorman-link")].map((e) => e.textContent)).toEqual(["Start", "Read the docs", "Try your work email"]);
  });

  it("shows the sales view under the result only when the server sends one (sample leads)", async () => {
    loadPage(`<form data-doorman><input name="email" value="a@acme.example"></form>`);
    await submit(document.querySelector("form")!);
    expect(document.querySelector(".doorman-sales")).toBeNull();

    const salesView = {
      score: 100, path: "great", reason: "<b>CV lead</b>", useCase: "defect detection", buyingSignal: "high",
      bonus: { points: 5, keyword: "defect" }, slack: "New great-fit demo request\nFit score: 100/100",
    };
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ leadId: "L2", status: "decided", action: { path: "great", type: "message", headline: "Hi" }, salesView })));
    loadPage(`<form data-doorman><input name="email" value="dana@samples.doorman.example"></form>`);
    await submit(document.querySelector("form")!);
    const box = document.querySelector(".doorman-sales")!;
    expect(box.querySelector("h4")!.textContent).toBe("What sales sees (demo only)");
    expect([...box.querySelectorAll("dd")].map((d) => d.textContent)).toEqual(["100 / 100", "great", "<b>CV lead</b>", "defect detection", "high", '+5 ("defect")']);
    expect(box.querySelector("b")).toBeNull();
    expect(box.querySelector("pre")!.textContent).toContain("Fit score: 100/100");
  });

  it("renders server text as text, never as HTML", async () => {
    fetchMock.mockResolvedValueOnce(decided("okay", "message", { headline: '<img src=x onerror="alert(1)">' }));
    loadPage(`<form data-doorman><input name="email" value="a@acme.example"></form>`);
    const form = document.querySelector("form")!;
    await submit(form);
    expect(form.nextElementSibling!.querySelector("img")).toBeNull();
  });
});

describe("headless mode", () => {
  it("fires doorman:pending then doorman:decided with path + action, and never touches the page", async () => {
    loadPage(`<form data-doorman="pricing-page" data-doorman-ui="none"><input name="email" value="a@acme.example"><button type="submit">Send</button></form>`);
    const form = document.querySelector("form")!;
    const events: Array<{ type: string; detail: Record<string, unknown> }> = [];
    for (const t of ["doorman:pending", "doorman:decided", "doorman:error"]) {
      document.addEventListener(t, (e) => events.push({ type: t, detail: (e as CustomEvent).detail }));
    }
    await submit(form);
    expect(events.map((e) => e.type)).toEqual(["doorman:pending", "doorman:decided"]);
    expect(events[0].detail).toEqual({ formId: "pricing-page" });
    expect(events[1].detail).toMatchObject({ formId: "pricing-page", leadId: "L1", path: "okay", action: { type: "message" } });
    expect(form.hidden).toBe(false);
    expect(form.nextElementSibling).toBeNull();
    expect(form.querySelector("button")!.textContent).toBe("Send");
  });

  it("fires doorman:error with field messages instead of rendering them", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "invalid_fields", fields: { email: ["Please enter your work email"] } }), { status: 400 }));
    loadPage(`<form data-doorman data-doorman-ui="none"><input name="name" value="Ada"></form>`);
    const form = document.querySelector("form")!;
    const errors: Array<Record<string, unknown>> = [];
    form.addEventListener("doorman:error", (e) => errors.push((e as CustomEvent).detail));
    await submit(form);
    expect(errors[0]).toMatchObject({ message: "Please enter your work email" });
    expect(form.querySelector(".doorman-error")).toBeNull();
  });
});

describe("form-ID routing", () => {
  it("sends each form's id to the endpoint it's attached to", async () => {
    loadPage(`<form id="a" data-doorman="pricing-page"><input name="email" value="a@acme.example"></form>
      <form id="b" data-doorman-form-id="homepage" data-doorman-endpoint="https://other-doorman.example/"><input name="email" value="b@acme.example"></form>
      <form id="c"><input name="email" value="c@acme.example"></form>`);
    await submit(document.querySelector<HTMLFormElement>("#a")!);
    await submit(document.querySelector<HTMLFormElement>("#b")!);
    expect(fetchMock.mock.calls[0][0]).toBe("https://doorman.example/api/submit");
    expect(sentBody(0).form_id).toBe("pricing-page");
    expect(fetchMock.mock.calls[1][0]).toBe("https://other-doorman.example/api/submit");
    expect(sentBody(1).form_id).toBe("homepage");
    // A form without data-doorman is left alone.
    document.querySelector<HTMLFormElement>("#c")!.requestSubmit();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("sends no form_id when the form doesn't name one (server uses the default config)", async () => {
    loadPage(`<form data-doorman><input name="email" value="a@acme.example"></form>`);
    await submit(document.querySelector("form")!);
    expect(sentBody()).not.toHaveProperty("form_id");
  });

  it("attaches to forms added after the page loaded", async () => {
    loadPage("");
    const late = document.createElement("form");
    late.setAttribute("data-doorman", "modal");
    late.innerHTML = '<input name="email" value="late@acme.example">';
    document.body.appendChild(late);
    await vi.waitFor(() => {
      late.requestSubmit();
      expect(fetchMock).toHaveBeenCalled();
    });
    expect(sentBody().form_id).toBe("modal");
  });

  it("still supports the older script-tag setup", async () => {
    freshDocument(
      '<script src="https://doorman.example/embed.js" data-doorman-form="#old" data-doorman-form-id="legacy" data-doorman-fields=\'{"email":"work_email"}\'></script>',
      '<form id="old"><input name="work_email" value="old@acme.example"></form>',
    );
    window.eval(SOURCE);
    await submit(document.querySelector("form")!);
    expect(sentBody()).toMatchObject({ email: "old@acme.example", form_id: "legacy" });
  });
});

describe("Tally answers", () => {
  const payload = {
    fields: [
      { id: "1", title: "First name", type: "INPUT_TEXT", answer: { value: "Ada" } },
      { id: "2", title: "Last name", type: "INPUT_TEXT", answer: { value: "Example" } },
      { id: "3", title: "Your work email address", type: "INPUT_EMAIL", answer: { value: "ada@acme.example" } },
      { id: "4", title: "Company", type: "INPUT_TEXT", answer: { value: "Acme" } },
      { id: "5", title: "Team size", type: "MULTIPLE_CHOICE", answer: { value: ["51-200"] } },
    ],
  };

  it("maps answers by question title", () => {
    loadPage("");
    expect(api().tallyLead(payload)).toMatchObject({ name: "Ada Example", email: "ada@acme.example", company: "Acme", team_size: "51-200" });
  });

  it("an explicit title mapping wins", () => {
    loadPage("");
    expect(api().tallyLead(payload, { company: "First name" }).company).toBe("Ada");
  });
});
