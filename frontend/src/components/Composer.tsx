import { useEffect, useRef } from 'react'
import type { KeyboardEvent } from 'react'

interface ComposerProps {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  streaming: boolean
  model: string
  thinking: boolean
  onModelChange: (model: string) => void
  onThinkingChange: (thinking: boolean) => void
  onSend: () => void
  onStop: () => void
}

export default function Composer({
  value,
  onChange,
  disabled = false,
  streaming,
  model,
  thinking,
  onModelChange,
  onThinkingChange,
  onSend,
  onStop,
}: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }, [value])

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      if (!disabled && !streaming && value.trim()) onSend()
    }
  }

  const canSend = !disabled && !streaming && value.trim().length > 0

  return (
    <div className="border-t border-gray-200 bg-white p-3 sm:p-4">
      <div className="mx-auto max-w-3xl">
        <div className="rounded-2xl border border-gray-300 bg-white shadow-sm focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-100">
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={disabled}
            rows={1}
            placeholder="输入消息…（Enter 发送，Shift+Enter 换行）"
            className="block max-h-[200px] w-full resize-none bg-transparent px-4 pt-3 pb-2 text-sm text-gray-800 outline-none placeholder:text-gray-400 disabled:opacity-60"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2">
            <div className="flex items-center gap-2">
              <select
                aria-label="模型"
                value={model}
                onChange={(e) => onModelChange(e.target.value)}
                disabled={streaming}
                className="rounded-lg border border-gray-200 bg-gray-50 px-2 py-1 text-xs text-gray-700 outline-none disabled:opacity-60"
              >
                <option value="deepseek-v4-flash">deepseek-v4-flash</option>
                <option value="deepseek-v4-pro">deepseek-v4-pro</option>
              </select>
              <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-gray-200 bg-gray-50 px-2 py-1 text-xs text-gray-700">
                <input
                  type="checkbox"
                  checked={thinking}
                  onChange={(e) => onThinkingChange(e.target.checked)}
                  disabled={streaming}
                />
                深度思考
              </label>
            </div>
            {streaming ? (
              <button
                type="button"
                onClick={onStop}
                className="rounded-xl bg-gray-800 px-4 py-1.5 text-sm font-medium text-white hover:bg-gray-700"
              >
                停止
              </button>
            ) : (
              <button
                type="button"
                onClick={onSend}
                disabled={!canSend}
                className="rounded-xl bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                发送
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
