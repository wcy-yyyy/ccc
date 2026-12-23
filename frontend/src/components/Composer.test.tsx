import type { ComponentProps } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import Composer from './Composer'

function renderComposer(overrides: Partial<ComponentProps<typeof Composer>> = {}) {
  const handlers = {
    onChange: vi.fn(),
    onModelChange: vi.fn(),
    onThinkingChange: vi.fn(),
    onSend: vi.fn(),
    onStop: vi.fn(),
  }
  const props: ComponentProps<typeof Composer> = {
    value: 'hello',
    disabled: false,
    streaming: false,
    model: 'deepseek-v4-flash',
    thinking: false,
    ...handlers,
    ...overrides,
  }
  render(<Composer {...props} />)
  return handlers
}

describe('Composer', () => {
  it('sends on Enter', () => {
    const { onSend } = renderComposer()
    fireEvent.keyDown(screen.getByPlaceholderText(/输入消息/), { key: 'Enter' })
    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it('does not send on Shift+Enter', () => {
    const { onSend } = renderComposer()
    fireEvent.keyDown(screen.getByPlaceholderText(/输入消息/), { key: 'Enter', shiftKey: true })
    expect(onSend).not.toHaveBeenCalled()
  })

  it('calls onStop while streaming', () => {
    const { onStop } = renderComposer({ streaming: true })
    fireEvent.click(screen.getByRole('button', { name: '停止' }))
    expect(onStop).toHaveBeenCalledTimes(1)
  })
})
