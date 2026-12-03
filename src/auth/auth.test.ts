// cspell:words glab

import {assert} from '@augment-vir/assert';
import {awaitedForEach} from '@augment-vir/common';
import {describe, it, itCases} from '@augment-vir/test';
import {calculateRelativeDate, getNowInUtcTimezone, toUtcIsoString} from 'date-vir';
import {chmod, mkdir, mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {delimiter, dirname, join} from 'node:path';
import {env} from 'node:process';
import {ForgeType} from '../data/forge-type.js';
import {ForgeAuthError} from '../errors/forge-auth.error.js';
import {getFjKeysPath} from '../node/fj-cli-token.js';
import {AuthType, createCachedCredential, getLoginHint, resolveCredential} from './auth.js';

const testVariableName = 'FORGE_ADAPTER_AUTH_TEST_TOKEN';

describe(getLoginHint.name, () => {
    itCases(getLoginHint, [
        {
            it: 'hints at token scopes',
            input: {
                auth: {
                    type: AuthType.Token,
                    token: 'fake-token',
                },
                forgeType: ForgeType.Github,
            },
            expect: 'Check that the provided token is valid and has the required scopes.',
        },
        {
            it: 'lists every environment variable',
            input: {
                auth: {
                    type: AuthType.Env,
                    variableNames: [
                        'GITHUB_TOKEN',
                        'GH_TOKEN',
                    ],
                },
                forgeType: ForgeType.Github,
            },
            expect: 'Set GITHUB_TOKEN or GH_TOKEN to a valid token.',
        },
        {
            it: 'includes the gh host',
            input: {
                auth: {
                    type: AuthType.Cli,
                    host: 'github.example.com',
                },
                forgeType: ForgeType.Github,
            },
            expect: 'Run `gh auth login --hostname github.example.com`.',
        },
        {
            it: 'omits a missing gh host',
            input: {
                auth: {
                    type: AuthType.Cli,
                },
                forgeType: ForgeType.Github,
            },
            expect: 'Run `gh auth login`.',
        },
        {
            it: 'includes the gt host',
            input: {
                auth: {
                    type: AuthType.Cli,
                    host: 'gitea.com',
                },
                forgeType: ForgeType.Gitea,
            },
            expect: 'Run `gt auth login --host https://gitea.com`.',
        },
        {
            it: 'gives gt the origin of a server on plain HTTP',
            input: {
                auth: {
                    type: AuthType.Cli,
                    host: 'localhost:3000',
                },
                forgeType: ForgeType.Gitea,
                serverOrigin: 'http://localhost:3000',
            },
            expect: 'Run `gt auth login --host http://localhost:3000`.',
        },
        {
            it: 'includes the fj host',
            input: {
                auth: {
                    type: AuthType.Cli,
                    host: 'codeberg.org',
                },
                forgeType: ForgeType.Forgejo,
            },
            expect: 'Run `fj --host codeberg.org auth login`.',
        },
        {
            it: 'gives fj the origin of a server on plain HTTP',
            input: {
                auth: {
                    type: AuthType.Cli,
                    host: 'localhost:3000',
                },
                forgeType: ForgeType.Forgejo,
                serverOrigin: 'http://localhost:3000',
            },
            expect: 'Run `fj --host http://localhost:3000 auth login`.',
        },
        {
            it: 'gives fj the bare host of a server on HTTPS',
            input: {
                auth: {
                    type: AuthType.Cli,
                    host: 'codeberg.org',
                },
                forgeType: ForgeType.Forgejo,
                serverOrigin: 'https://codeberg.org',
            },
            expect: 'Run `fj --host codeberg.org auth login`.',
        },
        {
            it: 'defaults the fj host to Codeberg',
            input: {
                auth: {
                    type: AuthType.Cli,
                },
                forgeType: ForgeType.Forgejo,
            },
            expect: 'Run `fj --host codeberg.org auth login`.',
        },
        {
            it: 'omits a missing gt host',
            input: {
                auth: {
                    type: AuthType.Cli,
                },
                forgeType: ForgeType.Gitea,
            },
            expect: 'Run `gt auth login`.',
        },
        {
            it: 'includes the glab host',
            input: {
                auth: {
                    type: AuthType.Cli,
                    host: 'gitlab.example.com',
                },
                forgeType: ForgeType.Gitlab,
            },
            expect: 'Run `glab auth login --hostname gitlab.example.com`.',
        },
        {
            it: 'omits a missing glab host',
            input: {
                auth: {
                    type: AuthType.Cli,
                },
                forgeType: ForgeType.Gitlab,
            },
            expect: 'Run `glab auth login`.',
        },
    ]);
});

describe(resolveCredential.name, () => {
    it('resolves a token', async () => {
        assert.deepEquals(
            await resolveCredential({
                auth: {
                    type: AuthType.Token,
                    token: 'fake-token',
                },
                forgeType: ForgeType.Github,
            }),
            {
                token: 'fake-token',
            },
        );
    });
    it('rejects an empty token', async () => {
        await assert.throws(
            resolveCredential({
                auth: {
                    type: AuthType.Token,
                    token: '',
                },
                forgeType: ForgeType.Github,
            }),
            {
                matchConstructor: ForgeAuthError,
            },
        );
    });
    it('rejects an unset environment variable', async () => {
        await assert.throws(
            resolveCredential({
                auth: {
                    type: AuthType.Env,
                    variableNames: [
                        testVariableName,
                    ],
                },
                forgeType: ForgeType.Github,
            }),
            {
                matchConstructor: ForgeAuthError,
                matchMessage: `Set ${testVariableName} to a valid token.`,
            },
        );
    });
    it('reads a token from gh', async () => {
        const binDirectory = await mkdtemp(join(tmpdir(), 'fake-bin-'));
        await writeFile(
            join(binDirectory, 'gh'),
            [
                '#!/usr/bin/env node',
                "if (process.argv[2] !== 'auth' || process.argv[3] !== 'token') process.exit(1);",
                "console.log('fake-gh-token');",
            ].join('\n'),
        );
        await chmod(join(binDirectory, 'gh'), 0o755);
        const originalPath = env.PATH;
        env.PATH = [
            binDirectory,
            originalPath,
        ].join(delimiter);

        try {
            assert.deepEquals(
                await resolveCredential({
                    auth: {
                        type: AuthType.Cli,
                    },
                    forgeType: ForgeType.Github,
                }),
                {
                    token: 'fake-gh-token',
                },
            );
        } finally {
            env.PATH = originalPath;
        }
    });
    it('reads tokens from fake gt and fj logins', async () => {
        const binDirectory = await mkdtemp(join(tmpdir(), 'fake-bin-'));
        await awaitedForEach(
            [
                'gt',
                'fj',
            ],
            async (command) => {
                await writeFile(
                    join(binDirectory, command),
                    [
                        '#!/usr/bin/env node',
                        "if (process.argv[2] !== 'auth' && process.argv[4] !== 'whoami') process.exit(1);",
                        "if (process.argv[2] === 'auth') console.log('fake-gt-token');",
                    ].join('\n'),
                );
                await chmod(join(binDirectory, command), 0o755);
            },
        );
        const homeDirectory = await mkdtemp(join(tmpdir(), 'fake-home-'));
        const originalEnv = {
            PATH: env.PATH,
            HOME: env.HOME,
            XDG_DATA_HOME: env.XDG_DATA_HOME,
        };
        env.PATH = [
            binDirectory,
            originalEnv.PATH,
        ].join(delimiter);
        env.HOME = homeDirectory;
        env.XDG_DATA_HOME = join(homeDirectory, 'data');

        try {
            await mkdir(dirname(getFjKeysPath()), {
                recursive: true,
            });
            await writeFile(
                getFjKeysPath(),
                JSON.stringify({
                    hosts: {
                        'codeberg.org': {
                            token: 'fake-fj-token',
                        },
                    },
                }),
            );

            assert.deepEquals(
                await Promise.all(
                    [
                        ForgeType.Gitea,
                        ForgeType.Forgejo,
                    ].map(async (forgeType) => {
                        return await resolveCredential({
                            auth: {
                                type: AuthType.Cli,
                            },
                            forgeType,
                        });
                    }),
                ),
                [
                    {
                        token: 'fake-gt-token',
                    },
                    {
                        token: 'fake-fj-token',
                    },
                ],
            );
        } finally {
            Object.entries(originalEnv).forEach(
                ([
                    name,
                    value,
                ]) => {
                    if (value == undefined) {
                        delete env[name];
                    } else {
                        env[name] = value;
                    }
                },
            );
        }
    });
    it('rejects a gh host that is not logged in', async () => {
        await assert.throws(
            resolveCredential({
                auth: {
                    type: AuthType.Cli,
                    host: 'forge-adapter-test.invalid',
                },
                forgeType: ForgeType.Github,
            }),
            {
                matchConstructor: ForgeAuthError,
                matchMessage: 'gh auth login --hostname forge-adapter-test.invalid',
            },
        );
    });
    it('rejects a gitea host that gt has no login for', async () => {
        await assert.throws(
            resolveCredential({
                auth: {
                    type: AuthType.Cli,
                    host: 'forge-adapter-test.invalid',
                },
                forgeType: ForgeType.Gitea,
            }),
            {
                matchConstructor: ForgeAuthError,
                matchMessage: 'gt auth login --host https://forge-adapter-test.invalid',
            },
        );
    });
    it('rejects a forgejo host that fj has no login for', async () => {
        await assert.throws(
            resolveCredential({
                auth: {
                    type: AuthType.Cli,
                    host: 'forge-adapter-test.invalid',
                },
                forgeType: ForgeType.Forgejo,
            }),
            {
                matchConstructor: ForgeAuthError,
                matchMessage: 'fj --host forge-adapter-test.invalid auth login',
            },
        );
    });
    it('reads a plain-HTTP gitea server through its origin', async () => {
        await assert.throws(
            resolveCredential({
                auth: {
                    type: AuthType.Cli,
                    host: 'localhost:1',
                },
                forgeType: ForgeType.Gitea,
                serverOrigin: 'http://localhost:1',
            }),
            {
                matchConstructor: ForgeAuthError,
                matchMessage: 'no account for http://localhost:1',
            },
        );
    });
    it('reads a plain-HTTP forgejo server through its origin', async () => {
        await assert.throws(
            resolveCredential({
                auth: {
                    type: AuthType.Cli,
                    host: 'localhost:1',
                },
                forgeType: ForgeType.Forgejo,
                serverOrigin: 'http://localhost:1',
            }),
            {
                matchConstructor: ForgeAuthError,
                matchMessage: 'http://localhost:1/api',
            },
        );
    });
    it('rejects a gitlab host that glab has no login for', async () => {
        await assert.throws(
            resolveCredential({
                auth: {
                    type: AuthType.Cli,
                    host: 'forge-adapter-test.invalid',
                },
                forgeType: ForgeType.Gitlab,
            }),
            {
                matchConstructor: ForgeAuthError,
                matchMessage: 'glab auth login --hostname forge-adapter-test.invalid',
            },
        );
    });
});

describe(createCachedCredential.name, () => {
    it('caches a success but not a failure', async () => {
        const getCredential = createCachedCredential({
            auth: {
                type: AuthType.Env,
                variableNames: [
                    testVariableName,
                ],
            },
            forgeType: ForgeType.Github,
        });

        await assert.throws(getCredential(), {
            matchConstructor: ForgeAuthError,
        });

        env[testVariableName] = 'fake-env-token';
        try {
            const credential = await getCredential();
            assert.deepEquals(credential, {
                token: 'fake-env-token',
            });

            delete env[testVariableName];
            assert.strictEquals(await getCredential(), credential);
        } finally {
            delete env[testVariableName];
        }
    });
    it('obtains a credential again once it expires', async () => {
        /** A fake `glab` that numbers each token it prints and gives it `FAKE_GLAB_EXPIRY`. */
        const binDirectory = await mkdtemp(join(tmpdir(), 'fake-glab-'));
        await writeFile(
            join(binDirectory, 'glab'),
            [
                '#!/usr/bin/env node',
                "const {readFileSync, writeFileSync} = require('node:fs');",
                "const countPath = __dirname + '/count';",
                "let count = 1; try { count += Number(readFileSync(countPath, 'utf8')); } catch {}",
                'writeFileSync(countPath, String(count));',
                "console.log(JSON.stringify({type: 'success', token: {type: 'oauth2', token: 'fake-token-' + count, expiry_timestamp: process.env.FAKE_GLAB_EXPIRY}}));",
            ].join('\n'),
        );
        await chmod(join(binDirectory, 'glab'), 0o755);

        const originalPath = env.PATH;
        env.PATH = [
            binDirectory,
            originalPath,
        ].join(delimiter);
        try {
            const getCredential = createCachedCredential({
                auth: {
                    type: AuthType.Cli,
                },
                forgeType: ForgeType.Gitlab,
            });

            env.FAKE_GLAB_EXPIRY = toUtcIsoString(
                calculateRelativeDate(getNowInUtcTimezone(), {
                    hours: 1,
                }),
            );
            const unexpiredTokens = [
                (await getCredential()).token,
                (await getCredential()).token,
            ];

            env.FAKE_GLAB_EXPIRY = toUtcIsoString(getNowInUtcTimezone());
            const expiredGetCredential = createCachedCredential({
                auth: {
                    type: AuthType.Cli,
                },
                forgeType: ForgeType.Gitlab,
            });

            assert.deepEquals(
                {
                    unexpiredTokens,
                    expiredTokens: [
                        (await expiredGetCredential()).token,
                        (await expiredGetCredential()).token,
                    ],
                },
                {
                    unexpiredTokens: [
                        'fake-token-1',
                        'fake-token-1',
                    ],
                    expiredTokens: [
                        'fake-token-3',
                        'fake-token-4',
                    ],
                },
            );
        } finally {
            env.PATH = originalPath;
            delete env.FAKE_GLAB_EXPIRY;
        }
    });
});
