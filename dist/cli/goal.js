#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import {
  VERSION, cwdProject, runtimeDir, ensureDir, exists, readJson, writeJson, readText, writeText, readJsonc,
  planFile, statusFile, visualFile, requestFile, tmpDir, assetsDir, hashFile, parseArgs, loadSettings,
  projectSettingsPath, localSettingsPath, userSettingsPath, settingsTemplate, resolveAgent, runAgentStreaming, runAgentTerminal,
  getBudget, printPlanOutline, findJsonObject, renderGoalResult, makeGoalStepPrompt, appendEvent, appendRunLog, runLogFile,
  validatePlan, archiveCurrent, createClaudeStreamRenderer
} from '../core/shared.js';

const { flags, pos } = parseArgs(process.argv.slice(2));
const cmd = pos[0];
const project = cwdProject(flags.project);
const { settings, sources } = loadSettings(project, { agentBin: flags['agent-bin'], permissionMode: flags['permission-mode'], maxSteps: flags['max-steps'], maxMinutes: flags['max-minutes'] });

main().catch(err => { console.error('[goal]', err?.message || String(err)); process.exit(1); });

async function main() {
  if (cmd === '--help' || cmd === '-h') return help();
  if (cmd === 'doctor') return doctor(Boolean(flags.json));
  if (cmd === 'ui') return ui();
  if (cmd === 'config') return config(pos.slice(1));
  return runGoal();
}

function help() {
  console.log(`Usage:
  goal
  goal --long
  goal --until-done
  goal --fresh
  goal doctor [--json]
  goal ui
  goal config init|show|edit|set <path> <value>

Options:
  --project <path>       Project path, default cwd
  --agent-bin <path>     Claude Code executable override
  --max-steps <n>        Step budget override
  --max-minutes <n>      Time budget override
  --note <text>          Extra context for resume/execution
`);
}

function config(args) {
  const sub = args[0];
  if (!sub || sub === '--help') {
    console.log(`Usage:
  goal config init [--user]
  goal config show
  goal config edit [--user]
  goal config set <dot.path> <value>

Examples:
  goal config init
  goal config edit
  goal config set dependencies.autoInstall ask
  goal config set execution.mode long
`); return;
  }
  if (sub === 'init') {
    const file = flags.user ? userSettingsPath() : projectSettingsPath(project);
    if (exists(file) && !flags.force) throw new Error(`${file} already exists. Use --force to overwrite.`);
    writeText(file, settingsTemplate());
    console.log(`Settings written: ${file}`);
    return;
  }
  if (sub === 'show') {
    console.log(JSON.stringify({ sources, settings }, null, 2)); return;
  }
  if (sub === 'edit') {
    const file = flags.user ? userSettingsPath() : projectSettingsPath(project);
    if (!exists(file)) {
      writeText(file, settingsTemplate());
      console.log(`Settings created: ${file}`);
    }
    console.log(`Opening settings: ${file}`);
    openConfigFile(file);
    return;
  }
  if (sub === 'set') {
    const key = args[1], raw = args[2];
    if (!key || raw === undefined) throw new Error('Usage: goal config set <dot.path> <value>');
    const file = projectSettingsPath(project);
    let obj = exists(file) ? readJsonc(file, {}) : {};
    const value = parseValue(raw);
    setPath(obj, key, value);
    writeText(file, JSON.stringify(obj, null, 2));
    console.log(`Updated ${file}: ${key} = ${JSON.stringify(value)}`);
    return;
  }
  throw new Error(`Unknown config command: ${sub}`);
}

function openConfigFile(file) {
  const editor = flags.editor || process.env.GOAL_EDITOR || process.env.EDITOR || process.env.VISUAL;
  if (editor) {
    const r = spawnSync(editor, [file], { stdio: 'inherit', shell: process.platform === 'win32' });
    if (r.error) console.log(`[goal] Failed to launch editor ${editor}: ${r.error.message}`);
    return;
  }
  if (process.platform === 'win32') {
    const r = spawnSync('cmd.exe', ['/d', '/s', '/c', 'start', '""', file], { stdio: 'ignore', detached: true });
    if (r.error) console.log(`[goal] Failed to open file automatically. Open manually: ${file}`);
    return;
  }
  if (process.platform === 'darwin') {
    const r = spawnSync('open', [file], { stdio: 'ignore', detached: true });
    if (r.error) console.log(`[goal] Failed to open file automatically. Open manually: ${file}`);
    return;
  }
  const r = spawnSync('xdg-open', [file], { stdio: 'ignore', detached: true });
  if (r.error) console.log(`[goal] Failed to open file automatically. Open manually: ${file}`);
}

function parseValue(v) { if (v === 'true') return true; if (v === 'false') return false; if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v); try { return JSON.parse(v); } catch { return v; } }
function setPath(obj, key, value) { const parts = key.split('.'); let cur = obj; for (let i=0;i<parts.length-1;i++) cur = cur[parts[i]] ||= {}; cur[parts.at(-1)] = value; }

function doctor(json=false) {
  const agent = resolveAgent(project, settings, flags['agent-bin']);
  const report = {
    version: VERSION,
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    project,
    runtime_dir: runtimeDir(project),
    settings_sources: sources,
    selected_agent: agent.error ? null : { path: agent.path, kind: agent.kind, source: agent.source },
    agent_error: agent.error || null,
    candidates: (agent.candidates || []).map(c => ({ path: c.path, source: c.source, exists: exists(c.path) }))
  };
  if (!agent.error) {
    const r = spawnSync(agent.path, ['--version'], { encoding: 'utf8', shell: process.platform === 'win32' && agent.kind !== 'exe' });
    report.agent_version = (r.stdout || r.stderr || '').trim();
  }
  if (json) { console.log(JSON.stringify(report, null, 2)); return; }
  console.log('Goal Runtime Doctor');
  console.log(`Version: ${VERSION}`);
  console.log(`Platform: ${report.platform} ${report.arch}`);
  console.log(`Node: ${report.node}`);
  console.log(`Project: ${project}`);
  console.log(`Runtime: ${report.runtime_dir}`);
  console.log('\nSettings sources:');
  if (sources.length) sources.forEach(s => console.log(`  - ${s}`)); else console.log('  - defaults only');
  console.log('\nClaude Code:');
  if (agent.error) {
    console.log(`  ERROR: ${agent.error}`);
    console.log('  Install: npm install -g @anthropic-ai/claude-code');
    console.log('  Or set: goal config set agent.bin <absolute-path>');
  } else {
    console.log(`  Selected: ${agent.path}`);
    console.log(`  Source: ${agent.source}`);
    if (report.agent_version) console.log(`  Version: ${report.agent_version}`);
  }
  console.log('\nCandidates:');
  for (const c of report.candidates.slice(0, 30)) console.log(`  ${c.exists ? '✓' : '-'} ${c.path} (${c.source})`);
}

async function runGoal() {
  const pf = planFile(project);
  if (!exists(pf)) throw new Error(`No plan.json found. Run: plan "需求" or goal ui`);
  const plan = readJson(pf);
  const errs = validatePlan(plan);
  if (errs.length) throw new Error('Invalid plan:\n' + errs.map(e => `  - ${e}`).join('\n'));
  const planHash = hashFile(pf);
  let status = readJson(statusFile(project), null);
  if (flags.fresh || !status) {
    status = { status: 'active', plan_hash: planHash, created_at: new Date().toISOString(), completed_steps: 0, current_phase: 'Start', stop_reason: null, history: [] };
    writeJson(statusFile(project), status);
  } else if (status.plan_hash !== planHash) {
    throw new Error(`Plan/status mismatch. Current plan hash=${planHash}, status.plan_hash=${status.plan_hash}. Use goal --fresh to restart from current plan.`);
  } else if (status.status === 'completed') {
    console.log('Goal already completed. Use goal --fresh to run again.'); return;
  }
  const budget = getBudget(settings, flags);
  printPlanOutline(project, plan, budget);
  const started = Date.now();
  for (let step = 1; step <= budget.maxSteps; step++) {
    if ((Date.now() - started) / 60000 > budget.maxMinutes) { status.stop_reason = 'max_minutes'; status.status = 'active'; writeJson(statusFile(project), status); break; }
    const focus = getPhaseFocus(plan, status);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`[Goal] Step ${step}/${budget.maxSteps}`);
    if (focus) console.log(`Focus: ${focus}`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    const resultFile = path.join(tmpDir(project), `goal-result-${Date.now()}-${step}.json`);
    const prompt = makeGoalStepPrompt({ project, plan, status, settings, note: flags.note, resultFile });
    const promptFile = writePrompt('goal-step', prompt);
    appendEvent(project, { type: 'step.started', step, focus, resultFile });

    const stepStartedAt = Date.now();
    let lastOutputAt = Date.now();
    let receivedAnyOutput = false;
    status.running_step = { step, focus, started_at: new Date(stepStartedAt).toISOString(), prompt_file: promptFile, result_file: resultFile };
    status.last_heartbeat_at = new Date().toISOString();
    writeJson(statusFile(project), status);

    const useTerminal = settings.progress?.liveTerminal !== false && !flags['stream-json'];
    let res;
    let parseOutput = '';
    if (useTerminal) {
      console.log('[Progress] Claude Code live terminal output enabled. Goal Runtime will also watch files/result status.');
      const observable = startObservableMonitor({ step, budget, focus, plan, resultFile, statusRef: () => status, updateStatus: (patch) => { status = { ...status, ...patch }; writeJson(statusFile(project), status); } });
      res = await runAgentTerminal({ project, settings, promptFile, mode: 'goal', agentBin: flags['agent-bin'] });
      observable?.stop?.();
      if (exists(resultFile)) parseOutput = readText(resultFile);
    } else {
      const heartbeat = startProgressHeartbeat({ step, budget, focus, statusRef: () => status, updateStatus: (patch) => { status = { ...status, ...patch }; writeJson(statusFile(project), status); } });
      const renderer = createClaudeStreamRenderer({ project, settings });
      res = await runAgentStreaming({ project, settings, promptFile, mode: 'goal', agentBin: flags['agent-bin'], onData: (stream, data) => {
        receivedAnyOutput = true;
        lastOutputAt = Date.now();
        heartbeat?.markOutput?.(lastOutputAt);
        renderer.feed(stream, data);
      } });
      renderer.finish();
      heartbeat?.stop?.();
      if (!receivedAnyOutput && settings.progress?.enabled !== false && settings.logging?.level !== 'quiet' && !flags.quiet) {
        console.log(`[Progress] Claude Code returned without streaming intermediate output. Parsing final result...`);
      }
      parseOutput = (exists(resultFile) ? readText(resultFile) : '') || renderer.getText() || res.stdout;
    }
    if (res.code !== 0) {
      status.status = 'failed'; status.stop_reason = `agent_exit_${res.code}`; status.last_error = res.stderr; writeJson(statusFile(project), status); console.log(`[Goal] Claude Code failed with code ${res.code}`); return;
    }
    const obj = findJsonObject(parseOutput);
    if (!obj) {
      writeText(path.join(tmpDir(project), 'last-goal-output.txt'), parseOutput + '\n' + (res.stdout || '') + '\n' + (res.stderr || '') + '\nResult file: ' + resultFile);
      status.status = 'blocked'; status.stop_reason = 'no_json_result'; status.next_step = 'Review .goal-runtime/tmp/last-goal-output.txt'; writeJson(statusFile(project), status);
      console.log('[Goal] Claude output did not contain JSON result. See .goal-runtime/tmp/last-goal-output.txt'); return;
    }
    renderGoalResult(obj);
    status = {
      ...status,
      status: obj.status || 'active',
      current_phase: obj.current_phase || status.current_phase,
      completed_steps: (status.completed_steps || 0) + 1,
      last_result: obj,
      next_step: obj.next_step,
      running_step: null,
      updated_at: new Date().toISOString(),
      history: [...(status.history || []), { time: new Date().toISOString(), result: obj }].slice(-50)
    };
    writeJson(statusFile(project), status);
    appendEvent(project, { type: 'step.finished', step, status: status.status, result: obj });
    if (['blocked','completed','failed','paused','cancelled'].includes(status.status)) break;
  }
  console.log('\n[Goal] finished current run');
  console.log(`Status: ${status.status}`);
  if (status.next_step) console.log(`Next: ${status.next_step}`);
}

function formatDuration(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m ? `${m}m${String(s).padStart(2,'0')}s` : `${s}s`;
}


function startObservableMonitor({ step, budget, focus, plan, resultFile, statusRef, updateStatus }) {
  if (flags.quiet || settings.logging?.level === 'quiet' || settings.progress?.enabled === false || settings.progress?.observableRunner === false) return null;
  const intervalSec = Math.max(5, Number(settings.progress?.heartbeatSeconds || 12));
  const started = Date.now();
  const phase = String(focus || '').split(' — ')[0] || 'unknown';
  const logRel = path.relative(project, runLogFile(project)) || '.goal-runtime/run.log';
  const resultRel = path.relative(project, resultFile) || resultFile;
  let lastSnapshot = snapshotAllowedScopes(project, plan.allowed_scope || []);
  let lastResult = resultStatus(resultFile);
  console.log(`[Progress] Observable runner enabled. Watching allowed_scope changes and result file.`);
  console.log(`[Progress] result=${resultRel}`);
  const tick = () => {
    const elapsed = formatDuration(Date.now() - started);
    let messages = [];
    let currentSnapshot = lastSnapshot;
    if (settings.progress?.watchFileChanges !== false) {
      currentSnapshot = snapshotAllowedScopes(project, plan.allowed_scope || []);
      const diff = diffSnapshots(lastSnapshot, currentSnapshot);
      const fileLines = renderFileDiff(diff, 8);
      for (const line of fileLines) messages.push(line);
      lastSnapshot = currentSnapshot;
    }
    let result = lastResult;
    if (settings.progress?.watchResultFile !== false) {
      result = resultStatus(resultFile);
      if (result.exists && !lastResult.exists) messages.push(`[Result] created: ${resultRel} (${result.size} bytes)`);
      else if (result.exists && lastResult.exists && result.size !== lastResult.size) messages.push(`[Result] updated: ${resultRel} (${result.size} bytes)`);
      lastResult = result;
    }
    for (const m of messages) { console.log(m); appendRunLog(project, m); }
    const parts = [`[Progress] step ${step}/${budget.maxSteps}`, `running ${elapsed}`, `phase=${phase}`];
    parts.push(`result=${result.exists ? 'created' : 'waiting'}`);
    if (settings.progress?.showLogPath !== false) parts.push(`log=${logRel}`);
    const line = parts.join(' | ');
    console.log(line);
    appendRunLog(project, line);
    const cur = statusRef?.() || {};
    updateStatus?.({
      ...cur,
      last_heartbeat_at: new Date().toISOString(),
      last_progress_line: line,
      observable: {
        phase,
        result_file: resultFile,
        result_exists: result.exists,
        result_size: result.size,
        watched_files: currentSnapshot.size,
        updated_at: new Date().toISOString()
      }
    });
  };
  const timer = setInterval(tick, intervalSec * 1000);
  return { stop: () => clearInterval(timer) };
}

function resultStatus(file) {
  try { const st = fs.statSync(file); return { exists: true, size: st.size, mtimeMs: st.mtimeMs }; }
  catch { return { exists: false, size: 0, mtimeMs: 0 }; }
}

function snapshotAllowedScopes(projectRoot, scopes) {
  const map = new Map();
  const targets = deriveWatchTargets(projectRoot, scopes);
  for (const target of targets) collectSnapshot(target, map);
  return map;
}

function deriveWatchTargets(projectRoot, scopes) {
  const targets = [];
  const add = (p) => { if (p && !targets.includes(p)) targets.push(p); };
  for (const raw of scopes || []) {
    let s = String(raw || '').trim().replace(/^['"]|['"]$/g, '');
    if (!s) continue;
    s = s.replace(/[\/]+\*\*.*$/u, '').replace(/[\/]+\*.*$/u, '').replace(/\*.*$/u, '');
    s = s.replace(/[\/]+$/u, '');
    const abs = path.isAbsolute(s) ? s : path.join(projectRoot, s);
    if (exists(abs)) add(abs);
    else {
      // For a planned new project folder, watch nothing until the target appears;
      // this avoids recursively scanning the whole workspace.
      add(abs);
    }
  }
  if (!targets.length) add(projectRoot);
  return targets;
}

function collectSnapshot(target, map) {
  if (!exists(target)) return;
  let st;
  try { st = fs.statSync(target); } catch { return; }
  if (st.isFile()) { map.set(target, { mtimeMs: st.mtimeMs, size: st.size, type: 'file' }); return; }
  if (!st.isDirectory()) return;
  const skip = new Set(['node_modules', '.git', '.goal-runtime', 'dist', 'target', '.gradle', 'build']);
  const walk = (dir, depth = 0) => {
    if (depth > 8) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (skip.has(e.name)) continue;
      const p = path.join(dir, e.name);
      let st2;
      try { st2 = fs.statSync(p); } catch { continue; }
      if (e.isDirectory()) {
        map.set(p, { mtimeMs: st2.mtimeMs, size: 0, type: 'dir' });
        walk(p, depth + 1);
      } else if (e.isFile()) {
        map.set(p, { mtimeMs: st2.mtimeMs, size: st2.size, type: 'file' });
      }
    }
  };
  map.set(target, { mtimeMs: st.mtimeMs, size: 0, type: 'dir' });
  walk(target);
}

function diffSnapshots(prev, next) {
  const created = [], modified = [], deleted = [];
  for (const [p, n] of next.entries()) {
    const old = prev.get(p);
    if (!old) created.push(p);
    else if (n.type === 'file' && (n.mtimeMs !== old.mtimeMs || n.size !== old.size)) modified.push(p);
  }
  for (const p of prev.keys()) if (!next.has(p)) deleted.push(p);
  return { created, modified, deleted };
}

function renderFileDiff(diff, limit = 8) {
  const out = [];
  const add = (label, arr) => {
    for (const p of arr.slice(0, limit)) out.push(`[Files] ${label}: ${path.relative(project, p) || p}`);
    if (arr.length > limit) out.push(`[Files] ${label}: ... ${arr.length - limit} more`);
  };
  add('created', diff.created);
  add('modified', diff.modified);
  add('deleted', diff.deleted);
  return out;
}

function startProgressHeartbeat({ step, budget, focus, statusRef, updateStatus }) {
  if (flags.quiet || settings.logging?.level === 'quiet' || settings.progress?.enabled === false) return null;
  const intervalSec = Math.max(5, Number(settings.progress?.heartbeatSeconds || 12));
  const started = Date.now();
  let lastOutputAt = Date.now();
  const phase = String(focus || '').split(' — ')[0] || 'unknown';
  const logRel = path.relative(project, runLogFile(project)) || '.goal-runtime/run.log';
  console.log(`[Progress] Claude Code started. Phase=${phase}. Waiting for live output...`);
  const tick = () => {
    const elapsed = formatDuration(Date.now() - started);
    const silent = Math.floor((Date.now() - lastOutputAt) / 1000);
    const parts = [`[Progress] step ${step}/${budget.maxSteps}`, `running ${elapsed}`, `phase=${phase}`];
    if (settings.progress?.showSilentSeconds !== false) parts.push(`silent=${silent}s`);
    if (settings.progress?.showLogPath !== false) parts.push(`log=${logRel}`);
    const line = parts.join(' | ');
    console.log(line);
    appendRunLog(project, line);
    const cur = statusRef?.() || {};
    updateStatus?.({ ...cur, last_heartbeat_at: new Date().toISOString(), last_progress_line: line });
  };
  const timer = setInterval(tick, intervalSec * 1000);
  return { stop: () => clearInterval(timer), markOutput: (t) => { lastOutputAt = t || Date.now(); } };
}

function getPhaseFocus(plan, status) {
  const phase = status.current_phase || (plan.phases?.[0]?.name);
  const p = (plan.phases || []).find(x => x.name === phase) || plan.phases?.[0];
  if (!p) return '';
  return `${p.name} — ${(p.tasks || []).slice(0,2).join('；')}`;
}
function writePrompt(kind, text) { const dir = tmpDir(project); ensureDir(dir); const f = path.join(dir, `${kind}-${Date.now()}.md`); writeText(f, text); return f; }

function ui() {
  const port = Number(flags.port || settings.ui.port || 17860);
  ensureDir(runtimeDir(project)); ensureDir(assetsDir(project));
  const server = http.createServer((req, res) => handleUi(req, res));
  server.listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${port}`;
    console.log(`Goal UI: ${url}`);
    console.log(`Project: ${project}`);
    if (settings.ui.openBrowser) openBrowser(url);
  });
}
function openBrowser(url) {
  const cmd = process.platform === 'win32' ? 'start' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  spawnSync(cmd, [url], { shell: true, stdio: 'ignore' });
}
function send(res, code, body, type='application/json') { res.writeHead(code, {'content-type': type}); res.end(type === 'application/json' ? JSON.stringify(body) : body); }
async function readBody(req) { return await new Promise(resolve => { let d=''; req.on('data', c => d+=c); req.on('end', () => resolve(d)); }); }
async function handleUi(req, res) {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/') return send(res, 200, html(), 'text/html; charset=utf-8');
    if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, {
      request: readJson(requestFile(project), {}), visual: readJson(visualFile(project), { references: [] }), plan: readJson(planFile(project), null), status: readJson(statusFile(project), null)
    });
    if (req.method === 'POST' && url.pathname === '/api/save-request') { const b = JSON.parse(await readBody(req)); writeJson(requestFile(project), b); return send(res, 200, { ok:true }); }
    if (req.method === 'POST' && url.pathname === '/api/upload-image') {
      const b = JSON.parse(await readBody(req));
      const ext = (b.name?.split('.').pop() || 'png').replace(/[^a-z0-9]/ig,'').toLowerCase();
      const id = `img_${Date.now()}`; const file = path.join(assetsDir(project), `${id}.${ext}`);
      const base64 = String(b.data || '').split(',').pop(); fs.writeFileSync(file, Buffer.from(base64, 'base64'));
      const visual = readJson(visualFile(project), { references: [] });
      visual.references ||= [];
      visual.references.push({ id, path: path.relative(project, file), absolute_path: file, role: b.role || 'target_ui', description: b.description || '目标参考图', priority: 'primary' });
      writeJson(visualFile(project), visual); return send(res, 200, { ok:true, visual });
    }
    return send(res, 404, { error:'not found' });
  } catch (e) { return send(res, 500, { error: e.message }); }
}
function html() { return `<!doctype html><meta charset="utf-8"><title>Goal Runtime</title><style>body{font-family:system-ui;margin:24px;max-width:980px}textarea{width:100%;height:110px}button{margin:6px 4px;padding:8px 12px}pre{background:#f5f5f5;padding:12px;overflow:auto}.card{border:1px solid #ddd;border-radius:10px;padding:16px;margin:12px 0}img{max-width:220px;max-height:160px;margin:8px;border:1px solid #ddd}</style><h1>Goal Runtime UI</h1><div class="card"><h2>Request</h2><textarea id="req" placeholder="输入需求，例如：按目标图还原首页 UI，不改音频架构"></textarea><br><button onclick="saveReq()">Save Request</button><button onclick="runCmd('plan --request .goal-runtime/request.json')">Generate Plan</button><button onclick="runCmd('goal')">Run Goal</button><p>Commands are shown for copy. In this lightweight UI, run them in terminal.</p><pre id="cmd"></pre></div><div class="card"><h2>Images</h2><p>支持文件选择、拖拽、Ctrl+V 粘贴截图。默认作为 target_ui。</p><input type="file" id="file" accept="image/*" multiple onchange="files(this.files)"><br><textarea id="desc" placeholder="图片说明：这张图是目标首页，重点还原 header、hero、卡片和底部 CTA"></textarea><div id="imgs"></div></div><div class="card"><h2>Current Plan / Status</h2><button onclick="load()">Refresh</button><pre id="state"></pre></div><script>
async function load(){const s=await fetch('/api/state').then(r=>r.json());document.getElementById('req').value=s.request.user_request||'';document.getElementById('state').textContent=JSON.stringify(s,null,2);document.getElementById('imgs').innerHTML=(s.visual.references||[]).map(x=>'<div><b>'+x.role+'</b> '+x.path+'<br>'+x.description+'</div>').join('')}
async function saveReq(){await fetch('/api/save-request',{method:'POST',body:JSON.stringify({user_request:document.getElementById('req').value,created_at:new Date().toISOString()})});load()}
function runCmd(c){document.getElementById('cmd').textContent=c}
async function files(list){for(const f of list){const data=await readFile(f);await fetch('/api/upload-image',{method:'POST',body:JSON.stringify({name:f.name,data,description:document.getElementById('desc').value,role:'target_ui'})})}load()}
function readFile(f){return new Promise(r=>{const fr=new FileReader();fr.onload=()=>r(fr.result);fr.readAsDataURL(f)})}
document.addEventListener('paste',e=>{const items=e.clipboardData?.items||[];for(const it of items){if(it.type.startsWith('image/')) files([it.getAsFile()])}});document.addEventListener('dragover',e=>e.preventDefault());document.addEventListener('drop',e=>{e.preventDefault();files(e.dataTransfer.files)});load();</script>`; }
