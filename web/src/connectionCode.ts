/** The Sheet's Study Corner > Set up menu shows `<web app URL>#<token>`; one paste fills both. */
export function parseConnectionCode(text: string): { url: string; token: string } | null {
  const code = text.trim();
  const at = code.indexOf('#');
  if (at < 0) return null;
  const url = code.slice(0, at);
  const token = code.slice(at + 1);
  return /^https:\/\/script\.google\.com\/\S+\/exec$/.test(url) && token ? { url, token } : null;
}
