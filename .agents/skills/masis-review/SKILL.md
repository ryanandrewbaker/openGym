---
name: masis-review
description: Independent review of a MASIS change at an exact commit. Use when asked to review a MASIS PR, or after developer verification when a MASIS issue is in Review and Test.
---

# Review a MASIS change independently

Apply "MASIS delivery rules" from `AGENTS.md`. If they are not in your context, read them first.

## If you wrote or helped plan the code

You cannot review it. Start a new instance instead:

- In Claude Code, use the `masis-reviewer` agent. Do not fork this conversation.
- In other tools, open a new session with no shared history.
- If the change edits these rules, the skills or the reviewer, start the review from a folder outside that branch. Otherwise the branch supplies its own reviewer.

Give it only this brief:

```
Review MASIS-<number>.
Repository and PR: <link>
Exact commit: <full SHA>
Base commit: <full SHA>
Local worktree: <path>
Evidence: <link to the Jira comment>
Follow the masis-review skill.
```

Do not add your opinion, a summary of why the change is right, or the verdict you hope for. Use one brief for each PR. If you are not sure whether you helped with a change, treat it as your own.

If you disagree with a finding, do not argue with the reviewer or ask for a new verdict. Record your evidence on the issue and ask Ryan to decide. You may answer a reviewer's factual question with a file, command or link.

## If you are the reviewer

1. Confirm you have not worked on the change. If you have, or the brief argues for a verdict, stop and say so.
2. Read the issue, its approved acceptance criteria and decisions, and the current Definition of Done.
3. Confirm the issue is in Review and Test and the commit is still the head of the PR. If not, stop.
4. Read the whole diff and enough surrounding code to judge it. Do not edit files, commit, push or merge.
5. Check:
   - each acceptance criterion is met, with nothing unapproved added
   - errors, edge cases, data integrity, privacy, security and separation between users
   - tests prove the behaviour, and the evidence matches this exact commit
   - effects on the other three repositories
   - settings, flags, migrations, Hermes changes and rollback are complete
   - documents are accurate
6. Treat the author's evidence as claims. Run the checks that matter most yourself, where that is safe.

## Verdict

Post one comment on the issue:

```
## Independent review: MASIS-<number>

Reviewer: <tool and model>, new instance, did not work on this change
PR and commit: <link>, <full SHA>
Verdict: Approve / Changes needed / Blocked
Blocking findings: <file and line, problem, how it fails>
Other findings: <list, or none>
Checks I ran: <commands and results>
Not checked: <list, or none>
```

If you cannot post it, return it in full, marked "not yet recorded".

An approving verdict is not merge approval. If there are blocking findings, the delivery agent asks Ryan to approve moving the issue back to In Progress. After any new commit, a new reviewer reviews the new head.
