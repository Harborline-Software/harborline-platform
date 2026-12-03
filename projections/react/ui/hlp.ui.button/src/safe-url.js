export function safeUrl(value, image = false) {
  if (!value || /[\s\p{Cc}\\]/u.test(value) || /%(?![\da-f]{2})/iu.test(value)) return false
  const relative = /^(?:\/(?!\/)|\.\/|\.\.\/|\?|#)/u.test(value)
  const absolute = image ? /^https:\/\//iu.test(value) : /^https?:\/\//iu.test(value)
  const data = image && /^data:image\/(?:png|jpeg|gif|webp|avif)(?:;[^,]*)?,/iu.test(value)
  if (!relative && !absolute && !data) return false
  try {
    const parsed = new URL(value, 'https://harborline.invalid/')
    return relative ? parsed.origin === 'https://harborline.invalid' : data || (parsed.protocol === 'https:' || (!image && parsed.protocol === 'http:'))
  } catch { return false }
}
