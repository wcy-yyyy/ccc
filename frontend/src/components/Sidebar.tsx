import type { Chat } from '../types'

interface SidebarProps {
  chats: Chat[]
  activeId: number | null
  username: string
  busy?: boolean
  onNew: () => void
  onSelect: (id: number) => void
  onRename: (chat: Chat) => void
  onDelete: (chat: Chat) => void
  onLogout: () => void
}

export default function Sidebar({
  chats,
  activeId,
  username,
  busy = false,
  onNew,
  onSelect,
  onRename,
  onDelete,
  onLogout,
}: SidebarProps) {
  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r border-gray-200 bg-gray-50 sm:w-72">
      <div className="p-3">
        <button
          type="button"
          onClick={onNew}
          disabled={busy}
          className="w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-50"
        >
          ＋ 新建对话
        </button>
      </div>
      <nav className="flex-1 space-y-1 overflow-y-auto px-2 pb-2">
        {chats.length === 0 && (
          <p className="px-2 py-4 text-center text-xs text-gray-400">还没有对话</p>
        )}
        {chats.map((chat) => (
          <div
            key={chat.id}
            className={`group flex items-center gap-1 rounded-lg px-2 py-2 text-sm ${
              chat.id === activeId ? 'bg-blue-100 text-blue-800' : 'text-gray-700 hover:bg-gray-200/70'
            }`}
          >
            <button
              type="button"
              onClick={() => onSelect(chat.id)}
              disabled={busy}
              className="min-w-0 flex-1 truncate text-left disabled:cursor-not-allowed"
              title={chat.title}
            >
              {chat.title}
            </button>
            <button
              type="button"
              aria-label="重命名"
              title="重命名"
              disabled={busy}
              onClick={() => onRename(chat)}
              className="hidden rounded px-1 text-xs text-gray-500 hover:bg-white hover:text-gray-800 group-hover:block disabled:opacity-40"
            >
              ✎
            </button>
            <button
              type="button"
              aria-label="删除"
              title="删除"
              disabled={busy}
              onClick={() => onDelete(chat)}
              className="hidden rounded px-1 text-xs text-gray-500 hover:bg-white hover:text-red-600 group-hover:block disabled:opacity-40"
            >
              🗑
            </button>
          </div>
        ))}
      </nav>
      <div className="flex items-center justify-between border-t border-gray-200 p-3 text-sm">
        <span className="truncate font-medium text-gray-700" title={username}>
          {username}
        </span>
        <button
          type="button"
          onClick={onLogout}
          className="rounded-lg px-2 py-1 text-xs text-gray-500 hover:bg-gray-200 hover:text-gray-800"
        >
          退出
        </button>
      </div>
    </aside>
  )
}
