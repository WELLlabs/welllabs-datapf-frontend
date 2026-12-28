/**
 * Returning people to the page they came from after sign-in.
 *
 * Only a path on this site is accepted ("/dataset-info?dataset_id=..."), never
 * a full address or "//host", so a crafted sign-in link cannot send someone
 * to another website. The backend applies the same rule for Google sign-in.
 */
export function safeNext(value) {
  const text = String(value || "").trim();
  if (!text || text.length > 2000 || !text.startsWith("/")) return null;
  if (text.startsWith("//") || text.includes("\\")) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(text)) return null;
  return text;
}

/** The sign-in page, set to come back to `next` afterwards. */
export function signinPath(next) {
  const safe = safeNext(next);
  return safe ? `/signin?next=${encodeURIComponent(safe)}` : "/signin";
}

/** The current page as a path on this site. */
export function currentPath() {
  if (typeof window === "undefined") return "/";
  return `${window.location.pathname}${window.location.search}`;
}
