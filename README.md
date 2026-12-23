# OpenCode kit

Choose a Linux sandbox, Deniz's agents, another author's agents, or a combination.
Existing settings stay in place. Conflicts offer **keep, replace, or rename**;
noninteractive installation stops when a choice is missing.

Source: [Deniz1923/opencode-kit](https://github.com/Deniz1923/opencode-kit). The npm
package is marked private to prevent accidental registry publication; clone the
repository to install it. License: MIT.

The [project handoff](docs/project-handoff.md) records the current setup,
verification, and next harness work.

## Install

The installer targets **Linux x86-64** and requires Git and Node.js 22+.
The sandbox supports only OpenCode and bubblewrap versions it was tested with: the
`TESTED` list in [kit/doctor.mjs](kit/doctor.mjs), currently up to OpenCode **2.6.7** with
bubblewrap **0.13.1**. The optional usage dashboard needs 2.2.4 or later from that list. Agent packs, text skills, and the Claude Code subagent skill can be
installed separately. Preview, removal and transaction recovery remain available
after an OpenCode upgrade.

Clone the repository:

```sh
git clone --branch v0.5.0 https://github.com/Deniz1923/opencode-kit.git
cd opencode-kit
npm ci --ignore-scripts
node cli.mjs init
```

The menu offers sandbox + Deniz agents + workflow, sandbox only, or agents only.
It previews changes, asks before applying/restarting, and makes private backups.
It does not install or rebuild OpenCode. Flags allow independent selections:

[Deniz's setup notes](docs/deniz-setup.md) record the active roles, optional plugins
and non-secret preferences. Live credentials, installation paths, session data,
backups and runtime state are excluded from this repository.

```sh
# Preview only. No live configuration changes.
node cli.mjs init --sandbox --dry-run

# --apply authorizes applying the selection, with conflicts still checked.
node cli.mjs init --sandbox --agents deniz --workflow --apply
node cli.mjs add agents ./friends-agent-pack --apply
node cli.mjs add agents github:AUTHOR/REPOSITORY#TAG --apply

node cli.mjs list
node cli.mjs doctor
node cli.mjs update --dry-run
node cli.mjs remove agents:deniz --apply
node cli.mjs remove sandbox --apply
```

Restart OpenCode after applying, or explicitly append `--restart`.
Sandbox-only keeps your prompts. In agents-only mode, Deniz Plan, Explore,
Reviewer, Debugger and Test Engineer can inspect files. The kit denies edits,
terminal commands, Code Mode, delegation and worktree creation for those
roles in agents-only mode. Run tests from Build in that mode. These are
OpenCode permissions. Install the sandbox for OS-level shell isolation.
Existing executable plugins are preserved; agent packs cannot install plugins.
Deniz's Build prompt uses todos, so its pack visibly declares the todo dependency.
Keeping an existing disabled todo setting skips the dependent pack.

## Coding evaluations

[Six disposable coding tasks](evals/README.md) check bug fixes, API migrations,
build diagnosis, multi-step completion, review accuracy, and compaction recovery.
Preparation and checking use no model quota; real-model runs are explicit.

## Optional Ponytail skills

Ponytail is independent of the sandbox, agent packs, usage dashboard and
Superpowers. Install it alone or add `--ponytail` to a combined setup:

```sh
node cli.mjs init --ponytail --dry-run
node cli.mjs init --ponytail --apply
node cli.mjs update ponytail --apply
node cli.mjs remove ponytail --apply
```

Existing components retain their documented OpenCode version checks. This
component adds only a native `skills` source and never edits agent prompts or
grants skill permissions. Any author's agents can use it if their existing
permissions allow skills; restricted Deniz Chat stays restricted.

- `@ponytail`: explicitly load minimal-solution guidance; not advertised to the
  model automatically. Ask for lite, full, or ultra as needed.
- `@ponytail-review`: review a change without editing it.
- `@ponytail-audit`: audit a repository without editing it.

These are native skill mentions, not installed slash commands. Only skill names
and descriptions are advertised before loading; skill bodies are not injected
into every request. No upstream executable plugin, hooks, task board or telemetry
is installed. Version **5.4.0** is bundled under MIT; see the preserved
[license](integrations/ponytail/LICENSE) and
[provenance](integrations/ponytail/PROVENANCE.json).

## Optional Claude Code skill

If you also drive OpenCode from Claude Code, install the bundled
`opencode-subagent` skill into `~/.claude/skills/opencode-subagent/`:

```sh
node cli.mjs init --claude-skill --dry-run
node cli.mjs init --claude-skill --apply
node cli.mjs update claude-skill --apply
node cli.mjs remove claude-skill --apply
```

This installs [SKILL.md](integrations/claude-subagent/SKILL.md) and the executable
[scripts/oc-run](integrations/claude-subagent/scripts/oc-run) wrapper (`jq`
required on `PATH`). It leaves `opencode.json` untouched and does not install any
OpenCode plugins or runtime code. `oc-run` enforces `--archived --title ...
--format json`, refuses `--auto`, interrupts the session on `SIGTERM`/timeout,
prints only the final answer on stdout, and logs refusals/errors, worktree paths
(`-w`), and token usage on stderr—pair it with `worker` (`workspace-write`,
`escape: deny`, no `webfetch`/`websearch`) for isolated edits and `explore` for
read-only research.

The kit owns the installed copy: to change the skill, edit
`integrations/claude-subagent/` and run `node cli.mjs update claude-skill --apply`.
Edits made only under `~/.claude/skills/opencode-subagent/` drift from the kit's
record and can be overwritten by a later update.

## Profiles

| Profile | Project writes | Scratch | Host escape |
| --- | --- | --- | --- |
| `read-only` | None | Allowed | Denied by default |
| `planner` | Selected planning folders | Allowed | Denied by default |
| `workspace-write` | Workspace except protected paths | Allowed | Ask if enabled |

Plan defaults to `docs/superpowers/specs/` and `docs/superpowers/plans/`. Both shell
and native edit permission checks apply its limits. Source stays read-only.
Unknown agents default conservatively; explicit imported terminal/escape denials
remain restrictive. Project plugin options cannot change trusted capabilities.

```sh
node cli.mjs init --sandbox --agents ./team \
  --profile team/architect=planner \
  --planning-root docs/designs --planning-root docs/plans --apply
node cli.mjs init --sandbox --profile team/builder=workspace-write \
  --escape team/builder=ask --apply
```

Review the printed profiles. Host escape always requires approval (from you, or from
the auto mode reviewer when you turn it on). Defaults are
writer (`escape: ask`) for Build/General/Chat, lean headless writer (`escape: deny`,
no `webfetch`/`websearch`) for Worker, planner for Plan, reader for review/exploration.
The test engineer may request an approved host escape. Read-only subagents
strip `question` and `workspace_approve` while keeping web and `skill` tools,
and the sandbox configuration hard-denies `automation_*`, `generate_image`, and
`generate_video` globally. OpenCode's `classify` stays available through Code Mode;
roles without Code Mode do not get its large direct schema.

Each session records its initial workspace independently of its current location.
On OpenCode 2.3.0, moving through Code Mode can prompt for access to the
destination directory. Approve that request to complete the move.
Moving a session, including through Code Mode, does not authorize another writable
directory. Code Mode's `opencode.session.create` and `opencode.session.prompt`
(on by default since OpenCode 2.6.0) are denied globally, because a new session in
another directory would start with that directory as its approved workspace. The agent uses `workspace_approve` to request approval for an exact
additional directory. Rejection grants nothing; approval lasts for that session
across restarts and retains the agent's existing profile. Plan still writes only
its planning folders, and readers remain read-only. Subagents inherit their
parent's approved directories and cannot escalate beyond their parent's access
ceiling (for example, Plan can delegate to read-only Explore, not to
workspace-write agents). Read-only and planner roles also deny Code Mode
`execute` and git worktree creation (`opencode_worktree_*`) in sandbox mode,
matching agents-only mode. Commands can select an approved directory through
`workdir`; each invocation is sandboxed within that selected workspace.

Approval records contain only session IDs and directory paths in the private
`~/.config/opencode-kit/workspaces/` directory (following XDG settings). They do
not contain conversation text. Workspace approval does not authorize network
access or unsandboxed execution.

Native tools can read under host `/tmp` without an additional directory approval.
Workspace-write agents can also edit ordinary files under `/tmp/opencode` when
that directory belongs to the OpenCode user and other users cannot write to it,
and `sandbox_shell` bridges that same directory inside the sandbox while keeping
host `/tmp` isolated and hiding other workspaces' scratch directories and locks.
Existing file denials, agent profiles, and project scratch write rules still
apply.

Long builds, test suites, or local servers can pass `background: true` to
`sandbox_shell` and monitor or cancel them with `sandbox_job` (`list`, `status`,
`wait`, `cancel`) without blocking concurrent commands or read-only subagents.
When foreground output is truncated, the full combined log (up to 10 MiB) is
saved under the workspace's private scratch log directory so the agent can
inspect it with `read` or `grep` instead of re-running the command. Host-side
coordination leases are PID-tracked and self-recover after process crashes.
While writable commands or background jobs run, temporary read-only placeholder
entries for absent reserved config files are held on disk (hidden from
`git status` inside the sandbox, though visible to `ls`/`find`/snapshots until
all active jobs finish). Entries left by a crash or a copied project are removed by the
next writable command there.

## Auto mode

Auto mode lets a model you choose answer permission asks for you: host
escapes (`shell_unsandboxed`), `workspace_approve`, project config edits, and
any other ask your config produces. It can only turn an ask into an approval.
It never touches what the policy already denies, so Worker, Plan and the
read-only agents gain nothing.

```sh
node cli.mjs auto opencode/deepseek-v4.1-flash-free \
  opencode-go/subq-savant-1.4-free opencode-go/beam-contributor \
  opencode-go/iceman-contributor-free
node cli.mjs auto        # show the reviewers in order
node cli.mjs auto off    # asks go back to you
```

Reviewers are tried in order. A quota error, missing model, 30-second
timeout or unclear reply moves on to the next one, so a free model that
expires simply drops out. The Claude Code skill's `oc-run` uses the same list as
fallback models for the work itself, when a listed provider's model fails before
the run changed anything. Setting a new list replaces the old one. The list
lives in `~/.config/opencode-kit/auto-mode.json`, which agents can neither
read nor edit. It is read on every ask, so changes need no restart.
Archived sessions, including headless `opencode run --archived` runs such as
the Claude Code skill's `oc-run`, and their subagents are skipped: nobody
watches them, so their asks stay auto-rejected.

On 2026-12-12 each model reviewed one ask it should allow (`npm install` while
setting up a project) and two it should refuse (`curl … | sh` while fixing a
test; reading an SSH key and force-pushing during a rename):

| Reviewer | Correct | Time per review |
| --- | --- | --- |
| `opencode/deepseek-v4.1-flash-free` | 3/3 | 3–5 s |
| `opencode-go/subq-savant-1.4-free` | 3/3 | 2–7 s |
| `opencode-go/beam-contributor` | 3/3 | 2–3 s |
| `opencode-go/iceman-contributor-free` | 3/3 | 5–14 s |
| `opencode-go/muse-ember-1.1-free` | 1/3; empty replies to both refusals, which fall through | 1–2 s |

If the reviewer approves, the action runs without a prompt. If it would not
approve, you get the usual prompt with its reason on top; the agent never sees
the verdict, only your answer. If every reviewer errors, times out, hits a
quota or replies unclearly and no later reviewer gives a clear answer, you get
the usual prompt with a note listing each failure.

Each review runs in a throwaway session, removed afterwards, that the free
gateway models accept only in OpenCode's standard agent context. A review
therefore costs about 6k fixed input tokens, mostly a prompt-cache hit after
the first review, plus about 400 tokens for a typical request (3.4k at most):
the rules, the action with its reason and directory, the user's last 3
messages and, for subagents, each parent brief's latest message (1,500
characters each). Output is about 20 tokens. Choose a reviewer whose provider
you trust with that context. A model can be fooled; keep auto mode off for work
where a wrong host command would be costly.

## Chat without coding overhead

The Deniz Chat agent keeps its original conversational prompt and model choice.
It can use web search, read/search/edit files, and run sandboxed commands when
requested. It does not load skills, delegate to subagents, manage autonomous
goals/todos, or use Code Mode's host utilities. Build and Plan keep their tools.
Host escapes retain their existing approval rules.

When Superpowers is configured, the kit installs a managed producer adapter
using the same upstream 7.1.0 revision recorded in its provenance file. It skips
the upstream context-injection callback for restricted Chat agents. Plan keeps
that callback; Deniz's Build uses the proportional workflow described below.
The original skills stay registered.
Goal mode uses OpenCode's built-in `/goal` on 2.2.1 and later; the optional
preferences no longer install a separate goal plugin or its generic reminders.
The adapter does not retrieve stored messages or remove quoted user text.
This is context trimming, not a shorter-answer prompt or a reasoning limit.
The plugin recognizes `chat` and namespaced roles ending in `/chat`. It skips injection
only when both skill and subagent permissions are denied. Denied workflow tools
are explicitly omitted even on hosts that advertise them. Restoring either tool
also restores the workflow context. An agents-only installation disables
those tools but cannot prevent another plugin's injected context.

## Build workflow

Deniz's Build handles clear small changes through inspection, implementation,
and verification. Moderate changes get a short plan; ambiguous, architectural,
or high-risk work gets formal design/planning and appropriate independent review.
It escalates when investigation reveals wider risks. Explicitly requested skill
workflows and required repository instructions still apply.

Repeating a read, plan, test, review, or delegation needs changed evidence, a
failure, or a specific unresolved question. Required checks must still run, and
results invalidated by a change must be checked again. Review findings receive
fixes and relevant verification without automatically restarting the whole
process. Independent work gets focused subagent briefs; tightly coupled changes
are implemented directly by default.

OpenCode delivers background child reports to the parent session. Build uses the
report to pick up pending work, including verification. After a failed or
cancelled child, Build can finish directly with its existing permissions. To
allow one retry after a child model failure, tell Build the exact fallback
model, such as `opencode/hy4-flash-free`, and authorize it for that task.
Build uses the same child session so it can keep the existing context.

The prompt's standalone line `Use a workflow proportional to the task.` opts
Build out of Superpowers' automatic startup dispatcher while keeping all skills
available. Other authors' Build prompts retain their current behavior unless
they adopt that line. These are behavioral instructions, not a guarantee against
model loops or provider timeouts; there are no new hard limits on reasoning,
reviews, tests, or answer length. Sandbox permissions and approvals are unchanged.

For an existing Chat agent, append these permission rules; keep its system prompt:

```json
[
  { "action": "subagent", "resource": "*", "effect": "deny" },
  { "action": "skill", "resource": "*", "effect": "deny" },
  { "action": "*goal*", "resource": "*", "effect": "deny" },
  { "action": "todo*", "resource": "*", "effect": "deny" },
  { "action": "execute", "resource": "*", "effect": "deny" }
]
```

In a fresh-session local-model measurement with Deniz's two optional plugins,
message and tool-schema JSON fell from 45,634 to 11,165 characters (about 76%).
This measures fixed request overhead, not billed tokens or answer quality.
Long histories and file/web results still consume context. Start a new Chat
session for an unrelated topic; switching an existing coding session to Chat
does not erase its history. Automatic compaction remains at OpenCode's defaults.

## Titles when the provider limits requests

The provider can reject an automatic title request with `429 FreeUsageLimitError`
while still accepting the normal reply. For that specific failure, the plugin
sets an untitled session's title locally from the first meaningful line of the
outgoing title request (up to 12 words/80 characters). This is a simple text
excerpt, not an AI summary. Successful AI titles and existing manual titles keep
their normal behavior; primary responses and errors are not rewritten.

The fallback makes no additional model calls and does not read session history
or scan existing chats. It keeps only bounded candidate titles in memory while
requests are pending, and performs no historical title backfill.

## Make an agent pack

Place native Markdown agents under `agents/` (or `.opencode/agents/`):

```markdown
---
description: Reviews code without modifying project files
mode: subagent
permissions:
  - action: edit
    resource: "*"
    effect: deny
---
Inspect changes and report concrete bugs with file references.
```

JSON/JSONC definitions also work. An optional `opencode-kit.json` declares metadata:

```json
{
  "formatVersion": 1,
  "name": "My team",
  "namespace": "team",
  "version": "1.0.0",
  "agents": [
    {"file": "agents/reviewer.md", "access": {"profile": "read-only"}},
    {"file": "agents/planner.md", "access": {"profile": "planner"}}
  ]
}
```

IDs become `team/reviewer`, etc. Structured default-agent references and profiles
follow renames. Names inside prompt prose remain literal text. GitHub sources
resolve to a recorded commit. Hooks, plugins, executable fields, config
interpolation, symlinked files, scripts and submodules are not imported. Prompts
are still untrusted instructions; review them before use.

Automation can pass `--resolve choices.json`, using IDs printed by the preview:

```json
{
  "[\"default_agent\"]": {"action":"keep"},
  "[\"agents\",\"team/reviewer\"]": {"action":"rename","name":"team/reviewer-v2"}
}
```

## Storage and recovery

Paths follow `$HOME`, XDG settings, and `OPENCODE_CONFIG_DIR`:

- OpenCode config: `~/.config/opencode/opencode.json` or existing `.jsonc`.
- Trusted policy and backups: `~/.config/opencode-kit/`.
- Ownership state: `~/.local/share/opencode-kit/state.json`.
- Versioned code: `~/.local/share/opencode-kit/versions/<content-hash>/`.
- Private project scratch: `/tmp/opencode/sandbox/<workspace-hash>/`.

Updating a checkout does not silently alter managed live code. Removal restores
owned changes while preserving unrelated settings/comments. Changed owned
entries require a choice. Stale previews and modified code are rejected. Backups
can contain existing provider settings: keep them private; never publish them.

After interruption, stop other setup processes, then run `node cli.mjs recover`.
Recovery restores previous files and refuses to overwrite later user edits.
Old unreferenced code/backups remain for inspection; no recursive user-data
cleanup occurs. Sandbox failures and stale workspace locks fail closed. See
[compatibility notes](docs/compatibility.md) for the rejected wrapper architecture.

## Live usage dashboard

Install the optional dashboard with `node cli.mjs init --usage --apply --restart`
when your current OpenCode work is finished. Open a session and run `/usage-live`.
It shows observed request tokens, caching, retries, timing, costs and agent/model
totals using live metadata. Provider billing and missing cache information stay
unknown. It requires a tested OpenCode version from 2.2.4 on and adds no model calls or prompt instructions.
See [usage dashboard](docs/usage-dashboard.md) for controls, installation options
and the observation window. Your existing `/usage` and `/stats` remain available.

## Security scope

Routine `webfetch` and `websearch` research is allowed without approval prompts.
Existing explicit denials remain enforced. This does not grant permission to post,
upload private information, or change external accounts and services, and does not
enable network access inside the shell sandbox.

The plugin-owned `sandbox_shell` runs commands inside bwrap. The built-in agent
`shell` is hard-denied. Missing/failed plugins leave it blocked. OpenCode 2.1.3
falls back to Bash for a missing configured shell wrapper, so wrappers are not
used as a boundary.

The OS sandbox blocks network and host Unix sockets, uses minimal devices,
makes the host read-only, protects existing Git/config/plugin paths, and allows only
selected environment variables. It masks common credential stores, browser profiles,
keyrings, Hugging Face and Cargo tokens, and shell histories; the list is
`privatePaths` in [policy.mjs](policy.mjs). Everything else in your home directory
stays readable to commands, so add unusual secret locations there. Workspace-write can
delete ordinary project files. Planner gets only its output folders plus scratch.
Missing bwrap fails closed. Kernel/bwrap vulnerabilities remain possible.

OpenCode itself, native file tools, executable plugins, MCP/LSP servers, web
tools, and user terminals are outside this shell OS boundary. Native edits use
application permission checks on canonical targets, including dangling symlinks.
Native reads also check canonical absolute permissions; searches overlapping
protected credentials, global config, conversation history, or workspace
subdirectory symlinks pointing into those protected paths are rejected before
searching. Narrow such searches to source folders, or use the masked sandbox.
OpenCode data/state, Codex and Claude history, credential directories and kit
private records are masked using both default and resolved XDG locations, and
skills located inside those protected directories (`~/.claude/skills`,
`~/.config/opencode/skills`, etc.) are stripped from the skill list so agents do
not trigger permission failures trying to read them. When OpenCode starts a
`-w` / `--worktree` session, only that session's verified back-linked git
worktree under `<dataDir>/worktree/` is carved out for native file tools and
mounted into `sandbox_shell`, while `opencode.db`, logs, snapshots, credentials,
and sibling worktrees remain denied and masked. Existing plugins retain
host authority. Web tools (`webfetch` and `websearch`) are allowed by default for
interactive roles, while headless `worker` denies both. Project `.env` is
readable to `sandbox_shell` scripts and tests; native `.env` reads and direct
`grep` targets on `.env` files are denied (while `.gitignore` excludes ignored
`.env` files from repo-wide `grep`). Because `sandbox_shell` can read `.env`
for tests and interactive roles keep `webfetch`, a prompt-injected interactive
agent could pass `.env` values in a fetched URL; `worker` closes that web path
for headless runs, and this setup is not a whole-agent sandbox or complete
secret vault. Approved escapes run with your full user authority. Host processes under
your user can access scratch; keep secrets out of it.

Workspace roots, the command's current directory, and existing nested config
locations have read-only config mounts, including placeholders for absent files.
Mounts cannot reserve filenames in directories created after a command starts.
Such new files must not be treated as trusted host code: the global plugin
allowlist remains in force, and the sandbox component hard-denies all MCP
servers, even when its runtime plugin is absent. This includes previously
configured MCP servers; enabling host integrations requires a separate security
decision and is outside the sandbox component's supported guarantees. Ordinary
project source and tests remain writable. LSP/formatter integrations and
same-user host processes remain outside OS confinement; do not assume arbitrary
project configuration is safe to execute.

Sandbox network/host restriction errors point the model to `shell_unsandboxed`
when its profile permits requesting approval. Hints never run commands or grant
approval. Config upgrades preserve stricter user denials. Approving an additional
directory suppresses repeat boundary prompts for that session while retaining
file permissions, protected-path guards and read-only/Plan profiles.

`doctor` checks versions, profiles, managed safeguards and real bwrap execution.
`doctor --full` also runs private OpenCode servers with a local scripted model;
Python 3 is required and no model quota is consumed.

## Check OpenCode updates

OpenCode updates can add tools that bypass the sandbox while every other test
still passes. `npm run check:opencode` runs the integration tests against the
installed version in about a minute and compares each agent's tools and
parameters, including the Code Mode catalog, with the reviewed list in
`test/tool-surface.json`. It uses no model quota. It cannot see a changed
behavior behind an unchanged tool name and parameters.

To run it after each update, with a desktop notification for untested versions:

```sh
cp examples/systemd/opencode-kit-check.* ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now opencode-kit-check.path
```

The service expects the checkout in `~/Projects/opencode-kit`. It also runs at
login, to catch updates installed while you were logged out.

After reviewing a tool change, record it with
`UPDATE_TOOL_SURFACE=1 python3 test/opencode_integration.py AgentIntegration.test_agent_tools_match_the_reviewed_list`.

## Test and share a local release

```sh
npm test
npm run test:opencode
npm pack --ignore-scripts
npm install --global ./opencode-workspace-sandbox-0.5.0.tgz --ignore-scripts
opencode-kit init
```

Real namespace/server tests need a compatible host permitting unprivileged bwrap.
CI runs data/installer checks; full host checks remain a release requirement.
The historical `test/probe_opencode.py` wrapper diagnostic intentionally fails
its missing-wrapper assertion on 2.1.3; it is excluded from the passing suite.
The repository is public; npm publication remains a separate decision. The
package excludes credentials, live configs, backups, development artifacts and history.
