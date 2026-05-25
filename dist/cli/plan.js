#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  cwdProject, ensureProjectRuntime, runtimeDir, planFile, statusFile, visualFile, requestFile, tmpDir,
  readJson, readJsonc, readText, writeText, writeJson, exists, hashFile, archiveCurrent,
  printPlanPreview, validatePlan, findJsonObject, parseArgs, loadSettings, runAgent, makePlanPrompt, makeRevisePrompt,
  projectSettingsPath, settingsTemplate, historyDir
} from '../core/shared.js';

const { flags, pos } = parseArgs(process.argv.slice(2));
const sub = pos[0];
const project = cwdProject(flags.project);
const { settings } = loadSettings(project, { agentBin: flags['agent-bin'], permissionMode: flags['permission-mode'] });

main().catch(err => { console.error('[plan]', err?.message || String(err)); process.exit(1); });

async function main() {
  if (!sub || sub === '--help' || sub === '-h') return help();
  if (sub === 'show') return show();
  if (sub === 'validate') return validate();
  if (sub === 'edit') return edit();
  if (sub === 'revise') return revise(pos.slice(1).join(' '));
  return generate(pos.join(' '));
}

function help() {
  console.log(`Usage:
  plan "需求"
  plan revise "修改要求"
  plan show
  plan validate
  plan edit

Options:
  --project <path>       Project path, default cwd
  --agent-bin <path>     Claude Code executable override
  --archive              Archive existing goal/runtime before generating/revising
  --force                Overwrite current plan and clear status/logs
  --fresh                For revise after execution: revise plan and reset execution state
  --quiet                Do not print plan preview
`);
}

function guardOverwrite() {
  ensureProjectRuntime(project);
  const pf = planFile(project);
  const sf = statusFile(project);
  if (flags.archive) {
    const dest = archiveCurrent(project, 'plan-archive');
    if (dest) console.log(`[plan] archived previous runtime: ${dest}`);
    return;
  }
  if (flags.force) {
    for (const name of ['plan.json','status.json','events.jsonl','run.log']) {
      const p = path.join(runtimeDir(project), name); if (exists(p)) fs.rmSync(p, { force: true });
    }
    return;
  }
  if (exists(pf) || exists(sf)) {
    throw new Error(`Existing .goal-runtime data found. Use --archive to keep history or --force to overwrite.\nCurrent plan: ${pf}`);
  }
}

function ensureCanRevise() {
  const pf = planFile(project); const sf = statusFile(project);
  if (!exists(pf)) throw new Error(`No plan.json found. Run: plan "需求"`);
  if (exists(sf) && settings.plan.requireFreshWhenExecuted && !flags.fresh && !flags.archive && !flags.force) {
    throw new Error(`This goal has already been executed. Choose one:\n  plan revise "..." --fresh    Revise plan and reset execution state\n  plan revise "..." --archive  Archive old runtime and create revised plan\n  plan edit                    Manual edit, then run goal --fresh`);
  }
  if (flags.archive) {
    const dest = archiveCurrent(project, 'revise-archive');
    if (dest) console.log(`[plan] archived previous runtime: ${dest}`);
  } else if (settings.plan.archiveBeforeRevise) archivePlanOnly('before-revise');
  if (flags.fresh || flags.force) {
    for (const name of ['status.json','events.jsonl','run.log']) {
      const p = path.join(runtimeDir(project), name); if (exists(p)) fs.rmSync(p, { force: true });
    }
  }
}

function archivePlanOnly(label) {
  const pf = planFile(project); if (!exists(pf)) return;
  const dir = path.join(historyDir(project), 'plans'); fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${label}.json`);
  fs.copyFileSync(pf, dest);
}

function writePlan(plan, label) {
  const errs = validatePlan(plan);
  if (errs.length) throw new Error('Invalid plan:\n' + errs.map(e => `  - ${e}`).join('\n'));
  writeJson(planFile(project), plan);
  if (!flags.quiet && settings.plan.previewAfterGenerate) printPlanPreview(project, plan, label);
}


function runPlanJson(promptFile, outputLabel) {
  const first = runAgent({ project, settings, promptFile, mode: 'plan', agentBin: flags['agent-bin'] });
  let obj = first.code === 0 ? findJsonObject(first.stdout) : null;
  if (obj) return { res: first, obj, retried: false };

  const rawName = outputLabel === 'revise' ? 'last-plan-revise-output.txt' : 'last-plan-output.txt';
  writeText(path.join(tmpDir(project), rawName), (first.stdout || '') + '\n' + (first.stderr || ''));

  // Some Claude Code versions in --permission-mode plan print an internal approval message
  // such as "Plan is written at the plan file" instead of stdout JSON. Retry without
  // permission-mode plan so the prompt can return raw JSON to stdout.
  if ((settings.agent?.planPermissionMode || 'default') !== 'default') {
    const retry = runAgent({ project, settings, promptFile, mode: 'plan', agentBin: flags['agent-bin'], permissionModeOverride: 'default' });
    obj = retry.code === 0 ? findJsonObject(retry.stdout) : null;
    if (obj) return { res: retry, obj, retried: true };
    writeText(path.join(tmpDir(project), rawName), (first.stdout || '') + '\n' + (first.stderr || '') + '\n\n--- retry without plan permission mode ---\n' + (retry.stdout || '') + '\n' + (retry.stderr || ''));
    return { res: retry, obj: null, retried: true };
  }
  return { res: first, obj: null, retried: false };
}

function generate(request) {
  if (!request && flags.request) request = readText(path.resolve(flags.request));
  if (!request) throw new Error('Missing request. Usage: plan "需求"');
  guardOverwrite();
  const visual = exists(visualFile(project)) ? readJson(visualFile(project), null) : null;
  const prompt = makePlanPrompt({ project, request, visual, settings });
  const file = writePrompt('plan', prompt);
  const res = runAgent({ project, settings, promptFile: file, mode: 'plan', agentBin: flags['agent-bin'] });
  if (res.code !== 0) {
    writeText(path.join(tmpDir(project), 'last-plan-error.txt'), res.stderr || res.stdout || '');
    throw new Error(`Claude Code plan run failed with code ${res.code}\n${res.stderr || ''}`);
  }
  const obj = findJsonObject(res.stdout);
  if (!obj) {
    writeText(path.join(tmpDir(project), 'last-plan-output.txt'), res.stdout + '\n' + res.stderr);
    throw new Error('Claude output did not contain JSON object. See .goal-runtime/tmp/last-plan-output.txt');
  }
  writePlan(obj, 'Plan generated');
}

function revise(revision) {
  if (!revision) throw new Error('Missing revision. Usage: plan revise "修改要求"');
  ensureCanRevise();
  const current = readJson(planFile(project));
  const prompt = makeRevisePrompt({ project, currentPlan: current, revision, settings });
  const file = writePrompt('revise', prompt);
  const res = runAgent({ project, settings, promptFile: file, mode: 'plan', agentBin: flags['agent-bin'] });
  if (res.code !== 0) {
    writeText(path.join(tmpDir(project), 'last-plan-revise-error.txt'), res.stderr || res.stdout || '');
    throw new Error(`Claude Code plan revise failed with code ${res.code}\n${res.stderr || ''}`);
  }
  const obj = findJsonObject(res.stdout);
  if (!obj) {
    writeText(path.join(tmpDir(project), 'last-plan-revise-output.txt'), res.stdout + '\n' + res.stderr);
    throw new Error('Claude output did not contain JSON object. See .goal-runtime/tmp/last-plan-revise-output.txt');
  }
  writePlan(obj, 'Plan revised');
}

function show() {
  const plan = readJson(planFile(project));
  if (!plan) throw new Error(`No plan.json found at ${planFile(project)}`);
  printPlanPreview(project, plan, 'Current plan');
}
function validate() {
  const plan = readJson(planFile(project));
  if (!plan) throw new Error(`No plan.json found at ${planFile(project)}`);
  const errs = validatePlan(plan);
  if (errs.length) { console.error('Plan invalid:'); errs.forEach(e => console.error(`  - ${e}`)); process.exitCode = 1; return; }
  console.log(`Plan valid: ${planFile(project)}`);
  console.log(`Plan hash: ${hashFile(planFile(project))}`);
}
function edit() {
  const pf = planFile(project);
  if (!exists(pf)) throw new Error(`No plan.json found at ${pf}`);
  const editor = process.env.EDITOR || process.env.VISUAL || 'code';
  const res = spawnSync(editor, [pf], { stdio: 'inherit', shell: true });
  if (res.error) console.log(`Open manually: ${pf}`);
  console.log('[plan] After manual edit, run: plan validate');
  console.log('[plan] If this goal was already executed, run: goal --fresh');
}
function writePrompt(kind, text) {
  const dir = tmpDir(project); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${kind}-prompt-${Date.now()}.md`);
  writeText(f, text); return f;
}
