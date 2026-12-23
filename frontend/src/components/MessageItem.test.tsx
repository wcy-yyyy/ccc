import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import MessageItem from './MessageItem'
import type { Message } from '../types'

function makeMessage(overrides: Partial<Message>): Message {
  return {
    id: 1,
    role: 'assistant',
    content: '',
    reasoning_content: null,
    model: 'deepseek-v4-flash',
    created_at: '2026-12-23T00:00:00',
    ...overrides,
  }
}

describe('MessageItem', () => {
  it('renders reasoning block and markdown for assistant messages', () => {
    render(
      <MessageItem
        message={makeMessage({ content: '**粗体**', reasoning_content: '思考过程' })}
      />,
    )
    expect(screen.getByText('深度思考')).toBeInTheDocument()
    expect(screen.getByText('粗体').tagName).toBe('STRONG')
  })

  it('shows placeholder when assistant content is empty', () => {
    render(<MessageItem message={makeMessage({ content: '', reasoning_content: '只有思考' })} />)
    expect(screen.getByText(/未生成回答/)).toBeInTheDocument()
  })

  it('renders user messages as plain text', () => {
    render(<MessageItem message={makeMessage({ role: 'user', content: '**不是 Markdown**' })} />)
    expect(screen.getByText('**不是 Markdown**')).toBeInTheDocument()
    expect(document.querySelector('strong')).toBeNull()
  })
})
