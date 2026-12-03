import {assert, assertWrap} from '@augment-vir/assert';
import {selectFrom} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {createUtcFullDate} from 'date-vir';
import {tmpdir} from 'node:os';
import {assertWrapValidShape, defineShape, enumShape} from 'object-shape-tester';
import {ForgeType} from '../data/forge-type.js';
import {formatCliResult, runCli} from './cli.js';

const repoShape = defineShape({
    host: '',
    owner: '',
    name: '',
    forgeType: enumShape(ForgeType),
});

/** Drops `remoteUrl`, which depends on how this checkout was cloned. */
function readRepo(result: unknown) {
    return selectFrom(assertWrapValidShape(result, repoShape), {
        host: true,
        owner: true,
        name: true,
        forgeType: true,
    });
}

const tokenVariableName = 'FORGE_ADAPTER_CLI_TEST_TOKEN';

/** Runs the CLI against a fake Gitea repo, recording each request URL. */
async function runGiteaCli(args: ReadonlyArray<string>) {
    const urls: string[] = [];
    process.env[tokenVariableName] = 'fake-token';

    try {
        const result = await runCli({
            args: [
                ...args,
                '--repo',
                'example-owner/example-repo',
                '--forge',
                ForgeType.Gitea,
                '--auth',
                `env:${tokenVariableName}`,
            ],
            async fetch(input) {
                urls.push(assertWrap.isString(input));
                return await Promise.resolve(
                    Response.json({
                        login: 'example-user',
                        full_name: '',
                        avatar_url: 'https://gitea.example.com/avatars/1',
                        html_url: 'https://gitea.example.com/example-user',
                        type: 'User',
                    }),
                );
            },
        });

        return {
            result,
            urls,
        };
    } finally {
        delete process.env[tokenVariableName];
    }
}

describe(runCli.name, () => {
    it('detects the repo from the given remote', async () => {
        assert.deepEquals(
            readRepo(
                await runCli({
                    args: [
                        'repo',
                        '--remote',
                        'origin',
                    ],
                }),
            ),
            {
                host: 'github.com',
                owner: 'electrovir',
                name: 'forge-adapter',
                forgeType: ForgeType.Github,
            },
        );
    });
    it('overrides the detected host and forge', async () => {
        assert.deepEquals(
            readRepo(
                await runCli({
                    args: [
                        'repo',
                        '--host',
                        'git.example.com',
                        '--forge',
                        ForgeType.Gitea,
                    ],
                }),
            ),
            {
                host: 'git.example.com',
                owner: 'electrovir',
                name: 'forge-adapter',
                forgeType: ForgeType.Gitea,
            },
        );
    });
    it('infers the forge from an overridden host', async () => {
        assert.deepEquals(
            await Promise.all(
                [
                    [
                        '--remote',
                        'origin',
                        '--host',
                        'gitlab.com',
                    ],
                    [
                        '--repo',
                        'example-owner/example-repo',
                        '--host',
                        'gitlab.com',
                    ],
                ].map(async (flags) => {
                    return readRepo(
                        await runCli({
                            args: [
                                'repo',
                                ...flags,
                            ],
                        }),
                    ).forgeType;
                }),
            ),
            [
                ForgeType.Gitlab,
                ForgeType.Gitlab,
            ],
        );
    });
    it('reads the repo from --repo', async () => {
        assert.deepEquals(
            await Promise.all(
                [
                    [
                        '--repo',
                        'example-group/example-subgroup/example-repo',
                    ],
                    [
                        '--repo',
                        'example-owner/example-repo',
                        '--host',
                        'codeberg.org',
                    ],
                    [
                        '--repo',
                        'example-owner/example-repo',
                        '--forge',
                        ForgeType.Gitea,
                    ],
                ].map(async (flags) => {
                    return readRepo(
                        await runCli({
                            args: [
                                'repo',
                                ...flags,
                            ],
                        }),
                    );
                }),
            ),
            [
                {
                    host: 'github.com',
                    owner: 'example-group/example-subgroup',
                    name: 'example-repo',
                    forgeType: ForgeType.Github,
                },
                {
                    host: 'codeberg.org',
                    owner: 'example-owner',
                    name: 'example-repo',
                    forgeType: ForgeType.Forgejo,
                },
                {
                    host: 'gitea.com',
                    owner: 'example-owner',
                    name: 'example-repo',
                    forgeType: ForgeType.Gitea,
                },
            ],
        );
    });
    it('prints the current user for auth', async () => {
        const {result, urls} = await runGiteaCli([
            'auth',
        ]);

        assert.deepEquals(
            {
                result,
                urls,
            },
            {
                result: {
                    forgeType: ForgeType.Gitea,
                    host: 'gitea.com',
                    user: {
                        username: 'example-user',
                        displayName: '',
                        avatarUrl: 'https://gitea.example.com/avatars/1',
                        profileUrl: 'https://gitea.example.com/example-user',
                        isBot: false,
                    },
                },
                urls: [
                    'https://gitea.com/api/v1/user',
                ],
            },
        );
    });
    it('runs host-scoped members without a repo', async () => {
        const urls: string[] = [];
        process.env[tokenVariableName] = 'fake-token';

        try {
            const result = await runCli({
                args: [
                    'call',
                    'getCurrentUser',
                    '--host',
                    'gitea.example.com',
                    '--forge',
                    ForgeType.Gitea,
                    '--auth',
                    `env:${tokenVariableName}`,
                ],
                cwd: tmpdir(),
                async fetch(input) {
                    urls.push(assertWrap.isString(input));
                    return await Promise.resolve(
                        Response.json({
                            login: 'example-user',
                            full_name: '',
                            avatar_url: 'https://gitea.example.com/avatars/1',
                            html_url: 'https://gitea.example.com/example-user',
                            type: 'User',
                        }),
                    );
                },
            });

            assert.deepEquals(
                {
                    username: assertWrap.isObject(result).username,
                    urls,
                },
                {
                    username: 'example-user',
                    urls: [
                        'https://gitea.example.com/api/v1/user',
                    ],
                },
            );
        } finally {
            delete process.env[tokenVariableName];
        }
    });
    it('rejects a host-only forge whose type cannot be inferred', async () => {
        await Promise.all(
            [
                {
                    flag: '--host',
                    value: 'git.example.com',
                    host: 'git.example.com',
                },
                {
                    flag: '--server-url',
                    value: 'http://localhost:3000/git',
                    host: 'localhost:3000',
                },
            ].map(async ({flag, value, host}) => {
                await assert.throws(
                    runCli({
                        args: [
                            'auth',
                            flag,
                            value,
                        ],
                    }),
                    {
                        matchMessage: `Unrecognized forge host '${host}'`,
                    },
                );
            }),
        );
    });
    it('uses the forge default host when only --forge is given', async () => {
        process.env[tokenVariableName] = 'fake-token';

        try {
            const result = await runCli({
                args: [
                    'auth',
                    '--forge',
                    ForgeType.Gitea,
                    '--auth',
                    `env:${tokenVariableName}`,
                ],
                async fetch() {
                    return await Promise.resolve(
                        Response.json({
                            login: 'example-user',
                            full_name: '',
                            avatar_url: 'https://gitea.example.com/avatars/1',
                            html_url: 'https://gitea.example.com/example-user',
                            type: 'User',
                        }),
                    );
                },
            });

            assert.strictEquals(assertWrap.isObject(result).host, 'gitea.com');
        } finally {
            delete process.env[tokenVariableName];
        }
    });
    it('sends requests under --server-url', async () => {
        const {result, urls} = await runGiteaCli([
            'auth',
            '--server-url',
            'http://localhost:3000/git',
        ]);

        assert.deepEquals(
            {
                host: assertWrap.isObject(result).host,
                urls,
            },
            {
                host: 'localhost:3000',
                urls: [
                    'http://localhost:3000/git/api/v1/user',
                ],
            },
        );
    });
    it('calls a forge method', async () => {
        const {result} = await runGiteaCli([
            'call',
            'getCurrentUser',
        ]);

        assert.deepEquals(result, {
            username: 'example-user',
            displayName: '',
            avatarUrl: 'https://gitea.example.com/avatars/1',
            profileUrl: 'https://gitea.example.com/example-user',
            isBot: false,
        });
    });
    it('rejects a misspelled param', async () => {
        await assert.throws(
            runGiteaCli([
                'call',
                'getPullRequest',
                '{"pullRequestNumber": 5}',
            ]),
            {
                matchMessage: '/pullRequestNumber: Unexpected property',
            },
        );
    });
    it('rejects invalid input', async () => {
        await Promise.all(
            [
                {
                    args: [
                        'call',
                    ],
                    message: "'call' needs a method name",
                },
                {
                    args: [
                        'call',
                        'getPullRequest',
                        '{nope',
                    ],
                    message: 'Params must be a JSON object',
                },
                {
                    args: [
                        'auth',
                        '--auth',
                        'token',
                    ],
                    message: "Invalid --auth 'token'",
                },
                {
                    args: [
                        'auth',
                        '--auth',
                        'env:',
                    ],
                    message: "Invalid --auth 'env:'",
                },
                {
                    args: [
                        'repo',
                        '--repo',
                        'example-repo',
                    ],
                    message: "Invalid --repo 'example-repo'",
                },
                {
                    args: [
                        'auth',
                        '--repo',
                        'example-owner/example-repo',
                        '--host',
                        'git.example.com',
                    ],
                    message: "Unrecognized forge host 'git.example.com'",
                },
            ].map(async ({args, message}) => {
                await assert.throws(
                    runCli({
                        args,
                    }),
                    {
                        matchMessage: message,
                    },
                );
            }),
        );
    });
});

describe(formatCliResult.name, () => {
    it('prints dates as ISO strings', () => {
        assert.strictEquals(
            formatCliResult({
                createdAt: createUtcFullDate('2026-10-01T12:30:00.000Z'),
            }),
            '{\n    "createdAt": "2026-10-01T12:30:00.000Z"\n}\n',
        );
    });
    it('prints undefined as JSON null', () => {
        assert.strictEquals(formatCliResult(undefined), 'null\n');
    });
});
