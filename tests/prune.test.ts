import { after, describe, it } from "node:test"
import assert from "node:assert/strict"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"

import type { WithParts } from "../lib/state/types.ts"
import {
    fakeSession,
    hostContext,
    isolateHostDirs,
    type ModelHookInput,
    type ModelRequestHookInput,
    modelRequest,
    sessionInfo,
    startContextHook,
} from "./helpers.ts"

const root = await isolateHostDirs()
const { pruneStaleToolOutputs } = await import("../lib/messages/prune.ts")
const { setup } = await import("../lib/plugin.ts")
const { Logger } = await import("../lib/logger.ts")
const { SessionStateManager } = await import("../lib/state/state.ts")
const { loadSessionState } = await import("../lib/state/persistence.ts")
after(() => rm(root, { recursive: true, force: true }))

const logger = new Logger({ daily: false, context: false })
const NOW = Date.now()
const MINUTE = 60_000
const protectedTools = [
    "patch",
    "edit",
    "write",
    "subagent",
    "task",
    "skill",
    "todowrite",
    "todoread",
    "question",
    "compress",
    "squash",
    "get_goal",
    "create_goal",
    "update_goal",
]

const step = (
    id: string,
    tool: string,
    output: string,
    completed: number,
    status: "completed" | "error" = "completed",
): WithParts => ({
    info: {
        id,
        sessionID: "s",
        role: "assistant",
        agent: "build",
        providerID: "openai",
        modelID: "gpt-test",
        time: { created: completed - 1_000, completed },
    },
    parts: [
        { type: "step-start" },
        {
            type: "tool",
            callID: `call-${id}`,
            tool,
            state:
                status === "completed"
                    ? { status, input: { command: `run ${id}` }, output }
                    : { status, input: { command: "x".repeat(500) }, error: "failed" },
        },
    ],
})

/** One user message, then one tool step per output; the last step ends `idleMinutes` before NOW. */
const transcript = (outputs: Array<[tool: string, output: string]>, idleMinutes: number) => [
    {
        info: {
            id: "user",
            sessionID: "s",
            role: "user" as const,
            agent: "build",
            model: { providerID: "openai", modelID: "gpt-test" },
            time: { created: NOW - 10 * 60 * MINUTE },
        },
        parts: [{ type: "text" as const, text: "Do the work" }],
    },
    ...outputs.map(([tool, output], index) =>
        step(`a${index}`, tool, output, NOW - (idleMinutes + outputs.length - 1 - index) * MINUTE),
    ),
]

const freshState = () => {
    const state = new SessionStateManager().get(`prune-${Date.now()}-${Math.random()}`)
    state.initialized = true
    state.persistenceSynchronized = true
    return state
}

const requestWithResults = (messages: WithParts[]) =>
    modelRequest(messages).flatMap((message) => [
        message,
        ...message.content.flatMap((part) =>
            part.type === "tool-call"
                ? [
                      {
                          role: "tool",
                          content: [
                              {
                                  type: "tool-result",
                                  id: part.id,
                                  result: { type: "text", value: "raw evidence" },
                              },
                          ],
                      },
                  ]
                : [],
        ),
    ])

describe("background pruning", () => {
    it("never prunes on a provider that binds reasoning to unchanged tool results", async () => {
        const messages = transcript(
            Array.from({ length: 14 }, () => ["shell", "x".repeat(20_000)]),
            61,
        )
        const context = await startContextHook(setup, root, { context: async () => messages })
        for (const providerID of ["openai", "openai-ultra", "google-ai-plan"]) {
            const request = requestWithResults(messages)
            await context(`unpruned-${providerID}`, request, providerID)
            assert.deepEqual(request, requestWithResults(messages), providerID)
        }
    })

    it("prunes every aged output in one batch and keeps recent and protected calls", async () => {
        const outputs: Array<[string, string]> = [
            ["read", "r".repeat(20_000)],
            ["shell", "s".repeat(20_000)],
            ...protectedTools.map((tool): [string, string] => [tool, "protected output"]),
            ...Array.from({ length: 10 }, (): [string, string] => ["shell", "recent"]),
        ]
        const messages = transcript(outputs, 61)
        messages.splice(2, 0, step("failed", "shell", "", NOW - 30 * MINUTE, "error"))
        const state = freshState()

        await pruneStaleToolOutputs(messages, state, logger)

        assert.deepEqual(
            new Set(state.compressed.toolIds),
            new Set(["call-a0", "call-a1", "call-failed"]),
        )
    })

    it("waits while the reads paid so far are small next to the cache rewrite", async () => {
        const outputs: Array<[string, string]> = [
            ["read", "r".repeat(1_000)],
            ...Array.from({ length: 12 }, (): [string, string] => ["shell", "s".repeat(10_000)]),
        ]
        const state = freshState()

        await pruneStaleToolOutputs(transcript(outputs, 0), state, logger)

        assert.equal(state.compressed.toolIds.size, 0)
    })

    it("prunes regardless of rent once the cache has expired", async () => {
        const outputs: Array<[string, string]> = [
            ["read", "r".repeat(1_000)],
            ...Array.from({ length: 12 }, (): [string, string] => ["shell", "s".repeat(10_000)]),
        ]
        const prune = async (idleMinutes: number) => {
            const state = freshState()
            await pruneStaleToolOutputs(transcript(outputs, idleMinutes), state, logger)
            return state.compressed.toolIds.size
        }

        assert.equal(await prune(59), 0)
        assert.equal(await prune(61), 3)
    })

    it("prices stale reads at the model's listed cache read ratio", async () => {
        const outputs: Array<[string, string]> = [
            ["read", "r".repeat(20_000)],
            ...Array.from({ length: 20 }, (): [string, string] => ["shell", "s".repeat(3_000)]),
        ]
        const prune = async (cacheReadRatio?: number) => {
            const state = freshState()
            state.modelContext = {
                providerId: "anthropic",
                modelId: "m",
                contextLimit: 1_000_000,
                cacheReadRatio,
            }
            await pruneStaleToolOutputs(transcript(outputs, 0), state, logger)
            return state.compressed.toolIds.size
        }

        assert.ok((await prune()) > 0)
        assert.equal(await prune(0.05), 0)
    })

    it("only grows pruning marks across two pruning events and a reload", async () => {
        const outputs: Array<[string, string]> = [
            ...Array.from({ length: 40 }, (): [string, string] => ["read", "r".repeat(20_000)]),
            ...Array.from({ length: 10 }, (): [string, string] => ["shell", "s".repeat(3_000)]),
        ]
        const messages = transcript(outputs, 0)
        const state = freshState()
        await pruneStaleToolOutputs(messages, state, logger)
        const firstMarks = Array.from({ length: 40 }, (_, index) => `call-a${index}`)
        assert.deepEqual(state.compressed.toolIds, new Set(firstMarks))

        messages.push(step("next", "shell", "s".repeat(3_000), NOW + MINUTE))
        await pruneStaleToolOutputs(messages, state, logger)
        assert.deepEqual(state.compressed.toolIds, new Set(firstMarks))

        messages.push(
            ...Array.from({ length: 30 }, (_, index) =>
                step(`later-${index}`, "read", "r".repeat(20_000), NOW + (index + 2) * MINUTE),
            ),
        )
        await pruneStaleToolOutputs(messages, state, logger)
        const allMarks = [
            ...Array.from({ length: 50 }, (_, index) => `call-a${index}`),
            "call-next",
            ...Array.from({ length: 20 }, (_, index) => `call-later-${index}`),
        ]
        assert.deepEqual(state.compressed.toolIds, new Set(allMarks))
        assert.ok(state.sessionId)
        const reloaded = await loadSessionState(state.sessionId, logger)
        assert.equal(reloaded.status, "loaded")
        assert.deepEqual(new Set(reloaded.state.compressed.toolIds), new Set(allMarks))
    })

    it("keeps earlier prunes as fixed stubs after a switch from Anthropic to another provider", async () => {
        const messages = transcript(
            Array.from({ length: 14 }, (_, index): [string, string] => [
                "shell",
                index < 2 ? "x".repeat(20_000) : "ok",
            ]),
            10,
        )
        const context = await startContextHook(setup, root, { context: async () => messages })
        const request = () => requestWithResults(messages)
        await context("prune-prefix", request(), "anthropic")
        const first = request()
        await context("prune-prefix", first)
        assert.deepEqual(first[2], {
            role: "tool",
            content: [
                {
                    type: "tool-result",
                    id: "call-a0",
                    result: { type: "text", value: "[Output pruned to save context.]" },
                },
            ],
        })
        messages.push(step("appended", "shell", "new output", NOW + MINUTE))
        const second = request()
        await context("prune-prefix", second)
        assert.deepEqual(second.slice(0, first.length), first)
        assert.deepEqual(second.at(-1), {
            role: "tool",
            content: [
                {
                    type: "tool-result",
                    id: "call-appended",
                    result: { type: "text", value: "raw evidence" },
                },
            ],
        })
    })

    it("leaves the cached part before the first stale output out of the rewrite price", async () => {
        // Rewriting the large protected output would cost far more than the stale reads so far.
        const outputs: Array<[string, string]> = [
            ["subagent", "s".repeat(300_000)],
            ...Array.from({ length: 3 }, (): [string, string] => ["shell", "x".repeat(3_000)]),
            ...Array.from({ length: 10 }, (): [string, string] => ["shell", "ok"]),
        ]
        const state = freshState()
        await pruneStaleToolOutputs(transcript(outputs, 0), state, logger)
        assert.deepEqual([...state.compressed.toolIds], ["call-a1", "call-a2", "call-a3"])
    })

    it("prunes Anthropic requests server-side, with both frontiers anchored for the next primary request", async () => {
        const messages = transcript(
            [
                ["subagent", "s".repeat(300_000)],
                ...Array.from({ length: 3 }, (): [string, string] => ["shell", "x".repeat(3_000)]),
                ...Array.from({ length: 10 }, (): [string, string] => ["shell", "ok"]),
            ],
            0,
        )
        const directory = join(root, "server-side")
        const hooks = new Map<
            string,
            (input: ModelHookInput | ModelRequestHookInput) => Promise<void> | void
        >()
        const registration = { dispose: async () => undefined }
        await setup(
            hostContext({
                location: { directory },
                command: { transform: async () => registration },
                tool: { transform: async () => registration },
                session: {
                    ...fakeSession({ context: async () => messages }),
                    get: async () => sessionInfo({ location: { directory } }),
                    hook: async (name, callback) => {
                        hooks.set(name, callback)
                        return registration
                    },
                },
                model: { list: async () => ({ data: [] }) },
                event: { subscribe: () => ({ async *[Symbol.asyncIterator]() {} }) },
            }),
        )
        const context = async (providerID: string, hook = "context") => {
            const event = {
                sessionID: "s",
                agent: "build",
                model: { providerID, id: "model" },
                system: [],
                messages: requestWithResults(messages),
                tools: {},
                options: {},
            }
            await hooks.get(hook)?.(event)
            return event.messages
        }
        const request = async (kind: ModelRequestHookInput["kind"]) => {
            const headers: Record<string, string> = {}
            await hooks.get("model.request")?.({
                sessionID: "s",
                agent: "build",
                model: { providerID: "anthropic", id: "model" },
                kind,
                headers,
            })
            const raw = headers["x-opencode-tool-clearing"]
            const clearing = raw ? JSON.parse(raw) : undefined
            return [
                headers["x-opencode-cache-anchors"],
                clearing ? { from: clearing.from, exclude: new Set(clearing.exclude) } : undefined,
            ]
        }
        const clearing = { from: "call-a4", exclude: new Set(protectedTools) }

        // The prune reaches Anthropic only as server-side clearing of the calls before call-a4.
        await context("anthropic", "compaction")
        const first = await context("anthropic")
        assert.doesNotMatch(JSON.stringify(first), /Output pruned to save context/)
        assert.deepEqual(await request("title"), [undefined, undefined])
        assert.deepEqual(await request("compaction"), [
            "call-a1",
            { from: "call-a1", exclude: new Set(protectedTools) },
        ])
        assert.deepEqual(await request("primary"), ["call-a1,call-a4", clearing])
        assert.deepEqual(await request("primary"), [undefined, clearing])

        // A retry finds the prune already saved; the old frontier stays anchored until the next prune.
        assert.deepEqual(await context("anthropic"), first)
        assert.deepEqual(await request("primary"), ["call-a1,call-a4", clearing])

        messages.push(step("anthropic-next", "shell", "next", NOW + MINUTE))
        const appended = await context("anthropic")
        assert.deepEqual(appended.slice(0, first.length), first)
        assert.doesNotMatch(JSON.stringify(appended), /Output pruned to save context/)

        // Turning pruning off keeps what was cleared and clears nothing more.
        await mkdir(join(directory, ".opencode"), { recursive: true })
        await writeFile(join(directory, ".opencode", "compress.jsonc"), '{"pruning":false}')
        messages.push(
            ...Array.from({ length: 12 }, (_, index) =>
                step(`off-${index}`, "shell", "x".repeat(20_000), NOW + (index + 2) * MINUTE),
            ),
        )
        assert.deepEqual((await context("anthropic")).slice(0, first.length), first)
        assert.deepEqual((await request("primary"))[1], clearing)

        // Other providers see the stubs and send neither header.
        assert.match(JSON.stringify(await context("openai")), /Output pruned to save context/)
    })

    it("does not prune while a management turn is open", async () => {
        const outputs: Array<[string, string]> = Array.from(
            { length: 12 },
            (): [string, string] => ["shell", "s".repeat(1_000)],
        )
        const messages = transcript(outputs, 61)
        const control = freshState()
        await pruneStaleToolOutputs(messages, control, logger)
        assert.deepEqual([...control.compressed.toolIds], ["call-a0", "call-a1"])
        const state = freshState()
        state.managementTurns = [{ triggerMessageId: "user", cleanupVersion: 2 }]

        await pruneStaleToolOutputs(messages, state, logger)

        assert.equal(state.compressed.toolIds.size, 0)
    })
})
