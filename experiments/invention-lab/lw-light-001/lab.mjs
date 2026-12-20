import { spawnSync } from 'node:child_process';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const here = fileURLToPath(new URL('.', import.meta.url));
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const demand = (value, message) => { if (!value) throw new Error(message); };

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repo,
    encoding: 'utf8',
    timeout: 300_000,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
    ...options,
  });
  demand(
    result.status === 0,
    `${basename(command)} failed (${result.error ?? result.status})\n${result.stdout ?? ''}${result.stderr ?? ''}`,
  );
  return result.stdout?.trim();
}

function cadPython() {
  demand(process.env.CADQUERY_PYTHON, 'Export CADQUERY_PYTHON from the approved environment');
  return process.env.CADQUERY_PYTHON;
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      scenario: { type: 'string' },
      out: { type: 'string' },
    },
  });
  demand(positionals.length === 1, 'Use doctor, run, or verify');
  const cmd = positionals[0];
  const opticsPy = join(here, 'optics.py');

  if (cmd === 'doctor') {
    console.log(run(cadPython(), ['-B', opticsPy, 'doctor']));
    return;
  }
  if (cmd === 'run') {
    demand(values.out, 'Provide --out PATH');
    const scenario = resolve(values.scenario || join(here, 'scenarios/reference.json'));
    const out = resolve(values.out);
    console.log(run(cadPython(), ['-B', opticsPy, 'run', '--scenario', scenario, '--out', out]));
    return;
  }
  if (cmd === 'verify') {
    demand(values.out, 'Provide --out PATH');
    const out = resolve(values.out);
    console.log(run(cadPython(), ['-B', opticsPy, 'verify', '--out', out]));
    return;
  }
  throw new Error(`Unknown command: ${cmd}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
