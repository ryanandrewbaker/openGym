# MASIS workflow

Usage: `/masis-workflow MASIS-123 discover` or `/masis-workflow MASIS-123 deliver`

If the issue key or the mode is missing, ask for it. There is no `refine` mode.

1. Apply "MASIS delivery rules" in `AGENTS.md`. Read the file if it is not in your context.
2. Read and follow the skill for the mode:
   - `discover`: `.agents/skills/masis-refine/SKILL.md`. Report findings only. Do not update the Readiness Assessment or move the issue to Ready unless Ryan has asked you to do that.
   - `deliver`: `.agents/skills/masis-deliver/SKILL.md`

Reviews use `.agents/skills/masis-review/SKILL.md` in a new session. Merges, deployments and direct UAT or production changes use `.agents/skills/masis-release/SKILL.md`.
