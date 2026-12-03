import { Plugin } from "@opencode/plugin"
import { parseOptions } from "./config.ts"

export default Plugin.define({
  id: "session-monitor",
  setup(ctx) {
    parseOptions(ctx.options)
    return () => {}
  },
})
