import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CodeBlock } from './CodeBlock'
import { MermaidBlock } from './MermaidBlock'

const remarkPlugins = [remarkGfm]

export function Markdown({ content }: { content: string }) {
  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        components={{
          pre: ({ children }) => <>{children}</>,
          code: ({ className, children }) => {
            const raw = String(children ?? '')
            const match = /language-([\w-]+)/.exec(className ?? '')
            const isBlock = Boolean(match) || raw.includes('\n')
            if (!isBlock) return <code className="inline-code">{raw}</code>
            const lang = match?.[1] || 'text'
            if (lang === 'mermaid') return <MermaidBlock code={raw.replace(/\n$/, '')} />
            return <CodeBlock code={raw.replace(/\n$/, '')} language={lang} />
          },
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">{children}</a>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}
