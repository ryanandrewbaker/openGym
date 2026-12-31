---
name: masis-deliver
description: Build an approved MASIS Jira issue and verify it before review. Use when asked to implement, fix, build, continue or deliver MASIS work, including rework and Session Handovers.
---

# Deliver a MASIS issue

Apply "MASIS delivery rules" from `AGENTS.md`. If they are not in your context, read them first.

## 1. Check you may edit

1. Read the issue, comments, latest handover, and the current Definition of Ready and Definition of Done.
2. Check the status, active sprint and Epic.
   - **Ready:** find the approval for Ready to In Progress. If it does not name commits and pushes, ask for those too. Make the move, then read the status back.
   - **In Progress:** confirm the history shows it was Ready. If it was moved back, find the reason and approval for that move.
   - **Any other status:** stop.
3. Confirm no readiness criterion is Outstanding, unless Ryan waived that one by name.
4. Check `git status` in each affected repository. Work in an issue worktree made from the latest delivery branch. Leave unrelated changes alone.

## 2. Build

Make the smallest change that meets the acceptance criteria. Follow the repository's own rules. Update affected feature documents. Return to Ryan if the scope, architecture or risk changes.

## 3. Verify before review

Review is not a way to find basic failures. Before calling the work ready for review:

1. Run the relevant builds, type checks, unit tests and integration tests.
2. Exercise the real path from end to end against each acceptance criterion. Do not mock the behaviour being delivered when a real or disposable setup is possible.
3. Do the manual, simulator and physical device checks the change needs.
4. For changes across repositories, test the compatible branches together.
5. If a check fails, fix it within scope and run all the relevant checks again. Before calling a failure old, show the same command failing on the unchanged delivery branch.
6. Tie the evidence to the exact commits. If the code changes afterwards, repeat the affected checks.

Record each check as passed, failed, blocked, deferred, not run or not applicable. Preparing a test is not running it. Only Ryan can defer a required check, in a comment on the issue. It stays outstanding until it is run.

The work is ready for review only when every required check that Ryan has not deferred has passed.

## 4. Prepare the PR

1. Look again for approved, compatible work that could share the PR. A batch needs Ryan's agreement, the checks every part needs, and separate evidence for each issue.
2. Commit and push only as approved. Know what CI the push starts.
3. In the PR, list settings, flags, infrastructure, migrations, Hermes changes and deployment checks. Give a reason for each that does not apply. Name secrets, never show them.

## 5. Record

Post Delivery Evidence on the issue:

- each acceptance criterion and its evidence
- the four-repository table
- branches, commits and PRs
- commands and real results, including anything not run
- release impact, documents changed and remaining risks
- where the work ran
- every worktree or clone used, marked retain with a reason, or eligible to remove

Then ask Ryan to approve In Progress to Review and Test. After approval, start the independent review with `masis-review`. Do not merge or close.

## Session Handover

End every session on a Story with the Definition of Ready template: intended sprint outcome, what was done, what remains, decisions and blockers, branches and PRs, checks run, one next action, and worktrees.

## Clean-up

- After a merge, remove a worktree only if its work is in the delivery branch and it is clean. Compare the actual changes, because a squash merge hides the history. Use `git worktree remove`, never `--force`.
- Remove temporary worktrees in the session that made them, or record why they stay.
- When a sprint closes, the MASIS folders in `~/Developer` must be reconciled before the next sprint planning session, or a dated deferral recorded on the sprint's Epic. Remind Ryan, and do it when asked. Unmerged or uncommitted work stays.
