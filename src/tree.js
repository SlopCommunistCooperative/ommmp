export const CARD_WIDTH = 226
export const CARD_HEIGHT = 76
const COLUMN = 274
const ROW = 126

function prose(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.flatMap(block => {
    if (typeof block?.text === 'string') return [block.text]
    if (block?.type === 'image') return [`[image${block.mimeType ? ` · ${block.mimeType}` : ''}]`]
    return []
  }).join('\n')
}

function entryText(entry) {
  const m = entry.message
  return prose(m?.content ?? entry.content) || m?.errorMessage || m?.toolName || entry.summary || entry.title ||
    entry.customType || (typeof entry.model === 'string' ? entry.model : entry.model?.id) || entry.thinkingLevel || entry.label || entry.purpose || ''
}

function blockText(block) {
  return block.text ?? block.thinking ?? (block.name ? `${block.name} ${JSON.stringify(block.arguments ?? {})}` :
    block.mimeType || '')
}

function clip(value) {
  return typeof value === 'string' && value.slice(0, 240).trim() ? value.slice(0, 240).replace(/\s+/g, ' ').trim() : '—'
}

export function treeGraph(entries, leafId) {
  const ids = new Set(entries.map(entry => entry.id))
  const children = new Map()
  const roots = []
  for (const entry of entries) {
    if (entry.parentId === entry.id || !ids.has(entry.parentId)) roots.push(entry)
    else {
      const siblings = children.get(entry.parentId) ?? []
      siblings.push(entry)
      children.set(entry.parentId, siblings)
    }
  }

  const stack = []
  const visited = new Set()
  const placed = []
  const widths = []
  let lanes = 0
  // First child continues in the parent's lane. Later children reserve new lanes.
  for (const root of [...roots, ...entries]) {
    if (visited.has(root.id)) continue
    stack.push({ entry: root, depth: 0 })
    while (stack.length) {
      const { entry, depth, lane: inherited } = stack.pop()
      if (visited.has(entry.id)) continue
      visited.add(entry.id)
      const lane = inherited ?? lanes++
      const blocks = entry.message?.role === 'assistant' && Array.isArray(entry.message.content) ? entry.message.content : []
      widths[lane] = Math.max(widths[lane] || 1, blocks.length + 1)
      placed.push({ entry, depth, lane, blocks })
      const descendants = children.get(entry.id) ?? []
      for (let i = descendants.length - 1; i >= 0; i--) {
        stack.push({ entry: descendants[i], depth: depth + 1, lane: i === 0 ? lane : undefined })
      }
    }
  }

  let x = 0
  const columns = widths.map(width => {
    const column = x
    x += width * COLUMN + 36
    return column
  })
  const nodes = []
  const edges = []
  const entryNode = id => `entry:${id}`
  const addEdge = (source, target, facet) => edges.push({
    id: target, source, target, type: 'smoothstep', sourceHandle: facet ? 'blocks' : 'next',
    targetHandle: facet ? 'block' : 'parent', className: facet ? 'facet-edge' : 'journal-edge',
  })
  for (const { entry, depth, lane, blocks } of placed) {
    const id = entryNode(entry.id)
    const kind = entry.message?.role || entry.type
    const text = entryText(entry)
    const position = { x: columns[lane], y: depth * ROW }
    nodes.push({ id, type: 'journal', position, data: {
      kind, text, entry, unit: entry.message || entry, preview: clip(text), active: entry.id === leafId,
      metadata: !entry.message && !['custom_message', 'compaction', 'branch_summary'].includes(entry.type),
    } })
    if (depth > 0) addEdge(entryNode(entry.parentId), id, false)
    blocks.forEach((block, index) => {
      const blockId = `block:${entry.id}:${index}`
      const text = blockText(block)
      nodes.push({ id: blockId, type: 'journal', position: { x: position.x + (index + 1) * COLUMN, y: position.y }, data: {
        kind: block.type, text, entry, unit: block, preview: clip(text), facet: true,
      } })
      addEdge(id, blockId, true)
    })
  }
  return { nodes, edges }
}
