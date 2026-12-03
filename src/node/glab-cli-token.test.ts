// cspell:words glab

import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {createUtcFullDate} from 'date-vir';
import {ForgeAuthError} from '../errors/forge-auth.error.js';
import {readGlabCliToken} from './glab-cli-token.js';
import {type CommandOutput} from './run-command.js';
import {createRunCommand} from './run-command.mock.js';

/** Same structure as glab's `credential-helper` output, with fake values. */
function createSuccessOutput(tokenType: string): CommandOutput {
    return {
        stdout: JSON.stringify({
            type: 'success',
            instance_url: 'https://gitlab.example.com',
            token: {
                type: tokenType,
                token: 'fake-gitlab-token',
                expiry_timestamp: '2026-11-05T00:00:00Z',
            },
        }),
        stderr: '',
        exitCode: 0,
    };
}

describe(readGlabCliToken.name, () => {
    it('selects the host with a placeholder repo URL', async () => {
        const {calls, runCommand} = createRunCommand(createSuccessOutput('oauth2'));

        assert.deepEquals(
            {
                token: await readGlabCliToken({
                    host: 'gitlab.example.com',
                    loginHint: 'Log in.',
                    runCommand,
                }),
                calls,
            },
            {
                token: {
                    token: 'fake-gitlab-token',
                    expiresAt: createUtcFullDate('2026-11-05T00:00:00Z'),
                },
                calls: [
                    {
                        command: 'glab',
                        args: [
                            'auth',
                            'credential-helper',
                            '--repo',
                            'https://gitlab.example.com/forge-adapter/placeholder',
                        ],
                    },
                ],
            },
        );
    });
    it('leaves the host to glab when none is given', async () => {
        const {calls, runCommand} = createRunCommand(createSuccessOutput('pat'));

        await readGlabCliToken({
            host: undefined,
            loginHint: 'Log in.',
            runCommand,
        });

        assert.deepEquals(
            calls.map((call) => call.args),
            [
                [
                    'auth',
                    'credential-helper',
                ],
            ],
        );
    });
    it('omits a missing expiry', async () => {
        assert.deepEquals(
            await readGlabCliToken({
                host: undefined,
                loginHint: 'Log in.',
                runCommand: createRunCommand({
                    stdout: JSON.stringify({
                        type: 'success',
                        token: {
                            type: 'pat',
                            token: 'fake-gitlab-token',
                        },
                    }),
                    stderr: '',
                    exitCode: 0,
                }).runCommand,
            }),
            {
                token: 'fake-gitlab-token',
            },
        );
    });
    it('rejects a CI job token', async () => {
        await assert.throws(
            readGlabCliToken({
                host: undefined,
                loginHint: 'Log in.',
                runCommand: createRunCommand(createSuccessOutput('job-token')).runCommand,
            }),
            {
                matchConstructor: ForgeAuthError,
                matchMessage: 'CI job token',
            },
        );
    });
    it('reports why glab has no token', async () => {
        await Promise.all(
            [
                {
                    output: {
                        stdout: JSON.stringify({
                            type: 'error',
                            code: 'not_authenticated',
                            host: 'gitlab.example.com',
                            message:
                                'glab is not authenticated. Use glab auth login to authenticate',
                        }),
                        stderr: '',
                        exitCode: 0,
                    },
                    expected: 'glab is not authenticated.',
                },
                {
                    output: {
                        stdout: '',
                        stderr: 'Error: unknown command "credential-helper"\n',
                        exitCode: 1,
                    },
                    expected: 'Error: unknown command "credential-helper"',
                },
                {
                    output: {
                        stdout: '',
                        stderr: '',
                        exitCode: undefined,
                    },
                    expected: 'needs glab 1.85.0 or newer',
                },
            ].map(async ({output, expected}) => {
                await assert.throws(
                    readGlabCliToken({
                        host: undefined,
                        loginHint: 'Log in.',
                        runCommand: createRunCommand(output).runCommand,
                    }),
                    {
                        matchConstructor: ForgeAuthError,
                        matchMessage: expected,
                    },
                );
            }),
        );
    });
});
