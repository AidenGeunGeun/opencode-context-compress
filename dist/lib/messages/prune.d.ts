import type { Logger } from "../logger.js";
import type { SessionState, WithParts } from "../state/index.js";
export declare const PROTECTED_TOOLS: Set<string>;
/**
 * Background pruning for Anthropic sessions, invisible to the agent: marks the outputs of tool calls older
 * than the newest PROTECTED_STEPS steps since the last fold, which Anthropic then clears on its side. Marks are
 * durable and only grow, so requests stay identical between events and the prompt cache holds.
 *
 * An event prunes every candidate at once, by rent or buy: stale outputs keep being re-read from the
 * cache until those reads reach 1 / REWRITE_TOLERANCE of the cost of the cache rewrite the prune
 * causes. This needs no guess of how long the session will run, and it never prunes on every step.
 * Costs count characters, since the tokenizer ratio cancels out. A cached read costs the model's listed
 * cache read price as a fraction of its input price (0.05 on Opus 5.5 and GPT-6.1), or 0.1 when the host lists
 * none; a cache write costs the input price.
 *
 * The cache resumes only at a marker an earlier request placed. Requests carry one just before the prune
 * frontier (see `pruneFrontier`), so the rewrite starts there.
 *
 * When the session's last model request started over CACHE_TTL_MS ago, the cache has expired and the
 * prune is free, so every candidate goes regardless of rent. Nothing wakes an idle session; this
 * happens on its next request.
 */
export declare function pruneStaleToolOutputs(messages: WithParts[], state: SessionState, logger: Logger): Promise<void>;
/**
 * The oldest tool call a later prune may still change. Everything before it stays byte-identical
 * until the next fold, so a cache marker placed just before its message lets a prune rewrite only
 * what follows.
 */
export declare function pruneFrontier(messages: WithParts[], state: SessionState): string | undefined;
//# sourceMappingURL=prune.d.ts.map