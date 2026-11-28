// Loaded explicitly by the short-lived omp RPC process, not installed into omp.
export default function ommmp(pi) {
  pi.on('session_start', async (_event, ctx) => {
    if (process.env.OMMMP_MATERIALIZE === '1') await ctx.sessionManager.ensureOnDisk()
  })

  pi.registerCommand('ommmp-select-leaf', {
    description: 'Select the exact native journal entry for an ommmp prompt',
    async handler(args, ctx) {
      const [token, encoded] = args.split(' ')
      const targetId = Buffer.from(encoded, 'base64url').toString()
      const manager = ctx.sessionManager
      const target = manager.getEntry(targetId)
      if (!ctx.isIdle()) throw new Error('The omp session is busy')
      if (!target) throw new Error('Selected entry is no longer in the omp session')

      // omp's normal tree navigation edits user/custom requests by rewinding
      // before them. A context-neutral custom entry lets us continue after them.
      let anchorId = targetId
      if (target.message?.role === 'user' || target.message?.role === 'custom' || target.type === 'custom_message') {
        const previousLeaf = manager.getLeafId()
        manager.branch(targetId)
        try {
          anchorId = manager.appendCustomEntry('ommmp:branch')
        } finally {
          if (previousLeaf === null) manager.resetLeaf()
          else manager.branch(previousLeaf)
        }
      }
      const result = await ctx.navigateTree(anchorId, { summarize: false })
      if (result.cancelled || manager.getLeafId() !== anchorId) throw new Error('omp did not select the requested branch')
      ctx.ui.notify(`ommmp:leaf:${token}`)
    },
  })
}
