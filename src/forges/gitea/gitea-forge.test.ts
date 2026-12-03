// cspell:words leastupdate commitish unresolve unresolves

import {assert, assertWrap} from '@augment-vir/assert';
import {
    createArray,
    HttpMethod,
    selectFrom,
    typedObjectFromEntries,
    wait,
} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {createUtcFullDate, getNowInUtcTimezone, toUtcIsoString} from 'date-vir';
import {assertWrapValidShape, defineShape, enumShape, unknownShape} from 'object-shape-tester';
import {parseUrl} from 'url-vir';
import {AuthType} from '../../auth/auth.js';
import {AuthorRole} from '../../data/author-role.js';
import {ChangedFileStatus} from '../../data/changed-file.js';
import {CheckState} from '../../data/check-summary.js';
import {CiStatus} from '../../data/ci.js';
import {ForgeCapability} from '../../data/forge-capability.js';
import {ForgeType} from '../../data/forge-type.js';
import {ItemInclude} from '../../data/item-include.js';
import {MergeMethod} from '../../data/merge-method.js';
import {MergeBlocker} from '../../data/merge-status.js';
import {
    PullRequestInclude,
    type PullRequestIncludeFields,
} from '../../data/pull-request-include.js';
import {PullRequestSort, PullRequestState, type PullRequest} from '../../data/pull-request.js';
import {Reaction} from '../../data/reaction.js';
import {ReviewGateState} from '../../data/review-gate.js';
import {type ReviewThread} from '../../data/review-thread.js';
import {ReviewState, ReviewVerdict} from '../../data/review.js';
import {ViewerReviewAction} from '../../data/viewer-review-status.js';
import {ForgeAuthError} from '../../errors/forge-auth.error.js';
import {ForgeHttpError} from '../../errors/forge-http.error.js';
import {MergeBlockedError} from '../../errors/merge-blocked.error.js';
import {RepoRequiredError} from '../../errors/repo-required.error.js';
import {UnsupportedForgeOperationError} from '../../errors/unsupported-forge-operation.error.js';
import {type GitForgeParams} from '../../forge/git-forge.js';
import {undefinedIfNotFound} from '../../http/forge-error-helpers.js';
import {repoPaths} from '../../http/repo-paths.js';
import {createRoutedFetch, type MockRouteHandler} from '../../http/routed-fetch.mock.js';
import {createSpacedFetch} from '../../http/spaced-fetch.mock.js';
import {readTestRepos} from '../../node/test-repos.mock.js';
import {ForgejoForge} from '../forgejo/forgejo-forge.js';
import {
    createGiteaTestForge,
    createVersionRoute,
    respond,
    respondByPage,
    respondForbidden,
    respondNotFound,
    viewerRoute,
} from './gitea-fetch.mock.js';
import {GiteaForge} from './gitea-forge.js';
import {GiteaIssueState, mapGiteaPullRequest} from './gitea-pull-request.js';
import {
    createGiteaBranch,
    createGiteaBranchProtection,
    createGiteaIssueComment,
    createGiteaProtectedBranch,
    createGiteaPullRequest,
    createGiteaPullRequestDetails,
    createGiteaRelease,
    createGiteaRepo,
    createGiteaRepoName,
    createGiteaReview,
    createGiteaReviewComment,
    createGiteaSearchedIssue,
    createGiteaTimelineEvent,
    createGiteaUser,
} from './gitea-responses.mock.js';
import {giteaReviewBodyPlaceholder, GiteaReviewState} from './gitea-review.js';
import {GiteaStatusState} from './gitea-search.js';

class FastRetryGiteaForge extends GiteaForge {
    protected override readonly mergeRetryDelay = {
        milliseconds: 0,
    };
}

const giteaReviewEventShape = defineShape({
    event: enumShape(GiteaReviewState),
});

describe(GiteaForge.name, () => {
    it('gets and caches the current user', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'GET /user': respond(
                createGiteaUser({
                    type: 'Bot',
                }),
            ),
        });

        await forge.getCurrentUser();
        await forge
            .forRepo({
                host: 'gitea.example.com',
                owner: 'example-owner',
                name: 'other-repo',
            })
            .getCurrentUser();

        assert.deepEquals(
            {
                user: await forge.getCurrentUser(),
                requestCount: requests.length,
                authorization: requests[0]?.authorization,
            },
            {
                user: {
                    username: 'example-user',
                    displayName: '',
                    avatarUrl: 'https://gitea.example.com/avatars/1',
                    profileUrl: 'https://gitea.example.com/example-user',
                    isBot: true,
                },
                requestCount: 1,
                authorization: 'token fake-token',
            },
        );
    });
    it('looks up the current user once for concurrent calls, and again after a failure', async () => {
        const responses = [
            Response.json(
                {
                    message: 'unavailable',
                },
                {
                    status: 403,
                },
            ),
            Response.json(createGiteaUser()),
        ];
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'GET /user'() {
                return assertWrap.isDefined(responses.shift());
            },
        });
        const failures = await Promise.allSettled([
            forge.getCurrentUser(),
            forge.getCurrentUser(),
        ]);
        const [
            first,
            second,
        ] = await Promise.all([
            forge.getCurrentUser(),
            forge.getCurrentUser(),
        ]);

        assert.deepEquals(
            {
                statuses: failures.map((failure) => failure.status),
                usernames: [
                    first.username,
                    second.username,
                ],
                requestCount: requests.length,
            },
            {
                statuses: [
                    'rejected',
                    'rejected',
                ],
                usernames: [
                    'example-user',
                    'example-user',
                ],
                requestCount: 2,
            },
        );
    });
    it('sets capabilities from the server version', async () => {
        const versions = [
            '1.25.4',
            '1.26.0',
            '1.27.1',
            '29.0.0+dev-160-g55186ca39b',
            'unknown',
        ];
        const capabilities = await Promise.all(
            versions.map(async (version) => {
                const {forge} = createGiteaTestForge(GiteaForge, createVersionRoute(version));
                const allCapabilities = await forge.getCapabilities();

                assert.deepEquals(
                    selectFrom(allCapabilities, {
                        [ForgeCapability.AddPendingReviewComments]: true,
                        [ForgeCapability.MarkFilesViewed]: true,
                        [ForgeCapability.SetReaction]: true,
                    }),
                    {
                        [ForgeCapability.AddPendingReviewComments]: true,
                        [ForgeCapability.MarkFilesViewed]: false,
                        [ForgeCapability.SetReaction]: true,
                    },
                );
                return {
                    version,
                    canReply: allCapabilities[ForgeCapability.ReplyToThread],
                    canResolve: allCapabilities[ForgeCapability.SetThreadResolved],
                };
            }),
        );

        assert.deepEquals(capabilities, [
            {
                version: '1.25.4',
                canReply: false,
                canResolve: false,
            },
            {
                version: '1.26.0',
                canReply: false,
                canResolve: true,
            },
            {
                version: '1.27.1',
                canReply: true,
                canResolve: true,
            },
            {
                version: '29.0.0+dev-160-g55186ca39b',
                canReply: true,
                canResolve: true,
            },
            {
                version: 'unknown',
                canReply: false,
                canResolve: false,
            },
        ]);
    });
    it('gates fast-forward merges by server version and never has file review comments', async () => {
        const results = await Promise.all(
            [
                '1.21.0',
                '1.22.0',
                '1.27.1',
            ].map(async (version) => {
                const capabilities = await createGiteaTestForge(
                    GiteaForge,
                    createVersionRoute(version),
                ).forge.getCapabilities();

                return {
                    version,
                    canFastForward: capabilities[ForgeCapability.FastForwardMerge],
                    hasFileComments: capabilities[ForgeCapability.FileReviewComments],
                };
            }),
        );

        assert.deepEquals(
            results,
            [
                '1.21.0',
                '1.22.0',
                '1.27.1',
            ].map((version, index) => {
                return {
                    version,
                    canFastForward: index > 0,
                    hasFileComments: false,
                };
            }),
        );
    });
    it('reads the version once for a forge and the forges from forRepo', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, createVersionRoute('1.27.0'));

        await forge.getCapabilities();
        await forge.getCapabilities();
        await forge
            .forRepo({
                host: 'gitea.example.com',
                owner: 'example-owner',
                name: 'other-repo',
            })
            .getCapabilities();

        assert.deepEquals(
            {
                forgeType: forge.forgeType,
                paths: requests.map((request) => request.url.pathname),
            },
            {
                forgeType: ForgeType.Gitea,
                paths: [
                    '/api/v1/version',
                ],
            },
        );
    });
    it('gets the repo', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'GET ': respond(createGiteaRepo()),
        });

        assert.deepEquals(
            {
                repo: await forge.getRepo(),
                path: requests[0]?.url.pathname,
            },
            {
                repo: {
                    defaultBranch: 'main',
                    webUrl: 'https://gitea.example.com/example-owner/example-repo',
                    isArchived: false,
                    isPrivate: false,
                    isBranchDeletedAfterMerge: true,
                    owner: {
                        username: 'example-owner',
                        displayName: '',
                        avatarUrl: 'https://gitea.example.com/avatars/1',
                        profileUrl: 'https://gitea.example.com/example-user',
                        isBot: false,
                    },
                    allowedMergeMethods: {
                        [MergeMethod.Merge]: true,
                        [MergeMethod.Squash]: true,
                        [MergeMethod.Rebase]: false,
                        [MergeMethod.FastForward]: false,
                    },
                },
                path: '/api/v1/repos/example-owner/example-repo',
            },
        );
    });
    it('counts a repo as private when it or its owner is', async () => {
        const repos = [
            createGiteaRepo({
                private: true,
            }),
            createGiteaRepo({
                owner: {
                    ...createGiteaRepo().owner,
                    visibility: 'limited',
                },
            }),
        ];

        assert.deepEquals(
            await Promise.all(
                repos.map(async (repo) => {
                    return (
                        await createGiteaTestForge(GiteaForge, {
                            'GET ': respond(repo),
                        }).forge.getRepo()
                    ).isPrivate;
                }),
            ),
            [
                true,
                true,
            ],
        );
    });
    it('looks up capabilities again after a failed lookup', async () => {
        const versionResponses = [
            respondForbidden,
            respond({
                version: '1.27.0',
            }),
        ];
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'GET /version'() {
                return assertWrap.isDefined(versionResponses.shift())();
            },
        });

        await assert.throws(forge.getCapabilities(), {
            matchConstructor: ForgeHttpError,
        });
        const capabilities = await forge.getCapabilities();

        assert.deepEquals(
            {
                canReply: capabilities[ForgeCapability.ReplyToThread],
                requestCount: requests.length,
            },
            {
                canReply: true,
                requestCount: 2,
            },
        );
    });
    it('resolves a rejected credential from checkAuth and throws other errors', async () => {
        const {authError} = await createGiteaTestForge(GiteaForge, {
            'GET /user'() {
                return Response.json(
                    {
                        message: 'token is required',
                    },
                    {
                        status: 401,
                    },
                );
            },
        }).forge.checkAuth();

        assert.instanceOf(authError, ForgeAuthError);
        await assert.throws(
            createGiteaTestForge(GiteaForge, {
                'GET /user': respondForbidden,
            }).forge.checkAuth(),
            {
                matchConstructor: ForgeHttpError,
            },
        );
        assert.deepEquals(
            (
                await createGiteaTestForge(GiteaForge, {
                    'GET /user': respond(
                        createGiteaUser({
                            login: 'viewer-user',
                        }),
                    ),
                }).forge.checkAuth()
            ).user?.username,
            'viewer-user',
        );
    });
    it('keeps constructor args in the forges from forRepo', async () => {
        const {requests, fetch} = createRoutedFetch(() => respond(createGiteaRepo()));
        const repoForge = new ForgejoForge({
            host: 'gitea.example.com',
            auth: {
                type: AuthType.Token,
                token: 'fake-token',
            },
            fetch,
        }).forRepo({
            host: 'gitea.example.com',
            owner: 'example-owner',
            name: 'other-repo',
        });

        await repoForge.getRepo();

        assert.deepEquals(
            {
                forgeType: repoForge.forgeType,
                repoLink: repoForge.links.repo(),
                path: requests[0]?.url.pathname,
                authorization: requests[0]?.authorization,
            },
            {
                forgeType: ForgeType.Forgejo,
                repoLink: 'https://gitea.example.com/example-owner/other-repo',
                path: '/api/v1/repos/example-owner/other-repo',
                authorization: 'token fake-token',
            },
        );
    });
    it('gets an empty repo without a default branch', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET ': respond(
                createGiteaRepo({
                    empty: true,
                }),
            ),
        });

        assert.isUndefined((await forge.getRepo()).defaultBranch);
    });
    it('has no rate limit', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {});

        assert.deepEquals(
            {
                rateLimit: await forge.getRateLimit(),
                requests,
            },
            {
                rateLimit: undefined,
                requests: [],
            },
        );
    });
    it('needs a repo for repo methods but not for host methods', async () => {
        const forge = new GiteaForge({
            host: 'gitea.example.com',
            auth: {
                type: AuthType.Token,
                token: 'fake-token',
            },
            fetch() {
                return Promise.resolve(
                    Response.json(
                        createGiteaUser({
                            login: 'viewer-user',
                        }),
                    ),
                );
            },
        });

        await assert.throws(forge.getRepo(), {
            matchConstructor: RepoRequiredError,
        });
        assert.strictEquals((await forge.getCurrentUser()).username, 'viewer-user');
    });
    it('gets a merged pull request from a fork by number', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'GET /pulls/5': respond(
                createGiteaPullRequestDetails({
                    user: null,
                    state: GiteaIssueState.Closed,
                    merged: true,
                    draft: undefined,
                    head: {
                        ref: 'feature',
                        label: 'feature',
                        sha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                        repo_id: 11,
                        repo: createGiteaRepoName({
                            owner: {
                                login: 'fork-owner',
                            },
                        }),
                    },
                    assignees: null,
                    labels: [
                        {
                            name: 'bug',
                            color: 'd73a4a',
                        },
                        {
                            name: 'Kind/Docs',
                            color: '#0E8A16',
                        },
                    ],
                    closed_at: '2026-10-30T09:00:00Z',
                    merged_at: '2026-10-30T09:00:00Z',
                    merged_by: createGiteaUser({
                        login: 'merger-user',
                        full_name: 'Merger Person',
                    }),
                }),
            ),
        });

        assert.deepEquals(
            {
                pullRequest: await forge.getPullRequest({
                    number: 5,
                }),
                url: requests[0]?.url.href,
            },
            {
                pullRequest: {
                    number: 5,
                    url: 'https://gitea.example.com/example-owner/example-repo/pulls/5',
                    title: 'Add a feature',
                    body: 'Some description.',
                    author: undefined,
                    state: PullRequestState.Merged,
                    assignees: [],
                    labels: [
                        {
                            name: 'bug',
                            color: '#d73a4a',
                        },
                        {
                            name: 'Kind/Docs',
                            color: '#0e8a16',
                        },
                    ],
                    baseRepo: {
                        host: 'gitea.example.com',
                        owner: 'example-owner',
                        name: 'example-repo',
                    },
                    headRepo: {
                        host: 'gitea.example.com',
                        owner: 'fork-owner',
                        name: 'example-repo',
                    },
                    baseBranch: 'main',
                    headBranch: 'feature',
                    headSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                    baseSha: '5c1b3d7f0e2a4c6e8a0b2d4f6a8c0e2b4d6f8a0c',
                    mergeBaseSha: '9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b',
                    headRef: 'pull/5/head',
                    isDraft: false,
                    isCrossRepository: true,
                    createdAt: createUtcFullDate('2026-10-28T22:13:29Z'),
                    updatedAt: createUtcFullDate('2026-10-29T12:00:00Z'),
                    closedAt: createUtcFullDate('2026-10-30T09:00:00Z'),
                    mergedAt: createUtcFullDate('2026-10-30T09:00:00Z'),
                    mergedBy: {
                        username: 'merger-user',
                        displayName: 'Merger Person',
                        avatarUrl: 'https://gitea.example.com/avatars/1',
                        profileUrl: 'https://gitea.example.com/example-user',
                        isBot: false,
                    },
                },
                url: 'https://gitea.example.com/api/v1/repos/example-owner/example-repo/pulls/5',
            },
        );
    });
    it("leaves out the head repo and merge base when Gitea doesn't report them", async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET /pulls/5': respond(
                createGiteaPullRequestDetails({
                    head: {
                        ...createGiteaPullRequestDetails().head,
                        repo_id: 0,
                        repo: null,
                    },
                    base: {
                        ...createGiteaPullRequestDetails().base,
                        sha: '',
                    },
                    merge_base: '',
                }),
            ),
        });

        assert.deepEquals(
            selectFrom(
                assertWrap.isDefined(
                    await forge.getPullRequest({
                        number: 5,
                    }),
                ),
                {
                    headRepo: true,
                    baseSha: true,
                    mergeBaseSha: true,
                    isCrossRepository: true,
                },
            ),
            {
                headRepo: undefined,
                baseSha: undefined,
                mergeBaseSha: undefined,
                isCrossRepository: true,
            },
        );
    });
    it('resolves a missing pull request to undefined', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET /pulls/5': respondNotFound,
        });

        assert.isUndefined(
            await forge.getPullRequest({
                number: 5,
            }),
        );
    });
    it('throws other pull request errors', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET /pulls/5': respondForbidden,
        });

        await assert.throws(
            forge.getPullRequest({
                number: 5,
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
    it('gets a pull request by head branch, preferring an open one and skipping forks', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'GET /pulls': respond([
                createGiteaPullRequestDetails({
                    number: 7,
                    head: {
                        ref: 'feature',
                        label: 'feature',
                        sha: 'fork-sha',
                        repo_id: 11,
                    },
                }),
                createGiteaPullRequestDetails({
                    number: 6,
                    state: GiteaIssueState.Closed,
                }),
                createGiteaPullRequestDetails({
                    number: 5,
                }),
                createGiteaPullRequestDetails({
                    number: 4,
                    head: {
                        ref: 'other',
                        label: 'other',
                        sha: 'other-sha',
                        repo_id: 10,
                    },
                }),
            ]),
        });

        assert.deepEquals(
            {
                number: (
                    await forge.getPullRequest({
                        headBranch: 'feature',
                    })
                )?.number,
                search: requests[0]?.url.search,
            },
            {
                number: 5,
                search: '?state=open&page=1&limit=50',
            },
        );
    });
    it('falls back to the first match by head branch', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET /pulls': respond([
                createGiteaPullRequestDetails({
                    number: 6,
                    state: GiteaIssueState.Closed,
                }),
            ]),
        });

        assert.strictEquals(
            (
                await forge.getPullRequest({
                    headBranch: 'feature',
                })
            )?.number,
            6,
        );
    });
});

describe(`${GiteaForge.name} URLs and branch names`, () => {
    it('encodes path segments and search values once', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'GET /releases/tags/release%2Fv2%231%20%25': respond(createGiteaRelease()),
            'GET /pulls': respond([], 0),
        });
        await forge.getReleaseByTag({
            tagName: 'release/v2#1 %',
        });
        await forge.listPullRequests({
            baseBranch: 'fix/#123 a&b=c',
        });

        assert.deepEquals(
            requests.map((request) => request.url.href),
            [
                'https://gitea.example.com/api/v1/repos/example-owner/example-repo/releases/tags/release%2Fv2%231%20%25',
                'https://gitea.example.com/api/v1/repos/example-owner/example-repo/pulls?state=all&base_branch=fix%2F%23123%20a%26b%3Dc&page=1&limit=50',
            ],
        );
    });
    it('reads the branch name from the label once the head branch is gone', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET /pulls': respond(
                [
                    /** Gitea's response once the head branch is deleted. */
                    createGiteaPullRequestDetails({
                        number: 6,
                        state: GiteaIssueState.Closed,
                        head: {
                            ref: 'refs/pull/6/head',
                            label: 'deleted-branch',
                            sha: 'deleted-sha',
                            repo_id: 10,
                        },
                    }),
                    /** Gitea's response for an AGit pull request. */
                    createGiteaPullRequestDetails({
                        number: 5,
                        head: {
                            ref: 'refs/pull/5/head',
                            label: '',
                            sha: 'head-sha',
                            repo_id: 10,
                        },
                    }),
                ],
                2,
            ),
        });

        assert.deepEquals(
            {
                headBranches: (await forge.listPullRequests()).items.map(
                    (pullRequest) => pullRequest.headBranch,
                ),
                found: (
                    await forge.getPullRequest({
                        headBranch: 'deleted-branch',
                    })
                )?.number,
            },
            {
                headBranches: [
                    'deleted-branch',
                    '',
                ],
                found: 6,
            },
        );
    });
});

describe(`${GiteaForge.name} listPullRequests`, () => {
    it('pages with the total count and filters merged pull requests out of closed', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'GET /pulls'(url) {
                return url.searchParams.page?.[0] === '1'
                    ? respond(
                          [
                              createGiteaPullRequestDetails({
                                  number: 9,
                                  state: GiteaIssueState.Closed,
                                  merged: true,
                              }),
                              createGiteaPullRequestDetails({
                                  number: 8,
                                  state: GiteaIssueState.Closed,
                              }),
                          ],
                          4,
                      )()
                    : respond(
                          [
                              createGiteaPullRequestDetails({
                                  number: 7,
                                  state: GiteaIssueState.Closed,
                                  base: {
                                      ...createGiteaPullRequestDetails().base,
                                      ref: 'other-base',
                                  },
                              }),
                              createGiteaPullRequestDetails({
                                  number: 6,
                                  state: GiteaIssueState.Closed,
                              }),
                          ],
                          4,
                      )();
            },
        });

        assert.deepEquals(
            {
                output: await forge.listPullRequests({
                    state: PullRequestState.Closed,
                    baseBranch: 'main',
                    sort: PullRequestSort.UpdatedAscending,
                }),
                searches: requests.map((request) => request.url.search),
            },
            {
                output: {
                    items: [
                        8,
                        6,
                    ].map((number) => {
                        return mapGiteaPullRequest(
                            createGiteaPullRequestDetails({
                                number,
                                state: GiteaIssueState.Closed,
                            }),
                            'gitea.example.com',
                        );
                    }),
                    isTruncated: false,
                },
                searches: [
                    '?state=closed&sort=leastupdate&base_branch=main&page=1&limit=50',
                    '?state=closed&sort=leastupdate&base_branch=main&page=2&limit=50',
                ],
            },
        );
    });
    it('keeps paging full pages without a total count', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'GET /pulls'(url) {
                return url.searchParams.page?.[0] === '1'
                    ? respond(
                          createArray(50, (index) => {
                              return createGiteaPullRequestDetails({
                                  number: 100 - index,
                              });
                          }),
                      )()
                    : respond([])();
            },
        });

        assert.deepEquals(
            {
                count: (
                    await forge.listPullRequests({
                        state: PullRequestState.Open,
                    })
                ).items.length,
                requestCount: requests.length,
            },
            {
                count: 50,
                requestCount: 2,
            },
        );
    });
    it('truncates at maxCount', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET /pulls': respond(
                [
                    createGiteaPullRequestDetails({
                        number: 6,
                    }),
                    createGiteaPullRequestDetails(),
                ],
                2,
            ),
        });

        assert.deepEquals(
            await forge.listPullRequests({
                maxCount: 1,
                sort: PullRequestSort.CreatedAscending,
            }),
            {
                items: [
                    mapGiteaPullRequest(
                        createGiteaPullRequestDetails({
                            number: 6,
                        }),
                        'gitea.example.com',
                    ),
                ],
                isTruncated: true,
            },
        );
    });
    it('lists pull requests that request a review through search', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'GET /repos/issues/search': respond(
                [
                    createGiteaSearchedIssue({
                        number: 6,
                    }),
                    createGiteaSearchedIssue({
                        repository: {
                            owner: 'example-owner',
                            name: 'other-repo',
                        },
                    }),
                    createGiteaSearchedIssue({
                        repository: {
                            owner: 'other-owner',
                            name: 'example-repo',
                        },
                    }),
                    createGiteaSearchedIssue(),
                    createGiteaSearchedIssue({
                        number: 7,
                        repository: {
                            owner: 'Example-Owner',
                            name: 'EXAMPLE-REPO',
                        },
                    }),
                ],
                5,
            ),
            'GET /pulls/7': respond(
                createGiteaPullRequestDetails({
                    number: 7,
                }),
            ),
            'GET /pulls/6': respond(
                createGiteaPullRequestDetails({
                    number: 6,
                    head: {
                        ref: 'other',
                        label: 'other',
                        sha: 'other-sha',
                        repo_id: 10,
                    },
                }),
            ),
            'GET /pulls/5': respond(createGiteaPullRequestDetails()),
        });

        assert.deepEquals(
            {
                numbers: (
                    await forge.listPullRequests({
                        isReviewRequested: true,
                        headBranch: 'feature',
                        state: PullRequestState.Open,
                    })
                ).items.map((pullRequest) => pullRequest.number),
                search: requests[0]?.url.search,
            },
            {
                numbers: [
                    5,
                    7,
                ],
                search: '?type=pulls&state=open&owner=example-owner&review_requested=true&page=1&limit=50',
            },
        );
    });
    const adminBaseRepo = {
        ...createGiteaPullRequestDetails().base,
        repo: {
            ...createGiteaRepoName(),
            archived: false,
            permissions: {
                admin: true,
                push: true,
            },
        },
    };
    const listedPullRequests = [
        createGiteaPullRequestDetails({
            base: adminBaseRepo,
            additions: undefined,
            deletions: undefined,
            changed_files: undefined,
        }),
        createGiteaPullRequestDetails({
            number: 6,
            title: 'WIP: Add another feature',
            draft: true,
            head: {
                ...createGiteaPullRequestDetails().head,
                sha: 'other-sha',
            },
            base: adminBaseRepo,
            additions: 1,
            deletions: 0,
            changed_files: 1,
        }),
    ];
    const includeRoutes: Record<string, MockRouteHandler> = {
        ...createVersionRoute('1.27.0'),
        ...viewerRoute,
        'GET /pulls': respond(listedPullRequests, 2),
        'GET /pulls/5': respond(createGiteaPullRequestDetails()),
        'GET /commits/bce9bddeb64eac3477e354e7ff87135ec1f04fd0/status': respond({
            state: GiteaStatusState.Success,
            statuses: [
                {
                    context: 'ci/test',
                    status: GiteaStatusState.Success,
                    description: '',
                    target_url: '',
                },
            ],
        }),
        'GET /commits/other-sha/status': respond({
            state: GiteaStatusState.Pending,
            statuses: [],
        }),
        'GET /pulls/5/reviews': respond(
            [
                createGiteaReview({
                    state: GiteaReviewState.Approved,
                    official: true,
                    comments_count: 1,
                }),
            ],
            1,
        ),
        'GET /pulls/5/reviews/20/comments': respond([
            createGiteaReviewComment(),
        ]),
        'GET /pulls/6/reviews': respond(
            [
                createGiteaReview({
                    user: null,
                    team: {
                        id: 7,
                        name: 'reviewers',
                    },
                    state: GiteaReviewState.RequestReview,
                    commit_id: '',
                }),
            ],
            1,
        ),
        'GET /user/teams': respond(
            [
                {
                    id: 7,
                },
            ],
            1,
        ),
        'GET /branches/main': respond(
            createGiteaProtectedBranch({
                required_approvals: 1,
                enable_status_check: true,
            }),
        ),
        'GET /branch_protections/main': respond(createGiteaBranchProtection()),
        'GET /pulls/5/commits': respond([], 2),
        'GET /pulls/6/commits': respond([], 1),
        'GET /issues/5/timeline': respondByPage([
            [
                createGiteaTimelineEvent(),
            ],
        ]),
        'GET /issues/6/timeline': respondByPage([]),
    };

    it("adds each pull request author's role", async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            ...includeRoutes,
            'GET /orgs/example-owner/members/example-user'() {
                return new Response(undefined, {
                    status: 204,
                });
            },
        });
        const {items} = await forge.listPullRequests({
            include: {
                [PullRequestInclude.AuthorRoles]: true,
            },
        });

        assert.deepEquals(
            items.map((pullRequest) => pullRequest.authorRole),
            items.map(() => AuthorRole.Member),
        );
    });
    it("leaves out the commit count Gitea can't read, and rethrows other errors", async () => {
        const [
            unreadable,
            missingBranch,
            broken,
        ] = await Promise.all(
            [
                500,
                404,
                400,
            ].map(async (status) => {
                const {forge} = createGiteaTestForge(GiteaForge, {
                    ...includeRoutes,
                    'GET /pulls/5/commits'() {
                        return Response.json(
                            {
                                message: 'no commits',
                            },
                            {
                                status,
                            },
                        );
                    },
                });

                return await forge
                    .listPullRequests({
                        include: {
                            [PullRequestInclude.DiffStats]: true,
                        },
                    })
                    .then(
                        ({items}) => items.map((pullRequest) => pullRequest.commitCount),
                        (error: unknown) => error,
                    );
            }),
        );

        assert.deepEquals(unreadable, [
            undefined,
            1,
        ]);
        assert.deepEquals(missingBranch, unreadable);
        assert.isTrue(broken instanceof ForgeHttpError);
    });
    it('adds every selected include, fetching shared branch rules once', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, includeRoutes);
        const {items} = await forge.listPullRequests({
            include: {
                [PullRequestInclude.Checks]: true,
                [PullRequestInclude.Reviews]: true,
                [PullRequestInclude.Threads]: true,
                [PullRequestInclude.DiffStats]: true,
                [PullRequestInclude.MergeStatus]: true,
                [PullRequestInclude.ReadyAt]: true,
            },
        });

        assert.deepEquals(
            {
                items: items.map((pullRequest) => {
                    return {
                        ...selectFrom(pullRequest, {
                            number: true,
                            reviewGate: true,
                            threadCounts: true,
                            diffStats: true,
                            commitCount: true,
                            mergeStatus: true,
                            markedReadyAt: true,
                        }),
                        checkState: pullRequest.checkSummary.state,
                        viewerAction: pullRequest.viewerReviewStatus.action,
                    };
                }),
                paths: requests
                    .map((request) => {
                        return request.url.pathname.replace(
                            /^\/api\/v1(\/repos\/example-owner\/example-repo)?/,
                            '',
                        );
                    })
                    .toSorted(),
            },
            {
                items: [
                    {
                        number: 5,
                        reviewGate: {
                            state: ReviewGateState.Approved,
                            approvalsRequired: 1,
                            approvalsLeft: 0,
                        },
                        threadCounts: {
                            resolved: 0,
                            total: 1,
                        },
                        diffStats: {
                            additions: 12,
                            deletions: 3,
                            changedFiles: 2,
                        },
                        commitCount: 2,
                        mergeStatus: {
                            canMerge: true,
                            blockers: [],
                        },
                        markedReadyAt: createUtcFullDate('2026-10-29T11:00:00Z'),
                        checkState: CheckState.Success,
                        viewerAction: ViewerReviewAction.NotInvolved,
                    },
                    {
                        number: 6,
                        reviewGate: {
                            state: ReviewGateState.ReviewRequired,
                            approvalsRequired: 1,
                            approvalsLeft: 1,
                        },
                        threadCounts: {
                            resolved: 0,
                            total: 0,
                        },
                        diffStats: {
                            additions: 1,
                            deletions: 0,
                            changedFiles: 1,
                        },
                        commitCount: 1,
                        mergeStatus: {
                            canMerge: false,
                            blockers: [
                                MergeBlocker.ChecksPending,
                                MergeBlocker.Reviews,
                                MergeBlocker.Draft,
                            ],
                        },
                        markedReadyAt: undefined,
                        checkState: undefined,
                        viewerAction: ViewerReviewAction.ReviewRequested,
                    },
                ],
                paths: [
                    '/branch_protections/main',
                    '/branches/main',
                    '/commits/bce9bddeb64eac3477e354e7ff87135ec1f04fd0/status',
                    '/commits/other-sha/status',
                    '/issues/5/timeline',
                    '/issues/5/timeline',
                    '/issues/6/timeline',
                    '/pulls',
                    '/pulls/5',
                    '/pulls/5/commits',
                    '/pulls/5/reviews',
                    '/pulls/5/reviews/20/comments',
                    '/pulls/6/commits',
                    '/pulls/6/reviews',
                    '/user',
                    '/user/teams',
                ],
            },
        );
    });
    it('only sends the list request without includes, and leaves unselected fields out', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, includeRoutes);
        const {items} = await forge.listPullRequests({
            include: {
                [PullRequestInclude.Checks]: true,
            },
        });
        const plain = await forge.listPullRequests({});

        assert
            .tsType(items[0])
            .equals<
                (PullRequest & PullRequestIncludeFields[PullRequestInclude.Checks]) | undefined
            >();
        assert.deepEquals(
            {
                hasCheckSummary: items.every((pullRequest) => 'checkSummary' in pullRequest),
                hasOtherFields: [
                    ...items,
                    ...plain.items,
                ].some(
                    (pullRequest) => 'reviewGate' in pullRequest || 'mergeStatus' in pullRequest,
                ),
                plainRequests: requests.length - 3,
            },
            {
                hasCheckSummary: true,
                hasOtherFields: false,
                plainRequests: 1,
            },
        );
    });
    it('pages through every status on the head commit', async () => {
        function status(context: string, state: GiteaStatusState) {
            return {
                context,
                status: state,
                description: '',
                target_url: '',
            };
        }
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...includeRoutes,
            'GET /pulls': respond([createGiteaPullRequestDetails()], 1),
            'GET /commits/bce9bddeb64eac3477e354e7ff87135ec1f04fd0/status'(url) {
                const isFirstPage = url.searchParams.page?.[0] === '1';

                return Response.json(
                    {
                        state: GiteaStatusState.Failure,
                        statuses: isFirstPage
                            ? createArray(50, (index) => {
                                  return status(`ci/${index}`, GiteaStatusState.Success);
                              })
                            : [
                                  status('ci/last', GiteaStatusState.Failure),
                              ],
                    },
                    {
                        headers: {
                            'x-total-count': '51',
                        },
                    },
                );
            },
        });
        const {items} = await forge.listPullRequests({
            include: {
                [PullRequestInclude.Checks]: true,
            },
        });

        assert.deepEquals(
            {
                counts: items[0]?.checkSummary.counts,
                statusRequests: requests.filter((request) => {
                    return request.url.pathname.endsWith('/status');
                }).length,
            },
            {
                counts: {
                    success: 50,
                    failure: 1,
                    pending: 0,
                    neutral: 0,
                },
                statusRequests: 2,
            },
        );
    });
    it("leaves branch rules out when the base branch is gone or the viewer can't read them", async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...includeRoutes,
            'GET /pulls': respond(
                [
                    createGiteaPullRequestDetails(),
                    createGiteaPullRequestDetails({
                        number: 6,
                        base: {
                            ...createGiteaPullRequestDetails().base,
                            ref: 'gone',
                        },
                    }),
                ],
                2,
            ),
            'GET /branches/gone': respondNotFound,
        });
        const {items} = await forge.listPullRequests({
            include: {
                [PullRequestInclude.MergeStatus]: true,
            },
        });

        assert.deepEquals(
            {
                mergeStatuses: items.map((pullRequest) => pullRequest.mergeStatus),
                hasProtectionRequest: requests.some((request) => {
                    return request.url.pathname.includes('branch_protections');
                }),
            },
            {
                mergeStatuses: [
                    {
                        canMerge: undefined,
                        blockers: [],
                    },
                    {
                        canMerge: undefined,
                        blockers: [],
                    },
                ],
                hasProtectionRequest: false,
            },
        );
    });
});

describe(`${GiteaForge.name} searchPullRequests`, () => {
    const pullRequestRoutes = {
        'GET /user/teams': respond(
            [
                {
                    id: 7,
                },
            ],
            1,
        ),
        'GET /pulls/5': respond(createGiteaPullRequestDetails()),
        'GET /pulls/5/reviews': respond(
            [
                createGiteaReview({
                    user: null,
                    team: {
                        id: 7,
                        name: 'reviewers',
                    },
                    state: GiteaReviewState.RequestReview,
                    commit_id: '',
                }),
            ],
            1,
        ),
        'GET /issues/5/timeline': respondByPage([]),
        'GET /branches/main': respond(createGiteaBranch()),
        'GET /commits/bce9bddeb64eac3477e354e7ff87135ec1f04fd0/status': respond({
            state: GiteaStatusState.Failure,
            statuses: [
                {
                    context: 'ci/test',
                    status: GiteaStatusState.Failure,
                    description: '',
                    target_url: 'https://ci.example.com/1',
                },
                {
                    context: 'Review Gate',
                    status: GiteaStatusState.Pending,
                    description: '',
                    target_url: '',
                },
            ],
        }),
    };

    it('searches newest first and adds review status and checks', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...viewerRoute,
            ...pullRequestRoutes,
            'GET /repos/issues/search': respond(
                [
                    createGiteaSearchedIssue(),
                ],
                1,
            ),
        });

        const output = await forge.searchPullRequests({
            isReviewRequested: true,
            isAssigned: true,
            ignoredCheckNames: [
                'Review Gate',
            ],
            include: {
                [PullRequestInclude.Checks]: true,
                [PullRequestInclude.Reviews]: true,
            },
        });

        assert.deepEquals(
            {
                isTruncated: output.isTruncated,
                rateLimit: output.rateLimit,
                baseRepo: output.items[0]?.baseRepo,
                viewerReviewStatus: output.items[0]?.viewerReviewStatus,
                checkState: output.items[0]?.checkSummary.state,
                failing: output.items[0]?.checkSummary.failing.map((check) => check.name),
                search: requests.find((request) => request.url.pathname.endsWith('/search'))?.url
                    .search,
            },
            {
                isTruncated: false,
                rateLimit: undefined,
                baseRepo: {
                    host: 'gitea.example.com',
                    owner: 'example-owner',
                    name: 'example-repo',
                },
                viewerReviewStatus: {
                    request: {
                        team: {
                            slug: 'reviewers',
                            name: 'reviewers',
                            avatarUrl: undefined,
                            webUrl: undefined,
                        },
                        isCodeOwner: false,
                        requestedAt: createUtcFullDate('2026-10-29T12:00:00Z'),
                        isReRequest: false,
                    },
                    latestReview: undefined,
                    hasPendingDraft: false,
                    action: ViewerReviewAction.ReviewRequested,
                },
                checkState: CheckState.Failure,
                failing: [
                    'ci/test',
                ],
                search: '?type=pulls&state=all&review_requested=true&assigned=true&page=1&limit=50',
            },
        );
    });
    it('fetches the details of at most a few pull requests at once', async () => {
        const counts = {
            current: 0,
            max: 0,
        };
        const issueNumbers = createArray(20, (index) => index + 1);
        const pullRequestRoutes = issueNumbers.flatMap(
            (
                number,
            ): [
                string,
                MockRouteHandler,
            ][] => {
                return [
                    [
                        `GET /pulls/${number}`,
                        async () => {
                            counts.current++;
                            counts.max = Math.max(counts.max, counts.current);
                            await wait({
                                milliseconds: 5,
                            });
                            counts.current--;
                            return respond(
                                createGiteaPullRequestDetails({
                                    number,
                                }),
                            )();
                        },
                    ],
                    [
                        `GET /pulls/${number}/reviews`,
                        respond([], 0),
                    ],
                ];
            },
        );
        const {forge} = createGiteaTestForge(GiteaForge, {
            ...viewerRoute,
            ...typedObjectFromEntries(pullRequestRoutes),
            'GET /user/teams': respond([], 0),
            'GET /commits/bce9bddeb64eac3477e354e7ff87135ec1f04fd0/status': respond({
                state: GiteaStatusState.Success,
                statuses: null,
            }),
            'GET /repos/issues/search': respond(
                issueNumbers.map((number) => {
                    return createGiteaSearchedIssue({
                        number,
                    });
                }),
                issueNumbers.length,
            ),
        });

        assert.deepEquals(
            {
                count: (await forge.searchPullRequests()).items.length,
                maxConcurrent: counts.max,
            },
            {
                count: 20,
                maxConcurrent: 8,
            },
        );
    });
    it('stops paging once results are older than createdAfter', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...viewerRoute,
            ...pullRequestRoutes,
            'GET /repos/issues/search': respond(
                [
                    createGiteaSearchedIssue({
                        created_at: '2026-10-28T00:00:00Z',
                    }),
                    createGiteaSearchedIssue({
                        number: 4,
                        created_at: '2026-10-01T00:00:00Z',
                    }),
                ],
                200,
            ),
        });

        assert.deepEquals(
            {
                numbers: (
                    await forge.searchPullRequests({
                        createdAfter: createUtcFullDate('2026-10-15T00:00:00Z'),
                    })
                ).items.map((pullRequest) => pullRequest.number),
                searches: requests
                    .filter((request) => request.url.pathname.endsWith('/search'))
                    .map((request) => request.url.search),
            },
            {
                numbers: [
                    5,
                ],
                searches: [
                    '?type=pulls&state=all&since=2026-10-15T00%3A00%3A00.000Z&page=1&limit=50',
                ],
            },
        );
    });
    it('keeps only merged pull requests for the merged state', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...viewerRoute,
            ...pullRequestRoutes,
            'GET /repos/issues/search': respond(
                [
                    createGiteaSearchedIssue({
                        pull_request: {
                            merged: true,
                        },
                    }),
                    createGiteaSearchedIssue({
                        number: 4,
                    }),
                ],
                2,
            ),
        });

        assert.deepEquals(
            {
                numbers: (
                    await forge.searchPullRequests({
                        state: PullRequestState.Merged,
                    })
                ).items.map((pullRequest) => pullRequest.number),
                search: requests.find((request) => request.url.pathname.endsWith('/search'))?.url
                    .search,
            },
            {
                numbers: [
                    5,
                ],
                search: '?type=pulls&state=closed&page=1&limit=50',
            },
        );
    });
    it('merges one search per kind of involvement, then sorts and truncates', async () => {
        const issuesByFilter: Readonly<
            Record<string, ReturnType<typeof createGiteaSearchedIssue>[]>
        > = {
            created: [
                createGiteaSearchedIssue({
                    number: 5,
                    updated_at: '2026-10-29T00:00:00Z',
                }),
            ],
            assigned: [
                createGiteaSearchedIssue({
                    number: 5,
                    updated_at: '2026-10-29T00:00:00Z',
                }),
                createGiteaSearchedIssue({
                    number: 3,
                    updated_at: '2026-10-31T00:00:00Z',
                }),
            ],
            mentioned: [
                createGiteaSearchedIssue({
                    number: 2,
                    updated_at: '2026-10-30T00:00:00Z',
                    pull_request: {
                        merged: true,
                    },
                }),
            ],
            review_requested: [
                createGiteaSearchedIssue({
                    number: 1,
                    updated_at: '2026-10-20T00:00:00Z',
                    pull_request: null,
                }),
            ],
            reviewed: [],
        };
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...viewerRoute,
            ...pullRequestRoutes,
            'GET /repos/issues/search'(url) {
                const filterName = assertWrap.isDefined(
                    Object.keys(issuesByFilter).find((name) => name in url.searchParams),
                );
                return respond(issuesByFilter[filterName], issuesByFilter[filterName]?.length)();
            },
            'GET /pulls/3': respond(
                createGiteaPullRequestDetails({
                    number: 3,
                }),
            ),
            'GET /pulls/3/reviews': respond([], 0),
        });

        const output = await forge.searchPullRequests({
            isInvolved: true,
            state: PullRequestState.Closed,
            sort: PullRequestSort.UpdatedDescending,
            maxCount: 2,
        });

        assert.deepEquals(
            {
                numbers: output.items.map((pullRequest) => pullRequest.number),
                isTruncated: output.isTruncated,
                searchCount: requests.filter((request) => request.url.pathname.endsWith('/search'))
                    .length,
            },
            {
                numbers: [
                    3,
                    5,
                ],
                isTruncated: true,
                searchCount: 5,
            },
        );
    });
});

describe(`${GiteaForge.name} searchPullRequests filters`, () => {
    const viewerUser = createGiteaUser({
        login: 'viewer-user',
    });
    const otherUser = createGiteaUser({
        login: 'other-user',
    });

    function createFilterRoutes({
        details,
        searchPages,
    }: Readonly<{
        details: ReadonlyArray<ReturnType<typeof createGiteaPullRequestDetails>>;
        /** The issue numbers to answer each search page with, and a repeat of the last page after. */
        searchPages: ReadonlyArray<ReadonlyArray<number>>;
    }>) {
        return {
            ...viewerRoute,
            'GET /user/teams': respond(
                [
                    {
                        id: 7,
                    },
                ],
                1,
            ),
            'GET /repos/issues/search'(url: Parameters<MockRouteHandler>[0]) {
                const numbers =
                    searchPages[Number(url.searchParams.page?.[0]) - 1] || searchPages.at(-1) || [];
                return respond(
                    numbers.map((number) => {
                        return createGiteaSearchedIssue({
                            number,
                        });
                    }),
                    1000,
                )();
            },
            ...typedObjectFromEntries(
                details.flatMap((pullRequest) => {
                    return [
                        [
                            `GET /pulls/${pullRequest.number}`,
                            respond(pullRequest),
                        ] as const,
                        [
                            `GET /pulls/${pullRequest.number}/reviews`,
                            respond([], 0),
                        ] as const,
                    ];
                }),
            ),
            'GET /commits/bce9bddeb64eac3477e354e7ff87135ec1f04fd0/status': respond({
                state: GiteaStatusState.Success,
                statuses: null,
            }),
        };
    }

    function createDetails(
        number: number,
        overrides: Partial<ReturnType<typeof createGiteaPullRequestDetails>> = {},
    ) {
        return createGiteaPullRequestDetails({
            number,
            user: otherUser,
            assignees: null,
            requested_reviewers: null,
            requested_reviewers_teams: null,
            ...overrides,
        });
    }

    it('sends the filters its search supports', async () => {
        const {forge, requests} = createGiteaTestForge(
            GiteaForge,
            createFilterRoutes({
                details: [
                    createDetails(1, {
                        requested_reviewers: [
                            viewerUser,
                        ],
                    }),
                    createDetails(2, {
                        requested_reviewers_teams: [
                            {
                                id: 7,
                                name: 'reviewers',
                            },
                        ],
                    }),
                ],
                searchPages: [
                    [
                        1,
                        2,
                    ],
                ],
            }),
        );

        const output = await forge.searchPullRequests({
            isAuthored: true,
            isReviewedByViewer: true,
            isRequestedDirectly: true,
        });

        assert.deepEquals(
            {
                numbers: output.items.map((pullRequest) => pullRequest.number),
                search: requests.find((request) => request.url.pathname.endsWith('/search'))?.url
                    .search,
            },
            {
                numbers: [
                    1,
                ],
                search: '?type=pulls&state=all&review_requested=true&created=true&reviewed=true&page=1&limit=50',
            },
        );
    });
    it('filters drafts, assignees, repos, archived repos, and negations client-side', async () => {
        const {forge} = createGiteaTestForge(
            GiteaForge,
            createFilterRoutes({
                details: [
                    createDetails(1),
                    createDetails(2, {
                        draft: true,
                        user: viewerUser,
                    }),
                    createDetails(3, {
                        assignees: [
                            viewerUser,
                        ],
                    }),
                    createDetails(4, {
                        base: {
                            ...createGiteaPullRequest().base,
                            repo: {
                                ...createGiteaRepoName(),
                                archived: true,
                                permissions: {
                                    admin: false,
                                    push: false,
                                },
                            },
                        },
                    }),
                    createDetails(5, {
                        requested_reviewers_teams: [
                            {
                                id: 7,
                                name: 'reviewers',
                            },
                        ],
                    }),
                ],
                searchPages: [
                    [
                        1,
                        2,
                        3,
                        4,
                        5,
                    ],
                ],
            }),
        );
        async function numbersFor(
            params: Parameters<typeof forge.searchPullRequests>[0],
        ): Promise<number[]> {
            return (await forge.searchPullRequests(params)).items.map(
                (pullRequest) => pullRequest.number,
            );
        }

        assert.deepEquals(
            {
                draft: await numbersFor({
                    isDraft: true,
                }),
                notDraft: await numbersFor({
                    isDraft: false,
                }),
                assigned: await numbersFor({
                    hasAssignees: true,
                }),
                unassigned: await numbersFor({
                    hasAssignees: false,
                }),
                repos: await numbersFor({
                    repos: [
                        {
                            host: 'gitea.example.com',
                            owner: 'example-owner',
                            name: 'example-repo',
                        },
                    ],
                }),
                excludedRepos: await numbersFor({
                    excludedRepos: [
                        {
                            host: 'gitea.example.com',
                            owner: 'example-owner',
                            name: 'example-repo',
                        },
                    ],
                }),
                notAuthored: await numbersFor({
                    not: {
                        isAuthored: true,
                    },
                }),
                notAssigned: await numbersFor({
                    not: {
                        isAssigned: true,
                    },
                }),
                notReviewRequested: await numbersFor({
                    not: {
                        isReviewRequested: true,
                    },
                }),
                archivedExcluded: await numbersFor({
                    isArchivedExcluded: true,
                }),
            },
            {
                draft: [
                    2,
                ],
                notDraft: [
                    1,
                    3,
                    4,
                    5,
                ],
                assigned: [
                    3,
                ],
                unassigned: [
                    1,
                    2,
                    4,
                    5,
                ],
                repos: [
                    1,
                    2,
                    3,
                    4,
                    5,
                ],
                excludedRepos: [],
                notAuthored: [
                    1,
                    3,
                    4,
                    5,
                ],
                notAssigned: [
                    1,
                    2,
                    4,
                    5,
                ],
                notReviewRequested: [
                    1,
                    2,
                    3,
                    4,
                ],
                archivedExcluded: [
                    1,
                    2,
                    3,
                    5,
                ],
            },
        );
    });
    it('keeps fetching pull requests until maxCount pass the client-side filters', async () => {
        const numbers = createArray(20, (index) => index + 1);
        const {forge, requests} = createGiteaTestForge(
            GiteaForge,
            createFilterRoutes({
                details: numbers.map((number) => {
                    return createDetails(number, {
                        draft: number === 12,
                    });
                }),
                searchPages: [
                    numbers,
                ],
            }),
        );

        const output = await forge.searchPullRequests({
            isDraft: true,
            maxCount: 1,
        });

        assert.deepEquals(
            {
                numbers: output.items.map((pullRequest) => pullRequest.number),
                isTruncated: output.isTruncated,
                fetchedCount: requests.filter((request) => {
                    return /\/pulls\/\d+$/.test(request.url.pathname);
                }).length,
            },
            {
                numbers: [
                    12,
                ],
                isTruncated: true,
                fetchedCount: 16,
            },
        );
    });
    it('stops listing search pages at the page cap and reports truncation', async () => {
        const numbers = createArray(50, (index) => index + 1);
        const {forge, requests} = createGiteaTestForge(
            GiteaForge,
            createFilterRoutes({
                details: numbers.map((number) => createDetails(number)),
                searchPages: [
                    numbers,
                ],
            }),
        );

        const output = await forge.searchPullRequests({
            isDraft: true,
        });

        assert.deepEquals(
            {
                count: output.items.length,
                isTruncated: output.isTruncated,
                searchCount: requests.filter((request) => request.url.pathname.endsWith('/search'))
                    .length,
            },
            {
                count: 0,
                isTruncated: true,
                searchCount: 10,
            },
        );
    });
    it('narrows the search to the owner that every repo shares', async () => {
        const {forge, requests} = createGiteaTestForge(
            GiteaForge,
            createFilterRoutes({
                details: [],
                searchPages: [
                    [],
                ],
            }),
        );
        async function searches(owners: ReadonlyArray<string>) {
            await forge.searchPullRequests({
                repos: owners.map((owner, index) => {
                    return {
                        host: 'Gitea.Example.com',
                        owner,
                        name: `repo-${index}`,
                    };
                }),
            });
            return requests.findLast((request) => request.url.pathname.endsWith('/search'))?.url
                .search;
        }

        assert.deepEquals(
            [
                await searches([
                    'Example-Owner',
                    'example-owner',
                ]),
                await searches([
                    'first-owner',
                    'second-owner',
                ]),
            ],
            [
                '?type=pulls&state=all&owner=Example-Owner&page=1&limit=50',
                '?type=pulls&state=all&page=1&limit=50',
            ],
        );
    });
    it('finds nothing without a request when no repo is on the forge host', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {});

        assert.deepEquals(
            await forge.searchPullRequests({
                repos: [
                    {
                        host: 'other.example.com',
                        owner: 'example-owner',
                        name: 'example-repo',
                    },
                ],
            }),
            {
                items: [],
                isTruncated: false,
                rateLimit: undefined,
            },
        );
        assert.isLengthExactly(requests, 0);
    });
});

describe(`${GiteaForge.name} reviews`, () => {
    const viewer = createGiteaUser({
        login: 'viewer-user',
    });

    it("lists reviews, keeping only the current user's pending review", async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...viewerRoute,
            'GET /pulls/5/reviews'(url) {
                return url.searchParams.page?.[0] === '1'
                    ? respond(
                          [
                              createGiteaReview({
                                  state: GiteaReviewState.Approved,
                                  dismissed: true,
                              }),
                              createGiteaReview({
                                  id: 21,
                                  state: GiteaReviewState.Pending,
                              }),
                              createGiteaReview({
                                  id: 22,
                                  user: viewer,
                                  state: GiteaReviewState.Pending,
                                  html_url: '',
                              }),
                              createGiteaReview({
                                  id: 23,
                                  user: null,
                                  state: GiteaReviewState.RequestReview,
                                  commit_id: '',
                              }),
                          ],
                          /** Counts a pending review hidden from the current user. */
                          5,
                      )()
                    : respond([], 5)();
            },
        });

        assert.deepEquals(
            {
                output: await forge.listReviews({
                    pullRequestNumber: 5,
                }),
                requestCount: requests.length,
            },
            {
                output: {
                    items: [
                        {
                            id: '20',
                            author: {
                                username: 'reviewer-user',
                                displayName: 'Example User',
                                avatarUrl: 'https://gitea.example.com/avatars/1',
                                profileUrl: 'https://gitea.example.com/example-user',
                                isBot: false,
                            },
                            state: ReviewState.Dismissed,
                            commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                            body: 'Looks fine.',
                            url: 'https://gitea.example.com/example-owner/example-repo/pulls/5#pullrequestreview-20',
                            submittedAt: createUtcFullDate('2026-10-29T12:00:00Z'),
                        },
                        {
                            id: '22',
                            author: {
                                username: 'viewer-user',
                                displayName: 'Example User',
                                avatarUrl: 'https://gitea.example.com/avatars/1',
                                profileUrl: 'https://gitea.example.com/example-user',
                                isBot: false,
                            },
                            state: ReviewState.Pending,
                            commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                            body: 'Looks fine.',
                            url: '',
                            submittedAt: undefined,
                        },
                    ],
                    isTruncated: false,
                },
                requestCount: 3,
            },
        );
    });
    it('gets a review', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET /pulls/5/reviews/20': respond(
                createGiteaReview({
                    user: null,
                    commit_id: '',
                    state: GiteaReviewState.RequestChanges,
                }),
            ),
        });

        assert.deepEquals(
            await forge.getReview({
                pullRequestNumber: 5,
                reviewId: '20',
            }),
            {
                id: '20',
                author: undefined,
                state: ReviewState.ChangesRequested,
                commitSha: undefined,
                body: 'Looks fine.',
                url: 'https://gitea.example.com/example-owner/example-repo/pulls/5#pullrequestreview-20',
                submittedAt: createUtcFullDate('2026-10-29T12:00:00Z'),
            },
        );
    });
    it("hides another user's pending review, a review request, and a missing review", async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            ...viewerRoute,
            'GET /pulls/5/reviews/21': respond(
                createGiteaReview({
                    state: GiteaReviewState.Pending,
                }),
            ),
            'GET /pulls/5/reviews/22': respond(
                createGiteaReview({
                    user: viewer,
                    state: GiteaReviewState.Pending,
                }),
            ),
            'GET /pulls/5/reviews/23': respond(
                createGiteaReview({
                    state: GiteaReviewState.RequestReview,
                }),
            ),
            'GET /pulls/5/reviews/24': respondNotFound,
        });

        assert.deepEquals(
            await Promise.all(
                [
                    '21',
                    '22',
                    '23',
                    '24',
                ].map(async (reviewId) => {
                    return (
                        await forge.getReview({
                            pullRequestNumber: 5,
                            reviewId,
                        })
                    )?.state;
                }),
            ),
            [
                undefined,
                ReviewState.Pending,
                undefined,
                undefined,
            ],
        );
    });
    it('throws other review errors', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET /pulls/5/reviews/20': respondForbidden,
        });

        await assert.throws(
            forge.getReview({
                pullRequestNumber: 5,
                reviewId: '20',
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
    it('lists review comments up to maxCount', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET /pulls/5/reviews/20/comments': respond([
                createGiteaReviewComment({
                    position: 0,
                }),
                createGiteaReviewComment({
                    id: 31,
                }),
            ]),
        });

        assert.deepEquals(
            await forge.listReviewComments({
                pullRequestNumber: 5,
                reviewId: '20',
                maxCount: 1,
            }),
            {
                items: [
                    {
                        id: '30',
                        path: 'src/index.ts',
                        line: undefined,
                        isOutdated: false,
                        body: 'Rename this.',
                        url: 'https://gitea.example.com/example-owner/example-repo/pulls/5#issuecomment-30',
                    },
                ],
                isTruncated: true,
            },
        );
    });
    it('keeps the oldest review comments when the server lists them out of order', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET /pulls/5/reviews/20/comments': respond([
                createGiteaReviewComment({
                    id: 33,
                    created_at: '2026-10-29T12:00:02Z',
                }),
                createGiteaReviewComment({
                    id: 32,
                    created_at: '2026-10-29T12:00:01Z',
                }),
                createGiteaReviewComment({
                    id: 31,
                    created_at: '2026-10-29T12:00:01Z',
                }),
            ]),
        });
        const {items} = await forge.listReviewComments({
            pullRequestNumber: 5,
            reviewId: '20',
            maxCount: 2,
        });

        assert.deepEquals(
            items.map((comment) => comment.id),
            [
                '31',
                '32',
            ],
        );
    });
    it('lists issue comments', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET /issues/5/comments': respond([
                createGiteaIssueComment({
                    user: null,
                }),
                createGiteaIssueComment({
                    id: 41,
                }),
            ]),
        });

        assert.deepEquals(
            await forge.listIssueComments({
                pullRequestNumber: 5,
            }),
            {
                items: [
                    {
                        id: '40',
                        author: undefined,
                        body: 'Thanks!',
                        url: 'https://gitea.example.com/example-owner/example-repo/pulls/5#issuecomment-40',
                        createdAt: createUtcFullDate('2026-10-29T13:00:00Z'),
                    },
                    {
                        id: '41',
                        author: {
                            username: 'example-user',
                            displayName: 'Example User',
                            avatarUrl: 'https://gitea.example.com/avatars/1',
                            profileUrl: 'https://gitea.example.com/example-user',
                            isBot: false,
                        },
                        body: 'Thanks!',
                        url: 'https://gitea.example.com/example-owner/example-repo/pulls/5#issuecomment-40',
                        createdAt: createUtcFullDate('2026-10-29T13:00:00Z'),
                    },
                ],
                isTruncated: false,
            },
        );
    });
    it('creates pending and submitted reviews', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'POST /pulls/5/reviews'(url, body) {
                return respond(
                    createGiteaReview({
                        state: assertWrapValidShape(body, giteaReviewEventShape).event,
                    }),
                )();
            },
        });

        const pendingReview = await forge.createReview({
            pullRequestNumber: 5,
            commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
            comments: [
                {
                    path: 'src/index.ts',
                    line: 4,
                    body: 'Rename this.',
                },
            ],
        });
        const approval = await forge.createReview({
            pullRequestNumber: 5,
            commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
            verdict: ReviewVerdict.Approve,
            body: 'Ship it.',
        });

        assert.deepEquals(
            {
                states: [
                    pendingReview.state,
                    approval.state,
                ],
                bodies: requests.map((request) => request.body),
            },
            {
                states: [
                    ReviewState.Pending,
                    ReviewState.Approved,
                ],
                bodies: [
                    {
                        event: GiteaReviewState.Pending,
                        body: giteaReviewBodyPlaceholder,
                        commit_id: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                        comments: [
                            {
                                path: 'src/index.ts',
                                body: 'Rename this.',
                                new_position: 4,
                            },
                        ],
                    },
                    {
                        event: GiteaReviewState.Approved,
                        body: 'Ship it.',
                        commit_id: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                    },
                ],
            },
        );
    });
    it('fills in a blank body unless the review is an approval', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'POST /pulls/5/reviews': respond(
                createGiteaReview({
                    state: GiteaReviewState.Pending,
                    body: giteaReviewBodyPlaceholder,
                }),
            ),
        });
        const pendingReview = await forge.createReview({
            pullRequestNumber: 5,
            commitSha: 'head-commit',
        });
        await forge.createReview({
            pullRequestNumber: 5,
            commitSha: 'head-commit',
            verdict: ReviewVerdict.Approve,
        });

        assert.deepEquals(
            {
                body: pendingReview.body,
                sentBodies: requests.map((request) => request.body),
            },
            {
                body: '',
                sentBodies: [
                    {
                        event: GiteaReviewState.Pending,
                        body: giteaReviewBodyPlaceholder,
                        commit_id: 'head-commit',
                    },
                    {
                        event: GiteaReviewState.Approved,
                        commit_id: 'head-commit',
                    },
                ],
            },
        );
    });
    it('adds comments to the pending review in order', async () => {
        const pendingReview = createGiteaReview({
            user: viewer,
            state: GiteaReviewState.Pending,
            commit_id: 'review-commit',
        });
        const postedComments: ReturnType<typeof createGiteaReviewComment>[] = [
            createGiteaReviewComment(),
        ];
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...createVersionRoute('1.27.0'),
            ...viewerRoute,
            'GET /pulls/5/reviews/20': respond(pendingReview),
            'GET /pulls/5/reviews/20/comments'() {
                return respond(postedComments)();
            },
            'POST /pulls/5/reviews'() {
                postedComments.unshift(
                    createGiteaReviewComment({
                        id: 30 + postedComments.length,
                        body: `Comment ${postedComments.length}`,
                    }),
                );
                return respond(pendingReview)();
            },
        });

        assert.deepEquals(
            {
                comments: (
                    await forge.addPendingReviewComments({
                        pullRequestNumber: 5,
                        reviewId: '20',
                        comments: [
                            {
                                path: 'src/index.ts',
                                line: 1,
                                body: 'Comment 1',
                            },
                            {
                                path: 'src/index.ts',
                                line: 2,
                                body: 'Comment 2',
                            },
                        ],
                    })
                ).map((comment) => comment.body),
                postBodies: requests
                    .filter((request) => request.method === HttpMethod.Post)
                    .map((request) => request.body),
            },
            {
                comments: [
                    'Comment 1',
                    'Comment 2',
                ],
                postBodies: [
                    1,
                    2,
                ].map((line) => {
                    return {
                        event: GiteaReviewState.Pending,
                        body: 'Looks fine.',
                        commit_id: 'review-commit',
                        comments: [
                            {
                                path: 'src/index.ts',
                                body: `Comment ${line}`,
                                new_position: line,
                            },
                        ],
                    };
                }),
            },
        );
    });
    it("rejects adding comments to a review that isn't the current user's pending one", async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            ...createVersionRoute('1.27.0'),
            ...viewerRoute,
            'GET /pulls/5/reviews/20': respond(createGiteaReview()),
            'GET /pulls/5/reviews/21': respond(
                createGiteaReview({
                    state: GiteaReviewState.Pending,
                }),
            ),
            'GET /pulls/5/reviews/20/comments': respond([]),
            'GET /pulls/5/reviews/21/comments': respond([]),
        });

        await Promise.all(
            [
                '20',
                '21',
            ].map(async (reviewId) => {
                await assert.throws(
                    forge.addPendingReviewComments({
                        pullRequestNumber: 5,
                        reviewId,
                        comments: [],
                    }),
                    {
                        matchMessage: `Review ${reviewId} isn't the current user's pending review`,
                    },
                );
            }),
        );
    });
    it('submits a pending review', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'POST /pulls/5/reviews/20': respond(
                createGiteaReview({
                    state: GiteaReviewState.RequestChanges,
                }),
            ),
        });

        assert.deepEquals(
            {
                state: (
                    await forge.submitPendingReview({
                        pullRequestNumber: 5,
                        reviewId: '20',
                        verdict: ReviewVerdict.RequestChanges,
                        body: 'Please fix.',
                    })
                ).state,
                body: requests[0]?.body,
            },
            {
                state: ReviewState.ChangesRequested,
                body: {
                    event: GiteaReviewState.RequestChanges,
                    body: 'Please fix.',
                },
            },
        );
    });
});

describe(`${GiteaForge.name} pull request writes`, () => {
    it('comments, updates, assigns, and requests reviewers', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...createVersionRoute('1.27.0'),
            'POST /issues/5/comments': respond(createGiteaIssueComment()),
            'PATCH /pulls/5': respond(
                createGiteaPullRequestDetails({
                    title: 'New title',
                }),
            ),
            'POST /issues/5/assignees': respond(createGiteaPullRequestDetails()),
            'POST /pulls/5/requested_reviewers': respond([]),
        });

        assert.deepEquals(
            {
                commentId: (
                    await forge.createIssueComment({
                        pullRequestNumber: 5,
                        body: 'Thanks!',
                    })
                ).id,
                title: (
                    await forge.updatePullRequest({
                        pullRequestNumber: 5,
                        title: 'New title',
                    })
                ).title,
                assigned: await forge.addAssignees({
                    pullRequestNumber: 5,
                    usernames: [
                        'example-user',
                    ],
                }),
                requested: await forge.requestReviewers({
                    pullRequestNumber: 5,
                    usernames: [
                        'reviewer-user',
                    ],
                    teamSlugs: [
                        'reviewers',
                    ],
                }),
                bodies: requests.map((request) => request.body),
            },
            {
                commentId: '40',
                title: 'New title',
                assigned: undefined,
                requested: undefined,
                bodies: [
                    {
                        body: 'Thanks!',
                    },
                    {
                        title: 'New title',
                    },
                    {
                        assignees: [
                            'example-user',
                        ],
                    },
                    /** The server version lookup for the team review requests capability. */
                    undefined,
                    {
                        reviewers: [
                            'reviewer-user',
                        ],
                        team_reviewers: [
                            'reviewers',
                        ],
                    },
                ],
            },
        );
    });
    it('replaces the assignees on servers without the route for adding them', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'POST /issues/5/assignees': respondNotFound,
            'GET /issues/5': respond({
                assignees: [
                    createGiteaUser({
                        login: 'existing-user',
                    }),
                ],
            }),
            'PATCH /issues/5': respond({}),
        });
        await forge.addAssignees({
            pullRequestNumber: 5,
            usernames: [
                'existing-user',
                'new-user',
            ],
        });

        assert.deepEquals(
            requests.map((request) => {
                return {
                    method: request.method,
                    body: request.body,
                };
            }),
            [
                {
                    method: HttpMethod.Post,
                    body: {
                        assignees: [
                            'existing-user',
                            'new-user',
                        ],
                    },
                },
                {
                    method: HttpMethod.Get,
                    body: undefined,
                },
                {
                    method: HttpMethod.Patch,
                    body: {
                        assignees: [
                            'existing-user',
                            'new-user',
                        ],
                    },
                },
            ],
        );
    });
    it('rethrows assignee errors other than a missing route', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'POST /issues/5/assignees': respondForbidden,
        });

        await assert.throws(
            forge.addAssignees({
                pullRequestNumber: 5,
                usernames: [
                    'new-user',
                ],
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
        assert.isLengthExactly(requests, 1);
    });
    it("can't mark files viewed", async () => {
        const {forge} = createGiteaTestForge(GiteaForge, createVersionRoute('1.27.0'));

        await assert.throws(
            forge.markFilesViewed({
                pullRequestNumber: 5,
                paths: [
                    'src/index.ts',
                ],
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
    });
});

describe(`${GiteaForge.name} pull request details and threads`, () => {
    const threadRoutes = {
        ...createVersionRoute('1.27.0'),
        ...viewerRoute,
        'GET /pulls/5': respond(createGiteaPullRequestDetails()),
        'GET /pulls/5/reviews': respond(
            [
                createGiteaReview({
                    comments_count: 2,
                }),
                createGiteaReview({
                    id: 21,
                    comments_count: 1,
                }),
                createGiteaReview({
                    id: 22,
                    state: GiteaReviewState.Pending,
                    comments_count: 1,
                }),
                createGiteaReview({
                    id: 23,
                }),
            ],
            4,
        ),
        /** Listed newest first, the way Gitea's random order can return them. */
        'GET /pulls/5/reviews/20/comments': respond([
            createGiteaReviewComment({
                id: 31,
                position: 0,
                original_position: 2,
                created_at: '2026-10-29T12:01:00Z',
            }),
            createGiteaReviewComment({
                resolver: createGiteaUser(),
            }),
        ]),
        'GET /pulls/5/reviews/21/comments': respond([
            createGiteaReviewComment({
                id: 32,
                pull_request_review_id: 21,
                body: 'Done.',
                created_at: '2026-10-29T12:05:00Z',
            }),
        ]),
        'GET /issues/comments/30/reactions': respond([
            {
                user: createGiteaUser({
                    login: 'viewer-user',
                }),
                content: '+1',
            },
            {
                user: null,
                content: '+1',
            },
            {
                user: createGiteaUser({
                    login: 'other-user',
                }),
                content: 'custom-server-reaction',
            },
        ]),
        'GET /issues/comments/31/reactions': respond(null),
        'GET /issues/comments/32/reactions': respond([]),
    };
    const expectedThreads = [
        {
            id: '20/30',
            line: 4,
            isResolved: true,
            canToggleResolved: true,
            commentIds: [
                '30',
                '32',
            ],
            reactions: [
                {
                    reaction: Reaction.ThumbsUp,
                    count: 2,
                    hasViewerReacted: true,
                },
            ],
        },
        {
            id: '20/31',
            line: undefined,
            isResolved: false,
            canToggleResolved: true,
            commentIds: [
                '31',
            ],
            reactions: [],
        },
    ];

    function summarizeThreads(threads: ReadonlyArray<ReviewThread>) {
        return threads.map((thread) => {
            return {
                id: thread.id,
                line: thread.line,
                isResolved: thread.isResolved,
                canToggleResolved: thread.canToggleResolved,
                commentIds: thread.comments.map((comment) => comment.id),
                reactions: thread.comments[0]?.reactions,
            };
        });
    }

    const detailsIncludeRoutes = {
        'GET /branches/main': respond(createGiteaBranch()),
        'GET /pulls/5/commits': respond([], 3),
        'GET /issues/5/timeline': respondByPage([
            [
                createGiteaTimelineEvent(),
            ],
        ]),
    };

    it('gets pull request details', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            ...threadRoutes,
            ...detailsIncludeRoutes,
            'GET /commits/bce9bddeb64eac3477e354e7ff87135ec1f04fd0/status': respond({
                state: GiteaStatusState.Failure,
                statuses: [
                    {
                        context: 'ci/test',
                        status: GiteaStatusState.Failure,
                        description: '',
                        target_url: 'https://ci.example.com/1',
                    },
                ],
            }),
            'GET /issues/5/comments': respond([
                createGiteaIssueComment(),
            ]),
            'GET /issues/comments/40/reactions': respond([
                {
                    user: createGiteaUser({
                        login: 'other-user',
                    }),
                    content: 'heart',
                },
            ]),
        });
        const details = assertWrap.isDefined(
            await forge.getPullRequestDetails({
                pullRequestNumber: 5,
            }),
        );

        assert.deepEquals(
            {
                ...details,
                pullRequest: {
                    ...selectFrom(details.pullRequest, {
                        number: true,
                        diffStats: true,
                        commitCount: true,
                        mergeStatus: true,
                        markedReadyAt: true,
                        threadCounts: true,
                        reviewGate: true,
                    }),
                    checkState: details.pullRequest.checkSummary.state,
                    reviewRequests: details.pullRequest.reviewRequests.map((request) => {
                        return request.user?.username || request.team?.slug;
                    }),
                    latestVerdicts: details.pullRequest.latestVerdicts.map((review) => review.id),
                },
                checks: details.checks.map((check) => check.name),
                reviews: details.reviews.map((review) => review.id),
                threads: summarizeThreads(details.threads),
                comments: details.comments.map((comment) => {
                    return {
                        id: comment.id,
                        reactions: comment.reactions,
                    };
                }),
            },
            {
                pullRequest: {
                    number: 5,
                    diffStats: {
                        additions: 12,
                        deletions: 3,
                        changedFiles: 2,
                    },
                    commitCount: 3,
                    mergeStatus: {
                        canMerge: true,
                        blockers: [],
                    },
                    markedReadyAt: createUtcFullDate('2026-10-29T11:00:00Z'),
                    threadCounts: {
                        resolved: 1,
                        total: 2,
                    },
                    reviewGate: {
                        state: ReviewGateState.NotRequired,
                        approvalsRequired: 0,
                        approvalsLeft: 0,
                    },
                    checkState: CheckState.Failure,
                    reviewRequests: [
                        'requested-user',
                        'reviewers',
                    ],
                    latestVerdicts: [],
                },
                checks: [
                    'ci/test',
                ],
                reviews: [
                    '20',
                    '21',
                    '23',
                ],
                threads: expectedThreads,
                comments: [
                    {
                        id: '40',
                        reactions: [
                            {
                                reaction: Reaction.Heart,
                                count: 1,
                                hasViewerReacted: false,
                            },
                        ],
                    },
                ],
            },
        );
    });
    it('names the reacting users and has no file-level threads', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            ...threadRoutes,
        });
        const {items} = await forge.listReviewThreads({
            pullRequestNumber: 5,
            include: {
                [ItemInclude.ReactionUsers]: true,
            },
        });

        assert.deepEquals(
            {
                isFileLevel: items.map((thread) => thread.isFileLevel),
                reactions: items
                    .flatMap((thread) => thread.comments)
                    .flatMap((comment) => comment.reactions)
                    .map((group) => {
                        return {
                            reaction: group.reaction,
                            users: group.users.map((user) => user.username),
                        };
                    }),
            },
            {
                isFileLevel: items.map(() => false),
                reactions: [
                    {
                        reaction: Reaction.ThumbsUp,
                        users: [
                            'viewer-user',
                        ],
                    },
                ],
            },
        );
    });
    it('adds author roles to the pull request, its comments, and its thread comments', async () => {
        function memberRoute() {
            return new Response(undefined, {
                status: 204,
            });
        }
        const {forge} = createGiteaTestForge(
            GiteaForge,
            new Proxy(
                {
                    ...threadRoutes,
                    ...detailsIncludeRoutes,
                    'GET /pulls/5/reviews/21/comments': respond([
                        createGiteaReviewComment({
                            id: 32,
                            pull_request_review_id: 21,
                            user: null,
                        }),
                    ]),
                    'GET /commits/bce9bddeb64eac3477e354e7ff87135ec1f04fd0/status': respond({
                        state: GiteaStatusState.Success,
                        statuses: null,
                    }),
                    'GET /issues/5/comments': respond([
                        createGiteaIssueComment(),
                    ]),
                    'GET /issues/comments/40/reactions': respond([]),
                },
                {
                    get(target, key) {
                        return typeof key === 'string' &&
                            key.startsWith('GET /orgs/example-owner/members/')
                            ? memberRoute
                            : Reflect.get(target, key);
                    },
                },
            ),
        );
        const details = assertWrap.isDefined(
            await forge.getPullRequestDetails({
                pullRequestNumber: 5,
                include: {
                    [ItemInclude.AuthorRoles]: true,
                },
            }),
        );
        const {items: threads} = await forge.listReviewThreads({
            pullRequestNumber: 5,
            include: {
                [ItemInclude.AuthorRoles]: true,
            },
        });

        assert.deepEquals(
            {
                pullRequest: details.pullRequest.authorRole,
                comments: details.comments.map((comment) => comment.authorRole),
                detailThreadRoles: details.threads
                    .flatMap((thread) => thread.comments)
                    .map((comment) => comment.authorRole),
                listedThreadRoles: threads
                    .flatMap((thread) => thread.comments)
                    .map((comment) => comment.authorRole),
            },
            {
                pullRequest: AuthorRole.Member,
                comments: [
                    AuthorRole.Member,
                ],
                detailThreadRoles: [
                    AuthorRole.Member,
                    undefined,
                    AuthorRole.Member,
                ],
                listedThreadRoles: [
                    AuthorRole.Member,
                    undefined,
                    AuthorRole.Member,
                ],
            },
        );
    });
    it('fills in missing labels and review requests and maps merge blockers', async () => {
        await Promise.all(
            [
                {
                    pullRequest: {
                        mergeable: false,
                        draft: true,
                    },
                    expected: [
                        MergeBlocker.Draft,
                    ],
                },
                {
                    pullRequest: {
                        mergeable: false,
                    },
                    expected: [
                        MergeBlocker.Conflicts,
                    ],
                },
            ].map(async ({pullRequest, expected}) => {
                const {forge} = createGiteaTestForge(GiteaForge, {
                    ...createVersionRoute('1.27.0'),
                    ...viewerRoute,
                    ...detailsIncludeRoutes,
                    'GET /pulls/5': respond(
                        createGiteaPullRequestDetails({
                            ...pullRequest,
                            labels: null,
                            requested_reviewers: null,
                            requested_reviewers_teams: null,
                        }),
                    ),
                    'GET /pulls/5/reviews': respond([], 0),
                    'GET /commits/bce9bddeb64eac3477e354e7ff87135ec1f04fd0/status': respond({
                        state: GiteaStatusState.Success,
                        statuses: null,
                    }),
                    'GET /issues/5/comments': respond([]),
                });
                const details = assertWrap.isDefined(
                    await forge.getPullRequestDetails({
                        pullRequestNumber: 5,
                    }),
                );

                assert.deepEquals(
                    {
                        labels: details.pullRequest.labels,
                        reviewRequests: details.pullRequest.reviewRequests,
                        blockers: details.pullRequest.mergeStatus.blockers,
                    },
                    {
                        labels: [],
                        reviewRequests: [],
                        blockers: expected,
                    },
                );
            }),
        );
    });
    it('resolves missing pull request details to undefined and throws other errors', async () => {
        assert.isUndefined(
            await createGiteaTestForge(GiteaForge, {
                ...viewerRoute,
                'GET /pulls/5': respondNotFound,
            }).forge.getPullRequestDetails({
                pullRequestNumber: 5,
            }),
        );
        await assert.throws(
            createGiteaTestForge(GiteaForge, {
                ...viewerRoute,
                'GET /pulls/5': respondForbidden,
            }).forge.getPullRequestDetails({
                pullRequestNumber: 5,
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
    it('leaves out diff stats Gitea omits and skips checks without a head sha', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...createVersionRoute('1.27.0'),
            ...viewerRoute,
            'GET /pulls/5': respond(
                createGiteaPullRequestDetails({
                    head: {
                        ref: 'refs/pull/5/head',
                        label: '',
                        sha: '',
                        repo_id: 10,
                    },
                    additions: undefined,
                    deletions: undefined,
                    changed_files: undefined,
                }),
            ),
            ...detailsIncludeRoutes,
            'GET /pulls/5/commits': respond([]),
            'GET /pulls/5/reviews': respond([], 0),
            'GET /issues/5/comments': respond([]),
        });
        const details = assertWrap.isDefined(
            await forge.getPullRequestDetails({
                pullRequestNumber: 5,
            }),
        );

        assert.deepEquals(
            {
                ...selectFrom(details.pullRequest, {
                    diffStats: true,
                    commitCount: true,
                }),
                checks: details.checks,
                paths: requests.map((request) => request.url.pathname).toSorted(),
            },
            {
                diffStats: undefined,
                commitCount: undefined,
                checks: [],
                paths: [
                    '/api/v1/repos/example-owner/example-repo/branches/main',
                    '/api/v1/repos/example-owner/example-repo/issues/5/comments',
                    '/api/v1/repos/example-owner/example-repo/issues/5/timeline',
                    '/api/v1/repos/example-owner/example-repo/issues/5/timeline',
                    '/api/v1/repos/example-owner/example-repo/pulls/5',
                    '/api/v1/repos/example-owner/example-repo/pulls/5/commits',
                    '/api/v1/repos/example-owner/example-repo/pulls/5/reviews',
                    '/api/v1/user',
                    '/api/v1/version',
                ],
            },
        );
    });
    it("throws when a request other than the pull request's own isn't found", async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            ...threadRoutes,
            ...detailsIncludeRoutes,
            'GET /commits/bce9bddeb64eac3477e354e7ff87135ec1f04fd0/status': respondNotFound,
            'GET /issues/5/comments': respond([]),
        });

        await assert.throws(
            forge.getPullRequestDetails({
                pullRequestNumber: 5,
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
    it('groups review comments into threads across reviews', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, threadRoutes);
        const {items, isTruncated} = await forge.listReviewThreads({
            pullRequestNumber: 5,
            maxCount: 1,
        });

        assert.deepEquals(
            {
                items: summarizeThreads(items),
                isTruncated,
            },
            {
                items: expectedThreads.slice(0, 1),
                isTruncated: true,
            },
        );
    });
    it('only lets the author or a pusher resolve threads, and not in an archived repo', async () => {
        await Promise.all(
            [
                {
                    pullRequest: createGiteaPullRequestDetails({
                        user: createGiteaUser({
                            login: 'viewer-user',
                        }),
                        base: {
                            ...createGiteaPullRequestDetails().base,
                            repo: {
                                ...createGiteaRepoName(),
                                archived: false,
                                permissions: {
                                    admin: false,
                                    push: false,
                                },
                            },
                        },
                    }),
                    expected: true,
                },
                {
                    pullRequest: createGiteaPullRequestDetails({
                        base: {
                            ...createGiteaPullRequestDetails().base,
                            repo: {
                                ...createGiteaRepoName(),
                                archived: false,
                                permissions: {
                                    admin: false,
                                    push: false,
                                },
                            },
                        },
                    }),
                    expected: false,
                },
                {
                    pullRequest: createGiteaPullRequestDetails({
                        base: {
                            ...createGiteaPullRequestDetails().base,
                            repo: {
                                ...createGiteaRepoName(),
                                archived: true,
                                permissions: {
                                    admin: false,
                                    push: true,
                                },
                            },
                        },
                    }),
                    expected: false,
                },
            ].map(async ({pullRequest, expected}) => {
                const {forge} = createGiteaTestForge(GiteaForge, {
                    ...createVersionRoute('1.27.0'),
                    ...threadRoutes,
                    'GET /pulls/5': respond(pullRequest),
                });
                const {items} = await forge.listReviewThreads({
                    pullRequestNumber: 5,
                });

                assert.deepEquals(
                    items.map((thread) => thread.canToggleResolved),
                    [
                        expected,
                        expected,
                    ],
                );
            }),
        );
    });
});

describe(`${GiteaForge.name} thread and reaction writes`, () => {
    it('replies to a thread', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...createVersionRoute('1.27.0'),
            'POST /pulls/5/comments/30/replies': respond(
                createGiteaReviewComment({
                    id: 33,
                    body: 'Reply.',
                }),
            ),
        });

        assert.deepEquals(
            {
                reply: await forge.replyToThread({
                    pullRequestNumber: 5,
                    threadId: '20/30',
                    body: 'Reply.',
                }),
                sentBody: requests[1]?.body,
            },
            {
                reply: {
                    id: '33',
                    author: {
                        username: 'reviewer-user',
                        displayName: 'Example User',
                        avatarUrl: 'https://gitea.example.com/avatars/1',
                        profileUrl: 'https://gitea.example.com/example-user',
                        isBot: false,
                    },
                    body: 'Reply.',
                    url: 'https://gitea.example.com/example-owner/example-repo/pulls/5#issuecomment-30',
                    createdAt: createUtcFullDate('2026-10-29T12:00:00Z'),
                    reactions: [],
                },
                sentBody: {
                    body: 'Reply.',
                },
            },
        );
    });
    it('rejects thread ids it did not make', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, createVersionRoute('1.27.0'));

        await Promise.all(
            [
                '30',
                '20/30/1',
                '20/abc',
            ].map(async (threadId) => {
                await assert.throws(
                    forge.replyToThread({
                        pullRequestNumber: 5,
                        threadId,
                        body: 'Reply.',
                    }),
                    {
                        matchMessage: `'${threadId}' isn't a Gitea review thread id.`,
                    },
                );
            }),
        );
    });
    it('resolves and unresolves a thread through its first comment', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...createVersionRoute('1.27.0'),
            'POST /pulls/comments/30/resolve'() {
                return new Response(undefined, {
                    status: 204,
                });
            },
            'POST /pulls/comments/30/unresolve'() {
                return new Response(undefined, {
                    status: 204,
                });
            },
        });
        await forge.setThreadResolved({
            pullRequestNumber: 5,
            threadId: '20/30',
            isResolved: true,
        });
        await forge.setThreadResolved({
            pullRequestNumber: 5,
            threadId: '20/30',
            isResolved: false,
        });

        assert.deepEquals(
            requests.map((request) => request.url.pathname),
            [
                '/api/v1/version',
                '/api/v1/repos/example-owner/example-repo/pulls/comments/30/resolve',
                '/api/v1/repos/example-owner/example-repo/pulls/comments/30/unresolve',
            ],
        );
    });
    it('adds and removes reactions', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...createVersionRoute('1.27.0'),
            'POST /issues/comments/30/reactions': respond({
                user: createGiteaUser(),
                content: '+1',
            }),
            'DELETE /issues/comments/30/reactions'() {
                return new Response(undefined, {
                    status: 200,
                });
            },
        });
        await forge.setReaction({
            pullRequestNumber: 5,
            commentId: '30',
            reaction: Reaction.ThumbsUp,
            hasReacted: true,
        });
        await forge.setReaction({
            pullRequestNumber: 5,
            commentId: '30',
            reaction: Reaction.Eyes,
            hasReacted: false,
        });

        assert.deepEquals(
            requests.map((request) => {
                return {
                    method: request.method,
                    body: request.body,
                };
            }),
            [
                {
                    method: HttpMethod.Get,
                    body: undefined,
                },
                {
                    method: HttpMethod.Post,
                    body: {
                        content: '+1',
                    },
                },
                {
                    method: HttpMethod.Delete,
                    body: {
                        content: 'eyes',
                    },
                },
            ],
        );
    });
});

describe(`${GiteaForge.name} merging`, () => {
    it('merges with the capitalized form keys', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'POST /pulls/5/merge': respond({}),
        });
        await forge.mergePullRequest({
            pullRequestNumber: 5,
            method: MergeMethod.Squash,
            commitTitle: 'Add a feature (#5)',
            commitMessage: 'Details.',
            expectedHeadSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
        });

        assert.deepEquals(requests[0]?.body, {
            Do: 'squash',
            MergeTitleField: 'Add a feature (#5)',
            MergeMessageField: 'Details.',
            head_commit_id: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
        });
    });
    it('sends branch deletion and fast-forward merges, and reads back whether auto-merge scheduled', async () => {
        const results = await Promise.all(
            [
                false,
                true,
            ].map(async (merged) => {
                const {forge, requests} = createGiteaTestForge(GiteaForge, {
                    ...createVersionRoute('1.27.0'),
                    'POST /pulls/5/merge': respond({}),
                    'GET /pulls/5': respond(
                        createGiteaPullRequestDetails({
                            merged,
                        }),
                    ),
                });
                const output = await forge.mergePullRequest({
                    pullRequestNumber: 5,
                    method: MergeMethod.FastForward,
                    isBranchDeletedAfter: true,
                    isAutoMerge: true,
                });

                return {
                    isMerged: output.isMerged,
                    body: requests.find((request) => request.method === HttpMethod.Post)?.body,
                };
            }),
        );

        assert.deepEquals(
            results.map((result) => result.isMerged),
            [
                false,
                true,
            ],
        );
        assert.deepEquals(results[0]?.body, {
            Do: 'fast-forward-only',
            delete_branch_after_merge: true,
            merge_when_checks_succeed: true,
        });
    });
    it('retries a merge that Gitea asks to try again later, then gives up', async () => {
        function tryAgain() {
            return Response.json(
                {
                    message: 'Please try again later',
                },
                {
                    status: 405,
                },
            );
        }
        const mergeParams = {
            pullRequestNumber: 5,
            method: MergeMethod.Merge,
        };
        const counts = {
            recovered: 0,
            exhausted: 0,
        };
        const recovering = createGiteaTestForge(FastRetryGiteaForge, {
            'POST /pulls/5/merge'() {
                counts.recovered++;
                return counts.recovered < 3 ? tryAgain() : Response.json({});
            },
        });
        const exhausted = createGiteaTestForge(FastRetryGiteaForge, {
            'POST /pulls/5/merge'() {
                counts.exhausted++;
                return tryAgain();
            },
        });

        assert.deepEquals(await recovering.forge.mergePullRequest(mergeParams), {
            isMerged: true,
        });
        await assert.throws(exhausted.forge.mergePullRequest(mergeParams), {
            matchConstructor: MergeBlockedError,
        });
        assert.deepEquals(counts, {
            recovered: 3,
            exhausted: 6,
        });
    });
    it('does not retry a 405 without the try again message', async () => {
        const counts = {
            requests: 0,
        };
        const {forge} = createGiteaTestForge(FastRetryGiteaForge, {
            'POST /pulls/5/merge'() {
                counts.requests++;
                return Response.json(
                    {
                        message: 'Not allowed',
                    },
                    {
                        status: 405,
                    },
                );
            },
        });

        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Merge,
            }),
            {
                matchConstructor: MergeBlockedError,
            },
        );
        assert.strictEquals(counts.requests, 1);
    });
    it('turns refused merges into MergeBlockedError', async () => {
        await Promise.all(
            [
                {
                    status: 405,
                    body: {
                        message: 'Please try again later',
                    },
                    expectedMessage: 'Please try again later',
                },
                {
                    status: 409,
                    /** Gitea's `ErrMergeConflicts`, which has no `message`. */
                    body: {
                        Style: 'rebase',
                        StdOut: '',
                        StdErr: 'CONFLICT (content): Merge conflict in src/index.ts',
                        Err: {},
                    },
                    expectedMessage:
                        "Pull request #5 wasn't merged: it conflicts with its base branch, or its head changed during the merge.",
                },
                {
                    status: 405,
                    body: {
                        message: '',
                    },
                    expectedMessage:
                        "Pull request #5 wasn't merged: the forge refused to merge it.",
                },
            ].map(async ({status, body, expectedMessage}) => {
                const {forge} = createGiteaTestForge(FastRetryGiteaForge, {
                    ...createVersionRoute('1.27.0'),
                    'POST /pulls/5/merge'() {
                        return Response.json(body, {
                            status,
                        });
                    },
                });

                await assert.throws(
                    forge.mergePullRequest({
                        pullRequestNumber: 5,
                        method: MergeMethod.Rebase,
                    }),
                    {
                        matchConstructor: MergeBlockedError,
                        matchMessage: expectedMessage,
                    },
                );
            }),
        );
    });
    it('reports a closed pull request as blocked, and rethrows a missing one', async () => {
        await assert.throws(
            createGiteaTestForge(GiteaForge, {
                'POST /pulls/5/merge': respondNotFound,
                'GET /pulls/5': respond(
                    createGiteaPullRequestDetails({
                        state: GiteaIssueState.Closed,
                    }),
                ),
            }).forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Merge,
            }),
            {
                matchConstructor: MergeBlockedError,
                matchMessage: "Pull request #5 wasn't merged: it's closed.",
            },
        );
        await assert.throws(
            createGiteaTestForge(GiteaForge, {
                'POST /pulls/5/merge': respondNotFound,
                'GET /pulls/5': respondNotFound,
            }).forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Merge,
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
    it('rethrows other merge errors', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'POST /pulls/5/merge': respondForbidden,
        });

        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Merge,
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
    it('rethrows merge errors that are not HTTP responses', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'POST /pulls/5/merge'() {
                throw new TypeError('fetch failed');
            },
        });

        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Merge,
            }),
            {
                matchConstructor: TypeError,
                matchMessage: 'fetch failed',
            },
        );
    });
});

describe(`${GiteaForge.name} author roles`, () => {
    const roleRoutes = {
        'GET /orgs/example-owner/members/member-user'() {
            return new Response(undefined, {
                status: 204,
            });
        },
        'GET /orgs/example-owner/members/collaborator-user': respondNotFound,
        'GET /orgs/example-owner/members/stranger-user': respondNotFound,
        'GET /collaborators/collaborator-user'() {
            return new Response(undefined, {
                status: 204,
            });
        },
        'GET /collaborators/stranger-user': respondNotFound,
        'GET /orgs/example-owner/members/hidden-user': respondForbidden,
    };
    const reviewers = [
        'Example-Owner',
        'member-user',
        'collaborator-user',
        'stranger-user',
        'hidden-user',
        'member-user',
    ];

    it('finds each distinct author role with the fewest requests', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...viewerRoute,
            ...roleRoutes,
            'GET /pulls/5/reviews': respond(
                reviewers.map((login, index) => {
                    return createGiteaReview({
                        id: index + 1,
                        user: createGiteaUser({
                            login,
                        }),
                    });
                }),
                reviewers.length,
            ),
        });
        const {items} = await forge.listReviews({
            pullRequestNumber: 5,
            include: {
                [ItemInclude.AuthorRoles]: true,
            },
        });

        assert.deepEquals(
            {
                roles: items.map((review) => review.authorRole),
                lookupCount: requests.filter((request) => {
                    return /\/(members|collaborators)\//.test(request.url.pathname);
                }).length,
            },
            {
                roles: [
                    AuthorRole.Owner,
                    AuthorRole.Member,
                    AuthorRole.Collaborator,
                    AuthorRole.None,
                    undefined,
                    AuthorRole.Member,
                ],
                lookupCount: 6,
            },
        );
    });
    it("doesn't look up roles unless selected, or for a review with no author", async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...viewerRoute,
            'GET /pulls/5/reviews': respond(
                [
                    createGiteaReview({
                        user: null,
                    }),
                ],
                1,
            ),
        });

        assert.deepEquals(
            [
                (
                    await forge.listReviews({
                        pullRequestNumber: 5,
                    })
                ).items.map((review) => 'authorRole' in review),
                (
                    await forge.listReviews({
                        pullRequestNumber: 5,
                        include: {
                            [ItemInclude.AuthorRoles]: true,
                        },
                    })
                ).items.map((review) => review.authorRole),
                requests.length,
            ],
            [
                [
                    false,
                ],
                [
                    undefined,
                ],
                3,
            ],
        );
    });
    it('rethrows role lookup errors other than forbidden', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            ...viewerRoute,
            'GET /pulls/5/reviews': respond(
                [
                    createGiteaReview(),
                ],
                1,
            ),
            'GET /orgs/example-owner/members/reviewer-user'() {
                return Response.json(
                    {
                        message: 'broken',
                    },
                    {
                        status: 400,
                    },
                );
            },
        });

        await assert.throws(
            forge.listReviews({
                pullRequestNumber: 5,
                include: {
                    [ItemInclude.AuthorRoles]: true,
                },
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
    it('adds the author role to a single review and to issue comments', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            ...viewerRoute,
            ...roleRoutes,
            'GET /pulls/5/reviews/20': respond(
                createGiteaReview({
                    user: createGiteaUser({
                        login: 'member-user',
                    }),
                }),
            ),
            'GET /issues/5/comments': respond([
                createGiteaIssueComment({
                    user: createGiteaUser({
                        login: 'collaborator-user',
                    }),
                }),
            ]),
        });
        const include = {
            [ItemInclude.AuthorRoles]: true,
        } as const;

        assert.deepEquals(
            {
                review: (
                    await forge.getReview({
                        pullRequestNumber: 5,
                        reviewId: '20',
                        include,
                    })
                )?.authorRole,
                comments: (
                    await forge.listIssueComments({
                        pullRequestNumber: 5,
                        include,
                    })
                ).items.map((comment) => comment.authorRole),
            },
            {
                review: AuthorRole.Member,
                comments: [
                    AuthorRole.Collaborator,
                ],
            },
        );
    });
    it("gives review comments the review author's role", async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            ...roleRoutes,
            'GET /pulls/5/reviews/20': respond(
                createGiteaReview({
                    user: createGiteaUser({
                        login: 'member-user',
                    }),
                }),
            ),
            'GET /pulls/5/reviews/21': respond(
                createGiteaReview({
                    user: null,
                }),
            ),
            'GET /pulls/5/reviews/20/comments': respond([
                createGiteaReviewComment(),
            ]),
            'GET /pulls/5/reviews/21/comments': respond([
                createGiteaReviewComment(),
            ]),
        });
        const [
            member,
            anonymous,
        ] = await Promise.all(
            [
                '20',
                '21',
            ].map(async (reviewId) => {
                return (
                    await forge.listReviewComments({
                        pullRequestNumber: 5,
                        reviewId,
                        include: {
                            [ItemInclude.AuthorRoles]: true,
                        },
                    })
                ).items.map((comment) => comment.authorRole);
            }),
        );

        assert.deepEquals(
            {
                member,
                anonymous,
            },
            {
                member: [
                    AuthorRole.Member,
                ],
                anonymous: [
                    undefined,
                ],
            },
        );
    });
});

describe(`${GiteaForge.name} pull request creation and reading`, () => {
    it('creates a pull request, marking a draft with a title prefix', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'POST /pulls': respond(createGiteaPullRequestDetails()),
        });

        await Promise.all(
            [
                false,
                true,
            ].map(async (isDraft) => {
                await forge.createPullRequest({
                    title: 'Add a feature',
                    body: 'Details.',
                    baseBranch: 'main',
                    headBranch: 'feature',
                    isDraft,
                });
            }),
        );

        assert.deepEquals(
            requests.map((request) => request.body).toSorted(),
            [
                {
                    title: 'Add a feature',
                    body: 'Details.',
                    base: 'main',
                    head: 'feature',
                },
                {
                    title: 'WIP: Add a feature',
                    body: 'Details.',
                    base: 'main',
                    head: 'feature',
                },
            ].toSorted(),
        );
    });
    it('sends a fork head as owner:branch', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'POST /pulls': respond(createGiteaPullRequestDetails()),
        });

        await forge.createPullRequest({
            title: 'Add a feature',
            baseBranch: 'main',
            headBranch: 'feature',
            headRepo: {
                host: 'gitea.example.com',
                owner: 'fork-owner',
                name: 'example-repo',
            },
        });

        assert.deepEquals(
            requests.map((request) => request.body),
            [
                {
                    title: 'Add a feature',
                    base: 'main',
                    head: 'fork-owner:feature',
                },
            ],
        );
    });
    it('lists changed files across pages', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET /pulls/5/files': respondByPage([
                createArray(50, (index) => {
                    return {
                        filename: `src/file-${index}.ts`,
                        status: 'changed',
                        additions: 1,
                        deletions: 0,
                    };
                }),
                [
                    {
                        filename: 'src/new.ts',
                        previous_filename: 'src/old.ts',
                        status: 'renamed',
                    },
                ],
            ]),
        });
        const {items, isTruncated} = await forge.listChangedFiles({
            pullRequestNumber: 5,
        });
        const truncated = await forge.listChangedFiles({
            pullRequestNumber: 5,
            maxCount: 2,
        });

        assert.deepEquals(
            {
                count: items.length,
                last: items.at(-1),
                isTruncated,
                truncatedCount: truncated.items.length,
                isTruncatedByMax: truncated.isTruncated,
            },
            {
                count: 51,
                last: {
                    path: 'src/new.ts',
                    previousPath: 'src/old.ts',
                    status: ChangedFileStatus.Renamed,
                    additions: undefined,
                    deletions: undefined,
                    hasLineDiff: false,
                },
                isTruncated: false,
                truncatedCount: 2,
                isTruncatedByMax: true,
            },
        );
    });
    it('renders markdown in the repo context', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'POST /markdown'(url) {
                return new Response(url.pathname.length ? '<p>hi</p>' : '');
            },
        });
        const html = await forge.renderMarkdown({
            text: 'hi',
        });

        assert.deepEquals(
            {
                html,
                body: requests[0]?.body,
            },
            {
                html: '<p>hi</p>',
                body: {
                    Text: 'hi',
                    Mode: 'gfm',
                    Context: 'example-owner/example-repo',
                },
            },
        );
    });
    it('renders empty markdown as an empty string', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'POST /markdown'() {
                return new Response('');
            },
        });

        assert.strictEquals(
            await forge.renderMarkdown({
                text: '',
            }),
            '',
        );
    });
    it('gets file contents, and nothing for directories and missing files', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            'GET /contents/src/index.ts': respond({
                type: 'file',
                size: 5,
                content: btoa('hello'),
            }),
            'GET /contents/big.txt': respond({
                type: 'file',
                size: 7,
                content: null,
            }),
            'GET /raw/big.txt'() {
                return new Response('big one');
            },
            'GET /contents/big-missing.txt': respond({
                type: 'file',
                size: 7,
                content: '',
            }),
            'GET /raw/big-missing.txt': respondNotFound,
            'GET /contents/link': respond({
                type: 'symlink',
                size: 11,
                content: btoa('src/main.ts'),
            }),
            'GET /contents/src': respond([
                {
                    name: 'index.ts',
                },
            ]),
            'GET /contents/missing.ts': respondNotFound,
            'GET /contents/submodule': respond({
                type: 'submodule',
                size: 0,
                content: null,
            }),
        });
        const results = await Promise.all(
            [
                'src/index.ts',
                'src',
                'submodule',
                'missing.ts',
                'big.txt',
                'big-missing.txt',
                'link',
            ].map(async (path) => {
                return await forge.getFileContents({
                    ref: 'main',
                    path,
                });
            }),
        );

        assert.deepEquals(
            {
                text: results.map((result) => result?.text),
                search: requests[0]?.url.search,
            },
            {
                text: [
                    'hello',
                    undefined,
                    undefined,
                    undefined,
                    'big one',
                    undefined,
                    'src/main.ts',
                ],
                search: '?ref=main',
            },
        );
    });
});

describe(`${GiteaForge.name} findPullRequestForCommit`, () => {
    it('finds the pull request a commit was merged as', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET /commits/merge-commit/pull': respond(
                createGiteaPullRequestDetails({
                    state: GiteaIssueState.Closed,
                    merged: true,
                }),
            ),
        });

        assert.strictEquals(
            (
                await forge.findPullRequestForCommit({
                    commitSha: 'merge-commit',
                })
            )?.state,
            PullRequestState.Merged,
        );
    });
    it('falls back to an open pull request with the commit as its head', async () => {
        const routes = {
            'GET /commits/bce9bddeb64eac3477e354e7ff87135ec1f04fd0/pull': respondNotFound,
            'GET /commits/other-commit/pull': respondNotFound,
            'GET /pulls': respond(
                [
                    createGiteaPullRequestDetails(),
                ],
                1,
            ),
        };

        assert.deepEquals(
            [
                (
                    await createGiteaTestForge(GiteaForge, routes).forge.findPullRequestForCommit({
                        commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                    })
                )?.number,
                await createGiteaTestForge(GiteaForge, routes).forge.findPullRequestForCommit({
                    commitSha: 'other-commit',
                }),
            ],
            [
                5,
                undefined,
            ],
        );
    });
    it('throws other errors', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET /commits/some-commit/pull': respondForbidden,
        });

        await assert.throws(
            forge.findPullRequestForCommit({
                commitSha: 'some-commit',
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
});

describe(`${GiteaForge.name} releases`, () => {
    it('gets a release by tag, or undefined when the tag has none', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET /releases/tags/v1.0.0': respond(createGiteaRelease()),
            'GET /releases/tags/v9.0.0': respondNotFound,
        });

        assert.deepEquals(
            [
                await forge.getReleaseByTag({
                    tagName: 'v1.0.0',
                }),
                await forge.getReleaseByTag({
                    tagName: 'v9.0.0',
                }),
            ],
            [
                {
                    id: '60',
                    tagName: 'v1.0.0',
                    name: 'v1.0.0',
                    body: 'First release.',
                    isDraft: false,
                    isPrerelease: false,
                    url: 'https://gitea.example.com/example-owner/example-repo/releases/tag/v1.0.0',
                    createdAt: createUtcFullDate('2026-10-30T12:00:00Z'),
                    publishedAt: createUtcFullDate('2026-10-30T12:00:00Z'),
                },
                undefined,
            ],
        );
    });
    it('throws other release errors', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            'GET /releases/tags/v1.0.0': respondForbidden,
        });

        await assert.throws(
            forge.getReleaseByTag({
                tagName: 'v1.0.0',
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
    it('creates and updates releases, hiding the publish time of drafts', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...createVersionRoute('1.27.0'),
            'POST /releases': respond(
                createGiteaRelease({
                    draft: true,
                    published_at: null,
                }),
            ),
            'PATCH /releases/60': respond(
                createGiteaRelease({
                    name: 'Renamed',
                    draft: true,
                }),
            ),
        });
        const created = await forge.createRelease({
            tagName: 'v1.0.0',
            targetCommitish: 'main',
            isDraft: true,
        });
        const updated = await forge.updateRelease({
            releaseId: created.id,
            name: 'Renamed',
        });

        assert.deepEquals(
            {
                createdPublishedAt: created.publishedAt,
                updatedPublishedAt: updated.publishedAt,
                updatedName: updated.name,
                sentBodies: requests.map((request) => request.body),
            },
            {
                createdPublishedAt: undefined,
                updatedPublishedAt: undefined,
                updatedName: 'Renamed',
                sentBodies: [
                    /** The server version lookup for the release drafts capability. */
                    undefined,
                    {
                        tag_name: 'v1.0.0',
                        target_commitish: 'main',
                        name: 'v1.0.0',
                        draft: true,
                    },
                    {
                        name: 'Renamed',
                    },
                ],
            },
        );
    });
});

describe(`${GiteaForge.name} release assets`, () => {
    it('uploads the file as the multipart attachment field and maps the asset', async () => {
        const sent: {url: string; method: string; form: FormData}[] = [];
        const forge = new GiteaForge({
            repo: {
                host: 'gitea.example.com',
                owner: 'example-owner',
                name: 'example-repo',
            },
            auth: {
                type: AuthType.Token,
                token: 'fake-token',
            },
            fetch(input, init) {
                const url = input instanceof Request ? input.url : input.toString();

                if (url.endsWith('/version')) {
                    return Promise.resolve(
                        Response.json({
                            version: '1.27.0',
                        }),
                    );
                }
                sent.push({
                    url,
                    method: init?.method || '',
                    form: init?.body satisfies BodyInit | null | undefined as FormData,
                });
                return Promise.resolve(
                    Response.json({
                        id: 9,
                        name: 'notes.txt',
                        size: 5,
                        browser_download_url: 'https://gitea.example.com/attachments/notes.txt',
                    }),
                );
            },
        });
        const asset = await forge.uploadReleaseAsset({
            releaseId: '60',
            name: 'notes.txt',
            contents: new TextEncoder().encode('hello'),
        });
        const [request] = sent;
        const attachment = request?.form.get('attachment');

        assert.deepEquals(
            {
                asset,
                url: request?.url,
                method: request?.method,
                fileName: attachment instanceof File ? attachment.name : undefined,
                fileType: attachment instanceof File ? attachment.type : undefined,
                fileText: attachment instanceof File ? await attachment.text() : undefined,
            },
            {
                asset: {
                    id: '9',
                    name: 'notes.txt',
                    size: 5,
                    downloadUrl: 'https://gitea.example.com/attachments/notes.txt',
                },
                url: 'https://gitea.example.com/api/v1/repos/example-owner/example-repo/releases/60/assets?name=notes.txt',
                method: 'POST',
                fileName: 'notes.txt',
                fileType: 'application/octet-stream',
                fileText: 'hello',
            },
        );
    });
});

describe(`${GiteaForge.name} CI`, () => {
    const gitRun = {
        id: 42,
        path: 'tests.yml@refs/heads/main',
        head_branch: 'main',
        head_sha: 'abc123',
        status: 'completed',
        conclusion: 'success',
        html_url: 'https://gitea.example.com/example-owner/example-repo/actions/runs/3',
        created_at: '2026-11-01T10:00:00Z',
        started_at: '2026-11-01T10:00:05Z',
    };

    it('gates CI by server version', async () => {
        const results = await Promise.all(
            [
                '1.24.0',
                '1.25.0',
                '1.26.0',
            ].map(async (version) => {
                const capabilities = await createGiteaTestForge(
                    GiteaForge,
                    createVersionRoute(version),
                ).forge.getCapabilities();

                return selectFrom(capabilities, {
                    [ForgeCapability.CiRuns]: true,
                    [ForgeCapability.DeleteCiRun]: true,
                    [ForgeCapability.RerunFailedJobs]: true,
                    [ForgeCapability.CiJobLogs]: true,
                    [ForgeCapability.ReleaseAssets]: true,
                    [ForgeCapability.SetReleaseLatest]: true,
                });
            }),
        );

        assert.deepEquals(
            results,
            [
                {
                    isRuns: false,
                    isRerun: false,
                },
                {
                    isRuns: true,
                    isRerun: false,
                },
                {
                    isRuns: true,
                    isRerun: true,
                },
            ].map(({isRuns, isRerun}) => {
                return {
                    [ForgeCapability.CiRuns]: isRuns,
                    [ForgeCapability.DeleteCiRun]: isRuns,
                    [ForgeCapability.RerunFailedJobs]: isRerun,
                    [ForgeCapability.CiJobLogs]: true,
                    [ForgeCapability.ReleaseAssets]: true,
                    [ForgeCapability.SetReleaseLatest]: false,
                };
            }),
        );
    });
    it('lists runs, sending the branch and filtering by workflow file name client-side', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...createVersionRoute('1.27.0'),
            'GET /actions/runs': respond({
                workflow_runs: [
                    gitRun,
                    {
                        ...gitRun,
                        id: 43,
                        path: 'lint.yml@refs/heads/main',
                    },
                ],
            }),
        });
        const filtered = await forge.listCiRuns({
            workflow: 'tests.yml',
            branch: 'main',
        });
        const unfiltered = await forge.listCiRuns();

        assert.deepEquals(
            {
                filteredIds: filtered.items.map((run) => run.id),
                unfilteredIds: unfiltered.items.map((run) => run.id),
                searches: requests
                    .filter((request) => request.url.pathname.endsWith('/actions/runs'))
                    .map((request) => request.url.search),
            },
            {
                filteredIds: [
                    '42',
                ],
                unfilteredIds: [
                    '42',
                    '43',
                ],
                searches: [
                    '?page=1&limit=50&branch=main',
                    '?page=1&limit=50',
                ],
            },
        );
    });
    it('treats a null run list as empty', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            ...createVersionRoute('1.27.0'),
            'GET /actions/runs': respond({
                workflow_runs: null,
            }),
        });

        assert.deepEquals((await forge.listCiRuns()).items, []);
    });
    it('lists jobs, treating a null job list as empty', async () => {
        const {forge} = createGiteaTestForge(GiteaForge, {
            ...createVersionRoute('1.27.0'),
            'GET /actions/runs/42/jobs': respond({
                jobs: [
                    {
                        id: 7,
                        run_id: 42,
                        name: 'test',
                        status: 'in_progress',
                        conclusion: null,
                        html_url:
                            'https://gitea.example.com/example-owner/example-repo/actions/runs/3/jobs/0',
                        started_at: '2026-11-01T10:00:05Z',
                        completed_at: null,
                    },
                ],
            }),
            'GET /actions/runs/43/jobs': respond({
                jobs: null,
            }),
        });

        assert.deepEquals(
            [
                (
                    await forge.listCiJobs({
                        ciRunId: '42',
                    })
                ).map((job) => {
                    return selectFrom(job, {
                        status: true,
                        conclusion: true,
                        completedAt: true,
                    });
                }),
                await forge.listCiJobs({
                    ciRunId: '43',
                }),
            ],
            [
                [
                    {
                        status: CiStatus.Running,
                        conclusion: undefined,
                        completedAt: undefined,
                    },
                ],
                [],
            ],
        );
    });
    it('deletes runs, reruns failed jobs, and reads job logs', async () => {
        const {forge, requests} = createGiteaTestForge(GiteaForge, {
            ...createVersionRoute('1.27.0'),
            'DELETE /actions/runs/42'() {
                return new Response(undefined, {
                    status: 204,
                });
            },
            'POST /actions/runs/42/rerun-failed-jobs'() {
                return new Response(undefined, {
                    status: 202,
                });
            },
            'GET /actions/jobs/7/logs'() {
                return new Response('line one\nline two\n');
            },
        });

        assert.deepEquals(
            [
                await forge.deleteCiRun({
                    ciRunId: '42',
                }),
                await forge.rerunFailedJobs({
                    ciRunId: '42',
                }),
                await forge.getJobLog({
                    jobId: '7',
                }),
            ],
            [
                undefined,
                undefined,
                'line one\nline two\n',
            ],
        );
        assert.deepEquals(
            requests
                .filter((request) => request.url.pathname.includes('/actions/'))
                .map((request) => request.method),
            [
                'DELETE',
                'POST',
                'GET',
            ],
        );
    });
});

const testRepos = await readTestRepos();

/**
 * Writes to the real pull requests in `.not-committed/test-repos.json`. The last test deletes the
 * current user's reviews and comments from them, so they don't pile up across runs. Each pull
 * request is the current user's own, and Gitea rejects approving or requesting changes on your own
 * pull request, so those aren't covered here.
 */
[
    {
        ForgeClass: GiteaForge,
        testRepo: testRepos[ForgeType.Gitea],
        label: '',
    },
    {
        ForgeClass: ForgejoForge,
        testRepo: testRepos[ForgeType.Forgejo],
        label: '',
    },
    {
        ForgeClass: GiteaForge,
        testRepo: testRepos.selfHosted?.[ForgeType.Gitea],
        label: ' self-hosted',
    },
    {
        ForgeClass: ForgejoForge,
        testRepo: testRepos.selfHosted?.[ForgeType.Forgejo],
        label: ' self-hosted',
    },
].forEach(({ForgeClass, testRepo, label}) => {
    (testRepo ? describe : describe.skip)(`${ForgeClass.name}${label} live writes`, () => {
        const {pullRequestNumber, serverUrl, ...repo} = assertWrap.isDefined(testRepo);
        const liveForgeParams: GitForgeParams = {
            repo,
            serverUrl,
            auth: {
                type: AuthType.Cli,
            },
            /** Only servers we don't run need their rate limits respected. */
            fetch:
                serverUrl && parseUrl(serverUrl).hostname === 'localhost'
                    ? undefined
                    : createSpacedFetch(),
        };
        const forge = new ForgeClass(liveForgeParams);

        it('comments on the pull request', async () => {
            const comment = await forge.createIssueComment({
                pullRequestNumber,
                body: 'forge-adapter issue comment test.',
            });
            const {items} = await forge.listIssueComments({
                pullRequestNumber,
            });

            assert.isTrue(items.some((item) => item.id === comment.id));
        });
        it('updates the pull request', async () => {
            const body = `Used by forge-adapter tests. Keep open. Last run: ${toUtcIsoString(getNowInUtcTimezone())}`;

            assert.strictEquals(
                (
                    await forge.updatePullRequest({
                        pullRequestNumber,
                        body,
                    })
                ).body,
                body,
            );
        });
        it('assigns the current user', async () => {
            assert.isUndefined(
                await forge.addAssignees({
                    pullRequestNumber,
                    usernames: [
                        (await forge.getCurrentUser()).username,
                    ],
                }),
            );
        });
        it('builds and submits a pending review', async () => {
            const leftoverReview = await forge.getPendingReview({
                pullRequestNumber,
            });
            if (leftoverReview) {
                await forge.submitPendingReview({
                    pullRequestNumber,
                    reviewId: leftoverReview.id,
                    verdict: ReviewVerdict.Comment,
                    body: 'Leftover from a failed forge-adapter test run.',
                });
            }

            const {headSha} = assertWrap.isDefined(
                await forge.getPullRequest({
                    number: pullRequestNumber,
                }),
            );
            const pendingReview = await forge.createReview({
                pullRequestNumber,
                commitSha: headSha,
                comments: [
                    {
                        path: 'test.md',
                        line: 2,
                        body: 'forge-adapter pending review comment test.',
                    },
                ],
            });
            const addedComments = await forge.addPendingReviewComments({
                pullRequestNumber,
                reviewId: pendingReview.id,
                comments: [
                    {
                        path: 'test.md',
                        line: 3,
                        body: 'forge-adapter added review comment test.',
                    },
                ],
            });
            const foundPendingReview = await forge.getPendingReview({
                pullRequestNumber,
            });
            const comments = await forge.listReviewComments({
                pullRequestNumber,
                reviewId: pendingReview.id,
            });
            const submittedReview = await forge.submitPendingReview({
                pullRequestNumber,
                reviewId: pendingReview.id,
                verdict: ReviewVerdict.Comment,
                body: 'forge-adapter submitted review test.',
            });

            assert.deepEquals(
                {
                    pendingState: pendingReview.state,
                    addedCommentLines: addedComments.map((comment) => comment.line),
                    foundPendingReviewId: foundPendingReview?.id,
                    commentLines: comments.items.map((comment) => comment.line).toSorted(),
                    submittedState: submittedReview.state,
                    fetchedState: (
                        await forge.getReview({
                            pullRequestNumber,
                            reviewId: pendingReview.id,
                        })
                    )?.state,
                },
                {
                    pendingState: ReviewState.Pending,
                    addedCommentLines: [
                        3,
                    ],
                    foundPendingReviewId: pendingReview.id,
                    commentLines: [
                        2,
                        3,
                    ],
                    submittedState: ReviewState.Commented,
                    fetchedState: ReviewState.Commented,
                },
            );
        });
        it('creates a submitted review in one call', async () => {
            const {headSha} = assertWrap.isDefined(
                await forge.getPullRequest({
                    number: pullRequestNumber,
                }),
            );

            assert.strictEquals(
                (
                    await forge.createReview({
                        pullRequestNumber,
                        commitSha: headSha,
                        verdict: ReviewVerdict.Comment,
                        body: 'forge-adapter one-call review test.',
                        comments: [
                            {
                                path: 'test.md',
                                line: 1,
                                body: 'forge-adapter one-call review comment test.',
                            },
                        ],
                    })
                ).state,
                ReviewState.Commented,
            );
        });
        it('gets the pull request details', async () => {
            const details = assertWrap.isDefined(
                await forge.getPullRequestDetails({
                    pullRequestNumber,
                }),
            );

            assert.deepEquals(
                {
                    number: details.pullRequest.number,
                    hasThreads: details.threads.length > 0,
                    hasComments: details.comments.length > 0,
                    hasDiffStats: !!details.pullRequest.diffStats?.changedFiles,
                },
                {
                    number: pullRequestNumber,
                    hasThreads: true,
                    hasComments: true,
                    hasDiffStats: true,
                },
            );
        });

        it('lists the pull request with every include', async () => {
            const {items} = await forge.listPullRequests({
                state: PullRequestState.Open,
                include: {
                    [PullRequestInclude.Checks]: true,
                    [PullRequestInclude.Reviews]: true,
                    [PullRequestInclude.Threads]: true,
                    [PullRequestInclude.DiffStats]: true,
                    [PullRequestInclude.MergeStatus]: true,
                    [PullRequestInclude.ReadyAt]: true,
                },
            });
            const pullRequest = assertWrap.isDefined(
                items.find((item) => item.number === pullRequestNumber),
            );

            assert.deepEquals(
                {
                    reviewGate: pullRequest.reviewGate.state,
                    mergeStatus: pullRequest.mergeStatus,
                    hasDiffStats: !!pullRequest.diffStats?.changedFiles,
                    hasCommits: !!pullRequest.commitCount,
                    hasThreads: pullRequest.threadCounts.total > 0,
                },
                {
                    reviewGate: ReviewGateState.NotRequired,
                    mergeStatus: {
                        canMerge: true,
                        blockers: [],
                    },
                    hasDiffStats: true,
                    hasCommits: true,
                    hasThreads: true,
                },
            );
        });
        it('blocks a draft title and dates marking it ready', async () => {
            const {title} = assertWrap.isDefined(
                await forge.getPullRequest({
                    number: pullRequestNumber,
                }),
            );
            const draftedAt = getNowInUtcTimezone();

            await forge.updatePullRequest({
                pullRequestNumber,
                title: `WIP: ${title}`,
            });
            const draftDetails = await forge.getPullRequestDetails({
                pullRequestNumber,
            });
            await forge.updatePullRequest({
                pullRequestNumber,
                title,
            });
            const {markedReadyAt} = assertWrap.isDefined(
                await forge.getPullRequestDetails({
                    pullRequestNumber,
                }),
            ).pullRequest;

            assert.deepEquals(
                {
                    draftBlockers: draftDetails?.pullRequest.mergeStatus.blockers,
                    isReadyDated:
                        !!markedReadyAt &&
                        toUtcIsoString(markedReadyAt) >=
                            toUtcIsoString({
                                ...draftedAt,
                                millisecond: 0,
                                second: 0,
                            }),
                },
                {
                    draftBlockers: [
                        MergeBlocker.Draft,
                    ],
                    isReadyDated: true,
                },
            );
        });

        async function getTestThread() {
            const {items} = await forge.listReviewThreads({
                pullRequestNumber,
            });
            return assertWrap.isDefined(items.find((thread) => thread.path === 'test.md'));
        }

        it('replies to a review thread', async () => {
            const thread = await getTestThread();
            const reply = await forge.replyToThread({
                pullRequestNumber,
                threadId: thread.id,
                body: 'forge-adapter thread reply test.',
            });
            const updatedThread = (
                await forge.listReviewThreads({
                    pullRequestNumber,
                })
            ).items.find((item) => item.id === thread.id);

            assert.isTrue(!!updatedThread?.comments.some((comment) => comment.id === reply.id));
        });
        it('resolves and unresolves a review thread', async () => {
            const thread = await getTestThread();

            if (!(await forge.getCapabilities())[ForgeCapability.SetThreadResolved]) {
                await assert.throws(
                    forge.setThreadResolved({
                        pullRequestNumber,
                        threadId: thread.id,
                        isResolved: true,
                    }),
                    {
                        matchConstructor: UnsupportedForgeOperationError,
                    },
                );
                return;
            }

            async function setAndRead(isResolved: boolean) {
                await forge.setThreadResolved({
                    pullRequestNumber,
                    threadId: thread.id,
                    isResolved,
                });
                return (
                    await forge.listReviewThreads({
                        pullRequestNumber,
                    })
                ).items.find((item) => item.id === thread.id)?.isResolved;
            }

            assert.deepEquals(
                {
                    canToggleResolved: thread.canToggleResolved,
                    resolved: await setAndRead(true),
                    unresolved: await setAndRead(false),
                },
                {
                    canToggleResolved: true,
                    resolved: true,
                    unresolved: false,
                },
            );
        });
        it('adds and removes a reaction on a review comment', async () => {
            const thread = await getTestThread();
            const commentId = assertWrap.isDefined(thread.comments[0]).id;

            async function setAndRead(hasReacted: boolean) {
                await forge.setReaction({
                    pullRequestNumber,
                    commentId,
                    reaction: Reaction.Eyes,
                    hasReacted,
                });
                return !!(await getTestThread()).comments[0]?.reactions.some((group) => {
                    return group.reaction === Reaction.Eyes && group.hasViewerReacted;
                });
            }

            assert.deepEquals(
                {
                    added: await setAndRead(true),
                    removed: await setAndRead(false),
                },
                {
                    added: true,
                    removed: false,
                },
            );
        });
        it('finds the pull request by its head commit', async () => {
            const {headSha} = assertWrap.isDefined(
                await forge.getPullRequest({
                    number: pullRequestNumber,
                }),
            );

            assert.strictEquals(
                (
                    await forge.findPullRequestForCommit({
                        commitSha: headSha,
                    })
                )?.number,
                pullRequestNumber,
            );
        });
        it("doesn't find a release for a missing tag", async () => {
            assert.isUndefined(
                await forge.getReleaseByTag({
                    tagName: 'forge-adapter-missing-tag',
                }),
            );
        });
        it('finds the pull request in a search', async () => {
            const {items} = await forge.searchPullRequests({
                isInvolved: true,
                state: PullRequestState.Open,
            });

            assert.isTrue(
                items.some((item) => {
                    return (
                        item.number === pullRequestNumber &&
                        item.baseRepo.owner === repo.owner &&
                        item.baseRepo.name === repo.name
                    );
                }),
            );
        });
        it('searches with the filters that the server and the client apply', async () => {
            const repoRef = {
                ...repo,
                host: forge.host,
            };
            async function search(
                params: Parameters<typeof forge.searchPullRequests>[0],
            ): Promise<PullRequest[]> {
                return (
                    await forge.searchPullRequests({
                        repos: [
                            repoRef,
                        ],
                        state: PullRequestState.Open,
                        sort: PullRequestSort.CreatedAscending,
                        maxCount: 5,
                        ...params,
                    })
                ).items;
            }
            function numbers(pullRequests: ReadonlyArray<PullRequest>) {
                return pullRequests.map((pullRequest) => pullRequest.number);
            }

            const [
                authored,
                notAuthored,
                nonDrafts,
                assigned,
                unassigned,
                excludedRepos,
                notArchived,
                reviewedByViewer,
                requestedDirectly,
                notReviewRequested,
            ] = await Promise.all([
                search({
                    isAuthored: true,
                }),
                search({
                    not: {
                        isAuthored: true,
                    },
                }),
                search({
                    isDraft: false,
                }),
                search({
                    hasAssignees: true,
                }),
                search({
                    hasAssignees: false,
                }),
                search({
                    excludedRepos: [
                        repoRef,
                    ],
                }),
                search({
                    isArchivedExcluded: true,
                }),
                search({
                    isReviewedByViewer: true,
                }),
                search({
                    isRequestedDirectly: true,
                }),
                forge.searchPullRequests({
                    repos: [
                        repoRef,
                    ],
                    state: PullRequestState.Open,
                    not: {
                        isReviewRequested: true,
                    },
                    include: {
                        [PullRequestInclude.Reviews]: true,
                    },
                }),
            ]);

            assert.deepEquals(
                {
                    authoredIncludes: numbers(authored).includes(pullRequestNumber),
                    notAuthored: notAuthored.length,
                    nonDrafts:
                        numbers(nonDrafts).includes(pullRequestNumber) &&
                        nonDrafts.every((item) => !item.isDraft),
                    assigned: numbers(assigned).includes(pullRequestNumber),
                    unassigned: unassigned.some((item) => item.assignees.length),
                    excludedRepos: excludedRepos.length,
                    notArchivedIncludes: numbers(notArchived).includes(pullRequestNumber),
                    reviewedByViewer: reviewedByViewer.length,
                    requestedDirectly: requestedDirectly.length,
                    notReviewRequested: notReviewRequested.items.some((item) => {
                        return !!item.viewerReviewStatus.request;
                    }),
                },
                {
                    authoredIncludes: true,
                    notAuthored: 0,
                    nonDrafts: true,
                    assigned: true,
                    unassigned: false,
                    excludedRepos: 0,
                    notArchivedIncludes: true,
                    reviewedByViewer: 0,
                    requestedDirectly: 0,
                    notReviewRequested: false,
                },
            );

            await withOwnPullRequest(
                {
                    isDraft: true,
                },
                async ({pullRequest}) => {
                    const drafts = await search({
                        isDraft: true,
                        sort: PullRequestSort.CreatedDescending,
                    });

                    assert.deepEquals(
                        {
                            includesNewDraft: numbers(drafts).includes(pullRequest.number),
                            onlyDrafts: drafts.every((item) => item.isDraft),
                        },
                        {
                            includesNewDraft: true,
                            onlyDrafts: true,
                        },
                    );
                },
            );
        });
        it("gives the current user the owner's or an organization member's role", async () => {
            const {authorRole} = assertWrap.isDefined(
                await forge.getPullRequestDetails({
                    pullRequestNumber,
                    include: {
                        [ItemInclude.AuthorRoles]: true,
                    },
                }),
            ).pullRequest;
            const isOwnRepo =
                (await forge.getCurrentUser()).username.toLowerCase() === repo.owner.toLowerCase();

            assert.strictEquals(authorRole, isOwnRepo ? AuthorRole.Owner : AuthorRole.Member);
        });
        it('renders markdown against the repo', async () => {
            const html = await forge.renderMarkdown({
                text: `Hi @${repo.owner}, see [the docs](docs/readme.md).`,
            });

            assert.deepEquals(
                {
                    linksMention: html.includes('href="') && html.includes(`@${repo.owner}`),
                    keepsRepoRelativeLink: html.includes(`/${repo.owner}/${repo.name}/`),
                },
                {
                    linksMention: true,
                    keepsRepoRelativeLink: true,
                },
            );
        });

        /**
         * Gives `run` a pull request between two branches that only this test made, so merging
         * never touches the repo's real branches. Whatever `run` leaves behind is closed and
         * deleted afterwards. Cleanup ignores HTTP errors, because Forgejo answers a missing branch
         * with a 500.
         */
        async function withOwnPullRequest(
            {isDraft = false}: Readonly<{isDraft?: boolean}>,
            run: (
                context: Readonly<{
                    pullRequest: Awaited<ReturnType<typeof forge.createPullRequest>>;
                    headBranch: string;
                    filePath: string;
                }>,
            ) => Promise<void>,
        ) {
            const id = crypto.randomUUID().slice(0, 8);
            const baseBranch = `forge-adapter-test-base-${id}`;
            const headBranch = `forge-adapter-test-head-${id}`;
            const filePath = `forge-adapter-test-${id}.md`;
            const repoPaths = [
                'repos',
                repo.owner,
                repo.name,
            ];

            async function ignoreHttpErrors(promise: Promise<unknown>) {
                try {
                    await promise;
                } catch (error) {
                    if (!(error instanceof ForgeHttpError)) {
                        throw error;
                    }
                }
            }

            try {
                const baseSource = assertWrap.isDefined((await forge.getRepo()).defaultBranch);

                await forge.rest({
                    method: HttpMethod.Post,
                    paths: [
                        ...repoPaths,
                        'branches',
                    ],
                    body: {
                        new_branch_name: baseBranch,
                        old_branch_name: baseSource,
                    },
                    responseShape: unknownShape(),
                });
                await forge.rest({
                    method: HttpMethod.Post,
                    paths: [
                        ...repoPaths,
                        'branches',
                    ],
                    body: {
                        new_branch_name: headBranch,
                        old_branch_name: baseBranch,
                    },
                    responseShape: unknownShape(),
                });
                await forge.rest({
                    method: HttpMethod.Post,
                    paths: [
                        ...repoPaths,
                        'contents',
                        filePath,
                    ],
                    body: {
                        branch: headBranch,
                        content: btoa(`${id}\n`),
                        message: 'forge-adapter test file.',
                    },
                    responseShape: unknownShape(),
                });

                const pullRequest = await forge.createPullRequest({
                    title: `forge-adapter test ${id}`,
                    body: 'Made and removed by the forge-adapter tests.',
                    baseBranch,
                    headBranch,
                    isDraft,
                });

                try {
                    await run({
                        pullRequest,
                        headBranch,
                        filePath,
                    });
                } finally {
                    await ignoreHttpErrors(
                        forge.rest({
                            method: HttpMethod.Patch,
                            paths: [
                                ...repoPaths,
                                'pulls',
                                String(pullRequest.number),
                            ],
                            body: {
                                state: 'closed',
                            },
                            responseShape: unknownShape(),
                        }),
                    );
                }
            } finally {
                await Promise.all(
                    [
                        headBranch,
                        baseBranch,
                    ].map(async (branch) => {
                        await ignoreHttpErrors(
                            forge.rest({
                                method: HttpMethod.Delete,
                                paths: [
                                    ...repoPaths,
                                    'branches',
                                    branch,
                                ],
                                responseShape: unknownShape(),
                            }),
                        );
                    }),
                );
            }
        }

        async function doesBranchExist(branch: string) {
            return !!(await undefinedIfNotFound(
                forge.rest({
                    method: HttpMethod.Get,
                    paths: [
                        'repos',
                        repo.owner,
                        repo.name,
                        'branches',
                        branch,
                    ],
                    responseShape: unknownShape(),
                }),
            ));
        }

        it('creates a draft pull request and reads its files', async () => {
            await withOwnPullRequest(
                {
                    isDraft: true,
                },
                async ({pullRequest, headBranch, filePath}) => {
                    const details = assertWrap.isDefined(
                        await forge.getPullRequestDetails({
                            pullRequestNumber: pullRequest.number,
                        }),
                    );
                    const {items: files} = await forge.listChangedFiles({
                        pullRequestNumber: pullRequest.number,
                    });
                    const contents = await forge.getFileContents({
                        ref: headBranch,
                        path: filePath,
                    });

                    assert.deepEquals(
                        {
                            isDraft: pullRequest.isDraft,
                            blockers: details.pullRequest.mergeStatus.blockers,
                            files: files.map((file) => {
                                return selectFrom(file, {
                                    path: true,
                                    status: true,
                                    hasLineDiff: true,
                                });
                            }),
                            hasText: !!contents?.text?.trim(),
                            missing: await forge.getFileContents({
                                ref: headBranch,
                                path: 'forge-adapter-missing-file.md',
                            }),
                        },
                        {
                            isDraft: true,
                            blockers: [
                                MergeBlocker.Draft,
                            ],
                            files: [
                                {
                                    path: filePath,
                                    status: ChangedFileStatus.Added,
                                    hasLineDiff: true,
                                },
                            ],
                            hasText: true,
                            missing: undefined,
                        },
                    );
                },
            );
        });
        [
            MergeMethod.Merge,
            MergeMethod.FastForward,
        ].forEach((method) => {
            it(`merges a pull request with ${method} and deletes its branch`, async () => {
                const cleanupForge = createLiveCleanupForge(ForgeClass, liveForgeParams);
                /** Organizations can turn merge styles off for their repos. */
                const originalUnits = await cleanupForge.getRepoUnits();
                await cleanupForge.setRepoUnits({
                    allow_merge_commits: true,
                    allow_fast_forward_only_merge: true,
                });

                try {
                    await withOwnPullRequest({}, async ({pullRequest, headBranch}) => {
                        const output = await forge.mergePullRequest({
                            pullRequestNumber: pullRequest.number,
                            method,
                            isBranchDeletedAfter: true,
                        });

                        assert.deepEquals(
                            {
                                isMerged: output.isMerged,
                                state: (
                                    await forge.getPullRequest({
                                        number: pullRequest.number,
                                    })
                                )?.state,
                                hasBranch: await doesBranchExist(headBranch),
                            },
                            {
                                isMerged: true,
                                state: PullRequestState.Merged,
                                hasBranch: false,
                            },
                        );
                    });
                } finally {
                    await cleanupForge.setRepoUnits(originalUnits);
                }
            });
        });
        it("schedules an auto-merge that hasn't happened yet", async () => {
            await withOwnPullRequest({}, async ({pullRequest}) => {
                const protectionPaths = repoPaths({
                    repo: {
                        ...repo,
                        host: forge.host,
                    },
                    paths: [
                        'branch_protections',
                    ],
                });
                /**
                 * Gitea merges at once unless a check it requires is unfinished, and only branch
                 * protection makes a check required. This check never reports.
                 */
                await forge.rest({
                    method: HttpMethod.Post,
                    paths: protectionPaths,
                    body: {
                        rule_name: pullRequest.baseBranch,
                        enable_status_check: true,
                        status_check_contexts: [
                            'forge-adapter-test',
                        ],
                    },
                    responseShape: unknownShape(),
                });

                try {
                    const output = await forge.mergePullRequest({
                        pullRequestNumber: pullRequest.number,
                        method: MergeMethod.Merge,
                        isAutoMerge: true,
                    });

                    assert.deepEquals(
                        {
                            isMerged: output.isMerged,
                            state: (
                                await forge.getPullRequest({
                                    number: pullRequest.number,
                                })
                            )?.state,
                        },
                        {
                            isMerged: false,
                            state: PullRequestState.Open,
                        },
                    );
                } finally {
                    await forge.rest({
                        method: HttpMethod.Delete,
                        paths: [
                            ...protectionPaths,
                            pullRequest.baseBranch,
                        ],
                        responseShape: unknownShape(),
                    });
                }
            });
        });
        it('uploads a release asset and lists CI runs', async () => {
            const cleanupForge = createLiveCleanupForge(ForgeClass, liveForgeParams);
            const originalUnits = await cleanupForge.getRepoUnits();
            await cleanupForge.setRepoUnits({
                has_releases: true,
                has_actions: true,
            });

            try {
                const release = await forge.createRelease({
                    tagName: `forge-adapter-asset-test-${Date.now()}`,
                    targetCommitish: assertWrap.isDefined((await forge.getRepo()).defaultBranch),
                    isDraft: true,
                });

                try {
                    const asset = await forge.uploadReleaseAsset({
                        releaseId: release.id,
                        name: 'forge-adapter-test.txt',
                        contents: new TextEncoder().encode('forge-adapter asset test'),
                    });

                    try {
                        assert.deepEquals(
                            selectFrom(asset, {
                                name: true,
                                size: true,
                            }),
                            {
                                name: 'forge-adapter-test.txt',
                                size: 24,
                            },
                        );
                    } finally {
                        await cleanupForge.deleteReleaseAsset({
                            releaseId: release.id,
                            assetId: asset.id,
                        });
                    }
                } finally {
                    await cleanupForge.deleteRelease(release.id);
                }

                const {items: runs} = await forge.listCiRuns({
                    maxCount: 3,
                });
                const jobs = await Promise.all(
                    runs.map(async (run) => {
                        return await forge.listCiJobs({
                            ciRunId: run.id,
                        });
                    }),
                );

                assert.isTrue(
                    jobs.every((runJobs, index) => {
                        return runJobs.every((job) => job.ciRunId === runs[index]?.id);
                    }),
                );
            } finally {
                await cleanupForge.setRepoUnits(originalUnits);
            }
        });
        /**
         * Keeps the newest review and comment, so a test that reads threads or comments still finds
         * one when it runs alone. Not the oldest: replies go to the oldest thread, and Gitea can't
         * delete a reply on its own, only the review it belongs to.
         */
        it('deletes all but its newest review and comment from the pull request', async () => {
            const cleanupForge = createLiveCleanupForge(ForgeClass, liveForgeParams);
            const {username} = await forge.getCurrentUser();

            async function readOwnItems() {
                const [
                    {items: reviews},
                    {items: comments},
                ] = await Promise.all([
                    forge.listReviews({
                        pullRequestNumber,
                    }),
                    forge.listIssueComments({
                        pullRequestNumber,
                    }),
                ]);

                return {
                    reviewIds: reviews
                        .filter((review) => review.author?.username === username)
                        .map((review) => review.id),
                    commentIds: comments
                        .filter((comment) => comment.author?.username === username)
                        .map((comment) => comment.id),
                };
            }

            const {reviewIds, commentIds} = await readOwnItems();

            await Promise.all([
                ...reviewIds.slice(0, -1).map(async (reviewId) => {
                    await cleanupForge.deleteReview({
                        pullRequestNumber,
                        reviewId,
                    });
                }),
                ...commentIds.slice(0, -1).map(async (commentId) => {
                    await cleanupForge.deleteIssueComment(commentId);
                }),
            ]);

            assert.deepEquals(await readOwnItems(), {
                reviewIds: reviewIds.slice(-1),
                commentIds: commentIds.slice(-1),
            });
        });
    });
});

/** Removes what the live tests create and restores the repo settings they change. */
function createLiveCleanupForge(
    ForgeClass: new (params: Readonly<GitForgeParams>) => GiteaForge,
    params: Readonly<GitForgeParams>,
) {
    /** The subclass keeps `ForgeClass`'s forge type, so it reads the CLI token the same way. */
    class LiveCleanupForge extends ForgeClass {
        public async getRepoUnits() {
            return await this.rest({
                method: HttpMethod.Get,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: [],
                }),
                responseShape: repoUnitsShape,
            });
        }

        public async setRepoUnits(units: Readonly<Partial<typeof repoUnitsShape.runtimeType>>) {
            await this.rest({
                method: HttpMethod.Patch,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: [],
                }),
                body: units,
                responseShape: unknownShape(),
            });
        }

        public async deleteReleaseAsset({
            releaseId,
            assetId,
        }: Readonly<{releaseId: string; assetId: string}>) {
            await this.rest({
                method: HttpMethod.Delete,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: [
                        'releases',
                        releaseId,
                        'assets',
                        assetId,
                    ],
                }),
                responseShape: unknownShape(),
            });
        }

        public async deleteReview({
            pullRequestNumber,
            reviewId,
        }: Readonly<{pullRequestNumber: number; reviewId: string}>) {
            await this.rest({
                method: HttpMethod.Delete,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: [
                        'pulls',
                        pullRequestNumber,
                        'reviews',
                        reviewId,
                    ],
                }),
                responseShape: unknownShape(),
            });
        }

        public async deleteIssueComment(commentId: string) {
            await this.rest({
                method: HttpMethod.Delete,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: [
                        'issues',
                        'comments',
                        commentId,
                    ],
                }),
                responseShape: unknownShape(),
            });
        }

        public async deleteRelease(releaseId: string) {
            await this.rest({
                method: HttpMethod.Delete,
                paths: repoPaths({
                    repo: this.requireRepo(),
                    paths: [
                        'releases',
                        releaseId,
                    ],
                }),
                responseShape: unknownShape(),
            });
        }
    }

    return new LiveCleanupForge(params);
}

const repoUnitsShape = defineShape({
    has_releases: true,
    has_actions: true,
    allow_merge_commits: true,
    allow_fast_forward_only_merge: true,
});
