import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { Check, Copy } from 'lucide-react'
import { codeToTokens } from 'shiki'
import type { BundledLanguage, ThemedToken } from 'shiki'
import { cn } from '../lib/utils'

interface CodeBlockProps {
  code: string
  language?: string
  filename?: string
  meta?: string
  showLineNumbers?: boolean
  showHeader?: boolean
  className?: string
}

function tokenStyle(token: ThemedToken): CSSProperties {
  return {
    color: token.color,
    backgroundColor: token.bgColor,
  }
}

export function CodeBlock({
  code,
  language = 'text',
  filename,
  meta,
  showLineNumbers = false,
  showHeader = true,
  className,
}: CodeBlockProps) {
  const [lines, setLines] = useState<ThemedToken[][] | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const result = await codeToTokens(code, {
            lang: language.toLowerCase() as BundledLanguage,
            theme: 'github-dark-default',
          })
          if (active) setLines(result.tokens)
        } catch {
          try {
            const result = await codeToTokens(code, { lang: 'text', theme: 'github-dark-default' })
            if (active) setLines(result.tokens)
          } catch {
            if (active) setLines(code.split('\n').map(() => []))
          }
        }
      })()
    }, 120)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [code, language])

  const displayLines = lines ?? code.split('\n').map(() => [])
  const copy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code)
      } else {
        const field = document.createElement('textarea')
        field.value = code
        field.style.position = 'fixed'
        field.style.opacity = '0'
        document.body.appendChild(field)
        field.select()
        document.execCommand('copy')
        field.remove()
      }
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className={cn('code-block', className)}>
      {showHeader && (
        <div className="code-block-bar">
          <span className="code-block-title">{filename || language}</span>
          {meta && <span className="code-block-meta">{meta}</span>}
          <button type="button" className="code-copy" onClick={copy} aria-label="Copy code">
            {copied ? <Check size={13} strokeWidth={1.75} /> : <Copy size={13} strokeWidth={1.75} />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      )}
      <div className="code-block-body">
        {displayLines.map((tokens, lineIndex) => (
          <div className="code-line" key={`${lineIndex}-${tokens.length}`}>
            {showLineNumbers && <span className="line-number">{lineIndex + 1}</span>}
            <code>
              {tokens.length > 0
                ? tokens.map((token, tokenIndex) => (
                    <span key={`${token.offset}-${tokenIndex}`} style={tokenStyle(token)}>{token.content}</span>
                  ))
                : '\u200b'}
            </code>
          </div>
        ))}
      </div>
    </div>
  )
}
