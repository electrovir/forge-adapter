import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {execFile} from 'node:child_process';
import {join} from 'node:path';
import {promisify} from 'node:util';

const scriptPath = join(import.meta.dirname, 'cli.script.ts');

async function runScript(args: ReadonlyArray<string>) {
    try {
        const {stdout} = await promisify(execFile)('npx', [
            'tsx',
            scriptPath,
            ...args,
        ]);
        return {
            stdout,
            exitCode: 0,
        };
    } catch (error) {
        assert.instanceOf(error, Error);
        return {
            stdout: '',
            exitCode: 'code' in error ? error.code : undefined,
        };
    }
}

describe('cli.script', () => {
    it('prints the result as JSON', async () => {
        const {stdout, exitCode} = await runScript([
            'repo',
        ]);

        assert.strictEquals(exitCode, 0);
        assert.strictEquals(JSON.parse(stdout).name, 'forge-adapter');
    });
    it('prints output larger than a pipe buffer in full', async () => {
        const owner = 'a'.repeat(100_000);
        const {stdout} = await runScript([
            'repo',
            '--repo',
            `${owner}/example-repo`,
        ]);

        assert.strictEquals(JSON.parse(stdout).owner, owner);
    });
    it('exits with 1 on failure', async () => {
        assert.strictEquals(
            (
                await runScript([
                    'repo',
                    '--remote',
                    'forge-adapter-missing-remote',
                ])
            ).exitCode,
            1,
        );
    });
});
