# OpenCode Context Compress

Context management for OpenCode 2. It keeps a long session small in two layers, so the agent rarely
has to stop and summarize, and what it keeps stays exact:

1. **Background pruning.** Before each request, outputs of tool calls older than the newest 10 steps
   become the stub `[Output pruned to save context.]`. No model call is involved. Edits, patches,
   writes, and subagent, skill, todo, and question results always stay intact. On Anthropic models
   the same outputs are cleared server-side instead, through the `anthropic-auth` plugin, because
   Anthropic drops every thinking block that follows a message changed in the request.
2. **Folds.** At a token threshold the plugin asks the working agent to finish its step, bring the
   project's documentation up to date, and call `compress` with a summary it writes itself, with no
   hidden summarizer. The plugin hands that summary to OpenCode's compaction, which replaces the
   whole conversation with it right after the step, without a model request, and loads the
   project's instructions fresh. An ignored request repeats every further 100,000 tokens.

Pruning trades prompt cache reuse for a smaller context. Request bytes change only when a prune fires, and
prunes are batched: one fires once re-reading the stale outputs from the cache, at the model's listed
cache read price, has cost two thirds of the cache rewrite the prune causes. That rewrite covers the
whole conversation after the system prompt, except on Anthropic models, where `anthropic-auth` places a cache marker before the oldest
prunable output so the rewrite starts there. Install `anthropic-auth` alongside this plugin for
Anthropic models; without it, their prunes have no effect. When a session's next request comes more
than an hour after its last one, the cache has expired and the rewrite is paid anyway, so that request
prunes every output older than the newest ten steps. Idle sessions are never woken to do this.

The fold request asks for a detailed handoff rather than a short recap. It gives special weight
to the user's intent, how their corrections shaped the work and why the team chose or rejected
alternatives. It asks the agent to carry forward evidence, unresolved questions and paused work,
including relevant details from earlier folds and project documents. After a fold, active work
continues; finished work or work waiting on the user stays that way. A subagent normally hands
its findings to its parent in the summary instead of updating documentation.

**Keep native auto-compaction off.** Set `compaction.auto` to `false`: it would replace the
conversation with OpenCode's own summary at a token count, without the documentation pass. A fold
runs as a manual compaction, so it works with that setting. Manual `/compact` still gives OpenCode's
own summary.

## Install

Requires OpenCode 2.4; the plugin is built against the `2.5.1` plugin API, and its fold request uses
the `<system-update>` tag that the 2.4 system prompt names as harness instructions. OpenCode 1.x needs the
0.5 line, pinned so it does not resolve to this release:
`"plugin": ["@skybluejacket/opencode-context-compress@0.5.0"]`.

Add the plugin and disable native compaction in `opencode.jsonc`:

```jsonc
{
  "compaction": { "auto": false },
  "plugins": [{ "package": "@skybluejacket/opencode-context-compress" }]
}
```

To run a local checkout, build it with `npm install && npm run build` and set `package` to the
checkout's absolute `dist` path.

## Configure

Set `pruning` to `false` to stop new background pruning on all models without restoring earlier
results or changing automatic and manual folds. Pruning defaults to `true`. For GPT-6.2 and later,
turn it off: [editing an earlier tool result invalidates later reasoning](https://developers.openai.com/api/docs/guides/keep-prefix-unchanged).
Configure `compress.jsonc` in the OpenCode config directory or a project's `.opencode` directory:

```jsonc
{
  "$schema": "https://unpkg.com/@skybluejacket/opencode-context-compress@1/compress.schema.json",
  "pruning": false,
  "autoCompression": {
    "enabled": true,
    "contextWindowRatio": 0.9,
    "tokenThreshold": 432000,
    "providerTokenThresholds": { "openai": 320000 }
  }
}
```

The first fold request goes out at the earlier of `contextWindowRatio` of the model's context window
and `tokenThreshold`. `providerTokenThresholds` replaces `tokenThreshold` while the session's model comes from that
provider, so it follows a model switch. Every setting is described in [compress.schema.json](compress.schema.json).

Edits to `compress.jsonc` apply from the next request or `/compress` command, without a server restart.
`enabled`, `commands.enabled`, a `deny` tool permission and the logging switches still need a restart.

## Use

- `/compress manage [instruction]` asks the agent for a fold now; the instruction guides its summary. In a Gemini
  session over `antigravity-acp` it sends agy's own `/compact` with detailed summary guidance instead, and no
  automatic fold request is sent: agy keeps that conversation and compacts it itself. There, `on`, `off`, `status`
  and `threshold` only say so.
- `/compress off` stops automatic fold requests for this session, and `/compress on` resumes them; `/compress status`
  shows which applies. This leaves `pruning` and `/compress manage` unchanged. Without folds the session grows until it reaches
  the model's context limit, since native auto-compaction is off.
- `/compress threshold [N|reset]` shows or sets this session's `tokenThreshold` for every provider, a whole token
  count; `reset` returns to the configured one. The context window share still applies.
- `/compress context` and `/compress help` post feedback without a model call.
  OpenCode may hold that feedback in the session queue until the next delivery.
- `compress({ summary })` replaces the whole conversation with the summary after the current step.

State is stored under `$XDG_DATA_HOME/opencode/storage/plugin/compress`, with migration from the
legacy `dcp` directory. A session folded by an earlier release keeps showing its compressed blocks
`[bN]` until its next fold replaces them. Retired fields are ignored.

## Validate

```bash
npm run check
npm test
```

When this checkout's `dist` is loaded by a running server, use the isolated build procedure in
[AGENTS.md](AGENTS.md) instead; the normal build and test scripts replace `dist`.
