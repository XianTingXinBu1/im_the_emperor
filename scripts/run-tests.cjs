const { spawnSync } = require('node:child_process');
const { mkdtempSync, readdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const output = mkdtempSync(join(tmpdir(), 'im-the-emperor-tests-'));

function runNode(args) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

try {
  const compile = runNode([
    require.resolve('typescript/bin/tsc'), '-p', 'tsconfig.test.json', '--noEmit', 'false', '--outDir', output,
  ]);
  if (compile) {
    process.exitCode = compile;
  } else {
    const directory = join(output, 'tests');
    const tests = readdirSync(directory, { recursive: true })
      .filter((file) => file.endsWith('.test.js'))
      .sort()
      .map((file) => join(directory, file));
    if (!tests.length) throw new Error('找不到编译后的测试文件。');
    process.exitCode = runNode(['--test', ...tests]);
  }
} finally {
  rmSync(output, { recursive: true, force: true });
}
