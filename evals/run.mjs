#!/usr/bin/env node
// Usage: node evals/run.mjs --repo <path> --label <name> [--reps 2] [--model haiku] [--out evals/results]
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, token, i, all) => {
    if (token.startsWith('--')) pairs.push([token.slice(2), all[i + 1]]);
    return pairs;
  }, []),
);

const repo = resolve(args.repo ?? join(here, '..'));
const label = args.label ?? 'run';
const reps = Number(args.reps ?? 2);
const model = args.model ?? 'haiku';
const outDir = resolve(args.out ?? join(here, 'results'));
const only = args.only?.split(',');
const timeoutMs = 300_000;

const SYSTEM_PROMPT =
  'Answer from the source code in the current repository only. Be concise: at most 8 sentences, ' +
  'naming the relevant files and functions.';

const tasks = JSON.parse(readFileSync(join(here, 'tasks.json'), 'utf8')).filter(
  (task) => !only || only.includes(task.id),
);

function grade(answer, task) {
  const missing = task.require
    .filter((alternatives) => !alternatives.some((pattern) => new RegExp(pattern, 'i').test(answer)))
    .map((alternatives) => alternatives.join(' | '));
  return { passed: missing.length === 0, missing };
}

function askModel(prompt) {
  const started = Date.now();
  const result = spawnSync(
    'claude',
    [
      '-p', prompt,
      '--model', model,
      '--tools', 'Read,Grep,Glob',
      '--allowed-tools', 'Read,Grep,Glob',
      '--permission-mode', 'dontAsk',
      '--disable-slash-commands',
      '--no-session-persistence',
      '--append-system-prompt', SYSTEM_PROMPT,
      '--output-format', 'json',
    ],
    { cwd: repo, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 },
  );
  const seconds = (Date.now() - started) / 1000;
  try {
    const json = JSON.parse(result.stdout);
    const usage = json.usage ?? {};
    return {
      answer: String(json.result ?? ''),
      turns: json.num_turns ?? null,
      costUsd: json.total_cost_usd ?? null,
      inputTokens: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
      outputTokens: usage.output_tokens ?? 0,
      seconds,
    };
  } catch {
    return { answer: '', error: (result.stderr || result.stdout || 'no output').slice(0, 300), seconds };
  }
}

const runs = [];
for (const task of tasks) {
  for (let rep = 1; rep <= reps; rep++) {
    const outcome = askModel(task.prompt);
    const graded = grade(outcome.answer, task);
    runs.push({ task: task.id, rep, ...graded, ...outcome });
    console.log(`${task.id} #${rep}: ${graded.passed ? 'PASS' : 'FAIL'} turns=${outcome.turns} ${outcome.seconds.toFixed(0)}s`);
  }
}

const sum = (key) => runs.reduce((total, run) => total + (run[key] ?? 0), 0);
const summary = {
  label, model, reps, tasks: tasks.length, runs: runs.length,
  passed: runs.filter((run) => run.passed).length,
  turns: sum('turns'), inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'),
  costUsd: Number(sum('costUsd').toFixed(4)), seconds: Math.round(sum('seconds')),
};
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, `${label}.json`), JSON.stringify({ summary, runs }, null, 2));
console.log(JSON.stringify(summary));
