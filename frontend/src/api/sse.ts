export async function parseSSE(
  stream: ReadableStream<Uint8Array>,
  onEvent: (event: string, data: any) => void,
): Promise<void> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let eventName = 'message'
  let dataLines: string[] = []

  const flush = () => {
    if (dataLines.length === 0) {
      eventName = 'message'
      return
    }
    const raw = dataLines.join('\n')
    const name = eventName
    eventName = 'message'
    dataLines = []
    try {
      onEvent(name, JSON.parse(raw))
    } catch {
      // 忽略无法解析的 data 块
    }
  }

  const processBlock = (block: string) => {
    for (const line of block.split('\n')) {
      const clean = line.endsWith('\r') ? line.slice(0, -1) : line
      if (clean.startsWith('event:')) eventName = clean.slice(6).trim()
      else if (clean.startsWith('data:')) dataLines.push(clean.slice(5).trimStart())
    }
    flush()
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
      let idx: number
      while ((idx = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, idx)
        buffer = buffer.slice(idx + 2)
        processBlock(block)
      }
      if (done) break
    }
    if (buffer.trim()) processBlock(buffer)
  } finally {
    reader.releaseLock()
  }
}
