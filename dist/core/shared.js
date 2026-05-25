import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync, spawn } from 'node:child_process';

export const VERSION = '3.5.0';
export const RUNTIME_DIR = '.goal-runtime';

export function nowIso() { return new Date().toISOString(); }
export function safeTs() { return nowIso().replace(/[:.]/g, '-'); }
export function cwdProject(explicit) { return path.resolve(explicit || process.cwd()); }
export function runtimeDir(project) { return path.join(project, RUNTIME_DIR); }
export function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }
export function readText(file, fallback = '') { try { return fs.readFileSync(file, 'utf8'); } catch { return fallback; } }
export function writeText(file, text) { ensureDir(path.dirname(file)); fs.writeFileSync(file, text, 'utf8'); }
export function exists(file) { return fs.existsSync(file); }
export function readJson(file, fallback = null) {
  try { return JSON.parse(readText(file)); } catch { return fallback; }
}
export function writeJson(file, obj) { writeText(file, JSON.stringify(obj, null, 2)); }
export function hashText(text) { return crypto.createHash('sha256').update(text).digest('hex').slice(0, 12); }
export function hashFile(file) { return hashText(readText(file)); }
export function rel(project, p) { try { return path.relative(project, p) || '.'; } catch { return p; } }

export function stripJsonComments(s) {
  let out = '';
  let inStr = false, quote = '', escaped = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i], n = s[i+1];
    if (inStr) {
      out += c;
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === quote) inStr = false;
      continue;
    }
    if (c === '"' || c === "'") { inStr = true; quote = c; out += c; continue; }
    if (c === '/' && n === '/') { while (i < s.length && s[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && n === '*') { i += 2; while (i < s.length && !(s[i] === '*' && s[i+1] === '/')) i++; i++; continue; }
    out += c;
  }
  return out;
}

export function readJsonc(file, fallback = null) {
  try { return JSON.parse(stripJsonComments(readText(file))); } catch { return fallback; }
}

export function deepMerge(a, b) {
  if (!isObj(a)) return clone(b);
  if (!isObj(b)) return clone(a);
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (isObj(v) && isObj(out[k])) out[k] = deepMerge(out[k], v);
    else out[k] = clone(v);
  }
  return out;
}
function isObj(x) { return x && typeof x === 'object' && !Array.isArray(x); }
function clone(x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }

export const defaultSettings = {
  agent: {
    bin: 'auto',
    permissionMode: 'auto',
    planPermissionMode: 'default',
    fallbackPermissionMode: 'acceptEdits'
  },
  execution: {
    mode: 'safe',
    maxSteps: 20,
    maxMinutes: 120,
    long: { maxSteps: 80, maxMinutes: 480 },
    untilDone: { maxSteps: 200, maxMinutes: 1440 },
    maxNoProgressRounds: 3,
    maxVerificationFailures: 3
  },
  dependencies: {
    autoInstall: 'ask',
    allowedPackageManagers: ['npm', 'pip', 'winget', 'maven', 'gradle'],
    requireApprovalFor: ['winget', 'globalInstall', 'systemPackages'],
    denyCommands: ['curl | sh', 'Invoke-WebRequest | Invoke-Expression', 'rm -rf', 'del /s /q']
  },
  plan: {
    previewAfterGenerate: true,
    previewAfterRevise: true,
    archiveBeforeRevise: true,
    requireFreshWhenExecuted: true
  },
  ui: {
    port: 17860,
    openBrowser: true,
    cacheForm: true
  },
  logging: {
    level: 'normal',
    jsonl: true,
    writeRunLog: true
  },
  progress: {
    enabled: true,
    observableRunner: true,
    watchFileChanges: true,
    watchResultFile: true,
    // Run Claude Code with inherited terminal stdio and ask it to write the final JSON result to a file.
    // This usually gives the most concrete live output on Windows/macOS/Linux.
    liveTerminal: true,
    heartbeatSeconds: 12,
    showLogPath: true,
    showSilentSeconds: true,
    // Stream Claude Code visible output in headless mode using stream-json when supported.
    streamClaudeOutput: true,
    outputFormat: 'stream-json',
    includePartialMessages: true
  }
};

export function settingsTemplate() {
  return `{
  // Goal Runtime settings. JSONC is supported: comments are allowed.
  // Priority order: CLI flags > environment variables > .goal-runtime/settings.local.jsonc > .goal-runtime/settings.jsonc > ~/.goal-runtime/settings.jsonc > defaults.

  "agent": {
    // "auto" means: search Claude Code automatically across Windows/macOS/Linux.
    // You can also set an absolute path, e.g. "C:\\\\Users\\\\you\\\\AppData\\\\Roaming\\\\npm\\\\node_modules\\\\@anthropic-ai\\\\claude-code\\\\bin\\\\claude.exe".
    "bin": "auto",

    // Permission mode used by goal execution. Common values: "auto", "acceptEdits", "default", "bypassPermissions".
    // Actual support depends on your Claude Code version.
    "permissionMode": "auto",

    // Permission mode used by plan generation. Use "default" to avoid Claude Code internal Plan approval flow.
    "planPermissionMode": "default",

    // Fallback if your Claude Code build does not support the preferred execution mode.
    "fallbackPermissionMode": "acceptEdits"
  },

  "execution": {
    // Default execution mode. Values: "safe", "long", "untilDone".
    "mode": "safe",

    // Safe mode budget: normal daily work.
    "maxSteps": 20,
    "maxMinutes": 120,

    // Long mode budget: larger feature/refactor tasks.
    "long": {
      "maxSteps": 80,
      "maxMinutes": 480
    },

    // Until-done mode still has hard safety limits. Do not make this truly infinite.
    "untilDone": {
      "maxSteps": 200,
      "maxMinutes": 1440
    },

    // Stop if Claude Code keeps reporting no meaningful progress.
    "maxNoProgressRounds": 3,

    // Stop after repeated verification failures.
    "maxVerificationFailures": 3
  },

  "dependencies": {
    // Dependency handling policy:
    // - "off": missing dependency blocks immediately.
    // - "ask": ask/return suggested install commands before system-level installs.
    // - "auto": allow Claude Code to install low-risk dependencies within permission rules.
    "autoInstall": "ask",

    // Package managers Claude Code may consider.
    "allowedPackageManagers": ["npm", "pip", "winget", "maven", "gradle"],

    // Require extra caution/user approval for these categories.
    "requireApprovalFor": ["winget", "globalInstall", "systemPackages"],

    // Commands/patterns that should never be used by Goal Runtime prompts.
    "denyCommands": ["curl | sh", "Invoke-WebRequest | Invoke-Expression", "rm -rf", "del /s /q"]
  },

  "plan": {
    // Print plan preview after plan generation.
    "previewAfterGenerate": true,

    // Print plan preview after plan revise.
    "previewAfterRevise": true,

    // Save previous plan before revise.
    "archiveBeforeRevise": true,

    // If goal already started, plan revise requires --fresh or --archive.
    "requireFreshWhenExecuted": true
  },

  "ui": {
    // Local Goal UI port.
    "port": 17860,

    // Open browser automatically after goal ui starts.
    "openBrowser": true,

    // Cache request/visual form data under .goal-runtime/.
    "cacheForm": true
  },

  "logging": {
    // Values: "quiet", "normal", "verbose".
    "level": "normal",

    // Write structured events to .goal-runtime/events.jsonl.
    "jsonl": true,

    // Write human-readable execution log to .goal-runtime/run.log.
    "writeRunLog": true
  },

  "progress": {
    // Enable Goal Runtime's own observable runner progress.
    // This does not rely on Claude Code streaming output. It watches allowed_scope file changes and the result file.
    "observableRunner": true,

    // Watch allowed_scope for newly created/modified/deleted files during each goal step.
    "watchFileChanges": true,

    // Watch .goal-runtime/tmp/goal-result-*.json and print when it appears/changes.
    "watchResultFile": true,

    // Show a heartbeat while Claude Code is working silently.
    // This is useful because Claude Code may not stream detailed tool progress in non-interactive CLI mode.
    "enabled": true,

    // Use live terminal passthrough for Claude Code output.
    // true  = show Claude Code's concrete terminal output directly; final JSON is read from a result file.
    // false = use stream-json parsing + heartbeat fallback.
    "liveTerminal": true,

    // Seconds between heartbeat messages during a running goal step.
    "heartbeatSeconds": 12,

    // Print .goal-runtime/run.log path in heartbeat messages.
    "showLogPath": true,

    // Print how long there has been no new Claude output.
    "showSilentSeconds": true,

    // Try to show Claude Code visible output while it is running.
    // Uses: claude -p --output-format stream-json --verbose --include-partial-messages
    // Disable if your Claude Code version does not support stream-json.
    "streamClaudeOutput": true,
    "outputFormat": "stream-json",
    "includePartialMessages": true
  }
}
`;
}

export function userSettingsPath() { return path.join(os.homedir(), '.goal-runtime', 'settings.jsonc'); }
export function projectSettingsPath(project) { return path.join(runtimeDir(project), 'settings.jsonc'); }
export function localSettingsPath(project) { return path.join(runtimeDir(project), 'settings.local.jsonc'); }

export function loadSettings(project, cli = {}) {
  let settings = clone(defaultSettings);
  const sources = [];
  const user = userSettingsPath();
  const projectFile = projectSettingsPath(project);
  const local = localSettingsPath(project);
  for (const f of [user, projectFile, local]) {
    if (exists(f)) {
      const obj = readJsonc(f, null);
      if (obj) { settings = deepMerge(settings, obj); sources.push(f); }
    }
  }
  if (process.env.GOAL_AGENT_BIN) settings.agent.bin = process.env.GOAL_AGENT_BIN;
  if (cli.agentBin) settings.agent.bin = cli.agentBin;
  if (cli.permissionMode) settings.agent.permissionMode = cli.permissionMode;
  if (cli.maxSteps) settings.execution.maxSteps = Number(cli.maxSteps);
  if (cli.maxMinutes) settings.execution.maxMinutes = Number(cli.maxMinutes);
  return { settings, sources };
}

export function ensureProjectRuntime(project) { ensureDir(runtimeDir(project)); }
export function planFile(project) { return path.join(runtimeDir(project), 'plan.json'); }
export function statusFile(project) { return path.join(runtimeDir(project), 'status.json'); }
export function requestFile(project) { return path.join(runtimeDir(project), 'request.json'); }
export function visualFile(project) { return path.join(runtimeDir(project), 'visual.json'); }
export function tmpDir(project) { return path.join(runtimeDir(project), 'tmp'); }
export function eventsFile(project) { return path.join(runtimeDir(project), 'events.jsonl'); }
export function runLogFile(project) { return path.join(runtimeDir(project), 'run.log'); }
export function assetsDir(project) { return path.join(runtimeDir(project), 'assets'); }
export function historyDir(project) { return path.join(runtimeDir(project), 'history'); }

export function appendEvent(project, event) {
  const line = JSON.stringify({ time: nowIso(), ...event }) + '\n';
  writeText(eventsFile(project), readText(eventsFile(project)) + line);
}
export function appendRunLog(project, text) {
  writeText(runLogFile(project), readText(runLogFile(project)) + text + '\n');
}

export function findJsonObject(text) {
  if (!text) return null;
  let t = text.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  const direct = tryParse(t); if (direct) return direct;
  const start = t.indexOf('{');
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < t.length; i++) {
    const c = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else {
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) return tryParse(t.slice(start, i + 1));
      }
    }
  }
  return null;
}
function tryParse(s) { try { return JSON.parse(s); } catch { return null; } }

export function validatePlan(plan) {
  const errors = [];
  if (!plan || typeof plan !== 'object') return ['Plan is not an object'];
  for (const k of ['title','objective','project_path','allowed_scope','forbidden_scope','phases','acceptance_criteria','verification_commands','stop_conditions']) {
    if (!(k in plan)) errors.push(`Missing required field: ${k}`);
  }
  if (!Array.isArray(plan.allowed_scope) || plan.allowed_scope.length === 0) errors.push('allowed_scope must be a non-empty array');
  if (!Array.isArray(plan.forbidden_scope)) errors.push('forbidden_scope must be an array');
  if (!Array.isArray(plan.phases) || plan.phases.length < 2) errors.push('phases must contain at least 2 phases');
  if (Array.isArray(plan.phases)) {
    plan.phases.forEach((p, i) => {
      if (!p.name) errors.push(`phases[${i}].name missing`);
      if (!Array.isArray(p.tasks) || p.tasks.length === 0) errors.push(`phases[${i}].tasks must be non-empty`);
      if (!p.done_condition) errors.push(`phases[${i}].done_condition missing`);
    });
  }
  if (!Array.isArray(plan.acceptance_criteria) || plan.acceptance_criteria.length === 0) errors.push('acceptance_criteria must be non-empty');
  if (!Array.isArray(plan.verification_commands)) errors.push('verification_commands must be an array');
  if (!Array.isArray(plan.stop_conditions) || plan.stop_conditions.length === 0) errors.push('stop_conditions must be non-empty');
  return errors;
}

export function archiveCurrent(project, label='archive') {
  const rt = runtimeDir(project);
  if (!exists(rt)) return null;
  const dest = path.join(historyDir(project), `${safeTs()}-${label}`);
  ensureDir(dest);
  for (const name of ['plan.json','status.json','events.jsonl','run.log','request.json','visual.json']) {
    const src = path.join(rt, name);
    if (exists(src)) fs.copyFileSync(src, path.join(dest, name));
  }
  return dest;
}

export function printPlanPreview(project, plan, label='Plan generated / revised') {
  const file = planFile(project);
  const h = exists(file) ? hashFile(file) : hashText(JSON.stringify(plan));
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(label);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`Title: ${plan.title}`);
  console.log(`Plan file: ${file}`);
  console.log(`Plan hash: ${h}`);
  console.log('\nObjective:');
  console.log(`  ${plan.objective}`);
  console.log('\nAllowed scope:');
  for (const x of plan.allowed_scope || []) console.log(`  - ${x}`);
  console.log('\nForbidden scope:');
  for (const x of plan.forbidden_scope || []) console.log(`  - ${x}`);
  console.log('\nPhases:');
  (plan.phases || []).forEach((p, i) => {
    console.log(`  ${i+1}. ${p.name}`);
    for (const t of p.tasks || []) console.log(`     - ${t}`);
    if (p.done_condition) console.log(`     Done: ${p.done_condition}`);
  });
  console.log('\nAcceptance criteria:');
  for (const x of plan.acceptance_criteria || []) console.log(`  - ${x}`);
  console.log('\nVerification commands:');
  for (const x of plan.verification_commands || []) console.log(`  - ${x}`);
  console.log('\nStop conditions:');
  for (const x of plan.stop_conditions || []) console.log(`  - ${x}`);
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('How to adjust this plan');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('Partially revise the plan:');
  console.log('  plan revise "把 Flask 改成 Electron + TypeScript，只保留月视图"');
  console.log('\nManually edit the plan:');
  console.log('  plan edit');
  console.log('\nShow this plan again:');
  console.log('  plan show');
  console.log('\nValidate after manual edits:');
  console.log('  plan validate');
  console.log('\nRun the goal:');
  console.log('  goal');
  console.log('\nMore budget:');
  console.log('  goal --long');
  console.log('\nRestart from current plan:');
  console.log('  goal --fresh');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
}

export function printPlanOutline(project, plan, budget) {
  console.log(`Goal: ${plan.title}`);
  console.log(`Plan: ${planFile(project)}`);
  console.log(`Budget: ${budget.maxSteps} steps / ${budget.maxMinutes} minutes`);
  console.log('');
  console.log('Plan outline:');
  (plan.phases || []).forEach((p, i) => {
    const summary = (p.tasks || []).slice(0, 2).join('；');
    console.log(`  ${i+1}. ${p.name} — ${summary || p.done_condition || ''}`);
  });
  console.log('');
}

export function renderGoalResult(result) {
  if (!result || typeof result !== 'object') return;
  const status = result.status || 'unknown';
  const isBlockedLike = status === 'blocked' || status === 'needs_approval';
  if (isBlockedLike) {
    console.log(`[Goal] ${status}`);
    if (result.current_phase) console.log(`Phase: ${result.current_phase}`);
    if (result.completed_step) console.log(`Completed: ${result.completed_step}`);
    const missing = result.missing_dependencies || result.dependencies_missing || [];
    if (Array.isArray(missing) && missing.length) {
      console.log('\nMissing dependencies:');
      for (const x of missing) console.log(`  - ${typeof x === 'string' ? x : JSON.stringify(x)}`);
    }
    const installs = result.install_commands || result.suggested_install_commands || [];
    if (Array.isArray(installs) && installs.length) {
      console.log('\nSuggested install commands:');
      for (const x of installs) console.log(`  ${x}`);
    }
    if (Array.isArray(result.verification_results) && result.verification_results.length) {
      console.log('\nChecks:'); for (const x of result.verification_results) console.log(`  - ${x}`);
    }
    if (Array.isArray(result.open_issues) && result.open_issues.length) {
      console.log('\nOpen issues:'); for (const x of result.open_issues) console.log(`  - ${x}`);
    }
    if (result.next_step) console.log(`\nNext: ${result.next_step}`);
    return;
  }
  console.log(`[Goal] status: ${status}`);
  if (result.current_phase) console.log(`Phase: ${result.current_phase}`);
  if (result.completed_step) console.log(`Completed: ${result.completed_step}`);
  if (Array.isArray(result.changed_files) && result.changed_files.length) {
    console.log('Changed files:'); for (const x of result.changed_files) console.log(`  - ${x}`);
  }
  if (Array.isArray(result.verification_results) && result.verification_results.length) {
    console.log('Verification:'); for (const x of result.verification_results) console.log(`  - ${x}`);
  }
  if (result.next_step) console.log(`Next: ${result.next_step}`);
}

export function parseArgs(argv) {
  const flags = {}; const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (key.includes('=')) { const [k, v] = key.split(/=(.*)/s); flags[k] = v; }
      else if (i + 1 < argv.length && !argv[i+1].startsWith('--')) flags[key] = argv[++i];
      else flags[key] = true;
    } else pos.push(a);
  }
  return { flags, pos };
}

function splitPathEnv() { return (process.env.PATH || '').split(path.delimiter).filter(Boolean); }
function fileExecutable(p) { return exists(p); }

export function resolveAgent(project, settings, explicit) {
  const candidates = [];
  const add = (p, source) => { if (p && !candidates.some(c => c.path === p)) candidates.push({ path: p, source }); };
  const wanted = explicit || settings.agent?.bin || process.env.GOAL_AGENT_BIN || 'auto';
  if (wanted && wanted !== 'auto') add(wanted, explicit ? '--agent-bin' : 'settings/env');
  for (const dir of splitPathEnv()) {
    if (process.platform === 'win32') {
      for (const name of ['claude.exe','claude.cmd','claude.ps1','claude','cc.exe','cc.cmd','cc.ps1','cc']) add(path.join(dir, name), 'PATH');
    } else {
      for (const name of ['claude','cc']) add(path.join(dir, name), 'PATH');
    }
  }
  const npmPrefix = spawnSync('npm', ['config','get','prefix'], { encoding: 'utf8', shell: process.platform === 'win32' }).stdout?.trim();
  if (npmPrefix) {
    if (process.platform === 'win32') {
      add(path.join(npmPrefix, 'claude.cmd'), 'npm prefix');
      add(path.join(npmPrefix, 'claude.ps1'), 'npm prefix');
      add(path.join(npmPrefix, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'), 'npm prefix real exe');
    } else {
      add(path.join(npmPrefix, 'bin', 'claude'), 'npm prefix');
      add(path.join(npmPrefix, 'bin', 'cc'), 'npm prefix');
    }
  }
  if (process.platform === 'win32') {
    const app = process.env.APPDATA;
    if (app) {
      add(path.join(app, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'), 'APPDATA real exe');
      add(path.join(app, 'npm', 'claude.cmd'), 'APPDATA');
      add(path.join(app, 'npm', 'claude.ps1'), 'APPDATA');
    }
  } else {
    add('/opt/homebrew/bin/claude', 'homebrew');
    add('/usr/local/bin/claude', 'common');
    add(path.join(os.homedir(), '.local', 'bin', 'claude'), 'local bin');
    add(path.join(os.homedir(), '.volta', 'bin', 'claude'), 'volta');
  }
  const checked = [];
  for (const c of candidates) {
    checked.push(c);
    if (!fileExecutable(c.path)) continue;
    const resolved = normalizeClaudePath(c.path);
    if (resolved && fileExecutable(resolved.path)) return { ...resolved, source: `${c.source} -> ${resolved.source || 'normalized'}`, candidates: checked };
    return { path: c.path, kind: kindOf(c.path), source: c.source, candidates: checked };
  }
  return { error: 'Claude Code executable not found', candidates: checked };
}
function kindOf(p) { return path.extname(p).toLowerCase().replace('.', '') || 'bin'; }
function normalizeClaudePath(p) {
  if (process.platform !== 'win32') return { path: p, kind: 'bin', source: 'direct' };
  const ext = path.extname(p).toLowerCase();
  const dir = path.dirname(p);
  const base = path.basename(p).toLowerCase();
  const realFromNpm = path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
  if ((base === 'claude.ps1' || base === 'claude.cmd' || base === 'claude') && exists(realFromNpm)) return { path: realFromNpm, kind: 'exe', source: 'resolved npm shim' };
  if (ext === '.ps1') {
    const content = readText(p);
    const m = content.match(/node_modules[\\/]@anthropic-ai[\\/]claude-code[\\/]bin[\\/]claude\.exe/i);
    if (m && exists(realFromNpm)) return { path: realFromNpm, kind: 'exe', source: 'parsed ps1 shim' };
    return { path: p, kind: 'ps1', source: 'powershell shim' };
  }
  if (ext === '.cmd') {
    if (exists(realFromNpm)) return { path: realFromNpm, kind: 'exe', source: 'resolved cmd shim' };
    return { path: p, kind: 'cmd', source: 'cmd shim' };
  }
  return { path: p, kind: ext === '.exe' ? 'exe' : kindOf(p), source: 'direct' };
}

export function runAgent({ project, settings, promptFile, mode, agentBin, echo = false, permissionModeOverride = undefined }) {
  const agent = resolveAgent(project, settings, agentBin);
  if (agent.error) {
    const msg = `Claude Code not found. Run: npm install -g @anthropic-ai/claude-code or set GOAL_AGENT_BIN / --agent-bin.`;
    return { code: 127, stdout: '', stderr: msg, agent };
  }
  const permission = permissionModeOverride !== undefined ? permissionModeOverride : (mode === 'plan' ? settings.agent.planPermissionMode : settings.agent.permissionMode);
  const prompt = `Read this prompt file and follow its instructions exactly: ${promptFile}`;
  let cmd = agent.path;
  let args = ['-p', prompt];
  if (permission && permission !== 'default' && permission !== 'none' && permission !== 'off') args.push('--permission-mode', permission);
  let opts = { cwd: project, encoding: 'utf8', env: process.env, maxBuffer: 1024 * 1024 * 20, stdio: ['ignore', 'pipe', 'pipe'] };
  if (process.platform === 'win32' && agent.kind === 'cmd') {
    args = ['/d','/s','/c', quoteCmd(cmd), ...args.map(String)]; cmd = 'cmd.exe'; opts.shell = false;
  } else if (process.platform === 'win32' && agent.kind === 'ps1') {
    args = ['-NoProfile','-ExecutionPolicy','Bypass','-File', cmd, ...args]; cmd = 'powershell.exe'; opts.shell = false;
  }
  const res = spawnSync(cmd, args, opts);
  if (echo && res.stdout) process.stdout.write(res.stdout);
  if (echo && res.stderr) process.stderr.write(res.stderr);
  return { code: res.status ?? (res.error ? 1 : 0), stdout: res.stdout || '', stderr: res.stderr || (res.error ? String(res.error.message) : ''), error: res.error, agent };
}
function quoteCmd(s) { return /\s/.test(s) ? `"${s}"` : s; }

export function runAgentStreaming({ project, settings, promptFile, mode, agentBin, onData, permissionModeOverride = undefined }) {
  return new Promise((resolve) => {
    const agent = resolveAgent(project, settings, agentBin);
    if (agent.error) return resolve({ code: 127, stdout: '', stderr: 'Claude Code not found', agent });
    const permission = permissionModeOverride !== undefined ? permissionModeOverride : (mode === 'plan' ? settings.agent.planPermissionMode : settings.agent.permissionMode);
    const prompt = `Read this prompt file and follow its instructions exactly: ${promptFile}`;
    let cmd = agent.path;
    let args = ['-p', prompt];
    if (settings.progress?.streamClaudeOutput !== false && (settings.progress?.outputFormat || 'stream-json') === 'stream-json') {
      args.push('--output-format', 'stream-json', '--verbose');
      if (settings.progress?.includePartialMessages !== false) args.push('--include-partial-messages');
    }
    if (permission && permission !== 'default' && permission !== 'none' && permission !== 'off') args.push('--permission-mode', permission);
    const opts = { cwd: project, env: process.env, windowsHide: false, stdio: ['ignore', 'pipe', 'pipe'] };
    if (process.platform === 'win32' && agent.kind === 'cmd') { args = ['/d','/s','/c', quoteCmd(cmd), ...args.map(String)]; cmd = 'cmd.exe'; }
    else if (process.platform === 'win32' && agent.kind === 'ps1') { args = ['-NoProfile','-ExecutionPolicy','Bypass','-File', cmd, ...args]; cmd = 'powershell.exe'; }
    const child = spawn(cmd, args, opts);
    let stdout = '', stderr = '';
    child.stdout.on('data', d => { const s = d.toString(); stdout += s; onData?.('stdout', s); });
    child.stderr.on('data', d => { const s = d.toString(); stderr += s; onData?.('stderr', s); });
    child.on('error', err => resolve({ code: 1, stdout, stderr: stderr + err.message, error: err, agent }));
    child.on('close', code => resolve({ code: code ?? 0, stdout, stderr, agent }));
  });
}




export function runAgentTerminal({ project, settings, promptFile, mode, agentBin, permissionModeOverride = undefined }) {
  return new Promise((resolve) => {
    const agent = resolveAgent(project, settings, agentBin);
    if (agent.error) return resolve({ code: 127, stdout: '', stderr: 'Claude Code not found', agent });
    const permission = permissionModeOverride !== undefined ? permissionModeOverride : (mode === 'plan' ? settings.agent.planPermissionMode : settings.agent.permissionMode);
    const prompt = `Read this prompt file and follow its instructions exactly: ${promptFile}`;
    let cmd = agent.path;
    let args = ['-p', prompt];
    if (permission && permission !== 'default' && permission !== 'none' && permission !== 'off') args.push('--permission-mode', permission);
    const opts = { cwd: project, env: process.env, windowsHide: false, stdio: ['ignore', 'inherit', 'inherit'] };
    if (process.platform === 'win32' && agent.kind === 'cmd') { args = ['/d','/s','/c', quoteCmd(cmd), ...args.map(String)]; cmd = 'cmd.exe'; }
    else if (process.platform === 'win32' && agent.kind === 'ps1') { args = ['-NoProfile','-ExecutionPolicy','Bypass','-File', cmd, ...args]; cmd = 'powershell.exe'; }
    const child = spawn(cmd, args, opts);
    child.on('error', err => resolve({ code: 1, stdout: '', stderr: err.message, error: err, agent }));
    child.on('close', code => resolve({ code: code ?? 0, stdout: '', stderr: '', agent }));
  });
}

export function createClaudeStreamRenderer({ project, settings }) {
  const useJson = settings.progress?.streamClaudeOutput !== false && (settings.progress?.outputFormat || 'stream-json') === 'stream-json';
  let lineBuffer = '';
  let textOutput = '';
  const lastTextById = new Map();
  const printedTools = new Set();
  function write(s, stream='stdout') {
    if (!s) return;
    if (stream === 'stderr') process.stderr.write(s); else process.stdout.write(s);
    appendRunLog(project, s.endsWith('\n') ? s.slice(0, -1) : s);
  }
  function addText(s) {
    if (!s) return;
    textOutput += s;
    write(s);
  }
  function extractTextParts(value, out=[]) {
    if (!value) return out;
    if (typeof value === 'string') return out;
    if (Array.isArray(value)) { for (const x of value) extractTextParts(x, out); return out; }
    if (typeof value !== 'object') return out;
    if (value.type === 'text' && typeof value.text === 'string') out.push(value.text);
    if (value.delta && typeof value.delta.text === 'string') out.push(value.delta.text);
    if (typeof value.text === 'string' && (value.type === 'text_delta' || value.type === 'content_block_delta')) out.push(value.text);
    for (const k of ['content','message','delta','partial','result']) extractTextParts(value[k], out);
    return out;
  }
  function maybePrintToolEvent(ev) {
    const blocks = [];
    if (ev?.message?.content) blocks.push(...(Array.isArray(ev.message.content) ? ev.message.content : [ev.message.content]));
    if (ev?.content) blocks.push(...(Array.isArray(ev.content) ? ev.content : [ev.content]));
    for (const b of blocks) {
      if (b && b.type === 'tool_use') {
        const id = b.id || `${b.name}:${JSON.stringify(b.input || {}).slice(0,60)}`;
        if (!printedTools.has(id)) { printedTools.add(id); write(`\n[Claude tool] ${b.name || 'tool'}\n`); }
      }
    }
  }
  function handleEvent(ev) {
    maybePrintToolEvent(ev);
    // Prefer delta text when available; otherwise handle message snapshots by printing only suffix.
    const deltaText = ev?.delta?.text || ev?.content_block_delta?.delta?.text || ev?.text_delta?.text;
    if (typeof deltaText === 'string' && deltaText) return addText(deltaText);
    const parts = extractTextParts(ev);
    if (!parts.length) return;
    const joined = parts.join('');
    const id = ev?.message?.id || ev?.id || 'default';
    const prev = lastTextById.get(id) || '';
    if (joined.startsWith(prev)) {
      const suffix = joined.slice(prev.length);
      if (suffix) addText(suffix);
      lastTextById.set(id, joined);
    } else if (!prev || joined.length < prev.length) {
      // New message or reset.
      addText(joined);
      lastTextById.set(id, joined);
    }
  }
  function feed(stream, data) {
    const s = String(data || '');
    if (!useJson || stream !== 'stdout') { textOutput += s; write(s, stream); return; }
    lineBuffer += s;
    const lines = lineBuffer.split(/\r?\n/);
    lineBuffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try { handleEvent(JSON.parse(trimmed)); }
      catch { textOutput += line + '\n'; write(line + '\n'); }
    }
  }
  function finish() {
    if (lineBuffer.trim()) {
      try { handleEvent(JSON.parse(lineBuffer.trim())); }
      catch { textOutput += lineBuffer; write(lineBuffer); }
    }
    if (textOutput && !textOutput.endsWith('\n')) write('\n');
  }
  return { feed, finish, getText: () => textOutput };
}

export function getBudget(settings, flags) {
  let b = { maxSteps: settings.execution.maxSteps, maxMinutes: settings.execution.maxMinutes };
  if (flags.long || settings.execution.mode === 'long') b = settings.execution.long;
  if (flags['until-done'] || settings.execution.mode === 'untilDone') b = settings.execution.untilDone;
  if (flags['max-steps']) b = { ...b, maxSteps: Number(flags['max-steps']) };
  if (flags['max-minutes']) b = { ...b, maxMinutes: Number(flags['max-minutes']) };
  return b;
}

export function makePlanPrompt({ project, request, visual, settings }) {
  return `# Goal Runtime Plan Generation\n\nYou are running inside Claude Code Plan Mode. Do not modify files.\nInspect the current project read-only, then output a single JSON object only.\nThe JSON must be suitable for .goal-runtime/plan.json.\n\n## User request\n${request}\n\n## Project path\n${project}\n\n## Goal Runtime settings summary\n- dependency autoInstall: ${settings.dependencies.autoInstall}\n- allowed package managers: ${(settings.dependencies.allowedPackageManagers || []).join(', ')}\n- dependency stop rule: dependency-related stop_conditions must be interpreted through dependency_policy. Missing dependencies are NOT hard stops when they can be installed within policy. For autoInstall=auto, plan should prefer installation attempts over blocking.\n\n## Visual references, if any\n${visual ? JSON.stringify(visual, null, 2) : '[]'}\n\n## Required JSON schema\n{\n  "title": "Short task title",\n  "objective": "Concrete objective and success intent",\n  "project_path": ${JSON.stringify(project)},\n  "allowed_scope": ["paths or globs Claude Code may modify"],\n  "forbidden_scope": ["paths, modules, or operations Claude Code must not modify"],\n  "phases": [{"name":"Inspect","tasks":["Identify relevant files"],"done_condition":"Relevant files are identified and no code has been modified."}],\n  "acceptance_criteria": ["Observable criteria that prove the goal is complete"],\n  "verification_commands": ["Commands to run if applicable"],\n  "stop_conditions": ["Conditions requiring immediate stop and user input"],\n  "dependency_policy": ${JSON.stringify(settings.dependencies)},\n  "visual_references": [],\n  "visual_acceptance_criteria": []\n}\n\nRules:\n- Output JSON only. No markdown fence, no explanation.\n- Keep allowed_scope narrow and forbidden_scope explicit.\n- Include realistic verification_commands for the detected project type.\n- If the project is empty, create a plan for a small maintainable project from scratch.\n`; 
}

export function makeRevisePrompt({ project, currentPlan, revision, settings }) {
  return `# Goal Runtime Plan Revision\n\nYou are running inside Claude Code Plan Mode. Do not modify files.\nRevise the existing plan according to the user's revision request.\nOutput one JSON object only. No markdown fence, no explanation. Do not say "Plan is written". Print the raw JSON object to stdout only.\n\n## Project path\n${project}\n\n## Existing plan.json\n${JSON.stringify(currentPlan, null, 2)}\n\n## User revision request\n${revision}\n\n## Settings summary\n- dependency autoInstall: ${settings.dependencies.autoInstall}\n- dependency-related stop_conditions are overridden by dependency_policy. If autoInstall=auto, missing dependency should not be a hard blocker unless installation fails, is unsafe, or permission is denied.\n\nRules:\n- Preserve useful existing plan details unless contradicted by revision request.\n- Keep the same required plan schema.\n- Keep allowed_scope narrow and forbidden_scope explicit.\n- Output JSON only.\n`;
}

export function makeGoalStepPrompt({ project, plan, status, settings, note, resultFile }) {
  const dependencyPolicy = settings.dependencies || {};
  const autoInstall = dependencyPolicy.autoInstall || 'ask';
  return `# Goal Runtime Execution Step

You are executing a Goal Runtime plan using Claude Code.
Modify files only when necessary and only inside allowed_scope.
Return a single JSON object at the end. No markdown fence.

## Project
${project}

## Plan
${JSON.stringify(plan, null, 2)}

## Current status
${JSON.stringify(status || {}, null, 2)}

## Extra user note
${note || ''}

## Result file protocol
You must write the final machine-readable result JSON to this exact file path before exiting:
${resultFile || ''}

You may write this result file even though .goal-runtime is normally protected. Do not modify any other .goal-runtime files.

## Dependency policy from .goal-runtime/settings.jsonc
${JSON.stringify(dependencyPolicy, null, 2)}

## Dependency policy is authoritative
The dependency policy OVERRIDES ordinary dependency-related stop_conditions in the plan.
If a stop_condition says a dependency is missing, interpret it as: stop only if the dependency cannot be installed under the policy, installation is unsafe, installation fails, or permission is denied.

Current dependency autoInstall mode: ${autoInstall}

Dependency handling rules:
- Do not return status "blocked" merely because a dependency is missing.
- If autoInstall = "auto":
  - Try to install missing dependencies using allowedPackageManagers before blocking.
  - On Windows, prefer winget for system packages when winget is available and the package is reasonably identifiable.
  - For project-local dependencies, prefer project-local install commands over global/system installs.
  - If a command needs elevation, unknown prompts, license acceptance, unsafe installers, or violates denyCommands, do not run it; return status "needs_approval" or "blocked" with exact suggested commands.
- If autoInstall = "ask":
  - Do not run system/global install commands.
  - Return status "needs_approval" with install_commands/suggested_install_commands and explain what approval is needed.
- If autoInstall = "off":
  - Missing required dependencies may return status "blocked".
- Never use denied commands/patterns.
- Never modify forbidden_scope.

Output/progress rules:
- Print concrete visible progress while working. Use short lines prefixed with GOAL_PROGRESS: before and after important actions.
- When you run a command, print GOAL_PROGRESS: Running <command> before running it, then briefly summarize the observed result.
- Do not print hidden reasoning. Only print observable actions, commands, files, and results.
- Do not print long Markdown reports.
- At the end, write the final JSON object to the result file path above. You may also print a one-line final status, but the result file is the source of truth.

Execution rules:
- Pick one coherent next step based on phases and current status.
- If safe, perform code/file changes.
- Run relevant verification commands when appropriate.
- If blocked, explain why and what the user should do.
- If install approval is required, use status "needs_approval" and include install_commands.

Return JSON schema:
{
  "status": "active|needs_approval|blocked|completed|failed",
  "completed_step": "what was done this round",
  "current_phase": "phase name",
  "changed_files": [],
  "verification_results": [],
  "missing_dependencies": [],
  "install_commands": [],
  "open_issues": [],
  "next_step": "what should happen next"
}
`;
}