import { useEffect, useRef, useState } from 'react'
import type { ChatReply, Proposal } from '../api'
import { api } from '../api'
import { Markdown } from './Markdown'

type Msg = { role: 'user' | 'assistant'; content: string; meta?: ChatReply }

type Props = {
  context: { design_id: string | null; run_id: string | null; experiment_id: string | null }
  pendingQuestion: string | null
  onConsumedQuestion: () => void
  onRunStarted: (runId: string) => void
}

const SUGGESTIONS = ['Why is it hot, and how can I improve it?', 'Compare my recent runs', 'How does the solver work?', 'What are the properties of diamond_cvd?']

export function AssistantPanel({ context, pendingQuestion, onConsumedQuestion, onRunStarted }: Props) {
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [settings, setSettings] = useState<Awaited<ReturnType<typeof api.assistantSettings>> | null>(null)
  const [apiKey, setApiKey] = useState('')
  const [approved, setApproved] = useState<Set<string>>(new Set())
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api.assistantSettings().then(setSettings)
  }, [])
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [msgs])

  const send = async (text: string) => {
    if (!text.trim() || busy) return
    const next = [...msgs, { role: 'user' as const, content: text }]
    setMsgs(next)
    setInput('')
    setBusy(true)
    try {
      const r = await api.chat(
        next.map((m) => ({ role: m.role, content: m.content })),
        context,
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
      send(pendingQuestion)
      onConsumedQuestion()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingQuestion])

  const approve = async (p: Proposal) => {
    const run = await api.approve(p)
    setApproved((s) => new Set(s).add(JSON.stringify(p)))
    onRunStarted(run.id)
  }

  const saveSettings = async () => {
    if (!settings) return
    const body: Record<string, unknown> = { provider: settings.provider, base_url: settings.base_url, model: settings.model, allow_remote: settings.allow_remote }
    if (apiKey) body.api_key = apiKey
    await api.saveAssistantSettings(body)
    setApiKey('')
    setSettings(await api.assistantSettings())
    setShowSettings(false)
  }

  return (
    <div className="panel-body assistant">
      <div className="row between">
        <span className="muted small">
          {settings?.provider === 'openai_compatible' ? `model: ${settings.model} @ ${settings.base_url}` : 'offline analyst (deterministic, no network)'}
        </span>
        <button className="mini" onClick={() => setShowSettings(!showSettings)}>
          ⚙ model
        </button>
      </div>
      {showSettings && settings && (
        <div className="section settings">
          <div className="row">
            <span className="lbl">Provider</span>
            <select value={settings.provider} onChange={(e) => setSettings({ ...settings, provider: e.target.value })}>
              <option value="offline">Offline analyst (built-in)</option>
              <option value="openai_compatible">OpenAI-compatible endpoint (BYO model)</option>
            </select>
          </div>
          {settings.provider === 'openai_compatible' && (
            <>
              <div className="row">
                <span className="lbl">Base URL</span>
                <input value={settings.base_url} onChange={(e) => setSettings({ ...settings, base_url: e.target.value })} />
              </div>
              <div className="row">
                <span className="lbl">Model</span>
                <input value={settings.model} onChange={(e) => setSettings({ ...settings, model: e.target.value })} />
              </div>
              <div className="row">
                <span className="lbl">API key</span>
                <input type="password" placeholder={settings.has_api_key ? '•••• stored in macOS Keychain' : 'optional for local servers'} value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
              </div>
              <label className="row check">
                <input type="checkbox" checked={settings.allow_remote} onChange={(e) => setSettings({ ...settings, allow_remote: e.target.checked })} />
                Allow sending design data to a non-local model
              </label>
              <div className="hint">Local endpoints (Ollama, LM Studio, llama.cpp) never leave this machine. Remote endpoints require the consent box above. Keys are stored in the Keychain, not the database.</div>
            </>
          )}
          <div className="actions">
            <button className="primary mini" onClick={saveSettings}>
              Save
            </button>
          </div>
        </div>
      )}

      <div className="chat">
        {msgs.length === 0 && (
          <div className="chat-empty">
            <p>I can inspect the current design and run, explain the physics, compare experiments, and propose what-if simulations for you to approve.</p>
            {SUGGESTIONS.map((s) => (
              <button key={s} className="suggestion" onClick={() => send(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.role === 'assistant' ? <Markdown text={m.content} /> : m.content}
            {m.meta && m.meta.tool_calls.length > 0 && (
              <div className="tool-trace">
                {m.meta.provider} · tools: {m.meta.tool_calls.map((t) => t.tool).join(', ')}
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
                  <code className="small">{JSON.stringify(p.patches)}</code>
                  <div className="actions">
                    <button className="primary mini" disabled={done} onClick={() => approve(p)}>
                      {done ? 'Started ✓' : 'Approve & run'}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        ))}
        {busy && <div className="msg assistant muted">thinking…</div>}
        <div ref={end} />
      </div>
      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault()
          send(input)
        }}
      >
        <input value={input} placeholder="Ask about this design or run…" onChange={(e) => setInput(e.target.value)} />
        <button className="primary" disabled={busy}>
          Send
        </button>
      </form>
    </div>
  )
}
