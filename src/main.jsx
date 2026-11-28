import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowRight, ChevronDown, ChevronRight, CircleAlert, Folder, GitBranch, Layers3, LoaderCircle, Pencil, Plus, RefreshCw, X } from 'lucide-react'
import { Button, Input, Textarea } from './components/ui.jsx'
import { Canvas } from './Canvas.jsx'
import { treeGraph } from './tree.js'
import './style.css'

async function api(path, data, signal) {
  const response = await fetch(`/api/${path}`, data === undefined ? { signal } : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  })
  const value = await response.json()
  if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`)
  return value
}
const sessionPath = key => `session?key=${encodeURIComponent(key)}`
const sessionName = session => session.title || `Session ${session.id.slice(0, 8)}`

function Sidebar({ projects, expanded, toggle, selected, choose, edit, reload, busy }) {
  return <aside className="sidebar">
    <div className="brand"><div className="brand-icon"><GitBranch size={19} /></div><div><strong>ommmp</strong><small>OMP SESSION WORKBENCH</small></div></div>
    <div className="sidebar-heading"><span>Projects</span><div>
      <Button variant="ghost" size="icon" title="Refresh projects" aria-label="Refresh projects" onClick={reload} disabled={busy}><RefreshCw /></Button>
      <Button variant="ghost" size="icon" title="New project" aria-label="New project" onClick={() => edit({ entity: 'project' })} disabled={busy}><Plus /></Button>
    </div></div>
    <nav aria-label="Projects and sessions" className="projects">
      {projects.map(project => {
        const open = expanded.has(project.cwd)
        return <div key={project.cwd} className="project">
          <div className="project-row">
            <Button variant="ghost" className="project-toggle" aria-expanded={open} onClick={() => toggle(project.cwd)} title={project.cwd}>
              {open ? <ChevronDown /> : <ChevronRight />}<Folder /><span>{project.name}</span>
            </Button>
            <Button variant="ghost" size="icon" aria-label={`Rename project ${project.name}`} title="Rename project" disabled={busy} onClick={() => edit({ entity: 'project', project })}><Pencil /></Button>
            <Button variant="ghost" size="icon" aria-label={`New session in ${project.name}`} title="New session" disabled={busy} onClick={() => edit({ entity: 'session', project })}><Plus /></Button>
          </div>
          {open && <ul className="session-list">
            {project.sessions.length === 0 && <li className="no-sessions">No sessions yet</li>}
            {project.sessions.map(session => <li key={session.key} className={session.key === selected ? 'session-active' : ''}>
              <Button variant="ghost" className="session-select" aria-current={session.key === selected ? 'true' : undefined}
                disabled={busy} title={sessionName(session)} onClick={() => choose(project, session.key)}><GitBranch /><span>{sessionName(session)}</span></Button>
              <Button variant="ghost" size="icon" title="Rename session" aria-label={`Rename session ${sessionName(session)}`} disabled={busy}
                onClick={() => edit({ entity: 'session', session, project })}><Pencil /></Button>
            </li>)}
          </ul>}
        </div>
      })}
      {!projects.length && <p className="no-sessions">No omp projects found. Add a working directory to start.</p>}
    </nav>
    <div className="sidebar-footer"><span /> Local omp storage</div>
  </aside>
}

function Editor({ edit, close, submit, busy, error }) {
  const ref = useRef(null)
  const renaming = edit.entity === 'project' ? Boolean(edit.project) : Boolean(edit.session)
  const title = `${renaming ? 'Rename' : 'New'} ${edit.entity}`
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} className="editor" aria-labelledby="editor-title" onCancel={event => { event.preventDefault(); if (!busy) close() }}>
    <form onSubmit={event => { event.preventDefault(); submit(new FormData(event.currentTarget)) }}>
      <div className="editor-head"><h2 id="editor-title">{title}</h2><Button variant="ghost" size="icon" aria-label="Close" disabled={busy} onClick={close}><X /></Button></div>
      {edit.entity === 'project' && !renaming && <label>Working directory<Input name="cwd" placeholder="/absolute/path/to/project" maxLength={4096} required /></label>}
      <label>Name<Input name="name" defaultValue={edit.session?.title || (renaming ? edit.project?.name : '')} maxLength={200} required /></label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="editor-actions"><Button variant="outline" disabled={busy} onClick={close}>Cancel</Button><Button disabled={busy} type="submit">{busy && <LoaderCircle className="animate-spin" />}{renaming ? 'Save name' : `Create ${edit.entity}`}</Button></div>
    </form>
  </dialog>
}

function Inspector({ data, noMessages, busy, submit, canSend, close }) {
  const [prompt, setPrompt] = useState('')
  const canCompose = Boolean(data) || noMessages
  return <aside className="inspector" aria-label="Node inspector">
    <div className="inspector-heading"><Layers3 size={16} /><h2>Inspector</h2>{data && <Button variant="ghost" size="icon" title="Clear selection" aria-label="Clear selection" onClick={close}><X /></Button>}</div>
    <div className="inspector-content">
      {data ? <>
        <span className="kind-tag">{data.kind}</span>
        <p className="entry-id" title={data.entry.id}>Entry {data.entry.id}</p>
        {data.text ? <pre className="node-content">{data.text}</pre> : <pre className="node-content">{JSON.stringify(data.unit, null, 2)}</pre>}
        {data.text && <details className="raw"><summary>Raw omp data</summary><pre>{JSON.stringify(data.unit, null, 2)}</pre></details>}
      </> : <div className="inspector-empty"><Layers3 size={23} /><strong>{noMessages ? 'Start the conversation' : 'No node selected'}</strong><p>{noMessages ? 'Send a prompt to add the first message to this session.' : 'Select a node to view its full content and continue from that point.'}</p></div>}
    </div>
    {canCompose && canSend && <form className="composer" onSubmit={async event => {
      event.preventDefault()
      if (prompt.trim() && await submit(prompt)) setPrompt('')
    }}>
      <label htmlFor="branch-prompt">{data ? 'Continue from this node' : 'First prompt'}</label>
      {data?.facet && <p>This block shares its branch point with its assistant entry.</p>}
      <Textarea id="branch-prompt" value={prompt} onChange={event => setPrompt(event.target.value)} disabled={busy} maxLength={60_000} placeholder="Write a prompt for omp…" rows={4} required />
      <Button type="submit" disabled={busy || !prompt.trim()}>{busy ? <><LoaderCircle className="animate-spin" /> omp is running</> : <>{data ? 'Send branch prompt' : 'Send prompt'} <ArrowRight /></>}</Button>
    </form>}
  </aside>
}

function App() {
  const [projects, setProjects] = useState([])
  const [expanded, setExpanded] = useState(() => new Set())
  const [activeKey, setActiveKey] = useState(null)
  const [journal, setJournal] = useState(null)
  const [selection, setSelection] = useState(null)
  const [edit, setEdit] = useState(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [dialogError, setDialogError] = useState('')
  const active = projects.find(project => project.sessions.some(session => session.key === activeKey))
  const noMessages = Boolean(journal && !journal.entries.some(entry => entry.type === 'message' || entry.type === 'custom_message'))
  const graph = useMemo(() => journal ? treeGraph(journal.entries, journal.leafId) : null, [journal])
  const selectedNode = graph?.nodes.find(node => node.id === selection)?.data

  const reloadProjects = useCallback(async () => {
    const list = await api('projects')
    setProjects(list)
    return list
  }, [])
  const choose = useCallback((project, key) => {
    setExpanded(previous => new Set(previous).add(project.cwd))
    setActiveKey(key)
  }, [])
  useEffect(() => {
    let live = true
    reloadProjects().then(list => {
      if (!live) return
      const project = list.find(item => item.sessions.length)
      if (project) choose(project, project.sessions[0].key)
    }).catch(err => { if (live) setError(err.message) })
    return () => { live = false }
  }, [choose, reloadProjects])

  useEffect(() => {
    if (!activeKey) return
    const controller = new AbortController()
    setJournal(null)
    setSelection(null)
    setLoading(true)
    setError('')
    api(sessionPath(activeKey), undefined, controller.signal).then(setJournal).catch(err => {
      if (!controller.signal.aborted) setError(err.message)
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [activeKey])

  async function refresh() {
    setError('')
    setBusy(true)
    try {
      const list = await reloadProjects()
      if (activeKey && list.some(project => project.sessions.some(session => session.key === activeKey))) setJournal(await api(sessionPath(activeKey)))
      else if (activeKey) { setActiveKey(null); setJournal(null); setSelection(null) }
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }

  async function save(form) {
    setBusy(true)
    setDialogError('')
    try {
      const name = form.get('name')
      if (edit.entity === 'project') {
        const project = await api(`projects/${edit.project ? 'rename' : 'create'}`, { cwd: edit.project?.cwd ?? form.get('cwd'), name })
        setExpanded(previous => new Set(previous).add(project.cwd))
      } else if (edit.session) {
        const result = await api('session/rename', { key: edit.session.key, name })
        if (edit.session.key === activeKey) setJournal(result)
      } else {
        const result = await api('session/create', { cwd: edit.project.cwd, name })
        choose(edit.project, result.key)
      }
      await reloadProjects()
      setEdit(null)
    } catch (err) { setDialogError(err.message) }
    finally { setBusy(false) }
  }

  async function submit(message) {
    setError('')
    setBusy(true)
    try {
      const result = await api('session/prompt', { key: activeKey, entryId: selectedNode?.entry.id ?? null, message })
      setJournal(result)
      return true
    } catch (err) {
      setError(err.message)
      try { setJournal(await api(sessionPath(activeKey))) } catch { /* preserve the omp error */ }
      return false
    } finally {
      try { await reloadProjects() } catch (err) { setError(previous => previous || err.message) }
      setBusy(false)
    }
  }

  return <div className="workbench">
    <Sidebar projects={projects} expanded={expanded} selected={activeKey} choose={choose} busy={busy || loading}
      edit={value => { setDialogError(''); setEdit(value) }} reload={refresh}
      toggle={cwd => setExpanded(previous => { const next = new Set(previous); if (next.has(cwd)) next.delete(cwd); else next.add(cwd); return next })} />
    <main className="workspace">
      <header className="workspace-heading"><div className="breadcrumbs"><GitBranch size={17} />{active && <><span>{active.name}</span><ChevronRight size={14} /></>}<h1>{journal ? sessionName({ ...journal.header, title: journal.title }) : 'Session tree'}</h1></div>
        {journal && <span className="entry-count">{journal.entries.length} journal entries · all branches</span>}
      </header>
      {error && <div className="banner" role="alert"><CircleAlert size={17} /><span>{error}</span><Button variant="ghost" size="icon" aria-label="Dismiss error" onClick={() => setError('')}><X /></Button></div>}
      {journal?.skipped > 0 && <div className="banner" role="status">Skipped {journal.skipped} unreadable or duplicate journal lines.</div>}
      <div className="workspace-body">
        <section className="canvas" aria-label="Session tree canvas">
          {graph?.nodes.length > 0 ? <Canvas key={activeKey} graph={graph} selection={selection} onSelect={setSelection} /> :
            <div className="empty-tree">{loading ? <LoaderCircle className="animate-spin" /> : <GitBranch />}<h2>{loading ? 'Loading session…' : journal ? 'No journal entries' : 'Open a session'}</h2><p>{journal ? 'The conversation will appear here after you send a prompt.' : 'Choose a session or create one from the project sidebar.'}</p></div>}
        </section>
        <Inspector key={activeKey} data={selectedNode} noMessages={noMessages} busy={busy} submit={submit} canSend={Boolean(journal)} close={() => setSelection(null)} />
      </div>
    </main>
    {edit && <Editor edit={edit} close={() => setEdit(null)} submit={save} busy={busy} error={dialogError} />}
  </div>
}

createRoot(document.getElementById('root')).render(<App />)
