---
name: masis-release
description: Merge, deploy, promote, activate or roll back MASIS, or change UAT or production directly. Use for MASIS PR merges, UAT deployment, production promotion, TestFlight uploads, hotfixes, exceptional direct changes and UAT/production parity.
---

# Release MASIS work

Apply "MASIS delivery rules" from `AGENTS.md`. If they are not in your context, read them first. Read the current Definition of Done and CI/CD strategy.

Each step below needs its own recorded approval, unless one approval names several steps. When asking for a deployment or promotion, name every follow-up action it needs, such as file access, restarts and skill syncs. Read it back just before acting. Stop if a check fails or the scope changes.

## Normal release

1. **Merge.** The issue is in Review and Test. An independent review approves the exact head, and required checks passed on it. If the repository has no hosted checks, these are the recorded local results for that commit. An empty check list is not a pass. If the delivery branch has changed since the review, rerun the checks it could affect. Tell Ryan what merging will start, including publication and any automatic deployment. Merge only the approved PR into its delivery branch, then confirm the result.
2. **Prepare the release.** Record one plan: commit, image digests, settings, migrations, Hermes changes, flags, client versions, checks and rollback. Ask Ryan whether to enable the feature. Recommend deploying and enabling together.
3. **Check the target.** Before each deployment, confirm the host, environment, current version, new version, digests and effective settings. Use the repository's own preflight. Stop on anything unknown. Never print secrets.
4. **UAT.** Deploy with the documented process. Check the running version, settings, sign-in and the changed behaviour. Then ask Ryan to accept it.
5. **Production.** Promote the same digests that Ryan accepted in UAT, using the documented promotion process. Do not rebuild. Check the running version, settings and behaviour.
6. **Record.** State Merged, Deployed, Enabled and Verified separately. If a feature is off, write **DEPLOYED BUT NOT ENABLED** and the next step.

The website has no UAT, and the Apple apps have no separate UAT build. Follow the notes in their `AGENTS.md` instead of steps 4 and 5. Any `lifepilot` change they need still goes through UAT first, tested together with the app or site. Still check the target before a release, and the live result after it. OpenGym has no documented release process, so agree the steps with Ryan and record them on the issue first.

## Rollback

1. Plan it before the release: the previous version, how to restore it, and what cannot be undone, such as a migration or new data.
2. A rollback needs its own approval, unless the release approval named it and when to use it.
3. If a check fails after deployment, stop, tell Ryan what is affected, and recommend rolling back or fixing forward.
4. Check the restored version, settings and behaviour. Record the result, and bring UAT and source control into line.

## Documented processes

In `lifepilot`: `docs/DEPLOYMENT-UAT.md` and `docs/DEPLOYMENT-EDITH-PRODUCTION.md`. For iPhone and Watch, in `lifepilot-apple`: `docs/TESTFLIGHT.md`.

Do not ask Ryan to test something until you have confirmed it is deployed, enabled for the intended user, and works with the installed app version.

## Exceptional direct change to UAT or production

Use this only when the normal path is unsuitable. This includes any hotfix that skips UAT, however urgent. An existing Jira issue in the active sprint is required, in the right status:

- **Changed directly on a server:** In Progress.
- **Merged through a PR, but skipping UAT:** Review and Test, with the normal review and merge rules.

If the status is wrong, ask Ryan to approve each move the shared rules allow. Ryan makes any move from Backlog or Resolved.

A restart, an approved feature activation, or a setting that does not change how MASIS behaves is not an exception. It still needs its own approval. Treat any other direct change as an exception.

You may suggest an exception, but you cannot approve one.

1. Ask Ryan with all of the following:
   1. the exact change, parts and versions affected, environment, issue and intended result
   2. why the normal path is unsuitable, and each control that would be skipped
   3. effects, risks, and data or security consequences, including who is affected
   4. rollback, preconditions, checks, and when to stop
   5. how source control and the other environment will be brought into line, including any UAT release this would disturb
2. For a production change, recommend the same change in UAT and ask for both together. If UAT must stay different, ask Ryan to approve that too, as described below. Do not start without it. The website has no UAT, so this step and the temporary difference below do not apply to it.
3. Stop and wait. Do not write the approval for Ryan.
4. Record Ryan's exact decision on the issue and read it back. If the change, target, version or risk is now different, ask again.
5. Make only the approved change. Every control not named as skipped still applies.
6. Check the result. If it fails, stop and tell Ryan. Roll back only if the approval named the rollback and when to use it. Otherwise ask. Record what was done, versions, checks and rollback state.

## Keep UAT and production in line

Parity means the same application version and behaviour. It does not mean copying data, secrets or environment settings.

- After a direct change, put the same fix into the delivery branch through a normal PR. Make sure pending releases and DEV work include it, without overwriting them. If merging could deploy to UAT while Ryan wants UAT left alone, hold the merge.
- If UAT cannot be changed now, ask Ryan to approve a temporary difference. Give the reason, risk, versions, owner, date and plan. Without that approval, do not make the production change.
- Keep the outstanding difference as the issue's next action. Tell Ryan if the date is missed. The issue cannot be closed until it is resolved.

## Finish

Post the evidence and a Session Handover. You may recommend closure. Do not move the issue to Resolved.
