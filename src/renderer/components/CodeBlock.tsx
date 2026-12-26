import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { Check, Copy } from 'lucide-react'
import { createHighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import vesperTheme from '@shikijs/themes/vesper'
import type { HighlighterCore, ThemedToken } from 'shiki/core'
import { cn } from '../lib/utils'
import { irisGrammar } from '../lib/irisGrammar'

interface CodeBlockProps {
  code: string
  language?: string
  filename?: string
  meta?: string
  showLineNumbers?: boolean
  showHeader?: boolean
  className?: string
}

const langAliases: Record<string, string> = {
  py: 'python',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  md: 'markdown',
  rs: 'rust',
  'c++': 'cpp',
  cc: 'cpp',
  cu: 'cpp',
  cuh: 'cpp',
  hpp: 'cpp',
  h: 'c',
  cs: 'csharp',
  kt: 'kotlin',
  rb: 'ruby',
  tf: 'terraform',
  iris: 'iris',
}

const langLoaders: Record<string, () => Promise<{ default?: unknown }>> = {
  python: () => import('@shikijs/langs/python'),
  javascript: () => import('@shikijs/langs/javascript'),
  typescript: () => import('@shikijs/langs/typescript'),
  tsx: () => import('@shikijs/langs/tsx'),
  jsx: () => import('@shikijs/langs/jsx'),
  bash: () => import('@shikijs/langs/bash'),
  json: () => import('@shikijs/langs/json'),
  rust: () => import('@shikijs/langs/rust'),
  go: () => import('@shikijs/langs/go'),
  css: () => import('@shikijs/langs/css'),
  html: () => import('@shikijs/langs/html'),
  yaml: () => import('@shikijs/langs/yaml'),
  toml: () => import('@shikijs/langs/toml'),
  sql: () => import('@shikijs/langs/sql'),
  markdown: () => import('@shikijs/langs/markdown'),
  c: () => import('@shikijs/langs/c'),
  cpp: () => import('@shikijs/langs/cpp'),
  diff: () => import('@shikijs/langs/diff'),
  iris: async () => ({ default: irisGrammar }),
}

let highlighterPromise: Promise<HighlighterCore> | null = null

function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighterCore({
      themes: [vesperTheme],
      langs: [],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    })
  }
  return highlighterPromise
}

async function highlightCode(code: string, rawLang: string): Promise<ThemedToken[][]> {
  const normalized = rawLang.trim().toLowerCase()
  const lang = langAliases[normalized] ?? normalized
  const highlighter = await getHighlighter()
  const loader = langLoaders[lang]
  if (loader && !highlighter.getLoadedLanguages().includes(lang)) {
    try {
      const mod = await loader()
      await highlighter.loadLanguage((mod.default ?? mod) as Parameters<HighlighterCore['loadLanguage']>[0])
    } catch {
      // Fall back to plain text if language grammar fails to load.
    }
  }
  const activeLang = highlighter.getLoadedLanguages().includes(lang) ? lang : 'text'
  const result = highlighter.codeToTokens(code, {
    lang: activeLang,
    theme: 'vesper',
  })
  return result.tokens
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
    if (code.length > 20_000) {
      setLines(null)
      return
    }
    let active = true
    const timer = window.setTimeout(() => {
      void highlightCode(code, language)
        .then((tokens) => {
          if (active) setLines(tokens)
        })
        .catch(() => {
          if (active) setLines(code.split('\n').map(() => []))
        })
    }, 220)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [code, language])

  const rawLines = code.split('\n')
  const displayLines = lines ?? rawLines.map(() => [])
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
                : (rawLines[lineIndex] || '\u200b')}
            </code>
          </div>
        ))}
      </div>
    </div>
  )
}
