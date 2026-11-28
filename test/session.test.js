import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { parseJournal, SessionStore } from '../server/store.js'
import { treeGraph } from '../src/tree.js'

const cwd = resolve('test')
const header = { type: 'session', version: 3, id: 'native-session', cwd, timestamp: '2026-11-29T00:00:00Z' }
const user = { type: 'message', id: 'u', parentId: null, message: { role: 'user', content: 'Question' } }
const assistant = { type: 'message', id: 'a', parentId: 'u', message: { role: 'assistant', content: [
  { type: 'thinking', thinking: 'Reasoning' }, { type: 'toolCall', id: 'call', name: 'read', arguments: { path: 'one.txt' } },
] } }
const result = { type: 'message', id: 'r', parentId: 'a', message: { role: 'toolResult', toolCallId: 'call', content: [{ type: 'text', text: 'Read' }] } }
const sibling = { ...user, id: 'branch', parentId: 'u' }
const late = { type: 'model_usage', id: 'usage', parentId: 'r', activeLeafId: 'branch' }
const jsonl = (...values) => values.map(value => JSON.stringify(value)).join('\n') + '\n'
const content = jsonl({ type: 'title', title: 'Native title' }, header, user, assistant, result, sibling, late)

test('v3 journal keeps sibling branches, late usage and native block ownership', () => {
  const parsed = parseJournal(content + '{"partial":')
  assert.equal(parsed.title, 'Native title')
  assert.equal(parsed.leafId, sibling.id)
  assert.equal(parsed.skipped, 1)
  const { nodes, edges } = treeGraph(parsed.entries, parsed.leafId)
  const parent = Object.fromEntries(edges.map(edge => [edge.target, edge.source]))
  assert.equal(parent['entry:branch'], 'entry:u')
  assert.equal(parent['entry:a'], 'entry:u')
  assert.equal(parent['entry:r'], 'entry:a')
  assert.equal(parent['entry:usage'], 'entry:r')
  for (const [index, kind] of ['thinking', 'toolCall'].entries()) {
    const id = `block:a:${index}`
    const node = nodes.find(node => node.id === id)
    assert.equal(parent[id], 'entry:a')
    assert.equal(node.data.kind, kind)
    assert.equal(node.data.entry.id, 'a')
    assert.deepEqual(node.data.unit, assistant.message.content[index])
  }
  assert.equal(nodes.find(node => node.data.active).id, 'entry:branch')
})

test('projects use journal cwd and renaming a project leaves journal data unchanged', async t => {
  const parent = await mkdtemp(join(process.cwd(), '.ommmp-test-'))
  t.after(() => rm(parent, { recursive: true, force: true }))
  const root = join(parent, 'sessions')
  const bucket = join(root, 'not-the-project-name')
  const key = 'not-the-project-name/test.jsonl'
  await mkdir(bucket, { recursive: true })
  await writeFile(join(root, key), content)
  await symlink(join(root, key), join(bucket, 'linked.jsonl'))
  const store = new SessionStore(root, join(parent, 'projects.json'))
  const [project] = await store.catalog()
  assert.equal(project.cwd, cwd)
  assert.deepEqual(project.sessions.map(session => session.title), ['Native title'])
  await store.saveProject(cwd, 'Renamed project', false)
  assert.equal((await store.catalog())[0].name, 'Renamed project')
  assert.equal((await store.load(key)).title, 'Native title')
  await assert.rejects(store.load('not-the-project-name/linked.jsonl'), { status: 404 })
  await assert.rejects(store.load('../test.jsonl'), { status: 400 })
})
