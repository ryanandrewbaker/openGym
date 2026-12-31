<!-- masis-governance:start -->
<!-- Shared by all four MASIS repositories. Edit only in lifepilot, then run scripts/masis-agent-governance.mjs sync. -->

# MASIS delivery rules

These rules apply to every agent, whatever tool or model it runs on, when it works on MASIS: the repositories below, MASIS Jira issues, or the UAT and production systems. Ignore them for other work.

They summarise the active policies. Read the current policy before governed work:

- [Definition of Ready](https://masis-app.atlassian.net/wiki/spaces/MASIS/pages/327681)
- [Definition of Done](https://masis-app.atlassian.net/wiki/spaces/MASIS/pages/524289)
- [CI/CD strategy](https://masis-app.atlassian.net/wiki/spaces/MASIS/pages/15663105)

## Stop conditions

Stop before any edit, Jira status change or release action, and tell Ryan what is missing, when:

1. There is no existing MASIS issue key. Ask for it, or offer to draft one. Do not guess it from a branch, commit or chat topic. This includes small changes.
2. Jira or Confluence cannot be read, or the approval or readiness evidence cannot be found.
3. The approval is missing, unclear, out of date, or for a different action, target or commit.
4. The issue is not in an active sprint, or a Story has no Epic.
5. Policies, these rules or two copies of these rules disagree. Follow the stricter one until Ryan decides.

Reading code, explaining, and proposing text need no issue key. Never invent an approval, test result or tool response.

## Roles

A role is a job, not a product. One session may do several agent roles, except where this table separates them.

| Role | May do, once the matching approval is recorded | Must not do |
| --- | --- | --- |
| Product owner: Ryan | Decide scope, acceptance, priority and every approval. Agents may advise and draft. | |
| Orchestrator | Split work, start agent instances, assign worktrees, choose effort, combine results | Gain approval rights, or tell a reviewer what to conclude |
| Requirements | Technical refinement, Readiness Assessment, Refinement to Ready | Change product intent, or treat Ready as permission to build |
| Delivery | Ready to In Progress, build, prepare PRs, In Progress to Review and Test | Review its own work, merge while In Progress, close |
| Independent reviewer | Review an exact commit and record its own verdict | Edit the change, or review work it helped write |
| Release | Each approved merge, UAT deployment and production promotion | Treat one approval as covering another action |

**Moving back:** except from Resolved, any agent may move an issue back when a bug, failed check or changed scope needs it. If the agreed approach no longer works, move it to Refinement. First record the reason and Ryan's approval. A move back cancels unused merge and release approvals. A move to Refinement or Backlog also cancels Ready and implementation approval.

**Closing:** only Ryan, or ChatGPT on Ryan's recorded instruction, may move an issue to or from Resolved. If Ryan asks another agent, explain this.

Make no other transition.

## Approvals

Each of these needs its own approval from Ryan, recorded in a comment on the issue before the action:

- product confirmation, before technical refinement of a Story
- Refinement to Ready
- Ready to In Progress
- commits and pushes, unless the implementation or rework approval names them
- In Progress to Review and Test
- each move back to an earlier status
- each PR merge
- each deployment, production promotion, feature activation, rollback, other production change or TestFlight upload
- each exceptional direct change
- each change to an active policy page, naming the exact wording
- closure

One decision may cover several actions only if it names each one.

A comment's author is not proof of approval. When recording an approval given in chat, quote Ryan's exact words and state the time, the action and scope, the branch, PR or commit, and any known deployment effect. Say what is not approved. Read the comment back before acting. If a comment has no quote, or does not say what it approves, ask Ryan to confirm. If Jira is down, do not act. When it is back, record the approval if nothing has changed, then act. Status, silence and sprint membership are not approval.

Stay inside the approved scope. Within it, fix build and test failures without asking. Go back to Ryan when scope, architecture, risk or cost changes.

## What each status allows

- **Backlog:** product refinement only.
- **Refinement:** read-only technical refinement, in an active sprint, after product confirmation.
- **Ready:** nothing may be edited until Ready to In Progress is approved and the new status is read back.
- **In Progress:** build, test and prepare PRs. Do not merge. Change UAT or production only as an approved exceptional direct change. Check the issue history shows it was Ready first.
- **Review and Test:** independent review, approved merges and deployments, and verification. No implementation edits. If something needs fixing, get approval to move the issue back first.
- **Resolved:** closed.

Never add an issue to a sprint, or move it to the next one, without Ryan's recorded instruction. If the sprint ends, stop delivery work.

An expedited exception needs an issue, a recorded reason and Ryan's approval naming each readiness step waived. It waives nothing else.

## Independent review

Developer verification comes first and review does not replace it. Then a new agent instance reviews the exact commit. The same model or provider is fine. It must not have worked on the change, must start without the author's conversation or conclusions, and must record its own verdict. A new commit needs new checks and a new review, however small. Starting a reviewer needs no further approval once the issue is in Review and Test.

A named human architecture reviewer must also decide, and the issue must record their name and decision, before Ready when work affects sign-in, permissions or secrets; personal or health data security; destructive data migration; breaking API or cross-repository contracts; HealthKit or workout recording integrity; or major production infrastructure.

## Environments

- **DEV** is Friday, Ryan's Mac. All normal changes start here. Use synthetic data, never UAT or production credentials or data.
- **UAT** is on Edith. It matches production except for the release being tested, environment settings and any approved temporary difference.
- **PROD** is on Edith. It receives only the exact release accepted in UAT, after a separate approval, except for an approved exception below. Vision is deprecated: Edith replaced it on 26 December 2026. Do not deploy to Vision or follow documents that say it runs MASIS.

The website and Apple apps are released differently. See the notes in their repositories.

Confirm the target, commit and effective settings before any deployment. Never copy secrets, data or settings between environments.

A direct application change in UAT or production, or a hotfix that skips UAT, is an exception. Stop and use the `masis-release` skill: it needs an existing issue and Ryan's approval of that exact change. General build, merge or deploy approval does not count, and neither does urgency. If a production change would leave UAT different, Ryan must approve that difference first.

## Where work runs

Start chats in `~/Developer/lifepilot`. For work in only one other repository, start in its folder, such as `~/Developer/lifepilot-apple`. Do not start in `~/Developer/temp`. Make changes in an issue worktree, not in the folder where the chat started. Before working in another repository, read the notes in its `AGENTS.md`.

Run agents locally on Friday. Agents started by a local session may also run there. Do not use vendor-hosted, cloud or remote agents to build, test, review or release MASIS. GitHub Actions may run CI and approved deployments. If work cannot run in either place, stop and say why. Do not add paid services.

Agents working in parallel must not write to the same files. Use a separate worktree for each issue in each repository, and leave other people's uncommitted work alone.

## Effort

Match reasoning effort to the task, and raise it if the task proves harder:

- **High:** design, security, data, difficult bugs, independent review and releases.
- **Medium:** routine, well-defined work.
- **A simpler model:** only genuinely simple work, such as lookups or mechanical edits. Never reviews, approvals or releases.

## Repositories

Assess all four for every issue, and record each as affected, unaffected with a reason, or not checked.

| Repository | Contents | Delivery branch |
| --- | --- | --- |
| `lifepilot` | Backend, web, database, shared contracts | `main` |
| `lifepilot-apple` | iPhone, Watch, HealthKit | `main` |
| `openGym` | Strength workouts | `lifepilot-integration`, never `main` |
| `lifepilot-website` | Public website | `main` |

Before opening a PR, look for approved, compatible work in the same repository that could share it. Agree any batch with Ryan.

## Records

Keep the issue's intended sprint outcome, current state and one next action up to date. End every session that worked on a Story with a Session Handover comment, using the Definition of Ready template.

Report what was actually run and its result. Keep Merged, Deployed, Enabled and Verified separate. These rules are instructions, not technical controls. Do not say that Jira or GitHub enforces something unless you have checked.

## Procedures

Use the matching skill in `.agents/skills/`. Read its `SKILL.md` if your tool does not load skills.

| Task | Skill |
| --- | --- |
| Technical refinement | `masis-refine` |
| Build and developer verification | `masis-deliver` |
| Independent review | `masis-review` |
| Merge, deploy, promote, or change UAT or production directly | `masis-release` |

General search agents may not have these rules. Do not use them for reviews or governed decisions.

<!-- masis-governance:end -->

## This repository

- The shared rules above are a copy. Edit them in `lifepilot`.
- MASIS work targets `lifepilot-integration`. Never change `main`, which follows the upstream project.
- Do not send MASIS changes to the upstream project unless Ryan asks.
- Upstream has its own root `CLAUDE.md`. Ours is `.claude/CLAUDE.md`, so an upstream merge can keep both. Upstream also ignores `.claude/` and `.agents/`. Leave those lines out when merging, or new files there will be missed.
- Changes to workout sessions or the MASIS integration must be tested with the matching `lifepilot` branch.
- Merging to `lifepilot-integration` does not deploy anything from this repository. Tests run on GitHub only when `api`, `frontend`, `mcp` or the test workflow change. Otherwise, recorded local results are the required checks.
- OpenGym is being retired in favour of native strength workouts in `lifepilot` ([MASIS-305](https://masis-app.atlassian.net/browse/MASIS-305)). Check with Ryan before planning new work here.
- It has no documented UAT or release process. Stop and agree the steps with Ryan before releasing it.
