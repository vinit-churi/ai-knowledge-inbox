// Source URLs come from saved web pages, so only http(s) links may become an href
// (this rules out javascript: and data: URLs).
export function isSafeHttpUrl(url: string | null): url is string {
  return url !== null && /^https?:\/\//i.test(url);
}
