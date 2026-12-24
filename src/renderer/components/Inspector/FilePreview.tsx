import { FileCode2, LoaderCircle } from 'lucide-react'
import { useDataStore } from '../../store/data'
import { fileLanguageFromPath } from '../../lib/utils'
import { CodeBlock } from '../CodeBlock'

export function FilePreview() {
  const preview = useDataStore((state) => state.preview)
  const previewPath = useDataStore((state) => state.previewPath)
  const previewLoading = useDataStore((state) => state.previewLoading)

  if (previewLoading) {
    return <div className="inspector-empty"><LoaderCircle className="spin" size={20} /><span>Loading file preview...</span></div>
  }
  if (!preview) {
    return (
      <div className="inspector-empty">
        <FileCode2 size={22} strokeWidth={1.5} />
        <h2>Select a file</h2>
        <p>Choose a file from Sidebar &gt; Files to inspect it here.</p>
        <span>Read-only preview with syntax highlighting</span>
      </div>
    )
  }
  if (preview.isBinary) {
    return (
      <div className="inspector-empty">
        <FileCode2 size={22} strokeWidth={1.5} />
        <h2>Binary file</h2>
        <p>{preview.relativePath}</p>
        <span>No text preview is available</span>
      </div>
    )
  }

  return (
    <div className="file-preview" aria-readonly="true">
      <div className="preview-path" title={preview.relativePath}>{preview.relativePath}</div>
      <CodeBlock
        code={preview.content}
        language={preview.language || fileLanguageFromPath(preview.relativePath)}
        filename={preview.relativePath}
        meta={`${preview.lineCount} lines${preview.truncated ? ' · truncated' : ''}`}
        showLineNumbers
      />
    </div>
  )
}
