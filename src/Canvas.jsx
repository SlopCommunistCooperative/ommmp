import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Background, BackgroundVariant, Controls, Handle, MiniMap, Position, ReactFlow } from '@xyflow/react'
import { Binary, Brain, Braces, MessageSquare, Terminal, Wrench } from 'lucide-react'
import { CARD_HEIGHT, CARD_WIDTH } from './tree.js'
import '@xyflow/react/dist/style.css'

const glyphs = { user: MessageSquare, assistant: MessageSquare, text: MessageSquare, thinking: Brain, toolCall: Wrench, toolResult: Terminal, image: Binary }

function JournalNode({ data, selected }) {
  const Icon = glyphs[data.kind] || Braces
  return (
    <div className={`journal-node${selected ? ' journal-selected' : ''}`} data-kind={data.kind} data-metadata={data.metadata || undefined}>
      {data.facet ? <Handle type="target" position={Position.Left} id="block" /> : <>
        <Handle type="target" position={Position.Top} id="parent" />
        <Handle type="source" position={Position.Bottom} id="next" />
        <Handle type="source" position={Position.Right} id="blocks" />
      </>}
      <div className="node-top"><Icon size={14} /><span>{data.kind}</span>{data.active && <i title="Active leaf" />}</div>
      <p>{data.preview}</p>
    </div>
  )
}

const nodeTypes = { journal: JournalNode }
const fit = { padding: 0.18, minZoom: 0.001, maxZoom: 1 }

export function Canvas({ graph, selection, onSelect }) {
  const [positions, setPositions] = useState(() => new Map())
  const [flow, setFlow] = useState(null)
  const previousSize = useRef(graph.nodes.length)
  useEffect(() => {
    const added = graph.nodes.length > previousSize.current
    previousSize.current = graph.nodes.length
    if (added) void flow?.fitView(fit)
  }, [flow, graph.nodes.length])
  const nodes = useMemo(() => graph.nodes.map(node => ({
    ...node, width: CARD_WIDTH, height: CARD_HEIGHT, selected: node.id === selection,
    position: positions.get(node.id) ?? node.position,
    ariaLabel: `${node.data.kind}: ${node.data.preview}`,
  })), [graph, positions, selection])
  const changeNodes = useCallback(changes => {
    const selected = changes.find(change => change.type === 'select' && change.selected)
    if (selected) onSelect(selected.id)
    else if (changes.some(change => change.type === 'select')) onSelect(null)
    const moved = changes.filter(change => change.type === 'position' && change.position)
    if (!moved.length) return
    setPositions(previous => {
      const next = new Map(previous)
      for (const change of moved) next.set(change.id, change.position)
      return next
    })
  }, [onSelect])

  return (
    <ReactFlow nodes={nodes} edges={graph.edges} nodeTypes={nodeTypes} onNodesChange={changeNodes} onInit={setFlow}
      onPaneClick={() => onSelect(null)}
      fitView fitViewOptions={fit} colorMode="dark" minZoom={0.001} maxZoom={2}
      nodesConnectable={false} edgesFocusable={false} edgesReconnectable={false} deleteKeyCode={null}
      panOnDrag zoomOnScroll selectionKeyCode={null} multiSelectionKeyCode={null}>
      <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="#353b4b" />
      <Controls showInteractive={false} fitViewOptions={fit} />
      <MiniMap pannable zoomable position="bottom-right" nodeColor={node => node.selected ? '#8aa9ff' : '#515a73'} ariaLabel="Tree minimap" />
    </ReactFlow>
  )
}
