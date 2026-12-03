import {assert, assertWrap} from '@augment-vir/assert';
import {mapObjectValues} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {AuthType} from '../auth/auth.js';
import {AuthorRole} from '../data/author-role.js';
import {type CheckSummary} from '../data/check-summary.js';
import {ForgeCapability} from '../data/forge-capability.js';
import {ForgeType} from '../data/forge-type.js';
import {ItemInclude} from '../data/item-include.js';
import {MergeMethod} from '../data/merge-method.js';
import {PullRequestInclude, type PullRequestWithAnyIncludes} from '../data/pull-request-include.js';
import {pullRequestShape, type PullRequest} from '../data/pull-request.js';
import {releaseAssetShape} from '../data/release-asset.js';
import {releaseShape} from '../data/release.js';
import {reviewShape} from '../data/review.js';
import {UnsupportedForgeOperationError} from '../errors/unsupported-forge-operation.error.js';
import {GitForge, resolveGitForgeParams} from './git-forge.js';

const repo = {
    owner: 'example-owner',
    name: 'example-repo',
};

describe(resolveGitForgeParams.name, () => {
    it("defaults the repo and CLI login to the forge's public host", () => {
        assert.deepEquals(
            resolveGitForgeParams({
                forgeType: ForgeType.Forgejo,
                repo,
                auth: {
                    type: AuthType.Cli,
                },
            }),
            {
                host: 'codeberg.org',
                repo: {
                    ...repo,
                    host: 'codeberg.org',
                },
                auth: {
                    type: AuthType.Cli,
                    host: 'codeberg.org',
                },
                serverUrl: {
                    origin: 'https://codeberg.org',
                    basePaths: [],
                },
            },
        );
    });
    it('keeps given hosts and leaves non-CLI auth alone', () => {
        assert.deepEquals(
            resolveGitForgeParams({
                forgeType: ForgeType.Github,
                repo: {
                    ...repo,
                    host: 'github.example.com',
                },
                auth: {
                    type: AuthType.Token,
                    token: 'fake-token',
                },
            }),
            {
                host: 'github.example.com',
                repo: {
                    ...repo,
                    host: 'github.example.com',
                },
                auth: {
                    type: AuthType.Token,
                    token: 'fake-token',
                },
                serverUrl: {
                    origin: 'https://github.example.com',
                    basePaths: [],
                },
            },
        );
        assert.deepEquals(
            resolveGitForgeParams({
                forgeType: ForgeType.Github,
                repo,
                auth: {
                    type: AuthType.Cli,
                    host: 'other.example.com',
                },
            }).auth,
            {
                type: AuthType.Cli,
                host: 'other.example.com',
            },
        );
    });
    it('resolves a host without a repo', () => {
        assert.deepEquals(
            resolveGitForgeParams({
                forgeType: ForgeType.Github,
                host: 'github.example.com',
                auth: {
                    type: AuthType.Cli,
                },
            }),
            {
                host: 'github.example.com',
                repo: undefined,
                auth: {
                    type: AuthType.Cli,
                    host: 'github.example.com',
                },
                serverUrl: {
                    origin: 'https://github.example.com',
                    basePaths: [],
                },
            },
        );
    });
    it('takes the host from the server URL', () => {
        assert.deepEquals(
            resolveGitForgeParams({
                forgeType: ForgeType.Gitea,
                serverUrl: 'http://LOCALHOST:3000/git/',
                auth: {
                    type: AuthType.Token,
                    token: 'fake-token',
                },
            }),
            {
                host: 'localhost:3000',
                repo: undefined,
                auth: {
                    type: AuthType.Token,
                    token: 'fake-token',
                },
                serverUrl: {
                    origin: 'http://localhost:3000',
                    basePaths: [
                        'git',
                    ],
                },
            },
        );
    });
    it('lowercases the host', () => {
        assert.strictEquals(
            resolveGitForgeParams({
                forgeType: ForgeType.Gitea,
                repo: {
                    ...repo,
                    host: 'Gitea.Example.com',
                },
                auth: {
                    type: AuthType.Token,
                    token: 'fake-token',
                },
            }).host,
            'gitea.example.com',
        );
    });
    it('rejects a server URL on a different host', () => {
        assert.throws(
            () => {
                resolveGitForgeParams({
                    forgeType: ForgeType.Gitea,
                    repo: {
                        ...repo,
                        host: 'gitea.example.com',
                    },
                    serverUrl: 'https://other.example.com',
                    auth: {
                        type: AuthType.Token,
                        token: 'fake-token',
                    },
                });
            },
            {
                matchMessage: "not the forge's host 'gitea.example.com'",
            },
        );
    });
});

/** A forge whose list and search both return `items`. Every other member is left unimplemented. */
function createListingForge(items: ReadonlyArray<PullRequestWithAnyIncludes>): GitForge {
    return Object.create(GitForge.prototype, {
        implementListPullRequests: {
            async value() {
                return await Promise.resolve({
                    items,
                    isTruncated: false,
                });
            },
        },
        implementSearchPullRequests: {
            async value() {
                return await Promise.resolve({
                    items,
                    isTruncated: false,
                    rateLimit: undefined,
                });
            },
        },
    });
}

describe('GitForge includes', () => {
    const checkSummary: CheckSummary = {
        state: undefined,
        counts: {
            success: 0,
            failure: 0,
            pending: 0,
            neutral: 0,
        },
        failing: [],
        pending: [],
        isDeduped: true,
    };
    const forge = createListingForge([
        {
            ...pullRequestShape.default,
            checkSummary,
            commitCount: 2,
        },
    ]);

    it('lists only the selected fields', async () => {
        const {items} = await forge.listPullRequests({
            include: {
                [PullRequestInclude.Checks]: true,
            },
        });

        assert.tsType(items).equals<
            (PullRequest & {
                checkSummary: CheckSummary;
            })[]
        >();
        assert.deepEquals(items, [
            {
                ...pullRequestShape.default,
                checkSummary,
            },
        ]);
    });
    it('searches with no include fields by default', async () => {
        const {items} = await forge.searchPullRequests();

        assert.tsType(items).equals<PullRequest[]>();
        assert.deepEquals(items, [
            pullRequestShape.default,
        ]);
    });
});

/** A forge whose capabilities and implementations are set per test. */
function createStubForge({
    capabilities = {},
    ...members
}: Readonly<{
    capabilities?: Partial<Record<ForgeCapability, boolean>>;
    [member: string]: unknown;
}>): GitForge {
    const forge = Object.create(GitForge.prototype, {
        forgeType: {
            value: ForgeType.Github,
        },
        host: {
            value: 'github.com',
        },
        serverUrl: {
            value: {
                origin: 'https://github.com',
                basePaths: [],
            },
        },
        repo: {
            value: {
                host: 'github.com',
                owner: 'example-owner',
                name: 'repo',
            },
        },
        capabilitiesCache: {
            value: {
                promise: Promise.resolve(capabilities),
            },
        },
        implementCreateReview: {
            async value() {
                return await Promise.resolve(reviewShape.default);
            },
        },
        implementMergePullRequest: {
            async value() {
                return await Promise.resolve({
                    isMerged: true,
                });
            },
        },
        implementGetFileContents: {
            async value() {
                return await Promise.resolve(
                    Uint8Array.from([
                        104,
                        105,
                    ]),
                );
            },
        },
        implementListReviews: {
            async value() {
                return await Promise.resolve({
                    items: [
                        {
                            ...reviewShape.default,
                            authorRole: AuthorRole.Member,
                        },
                    ],
                    isTruncated: false,
                });
            },
        },
        ...mapObjectValues(members, (key, value) => {
            return {
                value,
            };
        }),
    });
    return forge;
}

describe('GitForge wrappers', () => {
    it('rejects whole-file review comments without the capability', async () => {
        const forge = createStubForge({});

        await assert.throws(
            forge.createReview({
                pullRequestNumber: 1,
                commitSha: 'abc',
                comments: [
                    {
                        path: 'a.ts',
                        body: 'hi',
                    },
                ],
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
        await assert.throws(
            forge.addPendingReviewComments({
                pullRequestNumber: 1,
                reviewId: '1',
                comments: [
                    {
                        path: 'a.ts',
                        body: 'hi',
                    },
                ],
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
    });
    it('allows whole-file review comments with the capability and line comments without it', async () => {
        const results = await Promise.all([
            createStubForge({
                capabilities: {
                    [ForgeCapability.FileReviewComments]: true,
                },
            }).createReview({
                pullRequestNumber: 1,
                commitSha: 'abc',
                comments: [
                    {
                        path: 'a.ts',
                        body: 'hi',
                    },
                ],
            }),
            createStubForge({}).createReview({
                pullRequestNumber: 1,
                commitSha: 'abc',
                comments: [
                    {
                        path: 'a.ts',
                        line: 3,
                        body: 'hi',
                    },
                ],
            }),
        ]);

        assert.deepEquals(results, [
            reviewShape.default,
            reviewShape.default,
        ]);
    });
    it('gates fast-forward merges by capability', async () => {
        await assert.throws(
            createStubForge({}).mergePullRequest({
                pullRequestNumber: 1,
                method: MergeMethod.FastForward,
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
        assert.deepEquals(
            await createStubForge({
                capabilities: {
                    [ForgeCapability.FastForwardMerge]: true,
                },
            }).mergePullRequest({
                pullRequestNumber: 1,
                method: MergeMethod.FastForward,
            }),
            {
                isMerged: true,
            },
        );
        assert.deepEquals(
            await createStubForge({}).mergePullRequest({
                pullRequestNumber: 1,
                method: MergeMethod.Squash,
            }),
            {
                isMerged: true,
            },
        );
    });
    it('gates rebase merges by capability', async () => {
        await assert.throws(
            createStubForge({}).mergePullRequest({
                pullRequestNumber: 1,
                method: MergeMethod.Rebase,
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
        assert.deepEquals(
            await createStubForge({
                capabilities: {
                    [ForgeCapability.RebaseMerge]: true,
                },
            }).mergePullRequest({
                pullRequestNumber: 1,
                method: MergeMethod.Rebase,
            }),
            {
                isMerged: true,
            },
        );
    });
    it('gates team review requests by capability', async () => {
        const calls: unknown[] = [];
        const members = {
            async implementRequestReviewers(params: unknown) {
                calls.push(params);
                return await Promise.resolve();
            },
        };

        await assert.throws(
            createStubForge(members).requestReviewers({
                pullRequestNumber: 1,
                teamSlugs: [
                    'example-team',
                ],
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
        await createStubForge(members).requestReviewers({
            pullRequestNumber: 1,
            usernames: [
                'example-user',
            ],
            teamSlugs: [],
        });
        await createStubForge({
            ...members,
            capabilities: {
                [ForgeCapability.TeamReviewRequests]: true,
            },
        }).requestReviewers({
            pullRequestNumber: 2,
            teamSlugs: [
                'example-team',
            ],
        });
        assert.deepEquals(calls, [
            {
                pullRequestNumber: 1,
                usernames: [
                    'example-user',
                ],
                teamSlugs: [],
            },
            {
                pullRequestNumber: 2,
                teamSlugs: [
                    'example-team',
                ],
            },
        ]);
    });
    it('derives file text from bytes', async () => {
        assert.deepEquals(
            await createStubForge({}).getFileContents({
                ref: 'main',
                path: 'a.txt',
            }),
            {
                bytes: Uint8Array.from([
                    104,
                    105,
                ]),
                text: 'hi',
            },
        );
    });
    it('returns undefined for a missing file', async () => {
        assert.isUndefined(
            await createStubForge({
                async implementGetFileContents() {
                    return await Promise.resolve(undefined);
                },
            }).getFileContents({
                ref: 'main',
                path: 'missing.txt',
            }),
        );
    });
    it('strips authorRole from lists unless selected', async () => {
        const forge = createStubForge({});
        const plain = await forge.listReviews({
            pullRequestNumber: 1,
        });
        const withRoles = await forge.listReviews({
            pullRequestNumber: 1,
            include: {
                [ItemInclude.AuthorRoles]: true,
            },
        });

        assert.tsType(plain.items[0]).equals<typeof reviewShape.runtimeType | undefined>();
        assert
            .tsType(assertWrap.isDefined(withRoles.items[0]).authorRole)
            .equals<AuthorRole | undefined>();
        assert.deepEquals(plain.items, [
            reviewShape.default,
        ]);
        assert.deepEquals(
            withRoles.items.map((review) => review.authorRole),
            [
                AuthorRole.Member,
            ],
        );
    });
    it('matches only this forge and host pull request URLs', () => {
        const forge = createStubForge({});

        assert.deepEquals(
            forge.matchPullRequestUrl({
                url: 'https://github.com/example-owner/repo/pull/4/files',
            }),
            {
                repo: {
                    host: 'github.com',
                    owner: 'example-owner',
                    name: 'repo',
                },
                pullRequestNumber: 4,
            },
        );
        assert.isUndefined(
            forge.matchPullRequestUrl({
                url: 'https://gitlab.com/example-owner/repo/-/merge_requests/4',
            }),
        );
        assert.isUndefined(
            forge.matchPullRequestUrl({
                url: 'https://github.com/example-owner/repo/pulls/4',
            }),
        );
    });
    it('strips the server sub-path from a GitLab owner', () => {
        const forge = createStubForge({
            forgeType: ForgeType.Gitlab,
            host: 'gitlab.example.com',
            serverUrl: {
                origin: 'https://gitlab.example.com',
                basePaths: [
                    'git',
                ],
            },
        });

        assert.deepEquals(
            [
                forge.matchPullRequestUrl({
                    url: 'https://gitlab.example.com/git/group/sub/repo/-/merge_requests/3',
                }),
                forge.matchPullRequestUrl({
                    url: 'https://gitlab.example.com/group/sub/repo/-/merge_requests/3',
                }),
                forge.matchPullRequestUrl({
                    url: 'https://gitlab.example.com/git/repo/-/merge_requests/3',
                }),
            ],
            [
                {
                    repo: {
                        host: 'gitlab.example.com',
                        owner: 'group/sub',
                        name: 'repo',
                    },
                    pullRequestNumber: 3,
                },
                undefined,
                undefined,
            ],
        );
    });
    it('requires a head branch, number, or URL', async () => {
        await assert.throws(
            createStubForge({}).getPullRequest({
                headBranch: '',
            }),
            {
                matchMessage: 'non-empty headBranch',
            },
        );
    });
    it('gets a pull request by URL in its own repo only', async () => {
        const forge = createStubForge({
            async getPullRequestByNumber(pullRequestNumber: number) {
                return await Promise.resolve({
                    ...pullRequestShape.default,
                    number: pullRequestNumber,
                });
            },
        });

        assert.strictEquals(
            (
                await forge.getPullRequest({
                    url: 'https://github.com/Example-Owner/repo/pull/9',
                })
            )?.number,
            9,
        );
        await assert.throws(
            forge.getPullRequest({
                url: 'https://github.com/other/repo/pull/9',
            }),
            {
                matchMessage: 'forRepo',
            },
        );
        await assert.throws(
            forge.getPullRequest({
                url: 'https://example.com/other',
            }),
            {
                matchMessage: 'is not a github pull request URL',
            },
        );
    });
});

describe('GitForge releases and CI', () => {
    const released = {
        ...releaseShape.default,
        id: 'created',
    };
    const releaseMembers = {
        async implementCreateRelease() {
            return await Promise.resolve(released);
        },
        async implementUpdateRelease() {
            return await Promise.resolve(released);
        },
    };

    it('gates isLatest by capability on create and update', async () => {
        const unsupported = createStubForge(releaseMembers);
        const supported = createStubForge({
            ...releaseMembers,
            capabilities: {
                [ForgeCapability.SetReleaseLatest]: true,
            },
        });

        await assert.throws(
            unsupported.createRelease({
                tagName: 'v1',
                isLatest: false,
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
        await assert.throws(
            unsupported.updateRelease({
                releaseId: '1',
                isLatest: true,
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
        assert.deepEquals(
            [
                await unsupported.createRelease({
                    tagName: 'v1',
                }),
                await unsupported.updateRelease({
                    releaseId: '1',
                }),
                await supported.createRelease({
                    tagName: 'v1',
                    isLatest: true,
                }),
                await supported.updateRelease({
                    releaseId: '1',
                    isLatest: false,
                }),
            ],
            [
                released,
                released,
                released,
                released,
            ],
        );
    });

    it('gates release drafts and prereleases by capability on create and update', async () => {
        const unsupported = createStubForge(releaseMembers);
        const supported = createStubForge({
            ...releaseMembers,
            capabilities: {
                [ForgeCapability.ReleaseDraftsAndPrereleases]: true,
            },
        });

        await assert.throws(
            unsupported.createRelease({
                tagName: 'v1',
                isDraft: true,
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
        await assert.throws(
            unsupported.updateRelease({
                releaseId: '1',
                isPrerelease: true,
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
        assert.deepEquals(
            [
                await unsupported.createRelease({
                    tagName: 'v1',
                    isDraft: false,
                }),
                await supported.createRelease({
                    tagName: 'v1',
                    isDraft: true,
                }),
                await supported.updateRelease({
                    releaseId: '1',
                    isPrerelease: true,
                }),
            ],
            [
                released,
                released,
                released,
            ],
        );
    });

    const ciCalls: ReadonlyArray<{
        capability: ForgeCapability;
        implementation: string;
        output: unknown;
        call: (forge: GitForge) => Promise<unknown>;
    }> = [
        {
            capability: ForgeCapability.ReleaseAssets,
            implementation: 'implementUploadReleaseAsset',
            output: releaseAssetShape.default,
            async call(forge) {
                return await forge.uploadReleaseAsset({
                    releaseId: '1',
                    name: 'a.zip',
                    contents: Uint8Array.from([1]),
                });
            },
        },
        {
            capability: ForgeCapability.CiRuns,
            implementation: 'implementListCiRuns',
            output: {
                items: [],
                isTruncated: false,
            },
            async call(forge) {
                return await forge.listCiRuns();
            },
        },
        {
            capability: ForgeCapability.CiRuns,
            implementation: 'implementListCiJobs',
            output: [],
            async call(forge) {
                return await forge.listCiJobs({
                    ciRunId: '1',
                });
            },
        },
        {
            capability: ForgeCapability.DeleteCiRun,
            implementation: 'implementDeleteCiRun',
            output: undefined,
            async call(forge) {
                return await forge.deleteCiRun({
                    ciRunId: '1',
                });
            },
        },
        {
            capability: ForgeCapability.RerunFailedJobs,
            implementation: 'implementRerunFailedJobs',
            output: undefined,
            async call(forge) {
                return await forge.rerunFailedJobs({
                    ciRunId: '1',
                });
            },
        },
        {
            capability: ForgeCapability.CiJobLogs,
            implementation: 'implementGetJobLog',
            output: 'log text',
            async call(forge) {
                return await forge.getJobLog({
                    jobId: '1',
                });
            },
        },
    ];

    ciCalls.forEach(({capability, implementation, output, call}) => {
        it(`gates ${implementation} by capability and implementation`, async () => {
            const members = {
                async [implementation]() {
                    return await Promise.resolve(output);
                },
            };

            assert.deepEquals(
                await call(
                    createStubForge({
                        ...members,
                        capabilities: {
                            [capability]: true,
                        },
                    }),
                ),
                output,
            );
            await assert.throws(call(createStubForge(members)), {
                matchConstructor: UnsupportedForgeOperationError,
            });
            await assert.throws(
                call(
                    createStubForge({
                        capabilities: {
                            [capability]: true,
                        },
                    }),
                ),
                {
                    matchConstructor: UnsupportedForgeOperationError,
                },
            );
        });
    });
});
