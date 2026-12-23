interface ThinkingBlockProps {
  reasoning: string
  streaming?: boolean
}

export default function ThinkingBlock({ reasoning, streaming = false }: ThinkingBlockProps) {
  return (
    <details
      open={streaming}
      className="mb-3 rounded-xl border border-gray-200 bg-gray-50/80"
    >
      <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium text-gray-500">
        深度思考
      </summary>
      <div className="max-h-72 overflow-y-auto whitespace-pre-wrap border-t border-gray-200 px-3 py-2 text-xs leading-relaxed text-gray-500">
        {reasoning}
      </div>
    </details>
  )
}
