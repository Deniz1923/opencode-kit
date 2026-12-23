# Project handoff

Work from the `opencode-kit` checkout. Use the README and this handoff for current
behavior. Design notes, rollout records and the detailed verification table up to
v0.5.0 were removed from the tree; read them with `git show v0.5.0:docs/project-handoff.md`
(also `docs/verification.md`, `docs/superpowers/`).

## Release and installed setup

- [GitHub repository](https://github.com/Deniz1923/opencode-kit) and
  [v0.5.1](https://github.com/Deniz1923/opencode-kit/tree/v0.5.1) are public. Releases are
  tags without a GitHub release page.
- Deniz's installation uses its own `build`, `chat`, `plan`, and specialist IDs with the
  managed sandbox, workflow, Ponytail, usage dashboard, Superpowers and the Claude Code skill.
  Delegation depth 2 was preserved. A fresh Deniz pack installs agents under `deniz/`; an
  unknown `--agent` fails with `Agent not found`. See [Deniz's setup](deniz-setup.md).
- User-owned and left alone by updates: the agents and their prompts, the llama.cpp provider,
  `~/.config/opencode/AGENTS.md` (it replaces the `~/.claude/CLAUDE.md` fallback), and the
  Claude skill's `SKILL.md`, which has local-model notes and is resolved as `keep`. Port
  changes to the bundled prompts or `SKILL.md` to the live copies by hand.
- The launcher loads versioned runtime code from the managed store, so this checkout can move
  without changing the installed runtime. Run `node cli.mjs update --dry-run` before applying.

## Deniz's machine since 2026-12-23

The setup is finished and its checkout is being deleted. The installed runtime, `oc-run`, auto
mode and all settings live outside the checkout and keep working. What this leaves:

- The update watcher (`opencode-kit-check`) is disabled and its unit files are removed, so
  nothing checks new OpenCode versions. OpenCode was 2.6.7, the last tested version.
- To change, check or update the setup, clone to `~/Projects/opencode-kit`, run
  `npm ci --ignore-scripts`, then `node cli.mjs doctor`. If OpenCode has moved past 2.6.7, run
  `npm run check:opencode` first and follow "When OpenCode updates". Reinstall the watcher with
  the README's commands if the checkout stays.
- The auto mode list is `~/.config/opencode-kit/auto-mode.json`. It can be edited by hand
  without a restart, and `oc-run` uses it for fallback models too.
- To undo a rollout without the checkout, the previous files are in the `before` fields of
  `transaction.json` under `~/.config/opencode-kit/backups/<time>/`.
- `opencode/deepseek-v4.1-flash-free` is approved for real-model checks.

## Where to work

| Area | Source |
| --- | --- |
| Installer, config merge, conflicts, recovery | `cli.mjs`, `kit/` |
| Native permission policy and agent access | `config.mjs`, `defaults.mjs`, `policy.mjs` |
| Terminal runtime, workspace approval, session hooks | `index.js`, `sandbox.mjs`, `workspaces.mjs` |
| Build, Chat, Plan, and specialists | `packs/deniz-agents/` |
| Superpowers, Ponytail, Claude Code skill, and usage dashboard | `integrations/` |
| Regression tests and coding evaluations | `test/`, [`evals/`](../evals/README.md) |

The plugin owns `sandbox_shell`. The kit hard-denies OpenCode's native agent
shell so a missing plugin cannot fall back to host Bash. A full host command
requires explicit approval through `shell_unsandboxed`. The OS boundary covers
shell processes. Native file tools, trusted plugins, and user terminals have
separate permissions. See the [README](../README.md) for the full boundary.

## Build subagent recovery

OpenCode 2.3.2 owns child execution, report delivery, and waking the parent.
The kit adds short Build guidance when OpenCode delivers a fresh report.
It uses the message metadata supplied by the session hook. Quoting a report
in an ordinary message does not trigger the handoff guidance.

- While a child runs, work on independent tasks or yield with dependent todos
  open. When a report arrives, continue the original task and verify the result.
  Treat a report that lists running work as an interim update.
- After a launch failure, quota error, cancellation, or an unusable result,
  retain evidence already delivered and finish the missing authorized work
  directly. Keep a cancelled child stopped and respect permission denials.
- If the user explicitly authorizes an exact fallback model for this task,
  Build can try it once in the same child session after a model failure.
  If that retry fails, Build continues directly. There is no automatic
  provider switch or separate retry service.
- Recovery still needs a working parent model and an OpenCode service that can
  deliver the report. A headless invocation can return while a child is still
  running. Inspect the final result after the parent has processed the handoff.

## Verification record

Keep this to the latest result per area; Git has the rest.

| Area | Latest result |
| --- | --- |
| Full suites (2026-12-23, OpenCode 2.6.7) | `npm test` 191/191, `npm run check:opencode` 61/61 with no tool changes, usage UI passed. |
| Private stores masked (2026-12-23) | `sandbox_shell` could read browser profiles, keyrings, the Hugging Face token, Gemini login and shell histories. They are now in `privatePaths`. Of 5,460 compared permission decisions none became looser; Hugging Face model files stay readable. |
| Sandbox setup failures (2026-12-23) | A read-only folder containing `.git`, or a container-owned folder the user cannot enter, made every `sandbox_shell` call fail, and the first also left placeholder config files in the project. Both work now, failed setups clean up, and placeholders without a lease are removed. The container case was checked by hand with a Docker-owned `0700` folder; the others have tests. |
| Live rollout (2026-12-23) | `update --apply --restart` over v0.5.0 (backup `2026-12-23T12-39-35-899Z-*`), doctor 10/10. A real DeepSeek V4.1 Flash Free `worker` run through `oc-run` found the private stores masked and left no placeholders beside a read-only `.git` folder. |
| Live v0.5.1 (2026-12-23) | `update --apply --restart` (backup `2026-12-23T12-54-47-497Z-*`), doctor 10/10. Real DeepSeek V4.1 Flash Free runs: `worker` and `build` fixed a bug, and auto mode approved a host `curl`. One `explore` run waited 80 s for the model's first output and hit a 100 s limit; 12 repeats, including cold servers, took 5-15 s. `oc-run` does not fall back when a model is only slow. |
| `oc-run` model fallback (2026-12-23) | A real `worker -w` run on a missing model moved to DeepSeek V4.1 Flash Free, fixed the bug and left one worktree; a missing `llamacpp` model did not fall back. The usage-limit case is covered by a unit test using the error shape OpenCode 2.6.7 reports, not by a real limit. |
| Auto mode (2026-12-12) | Allow, refusal shown to the user, quota fallback and skipped headless runs all checked live. Reviewer results are in the README. |
| Clean install (2026-12-23) | v0.5.1 from a clone into a disposable home: doctor 10/10; a real `deniz/worker` run through `oc-run --standalone` fell back from a missing model and fixed the bug. Only this row was added after that check. |

Lessons that still apply:

- The integration harness waits 5 s for a server. Another OpenCode server or more than three
  parallel shards causes `Server did not start` failures that are not real.
- The packaged-install test runs npm with `--offline`. If it fails with `ENOTCACHED`, run
  `npm cache add jsonc-parser@3.3.1 yaml@2.9.1`.
- `test/fixtures/oc-run-worker.jsonl` is a recorded run. Record it again if an OpenCode upgrade
  changes the `--format json` events.
- OpenCode raises no permission event for some Code Mode tools and ignores `ask` for them. Only
  a permission `deny` removes them (`session.create`/`session.prompt` were a workspace bypass).
- The free gateway refuses `ctx.generate.text` and sessions with a custom minimal agent, which is
  why auto mode reviews run in a throwaway default-agent session.
- `context`, `compaction` and `generate` must send the same tools and injected text, or the
  provider's prompt cache is lost on the largest request of a session.

The local scripted suite uses no provider quota.

## When OpenCode updates

The installer refuses OpenCode versions missing from `TESTED` in `kit/doctor.mjs`
("Untested opencode version ..."). If the watcher is installed (see the README), the user unit
`opencode-kit-check.path` runs `test/check_update.py` when `/usr/bin/opencode` changes and
reports by notification (`journalctl --user -u opencode-kit-check` has the output). Run it by
hand with `npm run check:opencode`. If it lists a `TOOL CHANGE`, work out whether the tool can
write, run commands, or reach another session or directory outside the kit's checks, deny it in
`config.mjs` if so, then record the reviewed list with `UPDATE_TOOL_SURFACE=1` (see the README).
OpenCode may raise no permission event for a tool, so test the denial. Once it passes, add the version to
`TESTED` in `kit/doctor.mjs` and to the README, record the result above, then run
`node cli.mjs update --dry-run` and `node cli.mjs update --apply --restart`.

## Next harness work

1. The kit's commands and update check need a checkout. An npm install under `~/.local` with the
   watcher pointed at it should remove that; running the check from an installed copy is untested.
2. Automate the [six coding evaluations](../evals/README.md) for `worker` and compare models on
   pass rate, time and tokens. Broad parity with Codex or Claude Code remains unmeasured.
