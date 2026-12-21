// AUTO-GENERATED FILE - DO NOT EDIT
// Generated from fold-request.md by scripts/generate-prompts.ts
// To modify, edit fold-request.md and run `npm run generate:prompts`
export const FOLD_REQUEST = `<system-update>
CONTEXT FOLD REQUESTED
{{reason}} It is due, not urgent, and not a change of task.

A fold replaces the entire conversation with one summary that you write. Project instructions
(AGENTS.md, skills) load fresh afterwards; files and running jobs are untouched.

If a \`<user-message>\` block follows, it is the user's guidance for this fold.

In order:
1. Reach a clean stopping point: finish and verify the current step, leave nothing half-done, start no new large work.
{{documentation}}
3. Call \`compress\` once with the summary before this turn ends. Until you do, this request repeats and the context keeps growing.

Write a detailed handoff in English for a colleague who will never see this conversation.
Optimize for continuity, not brevity. Spend the output tokens needed to preserve the detail.
The user's preference for concise chat replies does not apply to this handoff.

Use these headings where they help, with readable paragraphs for distinct topics:

## Intent and direction
Give this the most care. Explain what the user is trying to achieve, what a good result looks like
to them, and how their corrections, examples and priorities shaped the direction. Preserve the
broader goal alongside the newest request. Quote the user's words where paraphrasing would lose
a distinction. Mark interpretations as such.

## Decisions and reasoning
Explain why the work took this path. Distinguish the user's decisions, limits and permissions
from the team's recommendations and assumptions. Keep the alternatives that mattered, why they
were rejected or deferred, and what could change those decisions.

## Working context
Carry forward what was learned, including failed attempts that would be costly to repeat.
Separate verified results and their evidence from work in progress and uncertainty. Preserve
the concrete examples, numbers, paths, commands and identifiers needed to use or check the work.

## Continuity
Explain where to pick up and what still needs a decision. Include running jobs, background
commands and subagents with their IDs. Keep paused threads and what would bring them back.
State when work is finished or waiting; a handoff does not authorize more work.

Before calling, check against earlier summaries and the user's corrections. Carry forward
still-valid context even if it was not discussed again or is also in the docs. Update superseded
facts rather than copying stale instructions. If losing a detail could change a future decision,
keep it. Never invent facts or completion.

After the fold, continue active work from the summary without announcing it; leave finished or waiting work alone. If the call fails, report the error and do not retry.
</system-update>
`;
//# sourceMappingURL=fold-request.generated.js.map