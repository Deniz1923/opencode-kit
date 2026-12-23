---
name: opencode-subagent
description: Delegate a self-contained task to a non-Claude model (DeepSeek, Kimi, GLM, Qwen, etc.) via the local OpenCode CLI and its bwrap sandbox. Use when the user asks for an opencode/deepseek/other-model subagent, or when a cheap second opinion or bulk read-only exploration would help.
---

# OpenCode subagent

Run the wrapper from the target project directory (OpenCode uses cwd as the workspace):

```sh
cd <project> && timeout 900 ~/.claude/skills/opencode-subagent/scripts/oc-run --agent <agent> -m <model> "<self-contained brief>"
```

`oc-run` passes everything to `opencode run`, and adds `--archived`, `--title "${OC_TITLE:-subagent}"` (skips the extra title-generation LLM call) and `--format json`. It refuses `--auto`.
- **stdout**: only the assistant's final text.
- **stderr**: `[oc-run] REFUSED:` / `tool error:` lines for every rejected permission or failed tool, then a footer: `session=… steps=… tokens in=… cache_read=… out=…`.
- Model fallback: if a model fails (usage limit, unavailable) before the child did anything but read, `oc-run` starts over with the next model from the user's auto mode list (`opencode-kit auto`) and prints `[oc-run] <model> failed: …; trying <next>`. Report which model answered. It never falls back from a provider outside that list (so local models stay local), in a `-s` follow-up, or after an edit or shell command: check `git status`, then decide yourself.
- On SIGTERM/timeout it kills the client and interrupts the server-side session, so nothing keeps burning tokens. On a non-zero exit it keeps the raw JSONL log and prints its path.

## Models
The user usually names one. Default `opencode-go/deepseek-v4.1-flash`; free: `opencode/deepseek-v4.1-flash-free`, `opencode/hy4-flash-free`. List: `opencode models`.

## Agents (opencode-kit sandbox profiles)
Agent IDs depend on the install: `jq -r '.agents|keys[]' ~/.config/opencode/opencode.json`. A fresh `opencode-kit init --agents deniz` adds a namespace (`deniz/worker`, `deniz/code-reviewer`, …, while built-in `explore`/`plan` stay bare). Installs that adopted existing agents use bare IDs. A wrong ID fails with `Agent not found`. The names below omit the namespace.
- `explore` (default), `code-reviewer`, `debugger`, `test-engineer`: read-only. They keep `read`, `glob`, `grep`, `sandbox_shell` (bwrap, no network, workspace read-only), `webfetch`, `websearch` and `skill`. They have no `edit`, `question`, `workspace_approve`, `execute`, or worktree tools. `automation_*`/`generate_*` are denied globally.
- `worker`: headless edits. Workspace-write, `shell_unsandboxed` denied (cannot escape bwrap even with `--auto`), no subagents, questions, todos or Code Mode, max 35 steps. No `webfetch`/`websearch` (so it can't leak `.env`): if the edit depends on external docs, first run `explore` to research them (it has `websearch`/`webfetch`), check its key claims, then pass the findings to `worker` in the brief. For short, critical docs (an API signature, a security setting), fetch them yourself instead. Don't use `build`/`general` to do both: an agent with web access, write access and `.env` access is the risky combination. Review with `git status --short` + `git diff`: plain `git diff` misses new files.
- `build`: escape hatch only, for when the child must delegate to its own subagents. It has a much bigger prompt and can ask for host escapes.
- **Never pass `--auto`.** It approves every `ask`, including `shell_unsandboxed` on `build`/`chat`/`general`/`test-engineer`. `oc-run` refuses it.

## Isolation / parallel edits
- Pass `-w` to give `worker` its own git worktree (parallel edits, or a dirty main tree). It is created at `~/.local/share/opencode/worktree/<hash>/<name>`, and `oc-run` prints `[oc-run] worktree: <path>`. It starts from `HEAD`, so uncommitted changes are not in it: commit first, or run without `-w`. Applying its patch onto a dirty main tree works. OpenCode never removes it, so after the run:
  ```sh
  W=<path>; git -C $W status --short          # review; then to take the changes:
  git -C $W add -A && git -C $W diff --cached | git apply
  git worktree remove --force $W              # always, taken or not
  ```
- Parallel runs: several background Bash calls (`run_in_background: true`), each with `-w` if they edit.

## Limits of headless runs
- The workspace is the git repo root (or cwd outside a repo), even when started from a subdirectory.
- `sandbox_shell` has no network: `pip`/`npm install` and `curl` fail, so dependencies must already be installed. Host escapes are refused. For long commands, tell `worker` to use `sandbox_job` with `background: true` and wait for it.
- Every `ask` permission is auto-rejected, even when the user has kit auto mode on (`opencode-kit auto`): auto mode skips archived sessions, and `oc-run` always archives. That blocks reads outside the workspace, `~/.claude`, `~/.config/opencode`, `~/.ssh` and so on, plus edits to `opencode.json`/`.claude/`/`.mcp.json`. Start in the right root and keep outside paths out of the brief. `oc-run` surfaces refusals on stderr; the model itself tends to work around them silently.
- Project `.env`: native `read`/`grep` are denied, but scripts and tests in `sandbox_shell` can read it, and so can a plain `cat`. The read-only agents still have web tools, so a prompt-injected one could leak it. Don't point them at untrusted repos that have a real `.env`.

## Briefs and results
- The child starts cold: put paths, goal, constraints and the wanted output format in the brief.
- Name the exact check commands and cap the reply size. Open-ended briefs make the read-only specialists run long extra audits; `test-engineer` once took 17 steps for a "run the tests" request.
- `-f <file>` attaches a file's text to the brief; the model sees the content, not a path.
- Children can load OpenCode skills, e.g. ask `code-reviewer` to follow `ponytail-review`.
- Treat its output as unverified: check claims before relaying them.
- Follow-up in the same context: `oc-run -s <sessionID> --agent <agent> -m <model> "…"` (session ID from the footer).

## Other OpenCode sessions
- Read (`opencode session list`/`export`, `opencode.db`, `-s`/`--continue` into it) only sessions that belong to the current task, including ones an earlier Claude session started for the same work. To find them, match the title, workspace dir and time; don't open sessions just to check.
- Leave unrelated sessions (the user's own chats, other projects) unread unless the user explicitly asks. If you can't tell whether one is related, ask.
