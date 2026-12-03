import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {runCommand} from './run-command.js';

describe(runCommand.name, () => {
    it('captures output from a successful command', async () => {
        assert.deepEquals(
            await runCommand({
                command: process.execPath,
                args: [
                    '-e',
                    'process.stdout.write("out"); process.stderr.write("err")',
                ],
            }),
            {
                stdout: 'out',
                stderr: 'err',
                exitCode: 0,
            },
        );
    });
    it('writes stdin', async () => {
        assert.strictEquals(
            (
                await runCommand({
                    command: process.execPath,
                    args: [
                        '-e',
                        'process.stdin.pipe(process.stdout)',
                    ],
                    stdin: 'host=example.com\n\n',
                })
            ).stdout,
            'host=example.com\n\n',
        );
    });
    it('survives a command that exits before reading all of stdin', async () => {
        const output = await runCommand({
            command: process.execPath,
            args: [
                '-e',
                '',
            ],
            stdin: 'x'.repeat(5_000_000),
        });

        assert.strictEquals(output.exitCode, 0);
    });
    it('reports a failing exit code without rejecting', async () => {
        const output = await runCommand({
            command: process.execPath,
            args: [
                '-e',
                'process.exit(3)',
            ],
        });

        assert.strictEquals(output.exitCode, 3);
        assert.isTruthy(output.stderr);
    });
    it('reports a command that cannot start', async () => {
        const output = await runCommand({
            command: 'forge-adapter-nonexistent-command',
            args: [],
        });

        assert.isUndefined(output.exitCode);
        assert.isIn('ENOENT', output.stderr);
    });
});
