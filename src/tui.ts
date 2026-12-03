import { Plugin } from "@opencode/plugin/tui"
import { parseOptions } from "./config.ts"

export default Plugin.define({
  id: "session-monitor.tui",
  setup(context) {
    parseOptions(context.options)
    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [],
      bindings: [],
    }))
    return () => {}
  },
})
