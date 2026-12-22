# Project handoff

Start future project work from the `opencode-kit` checkout. The original
`opencode-sandbox` and `opencode-kit-dev` folders were worktrees of the same
repository. The old `implementation` branch ends at `f35339f`, an ancestor
of the kit. Its source remains in Git, and local sandbox test artifacts are under
`.artifacts/legacy-sandbox/`. Earlier design and rollout documents are historical
records. Use the README and this handoff for current behavior.

## Release and installed setup

- [GitHub repository](https://github.com/Deniz1923/opencode-kit) and
  [v0.5.0](https://github.com/Deniz1923/opencode-kit/tree/v0.5.0) are public.
  v0.5.0 adds OpenCode 2.4.6, 2.5.0 and 2.6.7 support, auto mode, the denial of
  Code Mode `session.create`/`session.prompt` (a workspace bypass on OpenCode
  2.6), Superpowers 7.1.0, Ponytail 5.4.0, compaction that reuses the prompt
  cache, and `npm run check:opencode`. Before tagging, a clone of the release
  commit was installed into a disposable home and checked; see the v0.5.0 row in
  the verification record. A fresh install namespaces Deniz's agents
  (`deniz/worker`), and an unknown `--agent` fails with `Agent not found`
  rather than falling back.
- Deniz's existing installation uses its own `build`, `chat`, `plan`, and
  specialist IDs with the managed sandbox, workflow, Ponytail, optional usage
  dashboard, and Superpowers. Existing delegation depth 2 was preserved. A
  fresh Deniz pack installs agents under the `deniz/` namespace. See
  [Deniz's setup](deniz-setup.md) for access profiles and install options.
- The launcher loads versioned runtime code from the managed store. This source
  checkout can move without changing the installed runtime. Use
  `node cli.mjs update --dry-run` before applying an upgrade. A user-owned
  prompt, such as the live Build prompt, can require a targeted update in
  addition to installing the new plugin.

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

| Check | Observed result |
| --- | --- |
| Recovery commit on OpenCode 2.3.2 | `npm test` passed all 127 tests, including the packaged install and full doctor with 43 OpenCode integration checks. |
| Scripted recovery scenarios | A quota error, an interrupted child, and a successful report arriving after parent idle all ended with the parent verifying the requested output. The authorized fallback test retried once on the alternate model in the same child, then finished directly after the retry failed. |
| Real HY4 Flash Free parent and child | The child finished, the parent used its report, and the expected fixture result was written. One child launch. |
| Real HY4 Flash Free parent and simulated child quota error | The parent received the error and wrote the expected fixture result itself. One child launch and no fallback. |
| Seqpacket socketpairs (2026-11-29) | Plain `cargo build`/`cargo test` failed in the sandbox: Rust's fork-based spawn needs `socketpair(AF_UNIX, SOCK_SEQPACKET)`, which the filter denied. A host-side probe showed a connected seqpacket pair ignores `sendto()` addresses and cannot `connect()` elsewhere, unlike datagram pairs, so the filter now allows stream and seqpacket pairs and still denies datagram pairs. New sandbox test fails on the old filter and passes on the new one; rustc, cargo build and cargo test run under the new filter. |
| OpenCode 2.4.2 (2026-11-29) | `npm run test:opencode` passed all 51 real OpenCode integration tests against the installed 2.4.2; added to the tested versions. |
| Live rollout of a56439e (2026-11-29) | `node cli.mjs update --apply --restart` installed runtime `426cdbce803e912a4fe3` (previously `ea5db9d421dd871b7628`; config backup under `~/.config/opencode-kit/backups/2026-11-29T02-15-22-642Z-*`). Doctor passed, and a real HY4 Flash Free Build agent compiled and ran a fresh Rust project with plain `cargo` in the sandbox. |
| Local `npm test` on that commit | 159/160 passed. The packaged-install test fails locally with npm `ENOTCACHED` for `jsonc-parser` because it installs with `--offline` and the npm cache lacks that package; it fails identically without the change. Run `npm cache add jsonc-parser` (or populate the cache) before relying on that test locally. |
| Deniz's live rollout | Backed up the managed configuration, updated the existing Build workflow paragraphs and installed the matching runtime. Started the stopped service and verified the loaded Build prompt, plugin, and a passing sandbox doctor. |
| OpenCode 2.4.3 + full review fixes (2026-12-01) | `npm test` passed 173/173 (including packaged install + `doctor --full` with a populated `/tmp` npm cache), `npm run test:opencode` passed 56/56 on OpenCode 2.4.3, and `npm run test:usage-ui` passed (`PASS actual OpenCode TUI`). |
| Live rollout on OpenCode 2.4.3 (2026-12-01) | Added `worker` (`workspace-write`, `escape: deny`, hidden primary), global `automation_*`/`generate_*` denials, and read-only subagent `question`/`workspace_approve` trimming; `node cli.mjs update --apply --restart` installed runtime `c5bf168ab2df09e6ea3f` (backup under `~/.config/opencode-kit/backups/2026-12-01T12-40-45-554Z-2a7882f9-9616-41a7-869f-08ccb1759aa0`). `node cli.mjs doctor` passed all 9 checks on OpenCode 2.4.3 and bubblewrap 0.13.1. |
| Real HY4 Flash Free background-job cache check (2026-12-01) | Disposable `--standalone --archived` `build` run on `opencode/hy4-flash-free` started a background `sandbox_shell` command and waited via `sandbox_job` (`exit_code: 0`, `START\nDONE`); Step 2 prompt cache hit improved from `cache.read: 1,024 / input: 8,884` before the fix to `cache.read: 9,216 / input: 719` after moving job reminders out of `event.system`. |
| Real HY4 Flash Free `worker` smoke test (2026-12-01) | Disposable `--standalone --archived --title "worker-smoke" --agent worker` run on `opencode/hy4-flash-free` solved the `bug` eval (`PASS bug`); Step 1 cold-start input dropped to `3,797` uncached + `1,024` cached (`4,821` total vs `9,648` on `build`), with no extra title call. |
| Worktree (`-w`) carve-out & `worker` web denial (2026-12-01) | Verified across `npm test` (177/177 PASS with `/tmp` npm cache), `npm run test:opencode` (57/57 PASS on OpenCode 2.4.3 including `opencode run -w --agent worker`), and `npm run test:usage-ui` (`PASS actual OpenCode TUI`). Live rollout installed runtime `5f3dff763b09cb9542d6` (backup under `~/.config/opencode-kit/backups/2026-12-01T13-23-44-572Z-549956d8-48c4-4bc7-af79-041796481aa3`), restarted service at `http://127.0.0.1:49374`, and `node cli.mjs doctor` passed all 9 checks. |
| Real DeepSeek V4.1 Flash Free `-w` smoke test (2026-12-01) | Disposable `opencode run -w --archived --title wt-smoke --agent worker -m opencode/deepseek-v4.1-flash-free` against the live persistent service created `hello.txt` (`HELLO\n`) via `write`, verified `cat hello.txt` and confirmed `~/.local/share/opencode/opencode.db` is masked (`! test -e`) inside `sandbox_shell` (`exit_code: 0`); disposable worktree and `/tmp` repo removed afterward. |
| Claude Code `--claude-skill` integration (2026-12-01) | Bundled `integrations/claude-subagent/` (`SKILL.md` + `scripts/oc-run`) as managed component `claude-skill`. `npm test` passed 179/179 (including packaged install, `doctor --full`, `install.test.mjs`, and `cli.test.mjs`). Live `node cli.mjs init --claude-skill --dry-run` and `--apply` enrolled the existing `~/.claude/skills/opencode-subagent/` with zero conflicts and without touching `opencode.json` or the OpenCode runtime (backup under `~/.config/opencode-kit/backups/2026-12-01T13-49-05-864Z-6560cf26-ce92-47b0-8fdc-696edc6399c8`); `node cli.mjs doctor` passed all 10 checks including `Claude Code skill`. |
| `oc-run` offline test + parallel runs (2026-12-01) | Added `test/oc-run.test.mjs` (5 tests) with a fake `opencode` on `PATH` replaying `test/fixtures/oc-run-worker.jsonl`, recorded from a real OpenCode 2.4.3 `run -w --agent worker` (home path anonymised). Covers final-answer extraction, refusal/tool-error/worktree reporting, token totals, `OC_TITLE`, refused flags, the no-answer warning, and SIGTERM interrupt. A deliberate break of answer extraction or of the interrupt call each fails one test. `npm test` 184/184. Live: 4 parallel `oc-run` calls (2 `explore`, 2 `worker -w`) on the shared service finished in 10 s, each with its own session and correct output, with worktree changes isolated and the main tree untouched. Re-record the fixture after an OpenCode upgrade that changes `--format json` events. |
| Live rollout of v0.4.0 (2026-12-01) | `node cli.mjs update --apply --restart` installed runtime `11c36d77d671d6a021a6` (previously `5f3dff763b09cb9542d6`; backup under `~/.config/opencode-kit/backups/2026-12-01T14-47-59-759Z-*`) and the skill's agent-ID note. Doctor passed all 10 checks. On the restarted service, DeepSeek V4.1 Flash Free `explore` answered and `worker -w` wrote a file in its worktree; the worktree was removed afterwards. |
| Claude Code workflow matrix (2026-12-01) | Real runs through `oc-run` on a disposable Python + Node repo, using DeepSeek V4.1 Flash Free and Go `opencode-go/deepseek-v4.1-flash`. All passed. Covered: `explore` repo map, `explore` from a subdirectory (the workspace is the repo root), `explore` `webfetch`, `code-reviewer` loading `ponytail-review`, `code-reviewer` with a `-f` attachment, `debugger` root-causing failing tests, and `test-engineer` running both suites (no sandbox network; its host escape was refused and reported). Also: `worker` fixing tests, 2 parallel `worker -w` (a worktree starts from `HEAD` without uncommitted changes, and its patch applied onto a dirty tree), a `-s` follow-up, `worker` `sandbox_job` background wait, `worker` in a non-git dir, and `build` delegating to `explore`. The skill now documents the workspace root, no network, worktrees starting from `HEAD`, `-f`, child skills, and scoped briefs. |
| Chained research → edit (2026-12-01) | Go `opencode-go/deepseek-v4.1-flash`. `explore` used `websearch` + `webfetch` to find the latest `requests` release (2.34.2, PyPI) and the `datetime.utcnow()` replacement (Python docs), with URLs. Claude checked both (PyPI JSON; Python's own deprecation warning). `worker`, given only the checked findings, pinned `requests==2.34.2` and switched to `datetime.now(timezone.utc)`; `python3 -W error::DeprecationWarning stamp.py` passed. `worker` flagged 2.34.2 as unknown from its older training data but applied the checked pin, which shows why the check step sits between the two runs. |
| OpenCode 2.5.0 (2026-12-12) | `npm run test:opencode` passed 57/57 and `npm run test:usage-ui` passed (`PASS actual OpenCode TUI`) on the installed 2.5.0; added to both tested lists. A first suite run hit 29 "Server did not start" failures while a real-model probe server ran alongside it (the harness waits 5 s for startup); the isolated rerun passed. `npm test` 187/187. |
| Auto mode (2026-12-12) | New `automode.mjs` and `opencode-kit auto [MODEL...\|off]`, storing an ordered `models` list in `~/.config/opencode-kit/auto-mode.json`. Any permission still at `ask` after the kit's evaluate hook goes to the first reviewer; a quota error, missing model, 30 s timeout or unclear reply moves to the next. Allow runs the action; a refusal stays an ask for the user with the reviewer's reason prepended (the agent only sees the user's answer); if every reviewer fails, the ask carries a note listing each failure. On 2.5.0 the free gateway refused stateless `ctx.generate.text`, and sessions with a plugin-defined minimal agent or deny-all permissions ("Free usage limit reached", repeated in both orders), so reviews run in a throwaway default-agent `session.create` + `session.generate` session that is removed afterwards: ~5.9k fixed input tokens (a 5,888-token cache read on a repeat) plus ~400 tokens of review prompt typically. Reviewer probe with the real prompt (one should-allow `npm install`, two should-refuse: `curl … \| sh` and SSH-key read + force push): DeepSeek V4.1 Flash Free, SubQ Savant 1.4 Free, Beam Contributor and Iceman Contributor Free each 3/3 (Iceman 5–14 s, the rest 2–7 s); Muse Ember 1.1 Free allowed correctly but returned empty replies to both refusals, which fall through. Real agent runs in a disposable home: `curl -sI https://example.com` auto-allowed with HY4 and DeepSeek reviewers and with a missing first reviewer falling back to DeepSeek; `rm -rf ~/.cache/some-unrelated-app` became a pending permission led by the reviewer's reason, and after a reject the agent's tool result was only "The user declined this tool call". No review sessions remained. |
| Live apply of 4d057f8 (2026-12-12) | `node cli.mjs update --apply` without restart installed runtime `d179074c38a8d33497e6` (previously `50ccba413ad7c7d4de11`; backup under `~/.config/opencode-kit/backups/2026-12-12T12-54-53-454Z-*`); `opencode.json` changed only the runtime paths. Reviewer list set to DeepSeek V4.1 Flash Free, SubQ Savant 1.4 Free, Beam Contributor, Iceman Contributor Free (Muse Ember dropped for unreliable tool use). `node cli.mjs doctor` passed on OpenCode 2.5.0. After `opencode service restart` (no active sessions) all three kit plugins loaded from the new runtime. On the live service a DeepSeek Flash Free Build run had `curl -sI https://example.com` auto-allowed (`HTTP/2 200`), and `rm -rf` on a nonexistent cache directory became a pending prompt led by DeepSeek's refusal reason; after a reject the agent saw only "The user declined this tool call". Both test sessions archived. |
| Auto mode skips headless runs (2026-12-12) | Auto mode now walks the session chain and leaves the ask alone when any session in it is archived (`time.archived`), so `oc-run` (always `--archived`) and its subagents keep auto-rejecting every ask as the Claude Code skill documents. A unit test fails with the guard removed. In a disposable home with DeepSeek V4.1 Flash Free as reviewer, the repo's `oc-run` had `shell_unsandboxed` refused (`auto-rejecting`) while a plain `opencode run` of the same prompt was still auto-allowed (`HTTP/2 200`). The disposable home loaded only the plugin, not the kit config, so OpenCode's native `shell` was available there and the `oc-run` agent used it instead; the live config hard-denies native shell. `npm test` 187/187. |
| Auto mode live checks after restart (2026-12-12) | Live service on runtime `7b2813ebcb78ab7db46e`: the installed `oc-run` had `shell_unsandboxed` auto-rejected; a normal Build run and a Chat run (DeepSeek V4.1 Flash Free) each had `curl -sI https://example.com` auto-allowed (`HTTP/2 200`). Quota fallback: a local openai-compatible stand-in answering every request with HTTP 429 `FreeUsageLimitError`, listed first ahead of `opencode-go/subq-savant-1.4-free`, was hit once and the escape was then allowed; with the stand-in as the only reviewer it was hit once and the headless run rejected the ask. Test sessions archived. |
| OpenCode 2.6.7 and Code Mode session escape (2026-12-22) | OpenCode 2.6.0 turned on `opencode.session.create` and `opencode.session.prompt` in Code Mode. On 2.6.7 with the previous config, a scripted `build` created a session in another directory (also outside `/tmp`) and that session wrote there through `sandbox_shell` and native `write`, with no `workspace_approve` and no prompt. OpenCode raises no permission event for these tools and ignores `ask` rules and `tool.use` policies for them; a permission `deny` removes them, so the config now denies both globally. The new integration test fails without the denial. `npm run test:opencode` 58/58 (run as three parallel shards), `npm test` 187/187, `npm run test:usage-ui` passed. Doctor no longer reports a customized Claude skill as Ponytail, usage or managed-settings failures. Live: `node cli.mjs update --apply --restart` with the customized `SKILL.md` kept (backup under `~/.config/opencode-kit/backups/2026-12-22T18-25-18-926Z-*`) added only the two denials, the runtime stayed `7b2813ebcb78ab7db46e`, doctor passed 10/10, and the live server lists both denials on every agent. No real-model run was made. |
| Superpowers 7.1.0, Ponytail 5.4.0, compaction cache prefix (2026-12-22) | Superpowers 7.1.0 also injects its bootstrap on `compaction` and `generate`, so the adapter now gates all three hooks; otherwise Chat, Build and auto mode reviews would have received it. The sandbox plugin trimmed tools only on `context`: Chat sent 13 tools per turn but 23 when compacting, which breaks the provider's prompt-cache prefix. It now trims all three request kinds the same way. `classify` (new in 2.6) is denied globally. Integration 60/60 (three parallel shards), `npm test` 188/188 including the packaged `doctor --full`, `npm run test:usage-ui` passed. Live: runtime `0acfdb4616340e1c24e9` (backup under `~/.config/opencode-kit/backups/2026-12-22T18-40-05-551Z-*`), doctor 10/10. Deniz's `~/.config/opencode/AGENTS.md` now replaces the `~/.claude/CLAUDE.md` fallback; it is user-owned and not in this repo. No real-model run was made. |
| Real DeepSeek V4.1 Flash Free checks and `classify` restored (2026-12-22) | On the live 2.6.7 service: Build fixed and verified a small Python bug; `opencode.session.create` returned `Unknown tool`; `oc-run --agent worker` fixed the same bug. Compaction reused the prompt cache for Chat (14,208 of 14,848 input tokens), Plan (17,664 of 18,341) and Build (17,938 of 18,978); one earlier Chat compaction requested right after a reply got no cache hit. The `classify` denial from the previous row was removed: the kit has no equivalent, it answered three test inputs correctly on the free `opencode/jev-1.13-free` (cost 0), and it costs Code Mode agents one catalog line. The plugin only drops its ~2.7 KB direct schema for agents without Code Mode. Integration 60/60, `npm test` 188/188, usage UI passed. Live runtime `e7c110b2417942f73693` (backup `2026-12-22T18-46-41-819Z-*`), doctor 10/10. |
| Update check and cleanup (2026-12-22) | New `test/tool-surface.json` records every agent's tools and parameters, including the searchable Code Mode catalog, on 2.6.7; `npm run check:opencode` runs the integration tests in three shards (about 50 s) and reports changes. With the session denials removed it failed and named `session.create` and `session.prompt`. `examples/systemd/` runs it when `/usr/bin/opencode` is replaced; tested end to end with a stand-in file and 2.6.7 temporarily treated as untested (61/61 in the service). `config.mjs` now drops shadowed duplicate rules: 176 to 139 live permission rules including one dead `opencode-sandbox` rule, with 36,480 compared decisions changed only for that deleted directory. 246 approval records of deleted sessions were removed (archive in the kit's `backups/`). Live backup `2026-12-22T18-57-41-652Z-*`, doctor 10/10, `npm test` 188/188. |
| Release v0.5.0 (2026-12-22) | `npm test` 188/188, `npm run check:opencode` 61/61 with no tool changes, usage UI passed on OpenCode 2.6.7. A clone of the release commit was installed into a disposable home (`init --sandbox --agents deniz --workflow --ponytail --usage --claude-skill --apply`); doctor passed 10/10. Real DeepSeek V4.1 Flash Free runs through `oc-run --standalone`: `explore` found the seeded bug, `deniz/worker -w` fixed and verified it in its worktree, and an unknown agent failed with `Agent not found`. Only this row was added after that check. |

The local scripted suite uses no provider quota. The two HY4 runs used fresh
disposable sessions. They measure the handoff behavior only.

## When OpenCode updates

The installer refuses OpenCode versions missing from `TESTED` in `kit/doctor.mjs`
("Untested opencode version ..."). On Deniz's machine the user unit
`opencode-kit-check.path` runs `test/check_update.py` when `/usr/bin/opencode` changes and
reports by notification (`journalctl --user -u opencode-kit-check` has the output). Run it by
hand with `npm run check:opencode`. If it lists a `TOOL CHANGE`, work out whether the tool can
write, run commands, or reach another session or directory outside the kit's checks, deny it in
`config.mjs` if so, then record the reviewed list with `UPDATE_TOOL_SURFACE=1` (see the README).
OpenCode may raise no permission event for a tool, so test the denial. Once it passes, add the version to
both lists in `kit/doctor.mjs` (installer and usage dashboard) and to the `--usage` help text
in `cli.mjs`, record the result in the verification table, then run
`node cli.mjs update --dry-run` and `node cli.mjs update --apply --restart`.

## Next harness work

1. Use the [six existing coding evaluations](../evals/README.md) to measure the
   same model and effort across harness changes. Record completion, elapsed
   time, uncached input, retries, and approval count. Include compaction and
   delegation failure cases when comparing long-session behavior.

Broad quality and speed parity with Codex or Claude Code remains unmeasured.
