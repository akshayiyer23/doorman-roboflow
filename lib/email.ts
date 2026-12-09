export function emailDomain(email: string): string {
  return email.slice(email.lastIndexOf("@") + 1).toLowerCase();
}

// An entry starting with "." (like ".edu") matches every domain under it.
export function isPersonalEmail(email: string, personalDomains: string[]): boolean {
  const domain = emailDomain(email);
  return personalDomains.some((d) => (d.startsWith(".") ? domain.endsWith(d) : domain === d));
}
