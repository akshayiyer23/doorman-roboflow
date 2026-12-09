import type { IcpConfig } from "./config";
import type { Path } from "./score";

// Exactly what the browser receives for a decided lead: the path and the action
// to perform. The score, reason, and enrichment data never leave the server
// (except for the demo page's sample leads: see lib/sales-view.ts).
export type ResultAction = {
  path: Path;
  type: "embed" | "message" | "redirect" | "reject";
  headline: string;
  message?: string;
  calLink?: string; // embed
  url?: string; // redirect
  button?: { label: string; url: string };
  link?: { label: string; url: string }; // reject: a secondary text link under the button
  retry?: string; // reject, personal-email leads only
};

// Relative URLs ("/docs") must become absolute: the embed runs on other sites.
const absolute = (url: string, origin: string) => new URL(url, origin).toString();

export function buildAction(
  path: Path,
  opts: { personalEmail: boolean; origin: string; envCalLink: string | undefined },
  actions: IcpConfig["actions"],
): ResultAction {
  const a = actions[path];
  switch (a.type) {
    case "embed": {
      const calLink = normalizeCalLink(a.cal_link ?? opts.envCalLink);
      // No calendar configured: still thank the visitor (Slack still alerts sales).
      return calLink
        ? { path, type: "embed", headline: a.headline, message: a.message, calLink }
        : { path, type: "message", headline: a.headline, message: a.message };
    }
    case "redirect":
      return { path, type: "redirect", headline: a.headline, message: a.message, url: absolute(a.url, opts.origin) };
    case "message":
    case "reject":
      return {
        path,
        type: a.type,
        headline: a.headline,
        message: a.message,
        ...(a.button_label && a.button_url ? { button: { label: a.button_label, url: absolute(a.button_url, opts.origin) } } : {}),
        ...(a.type === "reject" && a.link_label && a.link_url ? { link: { label: a.link_label, url: absolute(a.link_url, opts.origin) } } : {}),
        ...(a.type === "reject" && opts.personalEmail && a.personal_email_retry ? { retry: a.personal_email_retry } : {}),
      };
  }
}

// Accepts "user/event", "cal.com/user/event", or a full https://cal.com/... URL.
export function normalizeCalLink(value: string | undefined): string | undefined {
  const link = value?.trim().replace(/^https?:\/\//, "").replace(/^(app\.)?cal\.com\//, "").replace(/^\/|\/$/g, "");
  return link || undefined;
}
