import { z } from "zod";
import { emailDomain } from "./email";

// Every rule carries a message a visitor can act on. zod's built-in messages
// ("Invalid input: expected string") are never shown to people.
const requiredText = (missing: string, max: number) =>
  z
    .string({ error: missing })
    .trim()
    .min(1, missing)
    .max(max, `Please keep this under ${max} characters`);

const optionalText = (label: string, max: number) =>
  z
    .string({ error: `Please check your ${label}` })
    .trim()
    .max(max, `Please keep your ${label} under ${max} characters`)
    .transform((v) => (v ? v : undefined))
    .optional();

// What a "Book a demo" submission must look like.
export const LeadInput = z.object({
  name: requiredText("Please enter your name", 200),
  email: z
    .string({ error: "Please enter your work email" })
    .trim()
    .toLowerCase()
    .min(1, "Please enter your work email")
    .pipe(z.email("Please use a valid work email, like you@company.com")),
  // Optional: a short form with no company field (like a "Talk to sales" form
  // of name, email, phone, message) gets the email's domain instead.
  company: optionalText("company", 200),
  role: optionalText("role", 200),
  team_size: optionalText("team size", 50),
  need: optionalText("answer", 2000),
  source_url: optionalText("page address", 2000),
  form_id: optionalText("form id", 100),
  // Honeypot: a hidden field real people never fill in. Bots usually do.
  website: optionalText("website", 500),
});

export type Lead = Omit<z.infer<typeof LeadInput>, "website" | "company"> & { company: string };

export type ParseResult =
  | { ok: true; lead: Lead; isBot: boolean }
  | { ok: false; fields: Record<string, string[] | undefined> };

export function parseLead(body: unknown): ParseResult {
  // A body that isn't an object at all (null, a list, a number) fails every field.
  const result = LeadInput.safeParse(body && typeof body === "object" && !Array.isArray(body) ? body : {});
  if (!result.success) {
    return { ok: false, fields: z.flattenError(result.error).fieldErrors };
  }
  const { website, company, ...rest } = result.data;
  return { ok: true, lead: { ...rest, company: company ?? emailDomain(rest.email) }, isBot: Boolean(website) };
}
