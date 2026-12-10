import { useEffect, useRef, useState } from 'react'
import type { AssistantSettings, ChatReply, Proposal, ProviderInfo, RunProposal } from '../api'
import { api } from '../api'
import { knobSummary } from '../lessons'
import { Markdown } from './Markdown'

type Msg = { role: 'user' | 'assistant'; content: string; meta?: ChatReply }

export type ScreenContext = {
  [k: string]: unknown
  tab: string
  design_id: string | null
  run_id: string | null
  experiment_id: string | null
  layer_id: string | null
  dimension: string | null
  overlay: string
}

type Props = {
  open: boolean
  onOpenChange: (o: boolean) => void
  context: ScreenContext
  contextLabel: string[]
  suggestions: string[]
  pendingQuestion: string | null
  onConsumedQuestion: () => void
  onRunStarted: (runId: string) => void
  onTryKnobs: (knobs: Record<string, unknown>, label: string) => void
}

const CLOUD = new Set(['claude_code', 'codex'])

export function AssistantDrawer({ open, onOpenChange, context, contextLabel, suggestions, pendingQuestion, onConsumedQuestion, onRunStarted, onTryKnobs }: Props) {
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [picker, setPicker] = useState(false)
  const [providers, setProviders] = useState<ProviderInfo[]>([])
  const [settings, setSettings] = useState<AssistantSettings | null>(null)
  const [draft, setDraft] = useState<AssistantSettings | null>(null)
  const [apiKey, setApiKey] = useState('')
  const [scanning, setScanning] = useState(false)
  const [approved, setApproved] = useState<Set<string>>(new Set())
  const [level, setLevelState] = useState<'beginner' | 'engineer'>(() => (localStorage.getItem('fsl.level') as 'beginner' | 'engineer') || 'beginner')
  const setLevel = (l: 'beginner' | 'engineer') => {
    setLevelState(l)
    localStorage.setItem('fsl.level', l)
  }
  const end = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const scan = async (refresh = false) => {
    setScanning(true)
    try {
      const r = await api.providers(refresh)
      setProviders(r.providers)
      setSettings(r.settings)
      setDraft(r.settings)
    } finally {
      setScanning(false)
    }
  }
  useEffect(() => {
    scan()
  }, [])
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [msgs, busy])
  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 200)
  }, [open])
  useEffect(() => {
    if (!busy) return
    const t0 = Date.now()
    const id = window.setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 500)
    return () => {
      clearInterval(id)
      setElapsed(0)
    }
  }, [busy])

  const send = async (text: string) => {
    if (!text.trim() || busy) return
    const next = [...msgs, { role: 'user' as const, content: text }]
    setMsgs(next)
    setInput('')
    setBusy(true)
    try {
      const r = await api.chat(
        next.map((m) => ({ role: m.role, content: m.content })),
        { ...context, level },
      )
      setMsgs([...next, { role: 'assistant', content: r.reply, meta: r }])
    } catch (e) {
      setMsgs([...next, { role: 'assistant', content: `Error: ${(e as Error).message}` }])
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (pendingQuestion) {
      onOpenChange(true)
      send(pendingQuestion)
      onConsumedQuestion()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingQuestion])

  const approve = async (p: Proposal) => {
    if (p.type === 'learn_setup') {
      setApproved((s) => new Set(s).add(JSON.stringify(p)))
      onTryKnobs(p.knobs, p.label)
      return
    }
    const run = await api.approve(p as RunProposal)
    setApproved((s) => new Set(s).add(JSON.stringify(p)))
    onRunStarted(run.id)
  }

  const current = providers.find((p) => p.id === settings?.provider)
  const modelLabel = current?.models.find((m) => m.id === settings?.model)?.label ?? settings?.model
  const providerLabel = current ? (current.id === 'offline' ? current.name : `${current.name} · ${modelLabel}`) : '…'

  const choose = (p: ProviderInfo) => {
    if (!draft || !p.available) return
    const keep = draft.provider === p.id
    setDraft({
      ...draft,
      provider: p.id,
      model: keep ? draft.model : p.models[0]?.id ?? (p.id === 'openai_compatible' ? draft.model : 'default'),
      allow_remote: CLOUD.has(p.id) ? (keep ? draft.allow_remote : false) : draft.allow_remote,
    })
  }
  const save = async () => {
    if (!draft) return
    const body: Record<string, unknown> = { provider: draft.provider, model: draft.model, allow_remote: draft.allow_remote }
    if (draft.provider === 'openai_compatible') body.base_url = draft.base_url
    if (apiKey) body.api_key = apiKey
    await api.saveAssistantSettings(body)
    setApiKey('')
    await scan()
    setPicker(false)
  }
  const vendor = (id?: string) => (id === 'claude_code' ? 'Anthropic' : id === 'codex' ? 'OpenAI' : 'this endpoint')
  const pendingConsent = !!settings && CLOUD.has(settings.provider) && !settings.allow_remote
  const grant = async (allow: boolean) => {
    if (!settings) return
    await api.saveAssistantSettings(allow ? { provider: settings.provider, model: settings.model, allow_remote: true } : { provider: 'offline', model: 'default', allow_remote: false })
    await scan()
  }
  const needsConsent = draft && (CLOUD.has(draft.provider) || draft.provider === 'openai_compatible')

  return (
    <>
      <button className={`fab ${open ? 'hidden' : ''} ${busy ? 'busy' : ''}`} onClick={() => onOpenChange(true)} title="Ask the lab assistant (⌘J)">
        <span className="fab-icon">✦</span>
        <span className="fab-text">Ask</span>
      </button>
      <aside className={`drawer ${open ? 'open' : ''}`} aria-hidden={!open}>
        <div className="drawer-head">
          <div>
            <div className="drawer-title">✦ {context.mode === 'learn' ? 'Tutor' : 'Lab assistant'}</div>
            <button className="provider-pill" onClick={() => setPicker(!picker)} title="Choose model">
              {providerLabel} ▾
            </button>
          </div>
          <div className="actions">
            {msgs.length > 0 && (
              <button className="mini ghost" onClick={() => setMsgs([])} title="New conversation">
                ⟲ new
              </button>
            )}
            <button className="mini ghost" onClick={() => onOpenChange(false)} title="Close (Esc)">
              ✕
            </button>
          </div>
        </div>

        {picker && draft && (
          <div className="picker">
            <div className="row between">
              <b>Choose who answers</b>
              <button className="mini" disabled={scanning} onClick={() => scan(true)}>
                {scanning ? 'scanning…' : '↻ rescan'}
              </button>
            </div>
            <div className="muted small">Detected on this machine. CLI agents use your existing login and only get the lab’s tools: no shell, no file access.</div>
            {providers.map((p) => (
              <div key={p.id} className={`prov ${draft.provider === p.id ? 'on' : ''} ${p.available ? '' : 'off'}`} onClick={() => choose(p)}>
                <div className="prov-head">
                  <input type="radio" readOnly checked={draft.provider === p.id} disabled={!p.available} />
                  <b>{p.name}</b>
                  {p.local === true && <span className="tag local">on-device</span>}
                  {p.local === false && <span className="tag cloud">cloud</span>}
                  {p.version && <span className="muted small">{p.version.split(' ')[0]}</span>}
                </div>
                <div className="muted small">{p.detail}</div>
                {draft.provider === p.id && p.models.length > 1 && (
                  <select value={draft.model} onClick={(e) => e.stopPropagation()} onChange={(e) => setDraft({ ...draft, model: e.target.value })}>
                    {p.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                        {m.description ? ` — ${m.description}` : ''}
                      </option>
                    ))}
                  </select>
                )}
                {draft.provider === p.id && p.id === 'openai_compatible' && (
                  <div className="prov-fields" onClick={(e) => e.stopPropagation()}>
                    <input value={draft.base_url} placeholder="http://localhost:11434/v1" onChange={(e) => setDraft({ ...draft, base_url: e.target.value })} />
                    <input value={draft.model} placeholder="model name" onChange={(e) => setDraft({ ...draft, model: e.target.value })} />
                    <input type="password" placeholder={draft.has_api_key ? '•••• key in macOS Keychain' : 'API key (optional for local)'} value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
                  </div>
                )}
              </div>
            ))}
            {needsConsent && (
              <label className="row check consent">
                <input type="checkbox" checked={draft.allow_remote} onChange={(e) => setDraft({ ...draft, allow_remote: e.target.checked })} />
                Allow sending design data and questions to {draft.provider === 'claude_code' ? 'Anthropic' : draft.provider === 'codex' ? 'OpenAI' : 'this endpoint'}
              </label>
            )}
            <div className="actions">
              <button className="mini" onClick={() => setPicker(false)}>
                Cancel
              </button>
              <button className="primary mini" onClick={save}>
                Use this
              </button>
            </div>
          </div>
        )}

        {pendingConsent && (
          <div className="consent-banner">
            <div>
              <b>One-time check:</b> {current?.name ?? 'This model'} runs in the cloud. Your questions and the design you’re looking at (layers, powers, results) will be
              sent to {vendor(settings?.provider)} through your existing login. Nothing else on this machine is shared.
            </div>
            <div className="actions">
              <button className="mini ghost" onClick={() => grant(false)}>
                Use offline analyst instead
              </button>
              <button className="primary mini" onClick={() => grant(true)}>
                Allow
              </button>
            </div>
          </div>
        )}

        <div className="level-row">
          <span className="muted small">Explain like I’m</span>
          <div className="seg small">
            <button className={level === 'beginner' ? 'on' : ''} onClick={() => setLevel('beginner')} title="Plain language and software analogies">
              new to hardware
            </button>
            <button className={level === 'engineer' ? 'on' : ''} onClick={() => setLevel('engineer')} title="Full technical detail">
              an engineer
            </button>
          </div>
        </div>

        <div className="context-chip" title="The assistant sees what you are looking at">
          <span className="muted">Looking at</span> {contextLabel.filter(Boolean).join(' › ') || 'nothing yet'}
        </div>

        <div className="chat">
          {msgs.length === 0 && (
            <div className="chat-empty">
              <p>
                Ask anything about what’s on screen: why a chip runs hot, what a layer does, why the voltage droops, how stacking changes cost. I can also propose
                what-if simulations for you to approve.
              </p>
              {suggestions.map((s) => (
                <button key={s} className="suggestion" onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={`msg ${m.role}`}>
              {m.role === 'assistant' ? <Markdown text={m.content} /> : m.content}
              {m.meta && (
                <div className="tool-trace">
                  {m.meta.provider}
                  {m.meta.tool_calls.length > 0 && <> · looked at: {[...new Set(m.meta.tool_calls.map((t) => t.tool.replace(/_/g, ' ')))].join(', ')}</>}
                </div>
              )}
              {m.meta?.proposals.map((p, j) => {
                const done = approved.has(JSON.stringify(p))
                return (
                  <div key={j} className="proposal">
                    <div>
                      <strong>{p.label}</strong>
                    </div>
                    <div className="muted small">{p.rationale}</div>
                    {p.type === 'learn_setup' ? (
                      <div className="knob-summary small">{knobSummary(p.knobs)}</div>
                    ) : (
                      <code className="small">{JSON.stringify(p.patches)}</code>
                    )}
                    <div className="actions">
                      <button className="primary mini" disabled={done && p.type !== 'learn_setup'} onClick={() => approve(p)}>
                        {p.type === 'learn_setup' ? (done ? 'Loaded ✓ (load again)' : '▶ Try it in the sandbox') : done ? 'Started ✓' : 'Approve & run'}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          ))}
          {busy && (
            <div className="msg assistant thinking">
              <span className="dots">
                <i />
                <i />
                <i />
              </span>{' '}
              {current?.name ?? 'Assistant'} is working{elapsed > 3 ? ` · ${elapsed}s` : ''}
              {current?.kind === 'cli' && elapsed > 6 && <div className="muted small">CLI agents start a fresh session and call the lab’s tools; 10–40 s is normal.</div>}
            </div>
          )}
          <div ref={end} />
        </div>
        <form
          className="chat-input"
          onSubmit={(e) => {
            e.preventDefault()
            send(input)
          }}
        >
          <textarea
            ref={inputRef}
            rows={2}
            value={input}
            placeholder="Ask about what you’re looking at…"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send(input)
              }
            }}
          />
          <button className="primary" disabled={busy || !input.trim()}>
            Send
          </button>
        </form>
      </aside>
    </>
  )
}
