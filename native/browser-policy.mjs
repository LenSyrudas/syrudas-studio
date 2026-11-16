export function validateBrowserSource(id, url) {
  if (!/^browser-[a-zA-Z0-9-]{1,100}$/.test(String(id ?? ''))) throw new Error('Invalid browser source ID')
  let parsed
  try { parsed = new URL(String(url ?? '')) } catch { throw new Error('Enter a complete browser source URL') }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('Browser sources require an HTTP or HTTPS URL without embedded credentials')
  if (String(url).length > 2048) throw new Error('Browser source URL is too long')
  return parsed.toString()
}
