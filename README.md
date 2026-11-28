# ommmp

Open your local [oh-my-pi][omp] sessions as trees. Select any node to inspect its native payload and continue the conversation from its journal entry.

## Run

Requires Node.js 22.12+ (or 24 LTS), npm, and an installed, configured `omp` v19.2.1. From this repository:

```sh
npm ci
npm run dev
```

Vite serves the UI and API at <http://127.0.0.1:4317>, prints the URL, and attempts to open it in your browser, following [ompweb's terminal-to-browser launch][ompweb]. Set `OMMMP_NO_OPEN=1` to skip auto-open. Use `npm run dev -- --port 4320` if the port is occupied. The launcher prefers `~/.local/bin/omp` and falls back to `omp` on `PATH`; `OMP_BIN` can point to another installed binary. Keep the service on loopback; it has no remote authentication and runs omp with your local permissions.

- Expand a project to select a session or use **+** to create one. New projects register an existing working directory, not a new filesystem directory. Pencil buttons rename projects and sessions.
- Drag the canvas to pan, scroll to zoom, and drag cards to rearrange them. The fit control frames the entire tree; the minimap helps navigate long journals. Click a card to inspect its content and send a prompt.
- The sidebar refresh button rereads journals written by other processes. Stop the server with `Ctrl+C`.

## Storage and continuation

The frontend uses React, shadcn/ui primitives, Tailwind, and React Flow. A Node API runs in Vite's local HTTP server. It scans the active omp profile's `sessions/<bucket>/*.jsonl` under `~/.omp/agent` by default (also honors omp's agent-dir and migrated XDG paths). Projects are grouped by the native `session.cwd` header, not inferred from the bucket name. Project aliases and empty project registrations live in the repo-local `.ommmp/projects.json`; session titles and conversations live in omp's native journals. Reading does not migrate or rewrite a journal.

Each journal entry is a card: `message` cards use their omp role (e.g. `user`, `assistant`, `toolResult`); other cards use their native type (e.g. `model_change`, `compaction`, `custom_message`). Solid edges use native `parentId`, regardless of active branch. Assistant blocks get their own cards with their original types (`text`, `thinking`, `toolCall`, etc.) and dashed links to the owning assistant entry. The title slot and session header are file metadata, not tree entries. The inspector exposes native JSON without executing it.

For writes the API starts the installed `omp --mode=rpc` in the project's working directory and resumes the exact journal, so omp resolves the saved provider/model, credentials and configuration. A small explicitly loaded omp extension selects the native leaf. For user/custom requests, which omp's normal tree navigation rewinds past, it adds a context-neutral native `custom` marker (`ommmp:branch`) underneath the selected entry to continue **after** it. omp writes the actual prompt and reply. It may apply its normal replay rules (for example, dropping unmatched tool calls when branching before tool results). The API reads the updated journal after omp reports completion. Existing branches are not removed.

## Limits

- An individual assistant block is not a native journal boundary. Branching from a block reuses its owning assistant entry; it cannot retain just part of that entry.
- The workbench reads the active profile's standard storage buckets. It doesn't discover arbitrary external `--session-dir` locations or separately render subagent artifacts and blob contents. Node positions are not persisted. The tree refreshes after a completed turn or manual reload, not token by token.
- Close any other omp writer before continuing or renaming the same session. Interactive tool or extension dialogs are cancelled rather than approved from the browser. A cancelled or failed turn can still leave native journal entries.

Run `npm test` for journal/tree regressions and `npm run build` for the frontend bundle.

Local verification used headless WebKit, read existing omp journals, and exercised project/session creation and rename, the canvas, and two branch points with the installed omp and an isolated loopback model endpoint. It checked both persisted ancestry and the conversation history sent to the endpoint. No production provider credentials were used; automatic desktop browser opening was not tested.

[omp]: https://github.com/can1357/oh-my-pi/tree/v19.2.1
[ompweb]: https://github.com/kahme247/ompweb
