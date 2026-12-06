import { Effect } from "effect"

// Product commands land milestone by milestone. Keep the groups visible in help so the
// surface stays discoverable without pretending the work already exists.
export default () =>
  Effect.sync(() => {
    process.stderr.write("This Photon command is not available yet. It arrives in a later milestone.\n")
    process.exitCode = 1
  })
