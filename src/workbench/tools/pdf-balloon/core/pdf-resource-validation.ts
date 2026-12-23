/**
 * Validate binary/static PDF.js companion resources (cmaps `.bcmap`, standard fonts `.pfb`/`.ttf`,
 * wasm decoders, ICC profiles) fetched from the local app bundle.
 *
 * Note: Tauri's built-in `tauri://` / `http://tauri.localhost` asset protocol falls back to
 * `Content-Type: text/html` for extensions unknown to `tauri_utils::mime_type::MimeType::parse`
 * and `infer` (including `.bcmap`, `.pfb`, and `.icc`), even when returning valid binary bytes.
 * Meanwhile, a genuinely missing asset still falls back to `index.html` (HTTP 200).
 * Inspecting the response bytes rather than blindly rejecting `text/html` headers prevents false
 * rejections in packaged Tauri builds while still catching real SPA HTML fallbacks.
 */

export function looksLikeHtmlDocument(bytes: Uint8Array): boolean {
  let offset = 0;
  // Strip optional UTF-8 BOM
  if (
    bytes.byteLength >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    offset = 3;
  }

  // Skip leading ASCII whitespace and leading HTML comments
  while (offset < bytes.byteLength) {
    while (offset < bytes.byteLength) {
      const b = bytes[offset];
      if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d || b === 0x0c) {
        offset++;
      } else {
        break;
      }
    }
    if (
      offset + 4 <= bytes.byteLength &&
      bytes[offset] === 0x3c && // '<'
      bytes[offset + 1] === 0x21 && // '!'
      bytes[offset + 2] === 0x2d && // '-'
      bytes[offset + 3] === 0x2d // '-'
    ) {
      let end = -1;
      for (let i = offset + 4; i + 2 < bytes.byteLength; i++) {
        if (bytes[i] === 0x2d && bytes[i + 1] === 0x2d && bytes[i + 2] === 0x3e) {
          end = i + 3;
          break;
        }
      }
      if (end === -1) return false;
      offset = end;
      continue;
    }
    break;
  }

  if (offset >= bytes.byteLength) return false;
  if (bytes[offset] !== 0x3c) return false; // Must start with '<'

  const maxInspect = Math.min(bytes.byteLength - offset, 32);
  let prefix = '';
  for (let i = 0; i < maxInspect; i++) {
    prefix += String.fromCharCode(bytes[offset + i]);
  }
  const lower = prefix.toLowerCase();

  if (lower.startsWith('<!doctype')) {
    const rest = lower.slice('<!doctype'.length).trimStart();
    return (
      rest === 'html' ||
      rest.startsWith('html ') ||
      rest.startsWith('html\t') ||
      rest.startsWith('html\r') ||
      rest.startsWith('html\n') ||
      rest.startsWith('html>')
    );
  }

  for (const tag of ['<html', '<head', '<body']) {
    if (lower.startsWith(tag)) {
      const next = lower[tag.length];
      if (
        next === undefined ||
        next === '>' ||
        next === '/' ||
        next === ' ' ||
        next === '\t' ||
        next === '\r' ||
        next === '\n'
      ) {
        return true;
      }
    }
  }

  return false;
}

export function isValidPdfBinaryResource(bytes: Uint8Array): boolean {
  return bytes.byteLength > 0 && !looksLikeHtmlDocument(bytes);
}
