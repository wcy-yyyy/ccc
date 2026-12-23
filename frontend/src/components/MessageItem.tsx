import type { Message } from '../types'
import Markdown from './Markdown'
import ThinkingBlock from './ThinkingBlock'

interface MessageItemProps {
  message: Message
  streaming?: boolean
}

export default function MessageItem({ message, streaming = false }: MessageItemProps) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-blue-600 px-4 py-2.5 text-sm leading-relaxed text-white">
          {message.content}
        </div>
      </div>
    )
  }

  const hasReasoning = Boolean(message.reasoning_content)
  const hasContent = message.content.length > 0
  const showCursor = streaming

  return (
    <div className="flex gap-3">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-semibold text-blue-700">
        DS
      </div>
      <div className="min-w-0 flex-1">
        {hasReasoning && (
          <ThinkingBlock reasoning={message.reasoning_content!} streaming={streaming && !hasContent} />
        )}
        {hasContent ? (
          <div>
            <Markdown content={message.content} />
            {showCursor && <span className="ml-0.5 inline-block animate-pulse text-gray-400">▍</span>}
          </div>
        ) : streaming ? (
          <div className="text-sm text-gray-400">正在思考…</div>
        ) : (
          <div className="text-sm text-gray-400">未生成回答 / 已停止</div>
        )}
      </div>
    </div>
  )
}
