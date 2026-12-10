import type { ReactNode } from 'react'
import { autoGlossary } from './Glossary'

function inline(text: string, key: string, seen?: Set<string>): ReactNode[] {
  const plain = (t: string, k: string) => (seen ? autoGlossary(t, seen, k) : [t])
  const out: ReactNode[] = []
  const re = /(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\*\*[^*]+\*\*|`[^`]+`|_[^_]+_|\*[^*]+\*)/g
  let last = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(...plain(text.slice(last, m.index), `${key}-p${i}`))
    const t = m[0]
    const k = `${key}-${i++}`
    const link = /^\[([^\]]+)\]\((.+)\)$/.exec(t)
    if (link)
      out.push(
        <a key={k} href={link[2]} target="_blank" rel="noreferrer">
          {link[1]}
        </a>,
      )
    else if (t.startsWith('**')) out.push(<strong key={k}>{t.slice(2, -2)}</strong>)
    else if (t.startsWith('`')) out.push(<code key={k}>{t.slice(1, -1)}</code>)
    else out.push(<em key={k}>{t.slice(1, -1)}</em>)
    last = m.index + t.length
  }
  if (last < text.length) out.push(...plain(text.slice(last), `${key}-pe`))
  return out
}

export function Markdown({ text }: { text: string }) {
  const seen = new Set<string>()
  const lines = text.split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const heading = /^(#{1,4})\s+(.*)$/.exec(line.trim())
    if (heading) {
      blocks.push(
        <div key={`h${i}`} className={`md-h md-h${heading[1].length}`}>
          {inline(heading[2], `h${i}`, seen)}
        </div>,
      )
      i++
      continue
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      blocks.push(<hr key={`r${i}`} className="md-hr" />)
      i++
      continue
    }
    if (/^\s*\d+[.)] /.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+[.)] /.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)] /, ''))
        i++
      }
      blocks.push(
        <ol key={`o${i}`}>
          {items.map((it, j) => <li key={j}>{inline(it, `n${i}${j}`, seen)}</li>)}
        </ol>,
      )
      continue
    }
    if (line.trim().startsWith('|')) {
      const rows: string[][] = []
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const cells = lines[i].trim().slice(1, -1).split('|').map((c) => c.trim())
        if (!cells.every((c) => /^-+$/.test(c))) rows.push(cells)
        i++
      }
      blocks.push(
        <table key={`t${i}`} className="md-table">
          <thead>
            <tr>{rows[0].map((c, j) => <th key={j}>{inline(c, `h${i}${j}`, seen)}</th>)}</tr>
          </thead>
          <tbody>
            {rows.slice(1).map((r, ri) => (
              <tr key={ri}>{r.map((c, j) => <td key={j}>{inline(c, `c${i}${ri}${j}`, seen)}</td>)}</tr>
            ))}
          </tbody>
        </table>,
      )
      continue
    }
    if (/^\s*[-*] /.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*] /.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*] /, ''))
        i++
      }
      blocks.push(
        <ul key={`u${i}`}>
          {items.map((it, j) => <li key={j}>{inline(it, `l${i}${j}`, seen)}</li>)}
        </ul>,
      )
      continue
    }
    if (line.trim()) blocks.push(<p key={`p${i}`}>{inline(line, `p${i}`, seen)}</p>)
    i++
  }
  return <div className="md">{blocks}</div>
}
