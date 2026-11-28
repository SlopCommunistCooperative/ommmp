import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

const bridge = fileURLToPath(new URL('./omp-extension.js', import.meta.url))
const locallyInstalled = join(homedir(), '.local', 'bin', 'omp')
const binary = process.env.OMP_BIN || (existsSync(locallyInstalled) ? locallyInstalled : 'omp')
const timeoutMs = 10 * 60_000

export async function withOmp({ cwd, directory, session, create }, run) {
  const args = ['--mode=rpc', '--allow-home', `--session-dir=${directory}`, `--extension=${bridge}`]
  if (session) args.push(`--resume=${session.file}`)
  const child = spawn(binary, args, {
    cwd,
    env: { ...process.env, OMMMP_MATERIALIZE: create ? '1' : '0' },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let stderr = ''
  let failure
  let current
  const cancel = error => {
    failure ??= error
    current?.reject(failure)
  }
  const send = frame => child.stdin.write(`${JSON.stringify(frame)}\n`)
  const closed = new Promise(resolve => {
    child.once('close', (code, signal) => {
      cancel(new Error(`omp exited (${signal ?? code})${stderr.trim() ? `: ${stderr.trim()}` : ''}`))
      resolve(code)
    })
  })
  child.on('error', cancel)
  child.stdin.on('error', cancel)
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-4000) })
  const lines = createInterface({ input: child.stdout })
  lines.on('line', line => {
    let frame
    try { frame = JSON.parse(line) } catch { return }
    if (frame.type === 'extension_ui_request' && ['select', 'confirm', 'input', 'editor', 'form'].includes(frame.method)) {
      send({ type: 'extension_ui_response', id: frame.id, cancelled: true })
    }
    current?.receive(frame)
  })

  function exchange(command, receive, ms = 30_000) {
    if (failure) return Promise.reject(failure)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error(`omp timed out: ${command?.type ?? 'startup'}`)), ms)
      function finish(error, data) {
        clearTimeout(timer)
        current = undefined
        if (error) reject(error)
        else resolve(data)
      }
      current = {
        reject: finish,
        receive(frame) {
          if (command && frame.type === 'response' && frame.id === command.id && !frame.success) {
            finish(new Error(frame.error || `omp rejected ${command.type}`))
            return
          }
          receive(frame, finish)
        },
      }
      if (command) send(command)
    })
  }

  function request(type, fields = {}) {
    const id = randomUUID()
    return exchange({ type, id, ...fields }, (frame, finish) => {
      if (frame.type === 'response' && frame.id === id) finish(null, frame.data)
    })
  }

  try {
    await exchange(null, (frame, finish) => { if (frame.type === 'ready') finish() })
    const state = await request('get_state')
    if (!state?.sessionFile) throw new Error('omp did not open a persistent session')
    if (session && (state.sessionId !== session.header.id || state.sessionFile !== session.file)) {
      throw new Error('omp opened a different session or a continuation; reload the project before writing')
    }
    if (state.isStreaming || state.isCompacting || state.queuedMessageCount || state.hasPendingAsyncWork) {
      throw new Error('The omp session is busy')
    }
    const result = await run({ state, request, selectLeaf, prompt })
    if (session) {
      const after = await request('get_state')
      if (after?.sessionId !== session.header.id || after.sessionFile !== session.file) {
        throw new Error('omp continued in a different journal; refresh projects to find the result')
      }
    }
    return result
  } finally {
    child.stdin.end()
    const stop = setTimeout(() => child.kill('SIGKILL'), 2_000)
    await closed
    clearTimeout(stop)
    lines.close()
  }

  function selectLeaf(entryId) {
    const id = randomUUID()
    const message = `/ommmp-select-leaf ${id} ${Buffer.from(entryId).toString('base64url')}`
    return exchange({ type: 'prompt', id, message }, (frame, finish) => {
      if (frame.type === 'extension_error' && frame.extensionPath === 'command:ommmp-select-leaf') {
        finish(new Error(frame.error))
      } else if (frame.type === 'extension_ui_request' && frame.method === 'notify' && frame.message === `ommmp:leaf:${id}`) {
        finish()
      } else if (frame.type === 'response' && frame.id === id && frame.data?.agentInvoked === false) {
        finish(new Error('An omp hook intercepted the branch selection'))
      } else if (frame.type === 'prompt_result' && frame.id === id) {
        finish(new Error(frame.error?.message || 'The omp branch extension did not select a leaf'))
      }
    })
  }

  function prompt(message) {
    const id = randomUUID()
    let waitingForSettlement = false
    return exchange({ type: 'prompt', id, message }, (frame, finish) => {
      if (frame.type === 'response' && frame.id === id && frame.data?.agentInvoked === false) {
        finish(new Error('omp handled the input without starting a model turn'))
      } else if (frame.type === 'prompt_result' && frame.id === id) {
        if (frame.status !== 'completed' || !frame.agentInvoked) {
          finish(new Error(frame.error?.message || `omp prompt ${frame.status} without a completed model turn`))
          return
        }
        if (frame.sessionSettled) finish()
        else waitingForSettlement = true
      } else if (frame.type === 'session_settled' && waitingForSettlement) {
        finish()
      }
    }, timeoutMs)
  }
}

export function resumeOptions(session, cwd) {
  return { session, cwd, directory: dirname(session.file) }
}
