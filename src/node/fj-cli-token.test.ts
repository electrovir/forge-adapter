import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ForgeAuthError} from '../errors/forge-auth.error.js';
import {getFjKeysPath, readFjCliToken} from './fj-cli-token.js';
import {type CommandOutput} from './run-command.js';
import {createRunCommand} from './run-command.mock.js';

const whoamiSuccess: CommandOutput = {
    stdout: '',
    stderr: '',
    exitCode: 0,
};

/** Same structure as the `KeyInfo` that `fj` serializes, with fake values. */
async function writeKeysFile() {
    const keysPath = join(await mkdtemp(join(tmpdir(), 'fj-keys-')), 'keys.json');
    await writeFile(
        keysPath,
        JSON.stringify({
            hosts: {
                'codeberg.org': {
                    type: 'OAuth',
                    token: 'fake-oauth-token',
                    refresh_token: 'fake-refresh-token',
                    expires_at: '2026-11-02T00:00:00Z',
                },
                'forgejo.example.com': {
                    type: 'Application',
                    token: 'fake-application-token',
                },
            },
            aliases: {},
            default_ssh: [],
        }),
    );
    return keysPath;
}

describe(readFjCliToken.name, () => {
    it('refreshes the login, then reads the token for a host', async () => {
        const {calls, runCommand} = createRunCommand(whoamiSuccess);

        assert.deepEquals(
            {
                token: await readFjCliToken({
                    host: 'forgejo.example.com',
                    loginHint: 'Log in.',
                    runCommand,
                    keysPath: await writeKeysFile(),
                }),
                calls,
            },
            {
                token: 'fake-application-token',
                calls: [
                    {
                        command: 'fj',
                        args: [
                            '--host',
                            'forgejo.example.com',
                            'whoami',
                        ],
                    },
                ],
            },
        );
    });
    it('refreshes through the CLI host but reads the bare host login', async () => {
        const {calls, runCommand} = createRunCommand(whoamiSuccess);

        assert.deepEquals(
            {
                token: await readFjCliToken({
                    host: 'forgejo.example.com',
                    cliHost: 'http://forgejo.example.com',
                    loginHint: 'Log in.',
                    runCommand,
                    keysPath: await writeKeysFile(),
                }),
                calls,
            },
            {
                token: 'fake-application-token',
                calls: [
                    {
                        command: 'fj',
                        args: [
                            '--host',
                            'http://forgejo.example.com',
                            'whoami',
                        ],
                    },
                ],
            },
        );
    });
    it('defaults to Codeberg', async () => {
        const {runCommand} = createRunCommand(whoamiSuccess);

        assert.strictEquals(
            await readFjCliToken({
                loginHint: 'Log in.',
                runCommand,
                keysPath: await writeKeysFile(),
            }),
            'fake-oauth-token',
        );
    });
    it('rejects a failed whoami', async () => {
        await Promise.all(
            [
                {
                    stderr: 'Error: not logged in\n',
                    expected: 'Error: not logged in',
                },
                {
                    stderr: '',
                    expected: 'fj whoami failed.',
                },
            ].map(async ({stderr, expected}) => {
                await assert.throws(
                    readFjCliToken({
                        loginHint: 'Log in.',
                        runCommand: createRunCommand({
                            stdout: '',
                            stderr,
                            exitCode: 1,
                        }).runCommand,
                        keysPath: await writeKeysFile(),
                    }),
                    {
                        matchConstructor: ForgeAuthError,
                        matchMessage: expected,
                    },
                );
            }),
        );
    });
    it('wraps a missing or unreadable keys file in a ForgeAuthError', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'fj-keys-'));
        const invalidKeysPath = join(directory, 'invalid.json');
        await writeFile(invalidKeysPath, '{not json');

        await Promise.all(
            [
                join(directory, 'missing.json'),
                invalidKeysPath,
            ].map(async (keysPath) => {
                await assert.throws(
                    readFjCliToken({
                        loginHint: 'Log in.',
                        runCommand: createRunCommand(whoamiSuccess).runCommand,
                        keysPath,
                    }),
                    {
                        matchConstructor: ForgeAuthError,
                        matchMessage: `Failed to read the Forgejo CLI's logins from ${keysPath}:`,
                    },
                );
            }),
        );
    });
    it('rejects a host with no saved login', async () => {
        await assert.throws(
            readFjCliToken({
                host: 'other.example.com',
                loginHint: 'Log in.',
                runCommand: createRunCommand(whoamiSuccess).runCommand,
                keysPath: await writeKeysFile(),
            }),
            {
                matchConstructor: ForgeAuthError,
                matchMessage: 'The Forgejo CLI has no token for other.example.com.',
            },
        );
    });
});

describe(getFjKeysPath.name, () => {
    it('matches the Rust directories crate on each platform', () => {
        assert.deepEquals(
            [
                getFjKeysPath({
                    platform: 'darwin',
                    homeDir: '/home/example',
                }),
                getFjKeysPath({
                    platform: 'linux',
                    homeDir: '/home/example',
                    environment: {},
                }),
                getFjKeysPath({
                    platform: 'linux',
                    homeDir: '/home/example',
                    environment: {
                        XDG_DATA_HOME: '/data',
                    },
                }),
                getFjKeysPath({
                    platform: 'win32',
                    homeDir: '/home/example',
                    environment: {},
                }),
                getFjKeysPath({
                    platform: 'win32',
                    homeDir: '/home/example',
                    environment: {
                        APPDATA: '/app-data',
                    },
                }),
            ],
            [
                join(
                    '/home/example',
                    'Library',
                    'Application Support',
                    'forgejo-cli.forgejo-cli',
                    'keys.json',
                ),
                join('/home/example', '.local', 'share', 'forgejo-cli', 'keys.json'),
                join('/data', 'forgejo-cli', 'keys.json'),
                join(
                    '/home/example',
                    'AppData',
                    'Roaming',
                    'forgejo-cli',
                    'forgejo-cli',
                    'data',
                    'keys.json',
                ),
                join('/app-data', 'forgejo-cli', 'forgejo-cli', 'data', 'keys.json'),
            ],
        );
    });
    it('defaults to the current machine', () => {
        assert.isTrue(getFjKeysPath().endsWith('keys.json'));
    });
});
