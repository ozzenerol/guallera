import { useEffect, useId, useState } from 'react'
import mermaid from 'mermaid'

let initialized = false

function ensureMermaid(): void {
  if (initialized) return
  initialized = true
  mermaid.initialize({
    startOnLoad: false,
    theme: 'dark',
    securityLevel: 'strict',
    themeVariables: {
      background: '#141414',
      primaryColor: '#1E1E1E',
      primaryBorderColor: '#363636',
      primaryTextColor: '#ECECEC',
      lineColor: '#FFC799',
      secondaryColor: '#242424',
      tertiaryColor: '#1A1A1A',
      fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
      fontSize: '12px',
    },
  })
}

export function MermaidBlock({ code }: { code: string }) {
  const id = useId().replace(/:/g, '_')
  const [svg, setSvg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    ensureMermaid()
    void mermaid.render(`mermaid_${id}`, code)
      .then((result) => {
        if (active) {
          setSvg(result.svg)
          setError(null)
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setSvg(null)
          setError(err instanceof Error ? err.message : 'Mermaid render error')
        }
      })
    return () => {
      active = false
    }
  }, [code, id])

  if (error || !svg) {
    return (
      <div className="mermaid-fallback">
        <div className="mermaid-head">mermaid{error ? ` · ${error}` : ''}</div>
        <pre><code>{code}</code></pre>
      </div>
    )
  }

  return (
    <div
      className="mermaid-diagram"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}
