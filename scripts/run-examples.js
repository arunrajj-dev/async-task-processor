import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
for (const file of readdirSync('dist/examples')
  .filter((file) => file.endsWith('.js'))
  .sort()) {
  console.log(`\n> ${file}`);
  const result = spawnSync(
    process.execPath,
    ['--unhandled-rejections=strict', `dist/examples/${file}`],
    { encoding: 'utf8', timeout: 10000 },
  );
  process.stdout.write(result.stdout ?? '');
  process.stderr.write(result.stderr ?? '');
  if (result.status !== 0 || result.error)
    throw Error(`Example failed: ${file}`, { cause: result.error });
}
