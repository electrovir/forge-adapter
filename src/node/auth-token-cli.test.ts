import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {ForgeAuthError} from '../errors/forge-auth.error.js';
import {AuthTokenCli, readAuthTokenCliToken} from './auth-token-cli.js';
import {createRunCommand} from './run-command.mock.js';

describe(readAuthTokenCliToken.name, () => {
    it('reads the token for a host with each CLI', async () => {
        const gh = createRunCommand({
            stdout: 'fake-gh-token\n',
            stderr: '',
            exitCode: 0,
        });
        const gt = createRunCommand({
            stdout: 'fake-gt-token\n',
            stderr: '',
            exitCode: 0,
        });

        assert.deepEquals(
            {
                tokens: [
                    await readAuthTokenCliToken({
                        cli: AuthTokenCli.Gh,
                        host: 'github.example.com',
                        loginHint: 'Log in.',
                        runCommand: gh.runCommand,
                    }),
                    await readAuthTokenCliToken({
                        cli: AuthTokenCli.Gt,
                        host: 'gitea.example.com',
                        loginHint: 'Log in.',
                        runCommand: gt.runCommand,
                    }),
                ],
                calls: [
                    ...gh.calls,
                    ...gt.calls,
                ],
            },
            {
                tokens: [
                    'fake-gh-token',
                    'fake-gt-token',
                ],
                calls: [
                    {
                        command: 'gh',
                        args: [
                            'auth',
                            'token',
                            '--hostname',
                            'github.example.com',
                        ],
                    },
                    {
                        command: 'gt',
                        args: [
                            'auth',
                            'token',
                            '--host',
                            'gitea.example.com',
                        ],
                    },
                ],
            },
        );
    });
    it('omits a missing host', async () => {
        const {calls, runCommand} = createRunCommand({
            stdout: 'fake-token',
            stderr: '',
            exitCode: 0,
        });

        await readAuthTokenCliToken({
            cli: AuthTokenCli.Gt,
            host: undefined,
            loginHint: 'Log in.',
            runCommand,
        });
        assert.deepEquals(calls, [
            {
                command: 'gt',
                args: [
                    'auth',
                    'token',
                ],
            },
        ]);
    });
    it('includes stderr when the CLI fails', async () => {
        await assert.throws(
            readAuthTokenCliToken({
                cli: AuthTokenCli.Gt,
                host: undefined,
                loginHint: 'Log in.',
                runCommand: createRunCommand({
                    stdout: '',
                    stderr: 'not logged in\n',
                    exitCode: 1,
                }).runCommand,
            }),
            {
                matchConstructor: ForgeAuthError,
                matchMessage: 'Failed to read a token from the Gitea CLI: not logged in Log in.',
            },
        );
    });
    it('rejects an empty token', async () => {
        await assert.throws(
            readAuthTokenCliToken({
                cli: AuthTokenCli.Gh,
                host: undefined,
                loginHint: 'Log in.',
                runCommand: createRunCommand({
                    stdout: '\n',
                    stderr: '',
                    exitCode: 0,
                }).runCommand,
            }),
            {
                matchConstructor: ForgeAuthError,
                matchMessage: 'Failed to read a token from the GitHub CLI: no token printed.',
            },
        );
    });
});
