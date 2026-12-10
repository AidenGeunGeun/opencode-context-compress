import type { PluginConfig } from "../config.js"
import { AGY_PROVIDER_ID } from "../fold-request.js"
import type { Logger } from "../logger.js"
import { AGY_COMPACT, renderFoldRequest } from "../prompts/index.js"
import { type PluginClient, promptSession } from "../sdk/client.js"
import { sendIgnoredMessage } from "../ui/notification.js"

/**
 * Sends the fold request now, with any text the user typed after `manage` as their guidance. A Gemini session over
 * `agy acp` gets agy's own `/compact` instead, which takes the guidance as summary instructions.
 */
export async function handleManageCommand(ctx: {
    client: PluginClient
    config: PluginConfig
    logger: Logger
    sessionId: string
    arguments: string
}): Promise<void> {
    const instruction = ctx.arguments
        .trim()
        .replace(/^manage\b/i, "")
        .trim()
    const session = await ctx.client.session.get({ sessionID: ctx.sessionId })
    const agy = session.model?.providerID === AGY_PROVIDER_ID
    if (!agy && ctx.config.tools.compress.permission === "deny") {
        await sendIgnoredMessage(
            ctx.client,
            ctx.sessionId,
            "The fold request was not sent because compress is denied. Enable the compress tool, then run `/compress manage` again.",
            ctx.logger,
        )
        return
    }
    const parts = agy
        ? [{ type: "text", text: [AGY_COMPACT.trim(), instruction].filter(Boolean).join(" ") }]
        : [
              {
                  type: "text",
                  text: renderFoldRequest(
                      "The user ran `/compress manage`.",
                      session.parentID !== undefined,
                  ),
              },
              ...(instruction
                  ? [{ type: "text", text: `<user-message>\n${instruction}\n</user-message>` }]
                  : []),
          ]
    await promptSession(ctx.client, { sessionId: ctx.sessionId, parts }).then(
        () =>
            ctx.logger.info("Fold request sent", {
                sessionId: ctx.sessionId,
                source: agy ? "agy-compact" : "manual",
            }),
        async (error: unknown) => {
            const message = error instanceof Error ? error.message : String(error)
            ctx.logger.error("Fold request failed", { sessionId: ctx.sessionId, error: message })
            await sendIgnoredMessage(
                ctx.client,
                ctx.sessionId,
                `Could not send the fold request: ${message}`,
                ctx.logger,
            )
        },
    )
}
