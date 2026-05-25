# Goal Runtime for Claude Code

## v3.5 Observable Runner

`goal` now shows observable progress even when Claude Code is quiet in headless mode. It watches `allowed_scope` file changes and the step result file, then prints concrete events such as created/modified files and result-file status. This is intended to make long goal steps feel less like a black box.

Example output:

```text
[Progress] Observable runner enabled. Watching allowed_scope changes and result file.
[Files] created: pdf-ocr/pom.xml
[Files] created: pdf-ocr/src/main/java/com/pdfocr/Main.java
[Result] created: .goal-runtime/tmp/goal-result-xxx.json (932 bytes)
[Progress] step 1/20 | running 24s | phase=Inspect | result=waiting | log=.goal-runtime/run.log
```

Relevant settings:

```bash
goal config set progress.observableRunner true
goal config set progress.watchFileChanges true
goal config set progress.watchResultFile true
```

## v3.4 Live Terminal Output

`goal` now defaults to live terminal passthrough for Claude Code. This means you can see Claude Code's concrete actions, command execution, and observable progress directly instead of only heartbeat lines. The final machine-readable result is written by Claude Code to `.goal-runtime/tmp/goal-result-*.json`, then Goal Runtime reads it and updates `status.json`.

To disable live terminal passthrough and return to stream-json parsing:

```bash
goal config set progress.liveTerminal false
```


A lightweight Goal Runtime wrapper for Claude Code.

Version 3.5 adds observable runner progress. Version 3.3 fixed dependency policy execution: `dependencies.autoInstall` now overrides dependency-related stop conditions in the goal prompt. Missing dependencies are no longer treated as hard blockers when they can be installed under policy.

It provides:

- `plan "需求"`: generate a fixed-format `.goal-runtime/plan.json`
- `plan revise "修改要求"`: partially revise the current plan
- `goal`: execute/resume the current plan using Claude Code
- `goal ui`: local lightweight UI for request + image references
- `goal doctor`: environment resolver and diagnostics
- settings-driven behavior using `.goal-runtime/settings.jsonc`

## Requirements

- Node.js 18+
- Claude Code CLI installed and authenticated

Install Claude Code if needed:

```bash
npm install -g @anthropic-ai/claude-code
```

## Install from local package

```bash
npm install -g .
```

After publishing:

```bash
npm install -g @seekstars/goal-runtime-claude-code
```

## Quick start

```bash
cd /path/to/project
goal doctor
plan "写一个 win 平台的日历提醒项目"
goal
```

## Plan revision

```bash
plan revise "不要用 Flask，改成 Electron + TypeScript，只保留月视图"
plan show
plan validate
goal --fresh
```

## Settings

Create a project settings file:

```bash
goal config init
```

This writes:

```text
.goal-runtime/settings.jsonc
```

The config file contains comments explaining every field.

Priority order:

1. CLI flags
2. environment variables, such as `GOAL_AGENT_BIN`
3. `.goal-runtime/settings.local.jsonc`
4. `.goal-runtime/settings.jsonc`
5. `~/.goal-runtime/settings.jsonc`
6. built-in defaults

View merged settings:

```bash
goal config show
```

Set one value:

```bash
goal config set dependencies.autoInstall ask
goal config set execution.mode long
goal config set agent.permissionMode auto
```

## Dependency policy

Dependency behavior is configured in settings, not by long command flags.

```jsonc
{
  "dependencies": {
    // "off": missing dependency blocks immediately.
    // "ask": ask/return suggested commands before system-level installs.
    // "auto": allow Claude Code to install low-risk dependencies within permission rules.
    "autoInstall": "ask"
  }
}
```

## UI

```bash
goal ui
```

Then open the shown local URL. It supports:

- request caching
- image upload
- drag and drop
- paste screenshot with Ctrl+V
- visual reference cache under `.goal-runtime/visual.json`

## Windows notes

This package tries to resolve Claude Code automatically across:

- `claude.exe`
- `claude.cmd`
- `claude.ps1`
- npm global install directory
- `APPDATA\npm\node_modules\@anthropic-ai\claude-code\bin\claude.exe`

Run:

```powershell
goal doctor
```

If auto-detection fails:

```powershell
goal config set agent.bin "C:\Users\you\AppData\Roaming\npm\node_modules\@anthropic-ai\claude-code\bin\claude.exe"
```

## Publish

```bash
npm login
npm pack --dry-run
npm publish --access public
```

## v2.8 note: editing settings

Use:

```bash
goal config edit
```

It opens `.goal-runtime/settings.jsonc`. If the file does not exist, it creates it from the documented template first.

You can also use:

```bash
goal config edit --user
```

to edit the user-level `~/.goal-runtime/settings.jsonc`.


## v3.0 note

This release fixes Claude Code CLI stdin warnings by launching Claude Code with stdin ignored (`stdio: ['ignore', 'pipe', 'pipe']`). It also defaults plan generation to `agent.planPermissionMode = "default"` to avoid Claude Code internal Plan approval text replacing JSON output.


## v3.2 Live Claude Output

`goal` now tries to run Claude Code with `--output-format stream-json --verbose --include-partial-messages` and renders visible assistant/tool output while a step is running. This does not expose hidden reasoning; it only streams Claude Code visible output/events. Disable with `goal config set progress.streamClaudeOutput false`.
