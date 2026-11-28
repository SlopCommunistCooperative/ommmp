import { mkdir, realpath } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HttpError, SessionStore, sessionDirectory, sessionRoot, workspace } from './store.js'
import { resumeOptions, withOmp } from './omp.js'

const preferences = fileURLToPath(new URL('../.ommmp/projects.json', import.meta.url))

function field(value, label, max = 200) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) {
    throw new HttpError(400, `${label} must contain 1–${max} characters`)
  }
  return value.trim()
}

async function body(req) {
  if (req.headers['content-type'] !== 'application/json') throw new HttpError(415, 'Expected application/json')
  const parts = []
  let bytes = 0
  // Do not destroy the connection on limit: return a readable HTTP error.
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    bytes += part.length
    if (bytes > 256 * 1024) { req.resume(); throw new HttpError(413, 'Request too large') }
    parts.push(part)
  }
  try {
    const value = JSON.parse(Buffer.concat(parts).toString())
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch { /* invalid JSON */ }
  throw new HttpError(400, 'Expected a JSON object')
}

function reply(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  res.end(JSON.stringify(value))
}

function publicSession({ header, title, entries, leafId, skipped }) {
  return { header, title, entries, leafId, skipped }
}

export function apiPlugin() {
  const busy = new Set()
  async function exclusive(key, action) {
    if (busy.has(key)) throw new HttpError(409, 'Another operation is running for this session')
    busy.add(key)
    try { return await action() } finally { busy.delete(key) }
  }

  return {
    name: 'ommmp-api',
    configureServer(server) {
      const store = new SessionStore(sessionRoot(), preferences)
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next()
        try {
          const host = `127.0.0.1:${req.socket.localPort}`
          if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== `http://${host}`)) {
            throw new HttpError(403, 'Use the loopback URL printed by ommmp')
          }
          const url = new URL(req.url, `http://${host}`)
          if (req.method === 'GET' && url.pathname === '/api/projects') return reply(res, 200, await store.catalog())
          if (req.method === 'GET' && url.pathname === '/api/session') return reply(res, 200, publicSession(await store.load(url.searchParams.get('key'))))
          if (req.method !== 'POST') throw new HttpError(404, 'Endpoint not found')
          if (req.headers.origin !== `http://${host}`) throw new HttpError(403, 'Expected a same-origin browser request')
          const input = await body(req)
          switch (url.pathname) {
            case '/api/projects/create':
            case '/api/projects/rename': {
              const project = await store.saveProject(field(input.cwd, 'Project directory', 4096), field(input.name, 'Project name'), url.pathname.endsWith('/create'))
              return reply(res, 200, project)
            }
            case '/api/session/create': {
              const name = field(input.name, 'Session name')
              const cwd = await workspace(field(input.cwd, 'Project directory', 4096))
              if (!(await store.catalog()).some(project => project.cwd === cwd || project.cwd === input.cwd)) throw new HttpError(404, 'Project not found')
              await mkdir(store.root, { recursive: true, mode: 0o700 })
              const root = await realpath(store.root)
              const directory = await sessionDirectory(root, cwd)
              await mkdir(directory, { recursive: true, mode: 0o700 })
              if (await realpath(directory) !== join(root, basename(directory))) {
                throw new HttpError(409, 'The omp session directory is a symlink')
              }
              const key = await withOmp({ cwd, directory, create: true }, async ({ request, state }) => {
                await request('set_session_name', { name })
                return relative(root, state.sessionFile).split(sep).join('/')
              })
              return reply(res, 201, { key, session: publicSession(await store.load(key)) })
            }
            case '/api/session/rename':
            case '/api/session/prompt': {
              const key = field(input.key, 'Session key', 4096)
              const rename = url.pathname.endsWith('/rename')
              const name = rename ? field(input.name, 'Session name') : null
              const message = rename ? null : field(input.message, 'Prompt', 60_000)
              if (message?.startsWith('/')) throw new HttpError(400, 'Enter a prompt, not an omp slash command')
              return await exclusive(key, async () => {
                const session = await store.load(key)
                const entryId = input.entryId
                if (!rename && (entryId != null ? !session.entries.some(entry => entry.id === entryId) : session.entries.some(entry => entry.type === 'message' || entry.type === 'custom_message'))) {
                  throw new HttpError(400, 'Select a node from this session before sending a prompt')
                }
                const cwd = await workspace(session.header.cwd)
                try {
                  await withOmp(resumeOptions(session, cwd), async ({ request, selectLeaf, prompt }) => {
                    if (rename) await request('set_session_name', { name })
                    else {
                      if (entryId != null) await selectLeaf(entryId)
                      await prompt(message)
                    }
                  })
                } catch (error) {
                  throw new HttpError(502, error.message)
                }
                return reply(res, 200, publicSession(await store.load(key)))
              })
            }
            default: throw new HttpError(404, 'Endpoint not found')
          }
        } catch (error) {
          if (!(error instanceof HttpError)) console.error(error)
          reply(res, error.status || 500, { error: error.message })
        }
      })
    },
  }
}
