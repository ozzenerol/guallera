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
      background: '#13161B',
      primaryColor: '#181C22',
      primaryBorderColor: '#2A313D',
      primaryTextColor: '#E6EAF0',
      lineColor: '#6CA4FF',
      secondaryColor: '#1F242D',
      tertiaryColor: '#181C22',
      fontFamily: 'Inter, sans-serif',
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
