const SIZE_BYTES = 4

/** Puts a file's bytes behind a header that says what they are. */
export function packFrame(header: unknown, bytes: Uint8Array): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(header))
  const frame = new Uint8Array(SIZE_BYTES + text.length + bytes.length)
  new DataView(frame.buffer).setUint32(0, text.length)
  frame.set(text, SIZE_BYTES)
  frame.set(bytes, SIZE_BYTES + text.length)
  return frame
}

/** Takes such a frame apart. */
export function unpackFrame(frame: ArrayBuffer): {
  header: unknown
  bytes: ArrayBuffer
} {
  const end = SIZE_BYTES + new DataView(frame).getUint32(0)
  const text = new TextDecoder().decode(frame.slice(SIZE_BYTES, end))
  return { header: JSON.parse(text), bytes: frame.slice(end) }
}
