// AUTO-GENERATED FILE - DO NOT EDIT
// Generated from compress.md by scripts/generate-prompts.ts
// To modify, edit compress.md and run `npm run generate:prompts`
export const COMPRESS = `Replaces the whole conversation with your summary right after this step. Call only when the user
asked for compression in this turn or the plugin sent a fold request in this turn. High context
usage, tool availability and your own judgment are not reasons to call.

Reach a clean stopping point and follow the fold request's documentation instructions first.

\`summary\`: a detailed English handoff, not a short chat reply. Spend the tokens needed for a
colleague without the conversation to make the same informed decisions. Use sections as useful:
intent and direction (goal, latest request, preferences and corrections); decisions and reasoning
(user choices and limits vs assumptions, alternatives and why); working context (progress, evidence,
failures, uncertainties, exact numbers, paths, commands and identifiers); continuity (next action
or waiting state, running jobs and subagents by ID, paused work and when to resume it).
Carry forward still-relevant details from earlier summaries and documents. Never invent facts or completion.

Call once. After success, continue active, authorized work without reopening finished work.
A failure means nothing was folded: report the exact error and do not retry by yourself.
`;
//# sourceMappingURL=compress.generated.js.map