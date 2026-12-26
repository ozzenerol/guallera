import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { createHighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import vesperTheme from '@shikijs/themes/vesper'
import type { HighlighterCore, ThemedToken } from 'shiki/core'
import { cn } from '../lib/utils'
import { irisGrammar } from '../lib/irisGrammar'

const MAX_HIGHLIGHT_CHARS = 150_000
const MAX_HIGHLIGHT_LINES = 2_500
const CHUNK_LINE_SIZE = 250

interface CodeBlockProps {
  code: string
  language?: string
  filename?: string
  meta?: string
  showLineNumbers?: boolean
  showHeader?: boolean
  className?: string
  searchQuery?: string
  activeMatchIndex?: number
  onMatchCountChange?: (count: number) => void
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
  jsonc: 'json',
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

async function resolveLanguage(highlighter: HighlighterCore, rawLang: string): Promise<string> {
  const normalized = rawLang.trim().toLowerCase()
  const lang = langAliases[normalized] ?? normalized
  const loader = langLoaders[lang]
  if (loader && !highlighter.getLoadedLanguages().includes(lang)) {
    try {
      const mod = await loader()
      await highlighter.loadLanguage((mod.default ?? mod) as Parameters<HighlighterCore['loadLanguage']>[0])
    } catch {
      // Fall back to plain text if grammar fails to load.
    }
  }
  return highlighter.getLoadedLanguages().includes(lang) ? lang : 'text'
}

function tokenStyle(token: ThemedToken): CSSProperties {
  return {
    color: token.color,
    backgroundColor: token.bgColor,
  }
}

interface MatchSpan {
  start: number
  end: number
  matchIdx: number
}

function renderWithMatches(
  text: string,
  baseOffset: number,
  spans: MatchSpan[],
  activeMatchIndex: number,
  style?: CSSProperties,
  keyPrefix = '',
): ReactNode {
  if (spans.length === 0) {
    return style ? <span key={keyPrefix} style={style}>{text}</span> : text
  }
  const endOffset = baseOffset + text.length
  const relevant = spans.filter((s) => s.end > baseOffset && s.start < endOffset)
  if (relevant.length === 0) {
    return style ? <span key={keyPrefix} style={style}>{text}</span> : text
  }
  const nodes: ReactNode[] = []
  let cursor = baseOffset
  for (let i = 0; i < relevant.length; i += 1) {
    const span = relevant[i]!
    const segStart = Math.max(cursor, span.start)
    const segEnd = Math.min(endOffset, span.end)
    if (segStart > cursor) {
      const chunk = text.slice(cursor - baseOffset, segStart - baseOffset)
      nodes.push(style ? <span key={`${keyPrefix}-p${i}`} style={style}>{chunk}</span> : chunk)
    }
    if (segEnd > segStart) {
      const chunk = text.slice(segStart - baseOffset, segEnd - baseOffset)
      const isActive = span.matchIdx === activeMatchIndex
      nodes.push(
        <mark
          key={`${keyPrefix}-m${span.matchIdx}-${segStart}`}
          className={cn('code-match', isActive && 'is-active')}
          data-match-idx={span.matchIdx}
        >
          {chunk}
        </mark>,
      )
    }
    cursor = Math.max(cursor, segEnd)
  }
  if (cursor < endOffset) {
    const tail = text.slice(cursor - baseOffset)
    nodes.push(style ? <span key={`${keyPrefix}-t`} style={style}>{tail}</span> : tail)
  }
  return nodes
}

export function CodeBlock({
  code,
  language = 'text',
  filename,
  meta,
  showLineNumbers = false,
  showHeader = true,
  className,
  searchQuery = '',
  activeMatchIndex = 0,
  onMatchCountChange,
}: CodeBlockProps) {
  const [lines, setLines] = useState<ThemedToken[][] | null>(null)
  const [copied, setCopied] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  const rawLines = useMemo(() => code.split('\n'), [code])

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const perLine = new Map<number, MatchSpan[]>()
    if (!q) return { perLine, total: 0 }
    let total = 0
    for (let lineIdx = 0; lineIdx < rawLines.length; lineIdx += 1) {
      const lower = rawLines[lineIdx]!.toLowerCase()
      let pos = 0
      while (pos < lower.length) {
        const found = lower.indexOf(q, pos)
        if (found === -1) break
        const list = perLine.get(lineIdx) ?? []
        list.push({ start: found, end: found + q.length, matchIdx: total })
        perLine.set(lineIdx, list)
        total += 1
        pos = found + Math.max(1, q.length)
      }
    }
    return { perLine, total }
  }, [rawLines, searchQuery])

  useEffect(() => {
    onMatchCountChange?.(searchMatches.total)
  }, [searchMatches.total, onMatchCountChange])

  useEffect(() => {
    if (!searchQuery.trim() || searchMatches.total === 0) return
    const target = bodyRef.current?.querySelector<HTMLElement>(`mark[data-match-idx="${activeMatchIndex}"]`)
    if (target) {
      target.scrollIntoView({ block: 'center', inline: 'nearest' })
    }
  }, [activeMatchIndex, searchQuery, searchMatches.total])

  useEffect(() => {
    if (code.length > MAX_HIGHLIGHT_CHARS || rawLines.length > MAX_HIGHLIGHT_LINES) {
      setLines(null)
      return
    }
    let active = true
    const delay = code.length > 20_000 ? 60 : 120
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const highlighter = await getHighlighter()
          if (!active) return
          const activeLang = await resolveLanguage(highlighter, language)
          if (!active) return
          if (rawLines.length <= CHUNK_LINE_SIZE) {
            const result = highlighter.codeToTokens(code, { lang: activeLang, theme: 'vesper' })
            if (active) setLines(result.tokens)
            return
          }
          // Chunked highlighting so large files (>250 lines) stay responsive.
          const accumulated: ThemedToken[][] = rawLines.map(() => [])
          let grammarState: Parameters<HighlighterCore['codeToTokens']>[1]['grammarState'] | undefined
          for (let start = 0; start < rawLines.length; start += CHUNK_LINE_SIZE) {
            if (!active) return
            const slice = rawLines.slice(start, start + CHUNK_LINE_SIZE).join('\n')
            const result = highlighter.codeToTokens(slice, {
              lang: activeLang,
              theme: 'vesper',
              ...(grammarState ? { grammarState } : {}),
            })
            grammarState = result.grammarState
            for (let i = 0; i < result.tokens.length; i += 1) {
              accumulated[start + i] = result.tokens[i]!
            }
            if (active) setLines([...accumulated])
            await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
          }
        } catch {
          if (active) setLines(rawLines.map(() => []))
        }
      })()
    }, delay)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [code, language, rawLines])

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
      <div className="code-block-body" ref={bodyRef}>
        {displayLines.map((tokens, lineIndex) => {
          const lineSpans = searchMatches.perLine.get(lineIndex) ?? []
          const rawLine = rawLines[lineIndex] ?? ''
          let tokenOffset = 0
          return (
            <div className={cn('code-line', lineSpans.length > 0 && 'has-match')} key={lineIndex}>
              {showLineNumbers && <span className="line-number">{lineIndex + 1}</span>}
              <code>
                {tokens.length > 0
                  ? tokens.map((token, tokenIndex) => {
                      const offset = tokenOffset
                      tokenOffset += token.content.length
                      return renderWithMatches(
                        token.content,
                        offset,
                        lineSpans,
                        activeMatchIndex,
                        tokenStyle(token),
                        `${lineIndex}-${tokenIndex}`,
                      )
                    })
                  : rawLine
                    ? renderWithMatches(rawLine, 0, lineSpans, activeMatchIndex, undefined, `${lineIndex}-raw`)
                    : '\u200b'}
              </code>
            </div>
          )
        })}
      </div>
    </div>
  )
}
