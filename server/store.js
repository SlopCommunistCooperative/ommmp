import { existsSync, createReadStream } from 'node:fs'
import { mkdir, readFile, readdir, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function sessionRoot(env = process.env, home = homedir()) {
  const name = (env.OMP_PROFILE ?? env.PI_PROFILE)?.trim()
  const profile = name === 'default' ? '' : name
  if (profile && (!/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(profile) || profile.endsWith('.'))) throw new Error('Invalid omp profile name')
  const config = join(home, env.PI_CONFIG_DIR || '.omp')
  const agent = profile ? join(config, 'profiles', profile, 'agent') : resolve(env.PI_CODING_AGENT_DIR || join(config, 'agent'))
  if ((!env.PI_CODING_AGENT_DIR || profile || agent === join(config, 'agent')) && env.XDG_DATA_HOME && ['linux', 'darwin'].includes(process.platform)) {
    const xdg = join(env.XDG_DATA_HOME, 'omp', ...(profile ? ['profiles', profile] : []))
    if (existsSync(xdg)) return resolve(xdg, 'sessions')
  }
  return join(agent, 'sessions')
}

function within(root, path) {
  const sub = relative(root, path)
  return !isAbsolute(sub) && sub !== '..' && !sub.startsWith(`..${sep}`)
}

export async function sessionDirectory(root, cwd) {
  const home = await realpath(homedir()).catch(() => homedir())
  const temp = await realpath(tmpdir()).catch(() => tmpdir())
  const encode = (path) => path.replace(/[/\\:]/g, '-')
  const bucket = within(temp, cwd)
    ? ['-tmp', encode(relative(temp, cwd))].filter(Boolean).join('-')
    : within(home, cwd)
      ? `-${encode(relative(home, cwd))}`
      : `--${encode(cwd.replace(/^[/\\]/, ''))}--`
  return join(root, bucket)
}

function record(line) {
  try { return JSON.parse(line) } catch { return null }
}

function headerRecord(value) {
  return value?.type === 'session' && typeof value.id === 'string' && typeof value.cwd === 'string' && isAbsolute(value.cwd)
}

async function readSummary(path, key) {
  const stream = createReadStream(path, { encoding: 'utf8' })
  const lines = createInterface({ input: stream, crlfDelay: Infinity })
  let slot
  try {
    for await (const line of lines) {
      const value = record(line)
      if (value?.type === 'title') { slot = value; continue }
      if (!headerRecord(value)) return null
      return {
        id: value.id, key, cwd: resolve(value.cwd), timestamp: value.timestamp,
        title: slot?.title || value.title || '', updatedAt: slot?.updatedAt || value.timestamp,
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  } finally {
    lines.close()
    stream.destroy()
  }
  return null
}

export function parseJournal(text) {
  let header
  let titleSlot
  const entries = []
  const seen = new Set()
  let skipped = 0
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const value = record(line)
    if (!header && value?.type === 'title') { titleSlot = value; continue }
    if (!header && headerRecord(value)) { header = value; continue }
    if (header && typeof value?.type === 'string' && typeof value.id === 'string' && !seen.has(value.id)) {
      entries.push(value)
      seen.add(value.id)
    } else {
      skipped++
    }
  }
  if (!header) throw new HttpError(422, 'Not an omp session journal')
  const last = entries.at(-1)
  let leafId = last?.activeLeafId === undefined ? last?.id ?? null : last.activeLeafId
  if (leafId !== null && !seen.has(leafId)) {
    leafId = entries.findLast(e => e.activeLeafId === undefined || e.activeLeafId === e.id)?.id ?? null
  }
  return { header, title: titleSlot?.title || header.title || '', entries, leafId, skipped }
}

async function directory(path) {
  try { return await readdir(path, { withFileTypes: true }) }
  catch (error) { if (error.code !== 'ENOENT') throw error; return [] }
}

export class SessionStore {
  #updates = Promise.resolve()

  constructor(root, preferences) {
    this.root = root
    this.preferences = preferences
  }

  async catalog() {
    const projects = new Map((await this.#projectNames()).map(project => [project.cwd, { ...project, sessions: [] }]))
    const files = []
    for (const bucket of await directory(this.root)) {
      if (!bucket.isDirectory() || bucket.name.startsWith('.')) continue
      for (const file of await directory(join(this.root, bucket.name))) {
        if (file.isFile() && !file.name.startsWith('.') && file.name.endsWith('.jsonl')) files.push(`${bucket.name}/${file.name}`)
      }
    }
    for (let start = 0; start < files.length; start += 32) {
      const summaries = await Promise.all(files.slice(start, start + 32).map(key => readSummary(join(this.root, key), key)))
      for (const session of summaries) {
        if (!session) continue
        if (!projects.has(session.cwd)) projects.set(session.cwd, { cwd: session.cwd, name: basename(session.cwd) || session.cwd, sessions: [] })
        projects.get(session.cwd).sessions.push(session)
      }
    }
    for (const project of projects.values()) {
      project.sessions.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)) || a.key.localeCompare(b.key))
    }
    return [...projects.values()].sort((a, b) => a.name.localeCompare(b.name) || a.cwd.localeCompare(b.cwd))
  }

  async #projectNames() {
    try { return JSON.parse(await readFile(this.preferences, 'utf8')) }
    catch (error) { if (error.code !== 'ENOENT') throw error; return [] }
  }

  async saveProject(path, name, create) {
    const cwd = create ? await workspace(path) : path
    const operation = this.#updates.then(async () => {
      const projects = await this.#projectNames()
      const index = projects.findIndex(project => project.cwd === cwd)
      const discovered = (await this.catalog()).some(project => project.cwd === cwd)
      if (create && discovered) throw new HttpError(409, 'This directory is already a project')
      if (!create && !discovered) throw new HttpError(404, 'Project not found')
      const project = { cwd, name }
      if (index === -1) projects.push(project)
      else projects[index] = project
      await mkdir(dirname(this.preferences), { recursive: true, mode: 0o700 })
      const temp = `${this.preferences}.${randomUUID()}`
      await writeFile(temp, `${JSON.stringify(projects, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
      await rename(temp, this.preferences)
      return project
    })
    this.#updates = operation.catch(() => {})
    return operation
  }

  async load(key) {
    const segments = typeof key === 'string' ? key.split('/') : []
    if (segments.length !== 2 || segments.some(part => !part || part.startsWith('.') || part.includes('\\')) || !key.endsWith('.jsonl')) {
      throw new HttpError(400, 'Invalid session key')
    }
    try {
      const root = await realpath(this.root)
      const expected = join(root, ...segments)
      const file = await realpath(expected)
      if (expected !== file || !(await stat(file)).isFile()) throw new HttpError(404, 'Session not found')
      return { file, key, ...parseJournal(await readFile(file, 'utf8')) }
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes(error.code)) throw new HttpError(404, 'Session not found')
      throw error
    }
  }
}

export async function workspace(path) {
  if (!isAbsolute(path)) throw new HttpError(400, 'Use an absolute project directory')
  try {
    const cwd = await realpath(path)
    if ((await stat(cwd)).isDirectory()) return cwd
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error
  }
  throw new HttpError(400, 'Project directory does not exist or is not accessible')
}
