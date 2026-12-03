// cspell:words commitish prrc prrt unresolve unresolves

import {assert, assertWrap} from '@augment-vir/assert';
import {
    arrayToObject,
    awaitedBlockingMap,
    createArray,
    omitObjectKeys,
    selectFrom,
    wait,
    type MaybePromise,
    type PartialWithUndefined,
} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {createUtcFullDate, getNowInUtcTimezone, toUtcIsoString} from 'date-vir';
import {dirname} from 'node:path';
import {assertWrapValidShape, defineShape, nullableShape, unknownShape} from 'object-shape-tester';
import {AuthType} from '../../auth/auth.js';
import {AuthorRole} from '../../data/author-role.js';
import {ChangedFileStatus} from '../../data/changed-file.js';
import {CheckState} from '../../data/check-summary.js';
import {CiConclusion, CiStatus} from '../../data/ci.js';
import {ForgeCapability} from '../../data/forge-capability.js';
import {ItemInclude} from '../../data/item-include.js';
import {MergeMethod} from '../../data/merge-method.js';
import {MergeBlocker} from '../../data/merge-status.js';
import {PullRequestInclude} from '../../data/pull-request-include.js';
import {PullRequestSort, PullRequestState} from '../../data/pull-request.js';
import {Reaction} from '../../data/reaction.js';
import {ReviewGateState} from '../../data/review-gate.js';
import {ReviewState, ReviewVerdict} from '../../data/review.js';
import {ViewerReviewAction} from '../../data/viewer-review-status.js';
import {ForgeAuthError} from '../../errors/forge-auth.error.js';
import {ForgeHttpError} from '../../errors/forge-http.error.js';
import {GithubGraphqlError} from '../../errors/github-graphql.error.js';
import {MergeBlockedError} from '../../errors/merge-blocked.error.js';
import {RateLimitedError} from '../../errors/rate-limited.error.js';
import {RepoRequiredError} from '../../errors/repo-required.error.js';
import {UnsupportedForgeOperationError} from '../../errors/unsupported-forge-operation.error.js';
import {createMockFetch} from '../../http/create-mock-fetch.mock.js';
import {createRoutedFetch, type MockRequest} from '../../http/routed-fetch.mock.js';
import {createSpacedFetch} from '../../http/spaced-fetch.mock.js';
import {runCommand} from '../../node/run-command.js';
import {readTestRepos} from '../../node/test-repos.mock.js';
import {GithubRunConclusion, GithubRunStatus} from './github-ci.js';
import {GithubForge} from './github-forge.js';
import {GithubReactionContent} from './github-pull-request-details.js';
import {GithubMergeStateStatus, GithubReviewDecision} from './github-pull-request-include.js';
import {GithubAuthorAssociation, GithubPullRequestState} from './github-pull-request.js';
import {
    createGithubActor,
    createGithubCheckRunNode,
    createGithubConnectionPage,
    createGithubIncludeNode,
    createGithubIssueCommentNode,
    createGithubPullRequestCommentNode,
    createGithubPullRequestDetailsNode,
    createGithubPullRequestNode,
    createGithubRelease,
    createGithubReviewCommentNode,
    createGithubReviewNode,
    createGithubReviewThreadNode,
    createGithubSearchPage,
    createGithubStatusContextNode,
    createGithubThreadCommentNode,
    createGithubWorkflowJob,
    createGithubWorkflowRun,
    type GithubIncludeNode,
} from './github-responses.mock.js';
import {GithubReviewState, GithubReviewSubjectType} from './github-review.js';
import {GithubCheckConclusion, maxGithubSearchRepoCount} from './github-search.js';

function createForge(responses: ReadonlyArray<Response | Error>, host?: string) {
    const fetch = createMockFetch(responses);
    return {
        fetch,
        forge: new GithubForge({
            repo: {
                host,
                owner: 'example-owner',
                name: 'example-repo',
            },
            auth: {
                type: AuthType.Token,
                token: 'fake-token',
            },
            fetch,
        }),
    };
}

const exampleUser = {
    username: 'example-user',
    displayName: 'Example User',
    avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
    profileUrl: 'https://github.com/example-user',
    isBot: false,
};

const exampleRepo = {
    host: 'github.com',
    owner: 'example-owner',
    name: 'example-repo',
};

const graphqlRequestShape = defineShape({
    query: '',
    variables: unknownShape(),
});

function readGraphqlVariables(fetch: ReturnType<typeof createMockFetch>, index: number) {
    return assertWrapValidShape(
        JSON.parse(assertWrap.isString(fetch.requests[index]?.init?.body)),
        graphqlRequestShape,
    ).variables;
}

/** Recorded from a real request for a pull request number that doesn't exist. */
function createMissingPullRequestResponse(pullRequestNumber: number) {
    return Response.json({
        data: {
            repository: {
                pullRequest: null,
            },
        },
        errors: [
            {
                type: 'NOT_FOUND',
                path: [
                    'repository',
                    'pullRequest',
                ],
                locations: [
                    {
                        line: 1,
                        column: 57,
                    },
                ],
                message: `Could not resolve to a PullRequest with the number of ${pullRequestNumber}.`,
            },
        ],
    });
}

function createForbiddenResponse() {
    return Response.json({
        errors: [
            {
                type: 'FORBIDDEN',
                message: 'Resource not accessible by integration',
            },
        ],
    });
}

function createRateLimitedResponse() {
    return Response.json(
        {
            errors: [
                {
                    type: 'RATE_LIMITED',
                    message: 'API rate limit exceeded.',
                },
            ],
        },
        {
            headers: {
                'x-ratelimit-reset': '1800000000',
            },
        },
    );
}

function createCompareResponse() {
    return Response.json({
        merge_base_commit: {
            sha: '0a1b2c3d4e5f60718293a4b5c6d7e8f901234567',
        },
    });
}

/** A search whose first result is `null`, with one error about the result at `nodeIndex`. */
function createForgeWithSearchError({
    type,
    nodeIndex,
}: Readonly<{type: string; nodeIndex: number}>) {
    return createForge([
        Response.json({
            data: {
                search: createGithubSearchPage([
                    null,
                    createGithubPullRequestNode(),
                ]),
            },
            errors: [
                {
                    type,
                    path: [
                        'search',
                        'nodes',
                        nodeIndex,
                    ],
                    message: 'Something went wrong.',
                },
            ],
        }),
    ]).forge;
}

describe(GithubForge.name, () => {
    it('gets the current user', async () => {
        const {forge, fetch} = createForge([
            Response.json({
                data: {
                    viewer: createGithubActor(),
                },
            }),
        ]);

        assert.deepEquals(await forge.getCurrentUser(), {
            username: 'example-user',
            displayName: 'Example User',
            avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
            profileUrl: 'https://github.com/example-user',
            isBot: false,
        });
        assert.deepEquals(
            {
                url: fetch.requests[0]?.url,
                headers: fetch.requests[0]?.init?.headers,
            },
            {
                url: 'https://api.github.com/graphql',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    Authorization: 'Bearer fake-token',
                },
            },
        );
    });
    it('works without a repo for host-level methods', async () => {
        const fetch = createMockFetch([
            Response.json({
                data: {
                    viewer: createGithubActor(),
                },
            }),
        ]);
        const forge = new GithubForge({
            host: 'github.example.com',
            auth: {
                type: AuthType.Token,
                token: 'fake-token',
            },
            fetch,
        });

        assert.deepEquals(await forge.getCurrentUser(), exampleUser);
        assert.strictEquals(fetch.requests[0]?.url, 'https://github.example.com/api/graphql');
        const capabilities = await forge.getCapabilities();
        assert.isFalse(capabilities[ForgeCapability.FastForwardMerge]);
        assert.isTrue(
            Object.values(
                omitObjectKeys(capabilities, [
                    ForgeCapability.FastForwardMerge,
                ]),
            ).every((isSupported) => isSupported),
        );
        await assert.throws(forge.getRepo(), {
            matchConstructor: RepoRequiredError,
        });
        assert.isLengthExactly(fetch.requests, 1);
    });
    it('gets the rate limit', async () => {
        const {forge} = createForge([
            Response.json({
                data: {
                    rateLimit: {
                        limit: 5000,
                        remaining: 4321,
                        resetAt: '2026-10-29T12:00:00Z',
                    },
                },
            }),
        ]);

        assert.deepEquals(await forge.getRateLimit(), {
            limit: 5000,
            remaining: 4321,
            resetAt: createUtcFullDate('2026-10-29T12:00:00Z'),
        });
    });
    it('gets an organization repo', async () => {
        const {forge, fetch} = createForge([
            Response.json({
                data: {
                    repository: {
                        url: 'https://github.com/example-owner/example-repo',
                        isArchived: false,
                        isPrivate: true,
                        defaultBranchRef: {
                            name: 'main',
                        },
                        deleteBranchOnMerge: true,
                        mergeCommitAllowed: false,
                        squashMergeAllowed: true,
                        rebaseMergeAllowed: true,
                        owner: {
                            ...createGithubActor('example-owner'),
                            __typename: 'Organization',
                            name: 'Example Org',
                        },
                    },
                },
            }),
        ]);

        assert.deepEquals(await forge.getRepo(), {
            defaultBranch: 'main',
            webUrl: 'https://github.com/example-owner/example-repo',
            isArchived: false,
            isPrivate: true,
            isBranchDeletedAfterMerge: true,
            owner: {
                username: 'example-owner',
                displayName: 'Example Org',
                avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
                profileUrl: 'https://github.com/example-owner',
                isBot: false,
            },
            allowedMergeMethods: {
                [MergeMethod.Merge]: false,
                [MergeMethod.Squash]: true,
                [MergeMethod.Rebase]: true,
                [MergeMethod.FastForward]: false,
            },
        });
        assert.deepEquals(readGraphqlVariables(fetch, 0), {
            owner: 'example-owner',
            name: 'example-repo',
        });
    });
    it('gets an empty repo without a default branch', async () => {
        const {forge} = createForge([
            Response.json({
                data: {
                    repository: {
                        url: 'https://github.com/example-owner/example-repo',
                        isArchived: true,
                        isPrivate: false,
                        defaultBranchRef: null,
                        deleteBranchOnMerge: true,
                        mergeCommitAllowed: true,
                        squashMergeAllowed: true,
                        rebaseMergeAllowed: true,
                        owner: createGithubActor('example-owner'),
                    },
                },
            }),
        ]);

        assert.deepEquals(
            selectFrom(await forge.getRepo(), {
                defaultBranch: true,
                isArchived: true,
            }),
            {
                defaultBranch: undefined,
                isArchived: true,
            },
        );
    });
    it('uses the GitHub Enterprise Server GraphQL path', async () => {
        const {forge, fetch} = createForge(
            [
                Response.json({
                    data: {
                        repository: {
                            pullRequest: createGithubPullRequestNode(),
                        },
                    },
                }),
                createCompareResponse(),
            ],
            'github.example.com',
        );
        await forge.getPullRequest({
            number: 5,
        });

        assert.deepEquals(
            fetch.requests.map((request) => request.url),
            [
                'https://github.example.com/api/graphql',
                'https://github.example.com/api/v3/repos/example-owner/example-repo/compare/5b2c1e0f6a7d8c9b0a1f2e3d4c5b6a7980716253...bce9bddeb64eac3477e354e7ff87135ec1f04fd0?per_page=1',
            ],
        );
    });
    it('maps a pull request', async () => {
        const {forge} = createForge([
            Response.json({
                data: {
                    repository: {
                        pullRequest: createGithubPullRequestNode({
                            state: GithubPullRequestState.Merged,
                            author: {
                                __typename: 'Bot',
                                login: 'renovate',
                                avatarUrl: 'https://avatars.githubusercontent.com/in/2740?v=4',
                                url: 'https://github.com/apps/renovate',
                            },
                            isCrossRepository: true,
                            headRepository: {
                                owner: {
                                    login: 'fork-owner',
                                },
                                name: 'example-fork',
                            },
                            closedAt: '2026-10-30T09:00:00Z',
                            mergedAt: '2026-10-30T09:00:00Z',
                            mergedBy: {
                                ...createGithubActor('merger'),
                                name: null,
                            },
                            assignees: {
                                nodes: [
                                    createGithubActor(),
                                ],
                            },
                            labels: createGithubConnectionPage([
                                {
                                    name: 'Needs Review',
                                    color: 'D93F0B',
                                },
                            ]),
                        }),
                    },
                },
            }),
            createCompareResponse(),
        ]);

        assert.deepEquals(
            await forge.getPullRequest({
                number: 5,
            }),
            {
                number: 5,
                url: 'https://github.com/example-owner/example-repo/pull/5',
                title: 'Add a feature',
                body: '<!-- hidden -->\nSome description.',
                author: {
                    username: 'renovate',
                    displayName: '',
                    avatarUrl: 'https://avatars.githubusercontent.com/in/2740?v=4',
                    profileUrl: 'https://github.com/apps/renovate',
                    isBot: true,
                },
                state: PullRequestState.Merged,
                assignees: [
                    exampleUser,
                ],
                labels: [
                    {
                        name: 'Needs Review',
                        color: '#d93f0b',
                    },
                ],
                baseRepo: {
                    host: 'github.com',
                    owner: 'example-owner',
                    name: 'example-repo',
                },
                headRepo: {
                    host: 'github.com',
                    owner: 'fork-owner',
                    name: 'example-fork',
                },
                baseBranch: 'main',
                headBranch: 'feature',
                headSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                baseSha: '5b2c1e0f6a7d8c9b0a1f2e3d4c5b6a7980716253',
                mergeBaseSha: '0a1b2c3d4e5f60718293a4b5c6d7e8f901234567',
                headRef: 'pull/5/head',
                isDraft: false,
                isCrossRepository: true,
                createdAt: createUtcFullDate('2026-10-28T22:13:29Z'),
                updatedAt: createUtcFullDate('2026-10-29T08:01:02Z'),
                closedAt: createUtcFullDate('2026-10-30T09:00:00Z'),
                mergedAt: createUtcFullDate('2026-10-30T09:00:00Z'),
                mergedBy: {
                    username: 'merger',
                    displayName: '',
                    avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
                    profileUrl: 'https://github.com/merger',
                    isBot: false,
                },
            },
        );
    });
    it('maps a deleted author and head fork to undefined', async () => {
        const {forge} = createForge([
            Response.json({
                data: {
                    repository: {
                        pullRequest: createGithubPullRequestNode({
                            author: null,
                            headRepository: null,
                        }),
                    },
                },
            }),
            createCompareResponse(),
        ]);

        assert.deepEquals(
            selectFrom(
                assertWrap.isDefined(
                    await forge.getPullRequest({
                        number: 5,
                    }),
                ),
                {
                    author: true,
                    headRepo: true,
                },
            ),
            {
                author: undefined,
                headRepo: undefined,
            },
        );
    });
    it('leaves the merge base undefined when GitHub cannot compare the commits', async () => {
        const {forge} = createForge([
            Response.json({
                data: {
                    repository: {
                        pullRequest: createGithubPullRequestNode(),
                    },
                },
            }),
            Response.json(
                {
                    message: 'Not Found',
                },
                {
                    status: 404,
                },
            ),
        ]);

        assert.isUndefined(
            (
                await forge.getPullRequest({
                    number: 5,
                })
            )?.mergeBaseSha,
        );
    });
    it('rethrows other compare failures', async () => {
        const {forge} = createForge([
            Response.json({
                data: {
                    repository: {
                        pullRequest: createGithubPullRequestNode(),
                    },
                },
            }),
            Response.json(
                {
                    message: 'Bad credentials',
                },
                {
                    status: 401,
                },
            ),
        ]);

        await assert.throws(
            forge.getPullRequest({
                number: 5,
            }),
            {
                matchConstructor: ForgeAuthError,
            },
        );
    });
    it('resolves a missing pull request to undefined', async () => {
        const {forge} = createForge([
            createMissingPullRequestResponse(99_999_999),
        ]);

        assert.isUndefined(
            await forge.getPullRequest({
                number: 99_999_999,
            }),
        );
    });
    it('rejects a missing repo', async () => {
        const {forge} = createForge([
            Response.json({
                data: {
                    repository: null,
                },
                errors: [
                    {
                        type: 'NOT_FOUND',
                        path: [
                            'repository',
                        ],
                        message:
                            "Could not resolve to a Repository with the name 'example-owner/example-repo'.",
                    },
                ],
            }),
        ]);

        await assert.throws(
            forge.getPullRequest({
                number: 5,
            }),
            {
                matchConstructor: GithubGraphqlError,
                matchMessage: 'Could not resolve to a Repository',
            },
        );
    });
    it('rejects a rate limited query', async () => {
        const {forge} = createForge([
            createRateLimitedResponse(),
        ]);

        await assert.throws(forge.getCurrentUser(), {
            matchConstructor: RateLimitedError,
        });
    });
    it('finds an open pull request by head branch, skipping forks with the same branch name', async () => {
        const {forge, fetch} = createForge([
            Response.json({
                data: {
                    repository: {
                        pullRequests: createGithubConnectionPage([
                            createGithubPullRequestNode({
                                number: 7,
                                isCrossRepository: true,
                            }),
                            createGithubPullRequestNode({
                                number: 5,
                            }),
                        ]),
                    },
                },
            }),
        ]);

        assert.strictEquals(
            (
                await forge.getPullRequest({
                    headBranch: 'feature',
                })
            )?.number,
            5,
        );
        assert.deepEquals(readGraphqlVariables(fetch, 0), {
            owner: 'example-owner',
            name: 'example-repo',
            first: 100,
            states: [
                'OPEN',
            ],
            headRefName: 'feature',
            orderBy: {
                field: 'CREATED_AT',
                direction: 'DESC',
            },
        });
    });
    it('falls back to the newest pull request in any state for a head branch', async () => {
        const {forge} = createForge([
            Response.json({
                data: {
                    repository: {
                        pullRequests: createGithubConnectionPage([]),
                    },
                },
            }),
            Response.json({
                data: {
                    repository: {
                        pullRequests: createGithubConnectionPage([
                            createGithubPullRequestNode({
                                number: 6,
                                state: GithubPullRequestState.Merged,
                            }),
                            createGithubPullRequestNode({
                                number: 5,
                                state: GithubPullRequestState.Closed,
                            }),
                        ]),
                    },
                },
            }),
        ]);

        assert.strictEquals(
            (
                await forge.getPullRequest({
                    headBranch: 'feature',
                })
            )?.number,
            6,
        );
    });
    it('lists pull requests across pages and reports truncation', async () => {
        const {forge, fetch} = createForge([
            Response.json({
                data: {
                    repository: {
                        pullRequests: createGithubConnectionPage(
                            [
                                createGithubPullRequestNode({
                                    number: 1,
                                }),
                                createGithubPullRequestNode({
                                    number: 2,
                                }),
                            ],
                            'cursor-1',
                        ),
                    },
                },
            }),
            Response.json({
                data: {
                    repository: {
                        pullRequests: createGithubConnectionPage(
                            [
                                createGithubPullRequestNode({
                                    number: 3,
                                }),
                                createGithubPullRequestNode({
                                    number: 4,
                                }),
                            ],
                            'cursor-2',
                        ),
                    },
                },
            }),
        ]);
        const output = await forge.listPullRequests({
            state: PullRequestState.Open,
            baseBranch: 'main',
            sort: PullRequestSort.UpdatedAscending,
            maxCount: 4,
        });

        assert.deepEquals(
            {
                numbers: output.items.map((pullRequest) => pullRequest.number),
                isTruncated: output.isTruncated,
                secondVariables: readGraphqlVariables(fetch, 1),
            },
            {
                numbers: [
                    1,
                    2,
                    3,
                    4,
                ],
                isTruncated: true,
                secondVariables: {
                    owner: 'example-owner',
                    name: 'example-repo',
                    first: 2,
                    after: 'cursor-1',
                    states: [
                        GithubPullRequestState.Open,
                    ],
                    baseRefName: 'main',
                    orderBy: {
                        field: 'UPDATED_AT',
                        direction: 'ASC',
                    },
                },
            },
        );
    });
    it('searches for pull requests that request a review', async () => {
        const {forge, fetch} = createForge([
            Response.json({
                data: {
                    search: createGithubSearchPage([
                        createGithubPullRequestNode(),
                    ]),
                },
            }),
        ]);
        const output = await forge.listPullRequests({
            isReviewRequested: true,
            state: PullRequestState.Closed,
            headBranch: 'feature',
            baseBranch: 'main',
            sort: PullRequestSort.CreatedAscending,
        });

        assert.deepEquals(
            {
                count: output.items.length,
                variables: readGraphqlVariables(fetch, 0),
            },
            {
                count: 1,
                variables: {
                    query: 'repo:example-owner/example-repo is:pr review-requested:@me is:closed is:unmerged head:feature base:main sort:created-asc',
                    first: 100,
                },
            },
        );
    });
    it('searches with only the review filter by default', async () => {
        const {forge, fetch} = createForge([
            Response.json({
                data: {
                    search: createGithubSearchPage([]),
                },
            }),
        ]);
        await forge.listPullRequests({
            isReviewRequested: true,
        });

        assert.deepEquals(readGraphqlVariables(fetch, 0), {
            query: 'repo:example-owner/example-repo is:pr review-requested:@me sort:created-desc',
            first: 100,
        });
    });
    it('drops search results whose branches only start with the given ones', async () => {
        const {forge} = createForge([
            Response.json({
                data: {
                    search: createGithubSearchPage([
                        createGithubPullRequestNode({
                            number: 1,
                        }),
                        createGithubPullRequestNode({
                            number: 2,
                            headRefName: 'feature-2',
                        }),
                        createGithubPullRequestNode({
                            number: 3,
                            baseRefName: 'main-old',
                        }),
                        createGithubPullRequestNode({
                            number: 4,
                            isCrossRepository: true,
                        }),
                    ]),
                },
            }),
        ]);
        const {items} = await forge.listPullRequests({
            isReviewRequested: true,
            headBranch: 'feature',
            baseBranch: 'main',
        });

        assert.deepEquals(
            items.map((pullRequest) => pullRequest.number),
            [
                1,
            ],
        );
    });
    it('reports truncation when search stops before its total count', async () => {
        const {forge} = createForge([
            Response.json({
                data: {
                    search: createGithubSearchPage(
                        [
                            createGithubPullRequestNode(),
                        ],
                        {
                            issueCount: 1200,
                        },
                    ),
                },
            }),
        ]);

        assert.isTrue(
            (
                await forge.listPullRequests({
                    isReviewRequested: true,
                })
            ).isTruncated,
        );
    });
    it('skips a search result the token cannot read', async () => {
        const {forge} = createForge([
            Response.json({
                data: {
                    search: createGithubSearchPage([
                        null,
                        createGithubPullRequestNode(),
                    ]),
                },
                errors: [
                    {
                        type: 'FORBIDDEN',
                        path: [
                            'search',
                            'nodes',
                            0,
                        ],
                        message:
                            'Resource protected by organization SAML enforcement. You must grant your Personal Access token access to this organization.',
                    },
                ],
            }),
        ]);

        const output = await forge.listPullRequests({
            isReviewRequested: true,
        });

        assert.deepEquals(
            {
                numbers: output.items.map((pullRequest) => pullRequest.number),
                isTruncated: output.isTruncated,
            },
            {
                numbers: [
                    5,
                ],
                isTruncated: false,
            },
        );
    });
    it('rejects another error type on a skipped result', async () => {
        await assert.throws(
            createForgeWithSearchError({
                type: 'INTERNAL',
                nodeIndex: 0,
            }).listPullRequests({
                isReviewRequested: true,
            }),
            {
                matchConstructor: GithubGraphqlError,
            },
        );
    });
    it('rejects an error on a result that was returned', async () => {
        await assert.throws(
            createForgeWithSearchError({
                type: 'FORBIDDEN',
                nodeIndex: 1,
            }).listPullRequests({
                isReviewRequested: true,
            }),
            {
                matchConstructor: GithubGraphqlError,
            },
        );
    });
    it('rejects an error without a path', async () => {
        const {forge} = createForge([
            Response.json({
                data: {
                    search: createGithubSearchPage([
                        null,
                    ]),
                },
                errors: [
                    {
                        type: 'FORBIDDEN',
                        message: 'Resource not accessible by integration',
                    },
                ],
            }),
        ]);

        await assert.throws(
            forge.listPullRequests({
                isReviewRequested: true,
            }),
            {
                matchConstructor: GithubGraphqlError,
            },
        );
    });
});

function createPullRequestIdResponse() {
    return Response.json({
        data: {
            repository: {
                pullRequest: {
                    id: 'PR_pullRequest5',
                },
            },
        },
    });
}

function createReviewsResponse(
    nodes: ReadonlyArray<ReturnType<typeof createGithubReviewNode>>,
    endCursor?: string,
) {
    return Response.json({
        data: {
            repository: {
                pullRequest: {
                    connection: createGithubConnectionPage(nodes, endCursor),
                },
            },
        },
    });
}

describe(`${GithubForge.name} reviews`, () => {
    it('lists reviews', async () => {
        const {forge, fetch} = createForge([
            createReviewsResponse([
                createGithubReviewNode(),
                createGithubReviewNode({
                    id: 'PRR_review2',
                    author: null,
                    state: GithubReviewState.Pending,
                    commit: null,
                    body: '',
                    submittedAt: null,
                }),
            ]),
        ]);

        assert.deepEquals(
            await forge.listReviews({
                pullRequestNumber: 5,
            }),
            {
                items: [
                    {
                        id: 'PRR_review1',
                        author: exampleUser,
                        state: ReviewState.Approved,
                        commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                        body: 'Looks good.',
                        url: 'https://github.com/example-owner/example-repo/pull/5#pullrequestreview-1',
                        submittedAt: createUtcFullDate('2026-10-29T15:43:37Z'),
                    },
                    {
                        id: 'PRR_review2',
                        author: undefined,
                        state: ReviewState.Pending,
                        commitSha: undefined,
                        body: '',
                        url: 'https://github.com/example-owner/example-repo/pull/5#pullrequestreview-1',
                        submittedAt: undefined,
                    },
                ],
                isTruncated: false,
            },
        );
        assert.deepEquals(readGraphqlVariables(fetch, 0), {
            owner: 'example-owner',
            name: 'example-repo',
            number: 5,
            first: 100,
        });
    });
    it('lists reviews across pages', async () => {
        const {forge, fetch} = createForge([
            createReviewsResponse(
                [
                    createGithubReviewNode({
                        id: 'PRR_review1',
                    }),
                ],
                'cursor-1',
            ),
            createReviewsResponse([
                createGithubReviewNode({
                    id: 'PRR_review2',
                }),
            ]),
        ]);
        const output = await forge.listReviews({
            pullRequestNumber: 5,
        });

        assert.deepEquals(
            {
                ids: output.items.map((review) => review.id),
                isTruncated: output.isTruncated,
                secondVariables: readGraphqlVariables(fetch, 1),
            },
            {
                ids: [
                    'PRR_review1',
                    'PRR_review2',
                ],
                isTruncated: false,
                secondVariables: {
                    owner: 'example-owner',
                    name: 'example-repo',
                    number: 5,
                    first: 100,
                    after: 'cursor-1',
                },
            },
        );
    });
    it('gets a review', async () => {
        const {forge} = createForge([
            Response.json({
                data: {
                    node: createGithubReviewNode(),
                },
            }),
        ]);

        assert.strictEquals(
            (
                await forge.getReview({
                    pullRequestNumber: 5,
                    reviewId: 'PRR_review1',
                })
            )?.id,
            'PRR_review1',
        );
    });
    it('resolves a missing review to undefined', async () => {
        /** Recorded from a real request for a node id that doesn't exist. */
        const {forge} = createForge([
            Response.json({
                data: {
                    node: null,
                },
                errors: [
                    {
                        type: 'NOT_FOUND',
                        path: [
                            'node',
                        ],
                        locations: [
                            {
                                line: 1,
                                column: 3,
                            },
                        ],
                        message: "Could not resolve to a node with the global id of 'PRR_missing'",
                    },
                ],
            }),
        ]);

        assert.isUndefined(
            await forge.getReview({
                pullRequestNumber: 5,
                reviewId: 'PRR_missing',
            }),
        );
    });
    it('rejects other review errors', async () => {
        const {forge} = createForge([
            Response.json({
                errors: [
                    {
                        message: 'Something went wrong.',
                    },
                ],
            }),
        ]);

        await assert.throws(
            forge.getReview({
                pullRequestNumber: 5,
                reviewId: 'PRR_review1',
            }),
            {
                matchConstructor: GithubGraphqlError,
            },
        );
    });
    it('lists review comments, with outdated ones on their original line and whole-file ones lacking a line', async () => {
        const {forge, fetch} = createForge([
            Response.json({
                data: {
                    node: {
                        comments: createGithubConnectionPage([
                            createGithubReviewCommentNode(),
                            createGithubReviewCommentNode({
                                id: 'PRRC_outdated',
                                line: null,
                                originalLine: 7,
                                outdated: true,
                            }),
                            createGithubReviewCommentNode({
                                id: 'PRRC_file',
                                path: 'assets/logo.png',
                                subjectType: GithubReviewSubjectType.File,
                                line: null,
                                originalLine: null,
                            }),
                        ]),
                    },
                },
            }),
        ]);
        const {items} = await forge.listReviewComments({
            pullRequestNumber: 5,
            reviewId: 'PRR_review1',
        });

        assert.deepEquals(
            {
                lines: items.map((comment) => {
                    return selectFrom(comment, {
                        line: true,
                        isOutdated: true,
                    });
                }),
                variables: readGraphqlVariables(fetch, 0),
            },
            {
                lines: [
                    {
                        line: 12,
                        isOutdated: false,
                    },
                    {
                        line: 7,
                        isOutdated: true,
                    },
                    {
                        line: undefined,
                        isOutdated: false,
                    },
                ],
                variables: {
                    id: 'PRR_review1',
                    first: 100,
                },
            },
        );
    });
    it('lists issue comments', async () => {
        const {forge} = createForge([
            Response.json({
                data: {
                    repository: {
                        pullRequest: {
                            connection: createGithubConnectionPage([
                                createGithubIssueCommentNode(),
                                createGithubIssueCommentNode({
                                    id: 'IC_comment2',
                                    author: null,
                                }),
                            ]),
                        },
                    },
                },
            }),
        ]);

        assert.deepEquals(
            (
                await forge.listIssueComments({
                    pullRequestNumber: 5,
                })
            ).items,
            [
                {
                    id: 'IC_comment1',
                    author: exampleUser,
                    body: 'Thanks!',
                    url: 'https://github.com/example-owner/example-repo/pull/5#issuecomment-1',
                    createdAt: createUtcFullDate('2026-10-22T11:27:23Z'),
                },
                {
                    id: 'IC_comment2',
                    author: undefined,
                    body: 'Thanks!',
                    url: 'https://github.com/example-owner/example-repo/pull/5#issuecomment-1',
                    createdAt: createUtcFullDate('2026-10-22T11:27:23Z'),
                },
            ],
        );
    });
    it("gets each reviewer's latest verdict, skipping comment-only and dismissed reviews", async () => {
        const {forge} = createForge([
            createReviewsResponse([
                createGithubReviewNode({
                    id: 'alice-approved',
                    author: createGithubActor('alice'),
                    state: GithubReviewState.Approved,
                }),
                createGithubReviewNode({
                    id: 'bob-commented',
                    author: createGithubActor('bob'),
                    state: GithubReviewState.Commented,
                }),
                createGithubReviewNode({
                    id: 'carol-dismissed',
                    author: createGithubActor('carol'),
                    state: GithubReviewState.Dismissed,
                }),
                createGithubReviewNode({
                    id: 'alice-changes-requested',
                    author: createGithubActor('alice'),
                    state: GithubReviewState.ChangesRequested,
                }),
                createGithubReviewNode({
                    id: 'alice-commented',
                    author: createGithubActor('alice'),
                    state: GithubReviewState.Commented,
                }),
                createGithubReviewNode({
                    id: 'deleted-approved',
                    author: null,
                    state: GithubReviewState.Approved,
                }),
            ]),
        ]);

        assert.deepEquals(
            (
                await forge.getLatestVerdicts({
                    pullRequestNumber: 5,
                })
            ).map((review) => review.id),
            [
                'alice-changes-requested',
            ],
        );
    });
    it("finds the current user's pending review", async () => {
        const {forge} = createForge([
            Response.json({
                data: {
                    viewer: createGithubActor('example-user'),
                },
            }),
            createReviewsResponse([
                createGithubReviewNode({
                    id: 'submitted',
                }),
                createGithubReviewNode({
                    id: 'pending',
                    state: GithubReviewState.Pending,
                    submittedAt: null,
                }),
            ]),
        ]);

        assert.strictEquals(
            (
                await forge.getPendingReview({
                    pullRequestNumber: 5,
                })
            )?.id,
            'pending',
        );
    });
    it('creates a review with comments', async () => {
        const {forge, fetch} = createForge([
            createPullRequestIdResponse(),
            Response.json({
                data: {
                    addPullRequestReview: {
                        pullRequestReview: createGithubReviewNode({
                            state: GithubReviewState.ChangesRequested,
                        }),
                    },
                },
            }),
        ]);

        assert.strictEquals(
            (
                await forge.createReview({
                    pullRequestNumber: 5,
                    commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                    verdict: ReviewVerdict.RequestChanges,
                    body: 'A few things.',
                    comments: [
                        {
                            path: 'src/index.ts',
                            line: 12,
                            body: 'Rename this.',
                        },
                    ],
                })
            ).state,
            ReviewState.ChangesRequested,
        );
        assert.deepEquals(readGraphqlVariables(fetch, 1), {
            input: {
                pullRequestId: 'PR_pullRequest5',
                commitOID: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                body: 'A few things.',
                event: 'REQUEST_CHANGES',
                threads: [
                    {
                        path: 'src/index.ts',
                        line: 12,
                        side: 'RIGHT',
                        body: 'Rename this.',
                    },
                ],
            },
        });
    });
    it('creates a pending review when no verdict is given', async () => {
        const {forge, fetch} = createForge([
            createPullRequestIdResponse(),
            Response.json({
                data: {
                    addPullRequestReview: {
                        pullRequestReview: createGithubReviewNode({
                            state: GithubReviewState.Pending,
                            submittedAt: null,
                        }),
                    },
                },
            }),
        ]);

        assert.strictEquals(
            (
                await forge.createReview({
                    pullRequestNumber: 5,
                    commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                })
            ).state,
            ReviewState.Pending,
        );
        assert.deepEquals(readGraphqlVariables(fetch, 1), {
            input: {
                pullRequestId: 'PR_pullRequest5',
                commitOID: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
            },
        });
    });
    it('adds comments to a pending review in order', async () => {
        const {forge, fetch} = createForge(
            [
                'PRRC_comment1',
                'PRRC_comment2',
            ].map((id) => {
                return Response.json({
                    data: {
                        addPullRequestReviewThread: {
                            thread: {
                                comments: {
                                    nodes: [
                                        createGithubReviewCommentNode({
                                            id,
                                        }),
                                    ],
                                },
                            },
                        },
                    },
                });
            }),
        );

        assert.deepEquals(
            (
                await forge.addPendingReviewComments({
                    pullRequestNumber: 5,
                    reviewId: 'PRR_review1',
                    comments: [
                        {
                            path: 'src/index.ts',
                            line: 12,
                            body: 'Rename this.',
                        },
                        {
                            path: 'src/other.ts',
                            line: 3,
                            body: 'And this.',
                        },
                    ],
                })
            ).map((comment) => comment.id),
            [
                'PRRC_comment1',
                'PRRC_comment2',
            ],
        );
        assert.deepEquals(readGraphqlVariables(fetch, 1), {
            input: {
                pullRequestReviewId: 'PRR_review1',
                path: 'src/other.ts',
                line: 3,
                side: 'RIGHT',
                body: 'And this.',
            },
        });
    });
    it('submits a pending review', async () => {
        const {forge, fetch} = createForge([
            Response.json({
                data: {
                    submitPullRequestReview: {
                        pullRequestReview: createGithubReviewNode(),
                    },
                },
            }),
        ]);

        assert.strictEquals(
            (
                await forge.submitPendingReview({
                    pullRequestNumber: 5,
                    reviewId: 'PRR_review1',
                    verdict: ReviewVerdict.Approve,
                })
            ).state,
            ReviewState.Approved,
        );
        assert.deepEquals(readGraphqlVariables(fetch, 0), {
            input: {
                pullRequestReviewId: 'PRR_review1',
                event: 'APPROVE',
            },
        });
    });
    it('creates an issue comment', async () => {
        const {forge, fetch} = createForge([
            createPullRequestIdResponse(),
            Response.json({
                data: {
                    addComment: {
                        commentEdge: {
                            node: createGithubIssueCommentNode(),
                        },
                    },
                },
            }),
        ]);

        assert.strictEquals(
            (
                await forge.createIssueComment({
                    pullRequestNumber: 5,
                    body: 'Thanks!',
                })
            ).id,
            'IC_comment1',
        );
        assert.deepEquals(readGraphqlVariables(fetch, 1), {
            input: {
                subjectId: 'PR_pullRequest5',
                body: 'Thanks!',
            },
        });
    });
    it('updates a pull request', async () => {
        const {forge, fetch} = createForge([
            createPullRequestIdResponse(),
            Response.json({
                data: {
                    updatePullRequest: {
                        pullRequest: createGithubPullRequestNode({
                            title: 'New title',
                        }),
                    },
                },
            }),
        ]);

        assert.strictEquals(
            (
                await forge.updatePullRequest({
                    pullRequestNumber: 5,
                    title: 'New title',
                })
            ).title,
            'New title',
        );
        assert.deepEquals(readGraphqlVariables(fetch, 1), {
            input: {
                pullRequestId: 'PR_pullRequest5',
                title: 'New title',
            },
        });
    });
    it('adds assignees and requests reviewers over REST', async () => {
        const {forge, fetch} = createForge(
            [
                Response.json({
                    number: 5,
                }),
                Response.json({
                    number: 5,
                }),
            ],
            'github.example.com',
        );
        await forge.addAssignees({
            pullRequestNumber: 5,
            usernames: [
                'alice',
            ],
        });
        await forge.requestReviewers({
            pullRequestNumber: 5,
            usernames: [
                'bob',
            ],
            teamSlugs: [
                'reviewers',
            ],
        });

        assert.deepEquals(
            fetch.requests.map((request) => {
                return {
                    url: request.url,
                    method: request.init?.method,
                    body: request.init?.body,
                };
            }),
            [
                {
                    url: 'https://github.example.com/api/v3/repos/example-owner/example-repo/issues/5/assignees',
                    method: 'POST',
                    body: JSON.stringify({
                        assignees: [
                            'alice',
                        ],
                    }),
                },
                {
                    url: 'https://github.example.com/api/v3/repos/example-owner/example-repo/pulls/5/requested_reviewers',
                    method: 'POST',
                    body: JSON.stringify({
                        reviewers: [
                            'bob',
                        ],
                        team_reviewers: [
                            'reviewers',
                        ],
                    }),
                },
            ],
        );
        assert.deepEquals(fetch.requests[0]?.init?.headers, {
            Accept: 'application/vnd.github+json',
            'Content-Type': 'application/json',
            Authorization: 'Bearer fake-token',
            'X-GitHub-Api-Version': '2022-11-28',
        });
    });
});

describe(`${GithubForge.name} includes`, () => {
    const variablesShape = defineShape({
        variables: unknownShape(),
    });

    function readVariables(body: unknown) {
        return assertWrapValidShape(body, variablesShape).variables;
    }

    const idsShape = defineShape({
        ids: [
            '',
        ],
    });

    function readIds(body: unknown) {
        return assertWrapValidShape(readVariables(body), idsShape).ids;
    }

    const cursorShape = defineShape({
        after: nullableShape(''),
    });

    function readCursor(body: unknown) {
        return assertWrapValidShape(readVariables(body), cursorShape).after || undefined;
    }

    /**
     * A fake forge whose rate limit drops by one with each request, so the latest rate limit is
     * always the one with the lowest `remaining`.
     */
    function createIncludeForge({
        searchResults,
        includeNodes,
        createChecksResponse = () => {
            return createGithubConnectionPage([]);
        },
        createConnectionResponse,
        replyOnlyReviewIds = [],
    }: Readonly<
        {
            /** The pull requests each search or list finds, the last one repeating. */
            searchResults: ReadonlyArray<
                ReadonlyArray<ReturnType<typeof createGithubPullRequestNode>>
            >;
            includeNodes: Readonly<Record<string, Partial<GithubIncludeNode>>>;
        } & PartialWithUndefined<{
            createChecksResponse: (
                params: Readonly<{pullRequestId: string; cursor: string | undefined}>,
            ) => MaybePromise<ReturnType<typeof createGithubConnectionPage> | undefined>;
            createConnectionResponse: (
                params: Readonly<{connection: string; cursor: string | undefined}>,
            ) => ReturnType<typeof createGithubConnectionPage>;
            replyOnlyReviewIds: ReadonlyArray<string>;
        }>
    >) {
        function createRateLimit() {
            return {
                cost: 1,
                limit: 5000,
                remaining: 5000 - routedFetch.requests.length,
                resetAt: '2026-10-30T13:00:00Z',
            };
        }

        function readSearchResult() {
            const searchCount = readQueries(routedFetch.requests).filter((query) => {
                return query.includes('search(') || query.includes('pullRequests(');
            }).length;
            return assertWrap.isDefined(
                searchResults[Math.min(searchCount, searchResults.length) - 1],
            );
        }

        const routedFetch = createGraphqlRoutedFetch([
            {
                queryIncludes: 'search(',
                createResponse() {
                    return Response.json({
                        data: {
                            rateLimit: createRateLimit(),
                            search: createGithubSearchPage(readSearchResult()),
                        },
                    });
                },
            },
            {
                queryIncludes: 'repository(owner: $owner, name: $name) { pullRequests(',
                createResponse() {
                    return Response.json({
                        data: {
                            repository: {
                                pullRequests: createGithubConnectionPage(readSearchResult()),
                            },
                        },
                    });
                },
            },
            {
                queryIncludes: 'nodes(ids: $ids) { ... on PullRequest {',
                createResponse(body) {
                    return Response.json({
                        data: {
                            rateLimit: createRateLimit(),
                            viewer: {
                                login: 'viewer-user',
                            },
                            nodes: readIds(body).map((id) => {
                                return createGithubIncludeNode({
                                    id,
                                    ...includeNodes[id],
                                });
                            }),
                        },
                    });
                },
            },
            {
                queryIncludes: 'node(id: $pullRequestId)',
                async createResponse(body) {
                    const contexts = await createChecksResponse({
                        pullRequestId: assertWrapValidShape(
                            readVariables(body),
                            defineShape({
                                pullRequestId: '',
                            }),
                        ).pullRequestId,
                        cursor: readCursor(body),
                    });
                    return Response.json({
                        data: {
                            rateLimit: createRateLimit(),
                            node: {
                                commits: {
                                    nodes: [
                                        {
                                            commit: {
                                                statusCheckRollup: contexts
                                                    ? {
                                                          contexts,
                                                      }
                                                    : null,
                                            },
                                        },
                                    ],
                                },
                            },
                        },
                    });
                },
            },
            {
                queryIncludes: 'node(id: $id)',
                createResponse(body) {
                    const query = assertWrapValidShape(
                        body,
                        defineShape({
                            query: '',
                        }),
                    ).query;

                    return Response.json({
                        data: {
                            rateLimit: createRateLimit(),
                            node: {
                                connection: assertWrap.isDefined(createConnectionResponse)({
                                    connection: assertWrap.isDefined(
                                        /connection: (\w+)\(/.exec(query)?.[1],
                                    ),
                                    cursor: readCursor(body),
                                }),
                            },
                        },
                    });
                },
            },
            {
                queryIncludes: '... on PullRequestReview {',
                createResponse(body) {
                    return Response.json({
                        data: {
                            rateLimit: createRateLimit(),
                            nodes: readIds(body).map((id) => {
                                return {
                                    id,
                                    comments: {
                                        nodes: [
                                            {
                                                replyTo: replyOnlyReviewIds.includes(id)
                                                    ? {
                                                          id: 'PRRC_original',
                                                      }
                                                    : null,
                                            },
                                        ],
                                    },
                                };
                            }),
                        },
                    });
                },
            },
        ]);

        return {
            ...routedFetch,
            forge: new GithubForge({
                repo: {
                    owner: 'example-owner',
                    name: 'example-repo',
                },
                auth: {
                    type: AuthType.Token,
                    token: 'fake-token',
                },
                fetch: routedFetch.fetch,
            }),
        };
    }

    function readQueries(requests: ReadonlyArray<Readonly<MockRequest>>) {
        return requests.map((request) => {
            return assertWrapValidShape(
                request.body,
                defineShape({
                    query: '',
                }),
            ).query;
        });
    }

    function countQueries({
        requests,
        queryIncludes,
    }: Readonly<{requests: ReadonlyArray<Readonly<MockRequest>>; queryIncludes: string}>) {
        return readQueries(requests).filter((query) => query.includes(queryIncludes)).length;
    }

    function createCheckCounts(state: string) {
        return {
            nodes: [
                {
                    commit: {
                        statusCheckRollup: {
                            contexts: {
                                checkRunCountsByState: [
                                    {
                                        state,
                                        count: 1,
                                    },
                                ],
                                statusContextCountsByState: [],
                            },
                        },
                    },
                },
            ],
        };
    }

    const failingRun = createGithubCheckRunNode({
        name: 'lint',
        conclusion: GithubCheckConclusion.Failure,
    });

    function createPullRequests(count: number) {
        return createArray(count, (index) => {
            return createGithubPullRequestNode({
                id: `PR_pullRequest${index}`,
                number: index,
            });
        });
    }

    it('searches without includes in one request and leaves them off the results', async () => {
        const {forge, requests} = createIncludeForge({
            searchResults: [
                createPullRequests(2),
            ],
            includeNodes: {},
        });
        const output = await forge.searchPullRequests({
            include: {},
        });

        assert.deepEquals(
            {
                hasCheckSummary: Object.keys(assertWrap.isDefined(output.items[0])).includes(
                    'checkSummary',
                ),
                cost: output.rateLimit?.cost,
                requestCount: requests.length,
            },
            {
                hasCheckSummary: false,
                cost: 1,
                requestCount: 1,
            },
        );
    });
    it('searches, lists only failing or pending checks, and reuses them while unchanged', async () => {
        const {forge, requests} = createIncludeForge({
            searchResults: [
                [
                    'PR_failing',
                    'PR_noChecks',
                    'PR_passing',
                ].map((id) => {
                    return createGithubPullRequestNode({
                        id,
                    });
                }),
            ],
            includeNodes: {
                PR_failing: {
                    checkCounts: createCheckCounts(GithubCheckConclusion.Failure),
                },
                PR_passing: {
                    checkCounts: createCheckCounts(GithubCheckConclusion.Success),
                },
            },
            createChecksResponse({cursor}) {
                return cursor
                    ? createGithubConnectionPage([
                          createGithubStatusContextNode(),
                      ])
                    : createGithubConnectionPage(
                          [
                              failingRun,
                              createGithubCheckRunNode({
                                  name: 'Review Gate',
                                  conclusion: GithubCheckConclusion.Failure,
                              }),
                          ],
                          'checksCursor1',
                      );
            },
        });

        const firstSearch = await forge.searchPullRequests({
            isReviewRequested: true,
            include: {
                [PullRequestInclude.Checks]: true,
            },
            ignoredCheckNames: [
                'Review Gate',
            ],
        });

        assert.deepEquals(
            {
                items: firstSearch.items.map((item) => item.checkSummary),
                isTruncated: firstSearch.isTruncated,
                rateLimit: firstSearch.rateLimit,
            },
            {
                items: [
                    {
                        state: CheckState.Failure,
                        counts: {
                            success: 1,
                            failure: 1,
                            pending: 0,
                            neutral: 0,
                        },
                        failing: [
                            {
                                name: 'lint',
                                workflowName: 'Tests',
                                isRequired: false,
                                state: CheckState.Failure,
                                status: CiStatus.Completed,
                                conclusion: CiConclusion.Failure,
                                description: '',
                                url: 'https://github.com/example-owner/example-repo/actions/runs/1/job/1',
                                startedAt: createUtcFullDate('2026-10-29T10:00:00Z'),
                                ciRunId: '40902013598',
                            },
                        ],
                        pending: [],
                        isDeduped: true,
                    },
                    {
                        state: undefined,
                        counts: {
                            success: 0,
                            failure: 0,
                            pending: 0,
                            neutral: 0,
                        },
                        failing: [],
                        pending: [],
                        isDeduped: false,
                    },
                    {
                        state: CheckState.Success,
                        counts: {
                            success: 1,
                            failure: 0,
                            pending: 0,
                            neutral: 0,
                        },
                        failing: [],
                        pending: [],
                        isDeduped: false,
                    },
                ],
                isTruncated: false,
                rateLimit: {
                    cost: 4,
                    limit: 5000,
                    remaining: 4996,
                    resetAt: createUtcFullDate('2026-10-30T13:00:00Z'),
                },
            },
        );
        assert.deepEquals(
            [
                0,
                1,
            ].map((index) => readVariables(requests[index]?.body)),
            [
                {
                    query: 'is:pr review-requested:@me sort:created-desc',
                    first: 50,
                },
                {
                    ids: [
                        'PR_failing',
                        'PR_noChecks',
                        'PR_passing',
                    ],
                },
            ],
        );

        const secondSearch = await forge.searchPullRequests({
            include: {
                [PullRequestInclude.Checks]: true,
            },
        });

        assert.deepEquals(
            {
                checkStates: secondSearch.items.map((item) => item.checkSummary.state),
                cost: secondSearch.rateLimit?.cost,
                requestCount: requests.length,
            },
            {
                checkStates: [
                    CheckState.Failure,
                    undefined,
                    CheckState.Success,
                ],
                cost: 2,
                requestCount: 6,
            },
        );
    });
    it('keeps cached checks from earlier searches', async () => {
        const failingNode = {
            checkCounts: createCheckCounts(GithubCheckConclusion.Failure),
        };
        const pullRequests = createPullRequests(2);
        const {forge, requests} = createIncludeForge({
            searchResults: [
                pullRequests.slice(0, 1),
                pullRequests.slice(1),
                pullRequests,
            ],
            includeNodes: {
                PR_pullRequest0: failingNode,
                PR_pullRequest1: failingNode,
            },
            createChecksResponse() {
                return createGithubConnectionPage([
                    failingRun,
                ]);
            },
        });
        const searches = await awaitedBlockingMap(
            createArray(3, () => undefined),
            async () => {
                return await forge.listPullRequests({
                    include: {
                        [PullRequestInclude.Checks]: true,
                    },
                });
            },
        );

        assert.deepEquals(
            {
                failingCounts: searches.map((search) => {
                    return search.items.map((item) => item.checkSummary.counts.failure);
                }),
                checksRequestCount: countQueries({
                    requests,
                    queryIncludes: 'node(id: $pullRequestId)',
                }),
            },
            {
                failingCounts: [
                    [
                        1,
                    ],
                    [
                        1,
                    ],
                    [
                        1,
                        1,
                    ],
                ],
                checksRequestCount: 2,
            },
        );
    });
    it('lists checks for a few pull requests at a time', async () => {
        const checkRequestEvents: number[] = [];
        const pullRequests = createPullRequests(12);
        const {forge} = createIncludeForge({
            searchResults: [
                pullRequests,
            ],
            includeNodes: arrayToObject(
                pullRequests,
                (pullRequest) => {
                    return {
                        key: pullRequest.id,
                        value: {
                            checkCounts: createCheckCounts(GithubCheckConclusion.Failure),
                        },
                    };
                },
                {
                    useRequired: true,
                },
            ),
            async createChecksResponse() {
                checkRequestEvents.push(1);
                await wait({
                    milliseconds: 10,
                });
                checkRequestEvents.push(-1);
                return createGithubConnectionPage([
                    failingRun,
                ]);
            },
        });
        await forge.searchPullRequests({
            include: {
                [PullRequestInclude.Checks]: true,
            },
        });

        assert.deepEquals(
            {
                requestCount: checkRequestEvents.filter((event) => event > 0).length,
                mostAtOnce: checkRequestEvents.reduce(
                    (totals, event) => {
                        const current = totals.current + event;
                        return {
                            current,
                            most: Math.max(totals.most, current),
                        };
                    },
                    {
                        current: 0,
                        most: 0,
                    },
                ).most,
            },
            {
                requestCount: 12,
                mostAtOnce: 5,
            },
        );
    });
    it('lists no checks when the head commit lost its checks since the include request', async () => {
        const {forge} = createIncludeForge({
            searchResults: [
                createPullRequests(1),
            ],
            includeNodes: {
                PR_pullRequest0: {
                    checkCounts: createCheckCounts(GithubCheckConclusion.Failure),
                },
            },
            createChecksResponse() {
                return undefined;
            },
        });
        const output = await forge.searchPullRequests({
            include: {
                [PullRequestInclude.Checks]: true,
            },
        });

        assert.deepEquals(
            output.items.map((item) => item.checkSummary.state),
            [
                undefined,
            ],
        );
    });
    it('searches across pages', async () => {
        const {forge, fetch} = createForge(
            [
                createGithubSearchPage(createPullRequests(2), {
                    endCursor: 'searchCursor1',
                    issueCount: 5,
                }),
                createGithubSearchPage(createPullRequests(1), {
                    endCursor: 'searchCursor2',
                    issueCount: 5,
                }),
            ].map((search, index) => {
                return Response.json({
                    data: {
                        rateLimit: {
                            cost: 1,
                            limit: 5000,
                            remaining: 4999 - index,
                            resetAt: '2026-10-30T13:00:00Z',
                        },
                        search,
                    },
                });
            }),
        );
        const output = await forge.searchPullRequests({
            maxCount: 3,
        });

        assert.deepEquals(
            {
                count: output.items.length,
                isTruncated: output.isTruncated,
                cost: output.rateLimit?.cost,
                secondVariables: readGraphqlVariables(fetch, 1),
            },
            {
                count: 3,
                isTruncated: true,
                cost: 2,
                secondVariables: {
                    query: 'is:pr sort:created-desc',
                    first: 1,
                    after: 'searchCursor1',
                },
            },
        );
    });
    it("splits include requests to fit the slowest fragment's batch size", async () => {
        const {forge, requests} = createIncludeForge({
            searchResults: [
                createPullRequests(12),
            ],
            includeNodes: {},
        });
        await forge.searchPullRequests({
            include: {
                [PullRequestInclude.MergeStatus]: true,
            },
        });

        assert.deepEquals(
            requests
                .filter((request, index) => {
                    return readQueries(requests)[index]?.includes(
                        'nodes(ids: $ids) { ... on PullRequest {',
                    );
                })
                .map((request) => readIds(request.body).length),
            [
                10,
                2,
            ],
        );
    });
    it('pages through overflowing connections and skips reviews that only reply', async () => {
        const viewer = createGithubActor('viewer-user');
        const {forge, requests} = createIncludeForge({
            searchResults: [
                [
                    createGithubPullRequestNode(),
                ],
            ],
            includeNodes: {
                PR_pullRequest5: {
                    reviewDecision: GithubReviewDecision.ChangesRequested,
                    reviewRequests: createGithubConnectionPage(
                        [
                            {
                                requestedReviewer: createGithubActor('first-reviewer'),
                            },
                        ],
                        'reviewRequestsCursor',
                    ),
                    reviews: createGithubConnectionPage(
                        [
                            createGithubReviewNode({
                                id: 'PRR_changes',
                                author: viewer,
                                state: GithubReviewState.ChangesRequested,
                            }),
                        ],
                        'reviewsCursor',
                    ),
                    reviewThreads: createGithubConnectionPage(
                        [
                            {
                                isResolved: true,
                            },
                        ],
                        'threadsCursor',
                    ),
                },
            },
            createConnectionResponse({connection}) {
                const nodes: Readonly<Record<string, ReadonlyArray<unknown>>> = {
                    reviewRequests: [
                        {
                            requestedReviewer: createGithubActor('second-reviewer'),
                        },
                    ],
                    reviews: [
                        createGithubReviewNode({
                            id: 'PRR_reply',
                            author: viewer,
                            state: GithubReviewState.Commented,
                            body: '',
                        }),
                    ],
                    reviewThreads: [
                        {
                            isResolved: false,
                        },
                    ],
                };
                return createGithubConnectionPage(assertWrap.isDefined(nodes[connection]));
            },
            replyOnlyReviewIds: [
                'PRR_reply',
            ],
        });
        const output = await forge.searchPullRequests({
            include: {
                [PullRequestInclude.Reviews]: true,
                [PullRequestInclude.Threads]: true,
            },
        });

        assert.deepEquals(
            {
                item: selectFrom(assertWrap.isDefined(output.items[0]), {
                    threadCounts: true,
                    reviewGate: true,
                    reviewRequests: true,
                    latestVerdicts: true,
                    viewerReviewStatus: {
                        latestReview: {
                            state: true,
                        },
                        action: true,
                    },
                }),
                replyOnlyIds: requests
                    .filter((request, index) => {
                        return readQueries(requests)[index]?.includes('PullRequestReview {');
                    })
                    .map((request) => readIds(request.body)),
                cost: output.rateLimit?.cost,
            },
            {
                item: {
                    threadCounts: {
                        resolved: 1,
                        total: 2,
                    },
                    reviewGate: {
                        state: ReviewGateState.ChangesRequested,
                        approvalsRequired: 0,
                        approvalsLeft: undefined,
                    },
                    reviewRequests: [
                        'first-reviewer',
                        'second-reviewer',
                    ].map((username) => {
                        return {
                            user: {
                                ...exampleUser,
                                username,
                                profileUrl: `https://github.com/${username}`,
                            },
                            team: undefined,
                            requestedBy: undefined,
                            requestedAt: undefined,
                        };
                    }),
                    latestVerdicts: [
                        {
                            id: 'PRR_changes',
                            author: {
                                ...exampleUser,
                                username: 'viewer-user',
                                profileUrl: 'https://github.com/viewer-user',
                            },
                            state: ReviewState.ChangesRequested,
                            commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                            body: 'Looks good.',
                            url: 'https://github.com/example-owner/example-repo/pull/5#pullrequestreview-1',
                            submittedAt: createUtcFullDate('2026-10-29T15:43:37Z'),
                        },
                    ],
                    viewerReviewStatus: {
                        latestReview: {
                            state: ReviewState.ChangesRequested,
                        },
                        action: ViewerReviewAction.ChangesRequested,
                    },
                },
                replyOnlyIds: [
                    [
                        'PRR_reply',
                    ],
                ],
                cost: 6,
            },
        );
    });
    it('lists pull requests with includes', async () => {
        const {forge} = createIncludeForge({
            searchResults: [
                createPullRequests(1),
            ],
            includeNodes: {},
        });
        const output = await forge.listPullRequests({
            include: {
                [PullRequestInclude.DiffStats]: true,
                [PullRequestInclude.ReadyAt]: true,
            },
        });

        assert.deepEquals(
            output.items.map((item) => {
                return selectFrom(item, {
                    diffStats: true,
                    commitCount: true,
                    markedReadyAt: true,
                });
            }),
            [
                {
                    diffStats: {
                        additions: 10,
                        deletions: 2,
                        changedFiles: 3,
                    },
                    commitCount: 1,
                    markedReadyAt: undefined,
                },
            ],
        );
    });
});

describe(`${GithubForge.name} markFilesViewed`, () => {
    it('marks files in batches and reports the paths GitHub rejected', async () => {
        const paths = createArray(21, (index) => `file${index}.ts`).with(3, 'missing.ts');
        const {forge, fetch} = createForge([
            createPullRequestIdResponse(),
            Response.json({
                data: {
                    file3: null,
                },
                errors: [
                    {
                        type: 'UNPROCESSABLE',
                        path: [
                            'file3',
                        ],
                        message: 'Filepath must be part of pull request',
                    },
                ],
            }),
            Response.json({
                data: {
                    file0: {
                        clientMutationId: null,
                    },
                },
            }),
        ]);

        assert.deepEquals(
            await forge.markFilesViewed({
                pullRequestNumber: 5,
                paths,
            }),
            {
                failedPaths: [
                    'missing.ts',
                ],
            },
        );
        assert.deepEquals(readGraphqlVariables(fetch, 2), {
            pullRequestId: 'PR_pullRequest5',
            path0: 'file20.ts',
        });
    });
    it('rethrows an error that is not about one file', async () => {
        const {forge} = createForge([
            createPullRequestIdResponse(),
            createForbiddenResponse(),
        ]);

        await assert.throws(
            forge.markFilesViewed({
                pullRequestNumber: 5,
                paths: [
                    'src/index.ts',
                ],
            }),
            {
                matchConstructor: GithubGraphqlError,
            },
        );
    });
    it('rethrows a rate limit', async () => {
        const {forge} = createForge([
            createPullRequestIdResponse(),
            createRateLimitedResponse(),
        ]);

        await assert.throws(
            forge.markFilesViewed({
                pullRequestNumber: 5,
                paths: [
                    'src/index.ts',
                ],
            }),
            {
                matchConstructor: RateLimitedError,
            },
        );
    });
});

function createDetailsResponse(
    overrides: Parameters<typeof createGithubPullRequestDetailsNode>[0] = {},
) {
    return Response.json({
        data: {
            viewer: {
                login: 'viewer-user',
            },
            repository: {
                pullRequest: createGithubPullRequestDetailsNode(overrides),
            },
        },
    });
}

function createConnectionResponse(page: ReturnType<typeof createGithubConnectionPage>) {
    return Response.json({
        data: {
            repository: {
                pullRequest: {
                    connection: page,
                },
            },
        },
    });
}

/**
 * A fake `fetch` for requests that run concurrently, so their order isn't fixed. Each GraphQL
 * request gets the response of the first route whose `queryIncludes` is in its query, and the REST
 * merge base request gets {@link createCompareResponse}.
 */
function createGraphqlRoutedFetch(
    routes: ReadonlyArray<{
        queryIncludes: string;
        createResponse: (body: unknown) => MaybePromise<Response>;
    }>,
) {
    return createRoutedFetch(({url, body}) => {
        if (url.pathname.includes('/compare/')) {
            return createCompareResponse;
        }
        const {query} = assertWrapValidShape(
            body,
            defineShape({
                query: '',
            }),
        );
        const route = routes.find((entry) => query.includes(entry.queryIncludes));
        return route
            ? () => {
                  return route.createResponse(body);
              }
            : undefined;
    });
}

const exampleCheck = {
    name: 'test',
    workflowName: 'Tests',
    isRequired: false,
    state: CheckState.Success,
    status: CiStatus.Completed,
    conclusion: CiConclusion.Success,
    description: '',
    url: 'https://github.com/example-owner/example-repo/actions/runs/1/job/1',
    startedAt: createUtcFullDate('2026-10-29T10:00:00Z'),
    ciRunId: '40902013598',
};

const exampleThreadComment = {
    id: 'PRRC_comment1',
    author: exampleUser,
    body: 'Rename this.',
    url: 'https://github.com/example-owner/example-repo/pull/5#discussion_r1',
    createdAt: createUtcFullDate('2026-10-22T11:27:23Z'),
    reactions: [],
};

describe(`${GithubForge.name} getPullRequestDetails`, () => {
    it('maps everything from one request', async () => {
        const {forge, fetch} = createForge([
            createDetailsResponse({
                mergeStateStatus: GithubMergeStateStatus.Blocked,
                reviewRequests: createGithubConnectionPage([
                    {
                        requestedReviewer: createGithubActor('alice'),
                    },
                    {
                        requestedReviewer: {
                            __typename: 'EnterpriseTeam',
                        },
                    },
                ]),
                reviewThreads: createGithubConnectionPage([
                    createGithubReviewThreadNode(),
                    createGithubReviewThreadNode({
                        id: 'PRRT_thread2',
                        line: null,
                        isResolved: true,
                        isOutdated: true,
                        viewerCanUnresolve: true,
                        viewerCanResolve: false,
                        comments: createGithubConnectionPage([]),
                    }),
                ]),
                comments: createGithubConnectionPage([
                    createGithubPullRequestCommentNode(),
                    createGithubPullRequestCommentNode({
                        id: 'IC_comment2',
                        author: null,
                        reactionGroups: null,
                    }),
                ]),
            }),
            createCompareResponse(),
        ]);

        assert.deepEquals(
            await forge.getPullRequestDetails({
                pullRequestNumber: 5,
                ignoredCheckNames: [
                    'test',
                ],
            }),
            {
                pullRequest: {
                    number: 5,
                    url: 'https://github.com/example-owner/example-repo/pull/5',
                    title: 'Add a feature',
                    body: '<!-- hidden -->\nSome description.',
                    author: exampleUser,
                    state: PullRequestState.Open,
                    baseBranch: 'main',
                    headBranch: 'feature',
                    headSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                    headRef: 'pull/5/head',
                    isDraft: false,
                    isCrossRepository: false,
                    createdAt: createUtcFullDate('2026-10-28T22:13:29Z'),
                    assignees: [],
                    labels: [
                        {
                            name: 'bug',
                            color: '#d73a4a',
                        },
                    ],
                    baseRepo: exampleRepo,
                    headRepo: exampleRepo,
                    baseSha: '5b2c1e0f6a7d8c9b0a1f2e3d4c5b6a7980716253',
                    mergeBaseSha: '0a1b2c3d4e5f60718293a4b5c6d7e8f901234567',
                    updatedAt: createUtcFullDate('2026-10-29T08:01:02Z'),
                    closedAt: undefined,
                    mergedAt: undefined,
                    mergedBy: undefined,
                    checkSummary: {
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
                    },
                    reviewRequests: [
                        {
                            user: {
                                username: 'alice',
                                displayName: 'Example User',
                                avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
                                profileUrl: 'https://github.com/alice',
                                isBot: false,
                            },
                            team: undefined,
                            requestedBy: undefined,
                            requestedAt: undefined,
                        },
                    ],
                    latestVerdicts: [
                        {
                            id: 'PRR_review1',
                            author: exampleUser,
                            state: ReviewState.Approved,
                            commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                            body: 'Looks good.',
                            url: 'https://github.com/example-owner/example-repo/pull/5#pullrequestreview-1',
                            submittedAt: createUtcFullDate('2026-10-29T15:43:37Z'),
                        },
                    ],
                    viewerReviewStatus: {
                        request: undefined,
                        latestReview: undefined,
                        hasPendingDraft: false,
                        action: ViewerReviewAction.NotInvolved,
                    },
                    reviewGate: {
                        state: ReviewGateState.NotRequired,
                        approvalsRequired: 0,
                        approvalsLeft: 0,
                    },
                    threadCounts: {
                        resolved: 1,
                        total: 2,
                    },
                    diffStats: {
                        additions: 10,
                        deletions: 2,
                        changedFiles: 3,
                    },
                    commitCount: 1,
                    mergeStatus: {
                        canMerge: false,
                        blockers: [
                            MergeBlocker.Policy,
                        ],
                    },
                    markedReadyAt: undefined,
                },
                checks: [
                    exampleCheck,
                ],
                reviews: [
                    {
                        id: 'PRR_review1',
                        author: exampleUser,
                        state: ReviewState.Approved,
                        commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                        body: 'Looks good.',
                        url: 'https://github.com/example-owner/example-repo/pull/5#pullrequestreview-1',
                        submittedAt: createUtcFullDate('2026-10-29T15:43:37Z'),
                    },
                ],
                threads: [
                    {
                        id: 'PRRT_thread1',
                        path: 'src/index.ts',
                        line: 2,
                        isFileLevel: false,
                        isResolved: false,
                        isOutdated: false,
                        canToggleResolved: true,
                        diffHunk: '@@ -0,0 +1,3 @@\n+line one\n+line two',
                        comments: [
                            exampleThreadComment,
                        ],
                    },
                    {
                        id: 'PRRT_thread2',
                        path: 'src/index.ts',
                        line: undefined,
                        isFileLevel: false,
                        isResolved: true,
                        isOutdated: true,
                        canToggleResolved: true,
                        diffHunk: '',
                        comments: [],
                    },
                ],
                comments: [
                    {
                        id: 'IC_comment1',
                        author: exampleUser,
                        body: 'Thanks!',
                        url: 'https://github.com/example-owner/example-repo/pull/5#issuecomment-1',
                        createdAt: createUtcFullDate('2026-10-22T11:27:23Z'),
                        reactions: [
                            {
                                reaction: Reaction.ThumbsUp,
                                count: 2,
                                hasViewerReacted: true,
                            },
                        ],
                    },
                    {
                        id: 'IC_comment2',
                        author: undefined,
                        body: 'Thanks!',
                        url: 'https://github.com/example-owner/example-repo/pull/5#issuecomment-1',
                        createdAt: createUtcFullDate('2026-10-22T11:27:23Z'),
                        reactions: [],
                    },
                ],
            },
        );
        assert.isLengthExactly(fetch.requests, 2);
        assert.deepEquals(readGraphqlVariables(fetch, 0), {
            owner: 'example-owner',
            name: 'example-repo',
            pullRequestNumber: 5,
        });
    });
    it('handles a head commit without checks', async () => {
        const {forge} = createForge([
            createDetailsResponse({
                commits: {
                    nodes: [
                        {
                            commit: {
                                statusCheckRollup: null,
                            },
                        },
                    ],
                },
            }),
            createCompareResponse(),
        ]);

        assert.deepEquals(
            selectFrom(
                assertWrap.isDefined(
                    await forge.getPullRequestDetails({
                        pullRequestNumber: 5,
                    }),
                ),
                {
                    checks: true,
                    pullRequest: {
                        checkSummary: {
                            state: true,
                        },
                    },
                },
            ),
            {
                checks: [],
                pullRequest: {
                    checkSummary: {
                        state: undefined,
                    },
                },
            },
        );
    });
    it('fetches the rest of every connection that overflows its first page', async () => {
        const failingRun = createGithubCheckRunNode({
            name: 'lint',
            conclusion: GithubCheckConclusion.Failure,
        });
        const routedFetch = createGraphqlRoutedFetch([
            {
                queryIncludes: 'connection: labels',
                createResponse() {
                    return createConnectionResponse(
                        createGithubConnectionPage([
                            {
                                name: 'urgent',
                                color: 'b60205',
                            },
                        ]),
                    );
                },
            },
            {
                queryIncludes: 'connection: reviewRequests',
                createResponse() {
                    return createConnectionResponse(
                        createGithubConnectionPage([
                            {
                                requestedReviewer: {
                                    __typename: 'Team',
                                    slug: 'reviewers',
                                    name: 'Reviewers',
                                    avatarUrl: null,
                                    url: 'https://github.com/orgs/example-owner/teams/reviewers',
                                },
                            },
                        ]),
                    );
                },
            },
            {
                queryIncludes: 'connection: reviews',
                createResponse() {
                    return createConnectionResponse(
                        createGithubConnectionPage([
                            createGithubReviewNode({
                                id: 'PRR_review2',
                                author: createGithubActor('second-reviewer'),
                            }),
                        ]),
                    );
                },
            },
            {
                queryIncludes: 'connection: reviewThreads',
                createResponse() {
                    return createConnectionResponse(
                        createGithubConnectionPage([
                            createGithubReviewThreadNode({
                                id: 'PRRT_thread2',
                            }),
                        ]),
                    );
                },
            },
            {
                queryIncludes: 'node(id: $id) { ... on PullRequestReviewThread',
                createResponse() {
                    return Response.json({
                        data: {
                            node: {
                                comments: createGithubConnectionPage([
                                    createGithubThreadCommentNode({
                                        id: 'PRRC_comment2',
                                    }),
                                ]),
                            },
                        },
                    });
                },
            },
            {
                queryIncludes: 'node(id: $pullRequestId)',
                createResponse() {
                    return Response.json({
                        data: {
                            rateLimit: {
                                cost: 1,
                                limit: 5000,
                                remaining: 4999,
                                resetAt: '2026-10-29T12:00:00Z',
                            },
                            node: {
                                commits: {
                                    nodes: [
                                        {
                                            commit: {
                                                statusCheckRollup: {
                                                    contexts: createGithubConnectionPage([
                                                        createGithubCheckRunNode(),
                                                        failingRun,
                                                    ]),
                                                },
                                            },
                                        },
                                    ],
                                },
                            },
                        },
                    });
                },
            },
            {
                queryIncludes: 'pullRequest(number: $pullRequestNumber)',
                createResponse() {
                    return createDetailsResponse({
                        labels: createGithubConnectionPage(
                            [
                                {
                                    name: 'bug',
                                    color: 'd73a4a',
                                },
                            ],
                            'labels-cursor',
                        ),
                        reviewRequests: createGithubConnectionPage(
                            [
                                {
                                    requestedReviewer: createGithubActor('alice'),
                                },
                            ],
                            'review-requests-cursor',
                        ),
                        reviews: createGithubConnectionPage(
                            [
                                createGithubReviewNode(),
                            ],
                            'reviews-cursor',
                        ),
                        commits: {
                            nodes: [
                                {
                                    commit: {
                                        statusCheckRollup: {
                                            contexts: createGithubConnectionPage(
                                                [
                                                    createGithubCheckRunNode(),
                                                ],
                                                'contexts-cursor',
                                            ),
                                        },
                                    },
                                },
                            ],
                        },
                        reviewThreads: createGithubConnectionPage(
                            [
                                createGithubReviewThreadNode({
                                    comments: createGithubConnectionPage(
                                        [
                                            createGithubThreadCommentNode(),
                                        ],
                                        'comments-cursor',
                                    ),
                                }),
                            ],
                            'threads-cursor',
                        ),
                    });
                },
            },
        ]);
        const forge = new GithubForge({
            repo: {
                owner: 'example-owner',
                name: 'example-repo',
            },
            auth: {
                type: AuthType.Token,
                token: 'fake-token',
            },
            fetch: routedFetch.fetch,
        });
        const details = assertWrap.isDefined(
            await forge.getPullRequestDetails({
                pullRequestNumber: 5,
            }),
        );

        assert.deepEquals(
            {
                labels: details.pullRequest.labels.map((label) => label.name),
                reviewRequests: details.pullRequest.reviewRequests.map((request) => {
                    return request.user?.username || request.team?.slug;
                }),
                reviewIds: details.reviews.map((review) => review.id),
                verdictCount: details.pullRequest.latestVerdicts.length,
                checkNames: details.checks.map((check) => check.name),
                failingCount: details.pullRequest.checkSummary.counts.failure,
                threads: details.threads.map((thread) => {
                    return {
                        id: thread.id,
                        commentIds: thread.comments.map((comment) => comment.id),
                    };
                }),
            },
            {
                labels: [
                    'bug',
                    'urgent',
                ],
                reviewRequests: [
                    'alice',
                    'reviewers',
                ],
                reviewIds: [
                    'PRR_review1',
                    'PRR_review2',
                ],
                verdictCount: 2,
                checkNames: [
                    'test',
                    'lint',
                ],
                failingCount: 1,
                threads: [
                    {
                        id: 'PRRT_thread1',
                        commentIds: [
                            'PRRC_comment1',
                            'PRRC_comment2',
                        ],
                    },
                    {
                        id: 'PRRT_thread2',
                        commentIds: [
                            'PRRC_comment1',
                        ],
                    },
                ],
            },
        );
        assert.isLengthExactly(routedFetch.requests, 8);
    });
    it('resolves a missing pull request to undefined', async () => {
        const {forge} = createForge([
            createMissingPullRequestResponse(999),
        ]);

        assert.isUndefined(
            await forge.getPullRequestDetails({
                pullRequestNumber: 999,
            }),
        );
    });
    it('rejects other errors', async () => {
        const {forge} = createForge([
            createForbiddenResponse(),
        ]);

        await assert.throws(
            forge.getPullRequestDetails({
                pullRequestNumber: 5,
            }),
            {
                matchConstructor: GithubGraphqlError,
            },
        );
    });
    it('rejects a spent rate limit', async () => {
        /** Recorded from a real request after the hourly budget ran out. */
        const {forge} = createForge([
            Response.json({
                errors: [
                    {
                        type: 'RATE_LIMIT',
                        code: 'graphql_rate_limit',
                        message: 'API rate limit already exceeded for user ID 1.',
                    },
                ],
            }),
        ]);

        await assert.throws(
            forge.getPullRequestDetails({
                pullRequestNumber: 5,
            }),
            {
                matchConstructor: RateLimitedError,
            },
        );
    });
});

describe(`${GithubForge.name} review threads`, () => {
    it('lists review threads across pages', async () => {
        const {forge, fetch} = createForge([
            createConnectionResponse(
                createGithubConnectionPage(
                    [
                        createGithubReviewThreadNode(),
                    ],
                    'cursor-1',
                ),
            ),
            createConnectionResponse(
                createGithubConnectionPage(
                    [
                        createGithubReviewThreadNode({
                            id: 'PRRT_thread2',
                        }),
                    ],
                    'cursor-2',
                ),
            ),
        ]);
        const {items, isTruncated} = await forge.listReviewThreads({
            pullRequestNumber: 5,
            maxCount: 2,
        });

        assert.deepEquals(
            {
                ids: items.map((thread) => thread.id),
                isTruncated,
                secondPageVariables: readGraphqlVariables(fetch, 1),
            },
            {
                ids: [
                    'PRRT_thread1',
                    'PRRT_thread2',
                ],
                isTruncated: true,
                secondPageVariables: {
                    owner: 'example-owner',
                    name: 'example-repo',
                    number: 5,
                    first: 1,
                    after: 'cursor-1',
                },
            },
        );
    });
    it('replies to a thread', async () => {
        const {forge, fetch} = createForge([
            Response.json({
                data: {
                    addPullRequestReviewThreadReply: {
                        comment: createGithubThreadCommentNode(),
                    },
                },
            }),
        ]);

        const comment = await forge.replyToThread({
            pullRequestNumber: 5,
            threadId: 'PRRT_thread1',
            body: 'Done.',
        });

        assert.deepEquals(
            {
                comment,
                variables: readGraphqlVariables(fetch, 0),
            },
            {
                comment: exampleThreadComment,
                variables: {
                    input: {
                        pullRequestReviewThreadId: 'PRRT_thread1',
                        body: 'Done.',
                    },
                },
            },
        );
    });
    it('resolves and unresolves a thread', async () => {
        const threadResponse = {
            thread: {
                id: 'PRRT_thread1',
            },
        };
        const {forge, fetch} = createForge([
            Response.json({
                data: {
                    resolveReviewThread: threadResponse,
                },
            }),
            Response.json({
                data: {
                    unresolveReviewThread: threadResponse,
                },
            }),
        ]);
        await forge.setThreadResolved({
            pullRequestNumber: 5,
            threadId: 'PRRT_thread1',
            isResolved: true,
        });
        await forge.setThreadResolved({
            pullRequestNumber: 5,
            threadId: 'PRRT_thread1',
            isResolved: false,
        });

        assert.deepEquals(
            fetch.requests.map((request, index) => {
                return {
                    isResolve: assertWrap
                        .isString(request.init?.body)
                        .includes('{ resolveReviewThread('),
                    variables: readGraphqlVariables(fetch, index),
                };
            }),
            [
                {
                    isResolve: true,
                    variables: {
                        threadId: 'PRRT_thread1',
                    },
                },
                {
                    isResolve: false,
                    variables: {
                        threadId: 'PRRT_thread1',
                    },
                },
            ],
        );
    });
    it('adds and removes a reaction', async () => {
        const {forge, fetch} = createForge([
            Response.json({
                data: {
                    addReaction: {
                        clientMutationId: null,
                    },
                },
            }),
            Response.json({
                data: {
                    removeReaction: {
                        clientMutationId: null,
                    },
                },
            }),
        ]);
        await forge.setReaction({
            pullRequestNumber: 5,
            commentId: 'IC_comment1',
            reaction: Reaction.Rocket,
            hasReacted: true,
        });
        await forge.setReaction({
            pullRequestNumber: 5,
            commentId: 'IC_comment1',
            reaction: Reaction.Rocket,
            hasReacted: false,
        });

        assert.deepEquals(
            fetch.requests.map((request, index) => {
                return {
                    isAdd: assertWrap.isString(request.init?.body).includes('{ addReaction('),
                    variables: readGraphqlVariables(fetch, index),
                };
            }),
            [
                {
                    isAdd: true,
                    variables: {
                        subjectId: 'IC_comment1',
                        content: GithubReactionContent.Rocket,
                    },
                },
                {
                    isAdd: false,
                    variables: {
                        subjectId: 'IC_comment1',
                        content: GithubReactionContent.Rocket,
                    },
                },
            ],
        );
    });
});

function readRestRequests(fetch: ReturnType<typeof createMockFetch>) {
    return fetch.requests.map((request) => {
        return {
            url: request.url,
            method: request.init?.method,
            body: request.init?.body,
        };
    });
}

function createMergeTargetResponse({
    headRefName = 'feature',
    isCrossRepository = false,
}: PartialWithUndefined<{headRefName: string; isCrossRepository: boolean}> = {}) {
    return Response.json({
        data: {
            repository: {
                pullRequest: {
                    id: 'PR_pullRequest5',
                    headRefName,
                    isCrossRepository,
                },
            },
        },
    });
}

function createMergedResponse() {
    return Response.json({
        sha: '6dcb09b5b57875f334f61aebed695e2e4193db5e',
        merged: true,
        message: 'Pull Request successfully merged',
    });
}

describe(`${GithubForge.name} mergePullRequest`, () => {
    it('merges with the expected head', async () => {
        const {forge, fetch} = createForge([
            createMergeTargetResponse(),
            createMergedResponse(),
        ]);
        const output = await forge.mergePullRequest({
            pullRequestNumber: 5,
            method: MergeMethod.Squash,
            commitTitle: 'Add a feature (#5)',
            expectedHeadSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
        });

        assert.deepEquals(
            {
                output,
                requests: readRestRequests(fetch).slice(1),
            },
            {
                output: {
                    isMerged: true,
                },
                requests: [
                    {
                        url: 'https://api.github.com/repos/example-owner/example-repo/pulls/5/merge',
                        method: 'PUT',
                        body: JSON.stringify({
                            merge_method: 'squash',
                            commit_title: 'Add a feature (#5)',
                            sha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                        }),
                    },
                ],
            },
        );
    });
    it('deletes the head branch after merging', async () => {
        const {forge, fetch} = createForge([
            createMergeTargetResponse({
                headRefName: 'feature/nested',
            }),
            createMergedResponse(),
            new Response(undefined, {
                status: 204,
            }),
        ]);
        await forge.mergePullRequest({
            pullRequestNumber: 5,
            method: MergeMethod.Merge,
            isBranchDeletedAfter: true,
        });

        assert.deepEquals(readRestRequests(fetch).slice(2), [
            {
                url: 'https://api.github.com/repos/example-owner/example-repo/git/refs/heads/feature/nested',
                method: 'DELETE',
                body: undefined,
            },
        ]);
    });
    it('leaves a fork branch alone', async () => {
        const {forge, fetch} = createForge([
            createMergeTargetResponse({
                isCrossRepository: true,
            }),
            createMergedResponse(),
        ]);
        await forge.mergePullRequest({
            pullRequestNumber: 5,
            method: MergeMethod.Merge,
            isBranchDeletedAfter: true,
        });

        assert.isLengthExactly(fetch.requests, 2);
    });
    it('ignores a head branch that is already gone', async () => {
        const {forge} = createForge([
            createMergeTargetResponse(),
            createMergedResponse(),
            Response.json(
                {
                    message: 'Reference does not exist',
                },
                {
                    status: 422,
                },
            ),
        ]);

        assert.deepEquals(
            await forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Merge,
                isBranchDeletedAfter: true,
            }),
            {
                isMerged: true,
            },
        );
    });
    it('rethrows other branch deletion failures', async () => {
        const {forge} = createForge([
            createMergeTargetResponse(),
            createMergedResponse(),
            Response.json(
                {
                    message: 'Forbidden',
                },
                {
                    status: 403,
                },
            ),
        ]);

        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Merge,
                isBranchDeletedAfter: true,
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
    it('rethrows branch deletion errors that are not HTTP responses', async () => {
        const {forge} = createForge([
            createMergeTargetResponse(),
            createMergedResponse(),
            new TypeError('fetch failed'),
        ]);

        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Merge,
                isBranchDeletedAfter: true,
            }),
            {
                matchConstructor: TypeError,
            },
        );
    });
    it("rejects a blocked merge with GitHub's message", async () => {
        const {forge} = createForge([
            createMergeTargetResponse(),
            Response.json(
                {
                    message:
                        'At least 1 approving review is required by reviewers with write access.',
                    documentation_url:
                        'https://docs.github.com/rest/pulls/pulls#merge-a-pull-request',
                    status: '405',
                },
                {
                    status: 405,
                },
            ),
        ]);

        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Merge,
            }),
            {
                matchConstructor: MergeBlockedError,
                matchMessage:
                    'At least 1 approving review is required by reviewers with write access.',
            },
        );
    });
    it('rejects a moved head even without a message', async () => {
        const {forge} = createForge([
            createMergeTargetResponse(),
            new Response('', {
                status: 409,
            }),
        ]);

        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Rebase,
                expectedHeadSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
            }),
            {
                matchConstructor: MergeBlockedError,
                matchMessage:
                    "Pull request #5 wasn't merged: its head moved past `expectedHeadSha`.",
            },
        );
    });
    it('rethrows other failures', async () => {
        const {forge} = createForge([
            createMergeTargetResponse(),
            Response.json(
                {
                    message: 'Validation Failed',
                },
                {
                    status: 422,
                },
            ),
        ]);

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
    it('rethrows errors that are not HTTP responses', async () => {
        const {forge} = createForge([
            createMergeTargetResponse(),
            new TypeError('fetch failed'),
        ]);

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
    it('schedules an auto-merge without merging', async () => {
        const {forge, fetch} = createForge([
            createMergeTargetResponse(),
            Response.json({
                data: {
                    enablePullRequestAutoMerge: {
                        pullRequest: {
                            id: 'PR_pullRequest5',
                        },
                    },
                },
            }),
        ]);
        const output = await forge.mergePullRequest({
            pullRequestNumber: 5,
            method: MergeMethod.Squash,
            commitTitle: 'Add a feature (#5)',
            commitMessage: 'Body.',
            expectedHeadSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
            isAutoMerge: true,
        });

        assert.deepEquals(
            {
                output,
                variables: readGraphqlVariables(fetch, 1),
            },
            {
                output: {
                    isMerged: false,
                },
                variables: {
                    input: {
                        pullRequestId: 'PR_pullRequest5',
                        mergeMethod: 'SQUASH',
                        commitHeadline: 'Add a feature (#5)',
                        commitBody: 'Body.',
                        expectedHeadOid: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                    },
                },
            },
        );
    });
    it('rejects an auto-merge that GitHub refuses', async () => {
        const {forge} = createForge([
            createMergeTargetResponse(),
            Response.json({
                data: null,
                errors: [
                    {
                        message: 'Pull request Pull request is in clean status',
                    },
                ],
            }),
        ]);

        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Merge,
                isAutoMerge: true,
            }),
            {
                matchConstructor: MergeBlockedError,
                matchMessage: 'Pull request Pull request is in clean status',
            },
        );
    });
    it('rethrows auto-merge failures that are not GraphQL errors', async () => {
        const {forge} = createForge([
            createMergeTargetResponse(),
            new TypeError('fetch failed'),
        ]);

        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Merge,
                isAutoMerge: true,
            }),
            {
                matchConstructor: TypeError,
            },
        );
    });
    it('schedules an auto-merge that deletes the branch when the repo does', async () => {
        const {forge, fetch} = createForge([
            createMergeTargetResponse(),
            Response.json({
                delete_branch_on_merge: true,
            }),
            Response.json({
                data: {
                    enablePullRequestAutoMerge: {
                        pullRequest: {
                            id: 'PR_pullRequest5',
                        },
                    },
                },
            }),
        ]);

        assert.deepEquals(
            await forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Merge,
                isAutoMerge: true,
                isBranchDeletedAfter: true,
            }),
            {
                isMerged: false,
            },
        );
        assert.strictEquals(
            fetch.requests[1]?.url,
            'https://api.github.com/repos/example-owner/example-repo',
        );
    });
    it("refuses an auto-merge that can't delete the branch", async () => {
        const {forge, fetch} = createForge([
            createMergeTargetResponse(),
            Response.json({}),
        ]);

        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.Merge,
                isAutoMerge: true,
                isBranchDeletedAfter: true,
            }),
            {
                matchMessage: 'Automatically delete head branches',
            },
        );
        assert.isLengthExactly(fetch.requests, 2);
    });
    it('refuses fast-forward merges, which GitHub lacks', async () => {
        const {forge} = createForge([]);

        await assert.throws(
            forge.mergePullRequest({
                pullRequestNumber: 5,
                method: MergeMethod.FastForward,
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
    });
});

describe(`${GithubForge.name} findPullRequestForCommit`, () => {
    function createAssociatedResponse(
        nodes: ReadonlyArray<ReturnType<typeof createGithubPullRequestNode>>,
    ) {
        return Response.json({
            data: {
                repository: {
                    object: {
                        associatedPullRequests: {
                            nodes,
                        },
                    },
                },
            },
        });
    }

    it('prefers a merged pull request, then an open one, then the first', async () => {
        const closed = createGithubPullRequestNode({
            number: 1,
            state: GithubPullRequestState.Closed,
        });
        const open = createGithubPullRequestNode({
            number: 2,
        });
        const merged = createGithubPullRequestNode({
            number: 3,
            state: GithubPullRequestState.Merged,
        });
        const {forge, fetch} = createForge([
            createAssociatedResponse([
                closed,
                open,
                merged,
            ]),
            createAssociatedResponse([
                closed,
                open,
            ]),
            createAssociatedResponse([
                closed,
            ]),
        ]);
        const numbers = await awaitedBlockingMap(
            createArray(3, () => undefined),
            async () => {
                return (
                    await forge.findPullRequestForCommit({
                        commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                    })
                )?.number;
            },
        );

        assert.deepEquals(
            {
                numbers,
                variables: readGraphqlVariables(fetch, 0),
            },
            {
                numbers: [
                    3,
                    2,
                    1,
                ],
                variables: {
                    owner: 'example-owner',
                    name: 'example-repo',
                    expression: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                },
            },
        );
    });
    it('skips pull requests into other repos', async () => {
        const {forge} = createForge([
            createAssociatedResponse([
                createGithubPullRequestNode({
                    number: 1,
                    state: GithubPullRequestState.Merged,
                    repository: {
                        owner: {
                            login: 'upstream-owner',
                        },
                        name: 'example-repo',
                    },
                }),
                createGithubPullRequestNode({
                    number: 2,
                    state: GithubPullRequestState.Merged,
                    repository: {
                        owner: {
                            login: 'example-owner',
                        },
                        name: 'other-repo',
                    },
                }),
                createGithubPullRequestNode({
                    number: 3,
                    repository: {
                        owner: {
                            login: 'Example-Owner',
                        },
                        name: 'Example-Repo',
                    },
                }),
            ]),
        ]);

        assert.strictEquals(
            (
                await forge.findPullRequestForCommit({
                    commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                })
            )?.number,
            3,
        );
    });
    it('resolves an unknown commit to undefined', async () => {
        /** Recorded from a real request for a commit that doesn't exist. */
        const {forge} = createForge([
            Response.json({
                data: {
                    repository: {
                        object: null,
                    },
                },
            }),
        ]);

        assert.isUndefined(
            await forge.findPullRequestForCommit({
                commitSha: '0000000000000000000000000000000000000000',
            }),
        );
    });
});

const exampleRelease = {
    id: '428047883',
    tagName: 'v1.2.0',
    name: 'v1.2.0',
    body: 'Previous: v1.1.0',
    isDraft: false,
    isPrerelease: false,
    url: 'https://github.com/example-owner/example-repo/releases/tag/v1.2.0',
    createdAt: createUtcFullDate('2026-10-29T15:28:56Z'),
    publishedAt: createUtcFullDate('2026-10-29T15:29:24Z'),
};

function createNotFoundResponse() {
    return Response.json(
        {
            message: 'Not Found',
            documentation_url:
                'https://docs.github.com/rest/releases/releases#get-a-release-by-tag-name',
            status: '404',
        },
        {
            status: 404,
        },
    );
}

describe(`${GithubForge.name} releases`, () => {
    it('gets a release by tag', async () => {
        const {forge, fetch} = createForge([
            Response.json(createGithubRelease()),
        ]);

        const release = await forge.getReleaseByTag({
            tagName: 'v1.2.0',
        });

        assert.deepEquals(
            {
                release,
                url: fetch.requests[0]?.url,
            },
            {
                release: exampleRelease,
                url: 'https://api.github.com/repos/example-owner/example-repo/releases/tags/v1.2.0',
            },
        );
    });
    it('finds a draft by listing releases', async () => {
        const draft = createGithubRelease({
            tag_name: 'release/v2',
            name: null,
            body: null,
            draft: true,
            published_at: null,
        });
        const {forge, fetch} = createForge([
            createNotFoundResponse(),
            Response.json(
                createArray(100, (index) => {
                    return createGithubRelease({
                        id: index,
                    });
                }),
            ),
            Response.json([
                draft,
            ]),
        ]);

        const release = await forge.getReleaseByTag({
            tagName: 'release/v2',
        });

        assert.deepEquals(
            {
                release,
                urls: fetch.requests.map((request) => request.url),
            },
            {
                release: {
                    ...exampleRelease,
                    tagName: 'release/v2',
                    name: '',
                    body: '',
                    isDraft: true,
                    publishedAt: undefined,
                },
                urls: [
                    'https://api.github.com/repos/example-owner/example-repo/releases/tags/release%2Fv2',
                    'https://api.github.com/repos/example-owner/example-repo/releases?per_page=100&page=1',
                    'https://api.github.com/repos/example-owner/example-repo/releases?per_page=100&page=2',
                ],
            },
        );
    });
    it('resolves a missing tag to undefined', async () => {
        const {forge} = createForge([
            createNotFoundResponse(),
            Response.json([
                createGithubRelease(),
            ]),
        ]);

        assert.isUndefined(
            await forge.getReleaseByTag({
                tagName: 'v9.9.9',
            }),
        );
    });
    it('rethrows other failures', async () => {
        const {forge} = createForge([
            Response.json(
                {
                    message: 'Forbidden',
                },
                {
                    status: 403,
                },
            ),
        ]);

        await assert.throws(
            forge.getReleaseByTag({
                tagName: 'v1.2.0',
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
    it('creates and updates a release', async () => {
        const {forge, fetch} = createForge([
            Response.json(
                createGithubRelease({
                    draft: true,
                    published_at: null,
                }),
                {
                    status: 201,
                },
            ),
            Response.json(createGithubRelease()),
        ]);
        const created = await forge.createRelease({
            tagName: 'v1.2.0',
            targetCommitish: 'main',
            body: 'Previous: v1.1.0',
            isDraft: true,
            isLatest: false,
        });
        const updated = await forge.updateRelease({
            releaseId: created.id,
            isDraft: false,
            isLatest: true,
        });

        assert.deepEquals(
            {
                created: selectFrom(created, {
                    isDraft: true,
                    publishedAt: true,
                }),
                updated,
                requests: readRestRequests(fetch),
            },
            {
                created: {
                    isDraft: true,
                    publishedAt: undefined,
                },
                updated: exampleRelease,
                requests: [
                    {
                        url: 'https://api.github.com/repos/example-owner/example-repo/releases',
                        method: 'POST',
                        body: JSON.stringify({
                            tag_name: 'v1.2.0',
                            target_commitish: 'main',
                            body: 'Previous: v1.1.0',
                            draft: true,
                            make_latest: 'false',
                        }),
                    },
                    {
                        url: 'https://api.github.com/repos/example-owner/example-repo/releases/428047883',
                        method: 'PATCH',
                        body: JSON.stringify({
                            draft: false,
                            make_latest: 'true',
                        }),
                    },
                ],
            },
        );
    });
    it('leaves the latest release alone when isLatest is omitted', async () => {
        const {forge, fetch} = createForge([
            Response.json(createGithubRelease()),
            Response.json(createGithubRelease()),
        ]);
        await forge.createRelease({
            tagName: 'v1.2.0',
        });
        await forge.updateRelease({
            releaseId: '1',
            name: 'renamed',
        });

        assert.deepEquals(
            fetch.requests.map((request) => request.init?.body),
            [
                JSON.stringify({
                    tag_name: 'v1.2.0',
                }),
                JSON.stringify({
                    name: 'renamed',
                }),
            ],
        );
    });
    describe('uploadReleaseAsset', () => {
        const assetResponse = {
            id: 99,
            name: 'my file.txt',
            size: 5,
            browser_download_url:
                'https://github.com/example-owner/example-repo/releases/download/v1.2.0/my%20file.txt',
        };

        it('uploads to the uploads host', async () => {
            const {forge, fetch} = createForge([
                Response.json(assetResponse, {
                    status: 201,
                }),
            ]);
            const asset = await forge.uploadReleaseAsset({
                releaseId: '428047883',
                name: 'my file.txt',
                contents: new TextEncoder().encode('hello'),
            });
            const request = assertWrap.isDefined(fetch.requests[0]);
            const body = request.init?.body;
            assert.instanceOf(body, Uint8Array);

            assert.deepEquals(
                {
                    asset,
                    url: request.url,
                    method: request.init?.method,
                    contentType: new Headers(request.init?.headers).get('Content-Type'),
                    authorization: new Headers(request.init?.headers).get('Authorization'),
                    body: new TextDecoder().decode(body),
                },
                {
                    asset: {
                        id: '99',
                        name: 'my file.txt',
                        size: 5,
                        downloadUrl: assetResponse.browser_download_url,
                    },
                    url: 'https://uploads.github.com/repos/example-owner/example-repo/releases/428047883/assets?name=my%20file.txt',
                    method: 'POST',
                    contentType: 'application/octet-stream',
                    authorization: 'Bearer fake-token',
                    body: 'hello',
                },
            );
        });
        it('sends a given content type, and uploads under /api/uploads on Enterprise Server', async () => {
            const {forge, fetch} = createForge(
                [
                    Response.json(assetResponse, {
                        status: 201,
                    }),
                ],
                'github.example.com',
            );
            await forge.uploadReleaseAsset({
                releaseId: '1',
                name: 'a.txt',
                contents: new Uint8Array(),
                contentType: 'text/plain',
            });
            const request = assertWrap.isDefined(fetch.requests[0]);

            assert.deepEquals(
                {
                    url: request.url,
                    contentType: new Headers(request.init?.headers).get('Content-Type'),
                },
                {
                    url: 'https://github.example.com/api/uploads/repos/example-owner/example-repo/releases/1/assets?name=a.txt',
                    contentType: 'text/plain',
                },
            );
        });
    });
});

describe(`${GithubForge.name} CI`, () => {
    const exampleRunUrl = 'https://github.com/example-owner/example-repo/actions/runs/40902013598';

    it('lists runs of one workflow across pages', async () => {
        const {forge, fetch} = createForge([
            Response.json({
                total_count: 5,
                workflow_runs: [
                    createGithubWorkflowRun(),
                    createGithubWorkflowRun({
                        id: 2,
                    }),
                ],
            }),
            Response.json({
                total_count: 5,
                workflow_runs: [
                    createGithubWorkflowRun({
                        id: 3,
                        name: null,
                        head_branch: null,
                        status: GithubRunStatus.InProgress,
                        conclusion: null,
                        run_started_at: null,
                    }),
                    createGithubWorkflowRun({
                        id: 4,
                    }),
                ],
            }),
        ]);
        const {items, isTruncated} = await forge.listCiRuns({
            workflow: 'tests.yml',
            branch: 'dev',
            maxCount: 3,
        });

        assert.deepEquals(
            {
                firstRun: items[0],
                thirdRun: items[2],
                ids: items.map((run) => run.id),
                isTruncated,
                urls: fetch.requests.map((request) => request.url),
            },
            {
                firstRun: {
                    id: '40902013598',
                    workflow: 'tests.yml',
                    headBranch: 'dev',
                    headSha: 'b063d4f909bbe571fd155bbae91580975504e937',
                    status: CiStatus.Completed,
                    conclusion: CiConclusion.Failure,
                    url: exampleRunUrl,
                    createdAt: createUtcFullDate('2026-10-29T15:29:01Z'),
                    startedAt: createUtcFullDate('2026-10-29T15:29:05Z'),
                },
                thirdRun: {
                    id: '3',
                    workflow: 'tests.yml',
                    headBranch: undefined,
                    headSha: 'b063d4f909bbe571fd155bbae91580975504e937',
                    status: CiStatus.Running,
                    conclusion: undefined,
                    url: exampleRunUrl,
                    createdAt: createUtcFullDate('2026-10-29T15:29:01Z'),
                    startedAt: undefined,
                },
                ids: [
                    '40902013598',
                    '2',
                    '3',
                ],
                isTruncated: true,
                urls: [
                    'https://api.github.com/repos/example-owner/example-repo/actions/workflows/tests.yml/runs?branch=dev&per_page=3&page=1',
                    'https://api.github.com/repos/example-owner/example-repo/actions/workflows/tests.yml/runs?branch=dev&per_page=3&page=2',
                ],
            },
        );
    });
    it('stops at the filtered query limit and reports the cut off runs', async () => {
        const {forge, fetch} = createForge(
            createArray(10, (pageIndex) => {
                return Response.json({
                    total_count: 1500,
                    workflow_runs: createArray(100, (runIndex) => {
                        return createGithubWorkflowRun({
                            id: pageIndex * 100 + runIndex,
                        });
                    }),
                });
            }),
        );
        const {items, isTruncated} = await forge.listCiRuns({
            branch: 'dev',
        });

        assert.deepEquals(
            {
                itemCount: items.length,
                isTruncated,
                requestCount: fetch.requests.length,
            },
            {
                itemCount: 1000,
                isTruncated: true,
                requestCount: 10,
            },
        );
    });
    it('lists runs of every workflow and maps stale and startup failures', async () => {
        const {forge, fetch} = createForge([
            Response.json({
                total_count: 2,
                workflow_runs: [
                    createGithubWorkflowRun({
                        status: GithubRunStatus.Queued,
                        conclusion: null,
                    }),
                    createGithubWorkflowRun({
                        conclusion: GithubRunConclusion.StartupFailure,
                    }),
                ],
            }),
        ]);
        const {items, isTruncated} = await forge.listCiRuns();

        assert.deepEquals(
            {
                states: items.map((run) => {
                    return selectFrom(run, {
                        status: true,
                        conclusion: true,
                    });
                }),
                isTruncated,
                url: fetch.requests[0]?.url,
            },
            {
                states: [
                    {
                        status: CiStatus.Queued,
                        conclusion: undefined,
                    },
                    {
                        status: CiStatus.Completed,
                        conclusion: CiConclusion.Failure,
                    },
                ],
                isTruncated: false,
                url: 'https://api.github.com/repos/example-owner/example-repo/actions/runs?per_page=100&page=1',
            },
        );
    });
    it('lists every job of a run across pages', async () => {
        const {forge, fetch} = createForge([
            Response.json({
                total_count: 101,
                jobs: createArray(100, () => createGithubWorkflowJob()),
            }),
            Response.json({
                total_count: 101,
                jobs: [
                    createGithubWorkflowJob({
                        id: 2,
                        status: GithubRunStatus.Queued,
                        conclusion: null,
                        html_url: null,
                        started_at: null,
                        completed_at: null,
                    }),
                ],
            }),
        ]);
        const jobs = await forge.listCiJobs({
            ciRunId: '40902013598',
        });

        assert.deepEquals(
            {
                count: jobs.length,
                first: jobs[0],
                last: jobs[100],
                urls: fetch.requests.map((request) => request.url),
            },
            {
                count: 101,
                first: {
                    id: '40902013700',
                    ciRunId: '40902013598',
                    name: 'test',
                    status: CiStatus.Completed,
                    conclusion: CiConclusion.Success,
                    url: 'https://github.com/example-owner/example-repo/actions/runs/40902013598/job/40902013700',
                    startedAt: createUtcFullDate('2026-10-29T15:29:10Z'),
                    completedAt: createUtcFullDate('2026-10-29T15:30:10Z'),
                },
                last: {
                    id: '2',
                    ciRunId: '40902013598',
                    name: 'test',
                    status: CiStatus.Queued,
                    conclusion: undefined,
                    url: '',
                    startedAt: undefined,
                    completedAt: undefined,
                },
                urls: [
                    'https://api.github.com/repos/example-owner/example-repo/actions/runs/40902013598/jobs?per_page=100&page=1',
                    'https://api.github.com/repos/example-owner/example-repo/actions/runs/40902013598/jobs?per_page=100&page=2',
                ],
            },
        );
    });
    it('reads a job log as text', async () => {
        const {forge, fetch} = createForge([
            new Response('2026-10-29T15:29:10Z hello\n'),
        ]);

        assert.deepEquals(
            {
                log: await forge.getJobLog({
                    jobId: '7',
                }),
                url: fetch.requests[0]?.url,
            },
            {
                log: '2026-10-29T15:29:10Z hello\n',
                url: 'https://api.github.com/repos/example-owner/example-repo/actions/jobs/7/logs',
            },
        );
    });
    it('deletes and re-runs', async () => {
        const {forge, fetch} = createForge([
            new Response(null, {
                status: 204,
            }),
            new Response('{}', {
                status: 201,
            }),
            new Response('{}', {
                status: 201,
            }),
        ]);
        await forge.deleteCiRun({
            ciRunId: '1',
        });
        await forge.rerunFailedJobs({
            ciRunId: '2',
        });
        await forge.rerunWorkflowJob({
            jobId: '3',
        });

        assert.deepEquals(readRestRequests(fetch), [
            {
                url: 'https://api.github.com/repos/example-owner/example-repo/actions/runs/1',
                method: 'DELETE',
                body: undefined,
            },
            {
                url: 'https://api.github.com/repos/example-owner/example-repo/actions/runs/2/rerun-failed-jobs',
                method: 'POST',
                body: undefined,
            },
            {
                url: 'https://api.github.com/repos/example-owner/example-repo/actions/jobs/3/rerun',
                method: 'POST',
                body: undefined,
            },
        ]);
    });
});

describe(`${GithubForge.name} step 4`, () => {
    describe('createReview with whole-file comments', () => {
        function createAddThreadResponse() {
            return Response.json({
                data: {
                    addPullRequestReviewThread: {
                        thread: {
                            comments: {
                                nodes: [
                                    createGithubReviewCommentNode({
                                        subjectType: GithubReviewSubjectType.File,
                                        line: null,
                                        originalLine: null,
                                    }),
                                ],
                            },
                        },
                    },
                },
            });
        }
        function createPendingReviewResponse() {
            return Response.json({
                data: {
                    addPullRequestReview: {
                        pullRequestReview: createGithubReviewNode({
                            state: GithubReviewState.Pending,
                            submittedAt: null,
                        }),
                    },
                },
            });
        }
        const fileComment = {
            path: 'assets/logo.png',
            body: 'Whole file.',
        };

        it('creates a pending review, adds the file comments, then submits', async () => {
            const {forge, fetch} = createForge([
                createPullRequestIdResponse(),
                createPendingReviewResponse(),
                createAddThreadResponse(),
                Response.json({
                    data: {
                        submitPullRequestReview: {
                            pullRequestReview: createGithubReviewNode(),
                        },
                    },
                }),
            ]);
            const review = await forge.createReview({
                pullRequestNumber: 5,
                commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                verdict: ReviewVerdict.Approve,
                body: 'Fine.',
                comments: [
                    fileComment,
                ],
            });

            assert.deepEquals(
                {
                    state: review.state,
                    hasAuthorRole: 'authorRole' in review,
                    reviewInput: readGraphqlVariables(fetch, 1),
                    threadInput: readGraphqlVariables(fetch, 2),
                    submitInput: readGraphqlVariables(fetch, 3),
                },
                {
                    state: ReviewState.Approved,
                    hasAuthorRole: false,
                    reviewInput: {
                        input: {
                            pullRequestId: 'PR_pullRequest5',
                            commitOID: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                            body: 'Fine.',
                            threads: [],
                        },
                    },
                    threadInput: {
                        input: {
                            pullRequestReviewId: 'PRR_review1',
                            path: 'assets/logo.png',
                            subjectType: 'FILE',
                            body: 'Whole file.',
                        },
                    },
                    submitInput: {
                        input: {
                            pullRequestReviewId: 'PRR_review1',
                            event: 'APPROVE',
                            body: 'Fine.',
                        },
                    },
                },
            );
        });
        it('leaves the review pending without a verdict', async () => {
            const {forge, fetch} = createForge([
                createPullRequestIdResponse(),
                createPendingReviewResponse(),
                createAddThreadResponse(),
            ]);
            const review = await forge.createReview({
                pullRequestNumber: 5,
                commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                comments: [
                    fileComment,
                ],
            });

            assert.deepEquals(
                {
                    state: review.state,
                    requestCount: fetch.requests.length,
                },
                {
                    state: ReviewState.Pending,
                    requestCount: 3,
                },
            );
        });
        it('deletes the pending review when a comment fails', async () => {
            const {forge, fetch} = createForge([
                createPullRequestIdResponse(),
                createPendingReviewResponse(),
                Response.json({
                    data: null,
                    errors: [
                        {
                            message: 'Could not resolve.',
                        },
                    ],
                }),
                Response.json({
                    data: {
                        deletePullRequestReview: {
                            clientMutationId: null,
                        },
                    },
                }),
            ]);

            await assert.throws(
                forge.createReview({
                    pullRequestNumber: 5,
                    commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                    verdict: ReviewVerdict.Comment,
                    comments: [
                        fileComment,
                    ],
                }),
                {
                    matchConstructor: GithubGraphqlError,
                },
            );
            assert.deepEquals(readGraphqlVariables(fetch, 3), {
                input: {
                    pullRequestReviewId: 'PRR_review1',
                },
            });
        });
        it('throws the original error when deleting the pending review also fails', async () => {
            const {forge} = createForge([
                createPullRequestIdResponse(),
                createPendingReviewResponse(),
                Response.json({
                    data: null,
                    errors: [
                        {
                            message: 'Could not resolve.',
                        },
                    ],
                }),
                Response.json({
                    data: null,
                    errors: [
                        {
                            message: 'Cleanup failed.',
                        },
                    ],
                }),
            ]);

            await assert.throws(
                forge.createReview({
                    pullRequestNumber: 5,
                    commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                    verdict: ReviewVerdict.Comment,
                    comments: [
                        fileComment,
                    ],
                }),
                {
                    matchMessage: 'Could not resolve.',
                },
            );
        });
    });
    it('reports a whole-file thread without a line', async () => {
        const {forge} = createForge([
            createConnectionResponse(
                createGithubConnectionPage([
                    createGithubReviewThreadNode({
                        subjectType: GithubReviewSubjectType.File,
                        line: 1,
                    }),
                ]),
            ),
        ]);
        const {items} = await forge.listReviewThreads({
            pullRequestNumber: 5,
        });

        assert.deepEquals(
            items.map((thread) => {
                return selectFrom(thread, {
                    isFileLevel: true,
                    line: true,
                });
            }),
            [
                {
                    isFileLevel: true,
                    line: undefined,
                },
            ],
        );
    });
    describe('reaction users', () => {
        function reactionUsersResponse(ids: ReadonlyArray<string>) {
            return Response.json({
                data: {
                    nodes: [
                        null,
                        ...ids.map((id) => {
                            return {
                                id,
                                reactionGroups: [
                                    {
                                        content: GithubReactionContent.ThumbsUp,
                                        reactors: {
                                            nodes: [
                                                createGithubActor('reactor-one'),
                                            ],
                                        },
                                    },
                                ],
                            };
                        }),
                    ],
                },
            });
        }

        it('adds users to the reactions in details', async () => {
            const {forge, fetch} = createForge([
                createDetailsResponse({
                    comments: createGithubConnectionPage([
                        createGithubPullRequestCommentNode(),
                        createGithubPullRequestCommentNode({
                            id: 'IC_comment2',
                            reactionGroups: [],
                        }),
                    ]),
                }),
                createCompareResponse(),
                reactionUsersResponse([
                    'IC_comment1',
                ]),
            ]);
            const {comments} = assertWrap.isDefined(
                await forge.getPullRequestDetails({
                    pullRequestNumber: 5,
                    include: {
                        [ItemInclude.ReactionUsers]: true,
                    },
                }),
            );

            assert.deepEquals(
                {
                    reactions: comments.map((comment) => comment.reactions),
                    ids: readGraphqlVariables(fetch, 2),
                },
                {
                    reactions: [
                        [
                            {
                                reaction: Reaction.ThumbsUp,
                                count: 2,
                                hasViewerReacted: true,
                                users: [
                                    {
                                        ...exampleUser,
                                        username: 'reactor-one',
                                        profileUrl: 'https://github.com/reactor-one',
                                    },
                                ],
                            },
                        ],
                        [],
                    ],
                    ids: {
                        ids: [
                            'IC_comment1',
                        ],
                    },
                },
            );
        });
        it('gives a reaction whose users were not fetched none, and batches the ids', async () => {
            const ids = createArray(25, (index) => `PRRC_comment${index}`);
            const {forge, fetch} = createForge([
                createConnectionResponse(
                    createGithubConnectionPage([
                        createGithubReviewThreadNode({
                            comments: createGithubConnectionPage(
                                ids.map((id) => {
                                    return createGithubThreadCommentNode({
                                        id,
                                        reactionGroups: [
                                            {
                                                content: GithubReactionContent.ThumbsUp,
                                                viewerHasReacted: false,
                                                reactors: {
                                                    totalCount: 1,
                                                },
                                            },
                                        ],
                                    });
                                }),
                            ),
                        }),
                    ]),
                ),
                reactionUsersResponse(ids.slice(0, 20).slice(1)),
                reactionUsersResponse(ids.slice(20)),
            ]);
            const {items} = await forge.listReviewThreads({
                pullRequestNumber: 5,
                include: {
                    [ItemInclude.ReactionUsers]: true,
                },
            });
            const users = items.flatMap((thread) => {
                return thread.comments.map((comment) => comment.reactions[0]?.users.length);
            });

            assert.deepEquals(
                {
                    requestCount: fetch.requests.length,
                    firstBatchSize: (readGraphqlVariables(fetch, 1) as {ids: string[]}).ids.length,
                    usersCount: users.length,
                    withoutUsers: users[0],
                    withUsers: users[1],
                },
                {
                    requestCount: 3,
                    firstBatchSize: 20,
                    usersCount: 25,
                    withoutUsers: 0,
                    withUsers: 1,
                },
            );
        });
    });
    describe('author roles', () => {
        it('maps authorAssociation on reviews and comments', async () => {
            const {forge} = createForge([
                createReviewsResponse([
                    createGithubReviewNode({
                        authorAssociation: GithubAuthorAssociation.Mannequin,
                    }),
                    createGithubReviewNode({
                        authorAssociation: GithubAuthorAssociation.FirstTimer,
                    }),
                ]),
                Response.json({
                    data: {
                        node: {
                            comments: createGithubConnectionPage([
                                createGithubReviewCommentNode({
                                    authorAssociation: GithubAuthorAssociation.Owner,
                                }),
                            ]),
                        },
                    },
                }),
                Response.json({
                    data: {
                        repository: {
                            pullRequest: {
                                connection: createGithubConnectionPage([
                                    createGithubIssueCommentNode({
                                        authorAssociation: GithubAuthorAssociation.Collaborator,
                                    }),
                                ]),
                            },
                        },
                    },
                }),
            ]);
            const include = {
                [ItemInclude.AuthorRoles]: true,
            } as const;

            assert.deepEquals(
                [
                    (
                        await forge.listReviews({
                            pullRequestNumber: 5,
                            include,
                        })
                    ).items.map((review) => review.authorRole),
                    (
                        await forge.listReviewComments({
                            pullRequestNumber: 5,
                            reviewId: 'PRR_review1',
                            include,
                        })
                    ).items.map((comment) => comment.authorRole),
                    (
                        await forge.listIssueComments({
                            pullRequestNumber: 5,
                            include,
                        })
                    ).items.map((comment) => comment.authorRole),
                ],
                [
                    [
                        undefined,
                        AuthorRole.None,
                    ],
                    [
                        AuthorRole.Owner,
                    ],
                    [
                        AuthorRole.Collaborator,
                    ],
                ],
            );
        });
        it('adds the role to search results and details', async () => {
            const {forge} = createForge([
                Response.json({
                    data: {
                        rateLimit: {
                            cost: 1,
                            limit: 5000,
                            remaining: 4999,
                            resetAt: '2026-10-30T13:00:00Z',
                        },
                        search: createGithubSearchPage([
                            createGithubPullRequestNode(),
                        ]),
                    },
                }),
                createDetailsResponse(),
                createCompareResponse(),
            ]);
            const {items} = await forge.searchPullRequests({
                include: {
                    [PullRequestInclude.AuthorRoles]: true,
                },
            });
            const {pullRequest} = assertWrap.isDefined(
                await forge.getPullRequestDetails({
                    pullRequestNumber: 5,
                    include: {
                        [ItemInclude.AuthorRoles]: true,
                    },
                }),
            );

            assert.deepEquals(
                [
                    items[0]?.authorRole,
                    pullRequest.authorRole,
                ],
                [
                    AuthorRole.Member,
                    AuthorRole.Member,
                ],
            );
        });
    });
    describe('createPullRequest', () => {
        it('creates the pull request and reads it back', async () => {
            const {forge, fetch} = createForge([
                Response.json({
                    number: 5,
                }),
                Response.json({
                    data: {
                        repository: {
                            pullRequest: createGithubPullRequestNode({
                                isDraft: true,
                            }),
                        },
                    },
                }),
                createCompareResponse(),
            ]);
            const pullRequest = await forge.createPullRequest({
                title: 'Add a feature',
                body: 'Some description.',
                baseBranch: 'main',
                headBranch: 'feature',
                isDraft: true,
            });

            assert.deepEquals(
                {
                    isDraft: pullRequest.isDraft,
                    request: readRestRequests(fetch)[0],
                },
                {
                    isDraft: true,
                    request: {
                        url: 'https://api.github.com/repos/example-owner/example-repo/pulls',
                        method: 'POST',
                        body: JSON.stringify({
                            title: 'Add a feature',
                            body: 'Some description.',
                            base: 'main',
                            head: 'feature',
                            draft: true,
                        }),
                    },
                },
            );
        });

        it('sends a fork head as owner:branch, naming the repo for a same-owner fork', async () => {
            const bodies = await Promise.all(
                [
                    {
                        owner: 'fork-owner',
                        name: 'example-repo',
                    },
                    {
                        owner: 'Example-Owner',
                        name: 'renamed-fork',
                    },
                ].map(async (headRepo) => {
                    const {forge, fetch} = createForge([
                        Response.json({
                            number: 5,
                        }),
                        Response.json({
                            data: {
                                repository: {
                                    pullRequest: createGithubPullRequestNode(),
                                },
                            },
                        }),
                        createCompareResponse(),
                    ]);
                    await forge.createPullRequest({
                        title: 'Add a feature',
                        baseBranch: 'main',
                        headBranch: 'feature',
                        headRepo: {
                            host: 'github.com',
                            ...headRepo,
                        },
                    });
                    return JSON.parse(
                        assertWrap.isString(fetch.requests[0]?.init?.body),
                    ) as unknown;
                }),
            );

            assert.deepEquals(bodies, [
                {
                    title: 'Add a feature',
                    base: 'main',
                    head: 'fork-owner:feature',
                },
                {
                    title: 'Add a feature',
                    base: 'main',
                    head: 'Example-Owner:feature',
                    head_repo: 'renamed-fork',
                },
            ]);
        });
    });
    describe('listChangedFiles', () => {
        function createFilesResponse(count: number, offset = 0) {
            return Response.json(
                createArray(count, (index) => {
                    return {
                        filename: `src/file-${offset + index}.ts`,
                        status: 'modified',
                        additions: 1,
                        deletions: 0,
                        patch: '@@ -1 +1 @@',
                    };
                }),
            );
        }

        it('maps files and requests the next page only when a page is full', async () => {
            const {forge, fetch} = createForge([
                createFilesResponse(100),
                createFilesResponse(2, 100),
            ]);
            const {items, isTruncated} = await forge.listChangedFiles({
                pullRequestNumber: 5,
            });

            assert.deepEquals(
                {
                    count: items.length,
                    isTruncated,
                    urls: fetch.requests.map((request) => request.url),
                    first: items[0],
                },
                {
                    count: 102,
                    isTruncated: false,
                    urls: [
                        'https://api.github.com/repos/example-owner/example-repo/pulls/5/files?per_page=100&page=1',
                        'https://api.github.com/repos/example-owner/example-repo/pulls/5/files?per_page=100&page=2',
                    ],
                    first: {
                        path: 'src/file-0.ts',
                        previousPath: undefined,
                        status: ChangedFileStatus.Modified,
                        additions: 1,
                        deletions: 0,
                        hasLineDiff: true,
                    },
                },
            );
        });
        it('stops at maxCount', async () => {
            const {forge} = createForge([
                createFilesResponse(100),
            ]);
            const {items, isTruncated} = await forge.listChangedFiles({
                pullRequestNumber: 5,
                maxCount: 10,
            });

            assert.deepEquals(
                [
                    items.length,
                    isTruncated,
                ],
                [
                    10,
                    true,
                ],
            );
        });
        it('stops requesting at the GitHub cap', async () => {
            const {forge, fetch} = createForge(
                createArray(30, (index) => createFilesResponse(100, index * 100)),
            );
            const {items} = await forge.listChangedFiles({
                pullRequestNumber: 5,
            });

            assert.deepEquals(
                [
                    items.length,
                    fetch.requests.length,
                ],
                [
                    3000,
                    30,
                ],
            );
        });
    });
    describe('renderMarkdown', () => {
        it('renders in gfm mode with the repo as context', async () => {
            const {forge, fetch} = createForge([
                new Response('<p>Hi</p>\n', {
                    headers: {
                        'content-type': 'text/html',
                    },
                }),
            ]);

            assert.deepEquals(
                {
                    html: await forge.renderMarkdown({
                        text: 'Hi',
                    }),
                    request: readRestRequests(fetch)[0],
                },
                {
                    html: '<p>Hi</p>\n',
                    request: {
                        url: 'https://api.github.com/markdown',
                        method: 'POST',
                        body: JSON.stringify({
                            text: 'Hi',
                            mode: 'gfm',
                            context: 'example-owner/example-repo',
                        }),
                    },
                },
            );
        });
        it('returns an empty string for an empty response', async () => {
            const {forge} = createForge([
                new Response(''),
            ]);

            assert.strictEquals(
                await forge.renderMarkdown({
                    text: '',
                }),
                '',
            );
        });
    });
    describe('getFileContents', () => {
        const getParams = {
            ref: 'main',
            path: 'docs/read me.md',
        };

        it('decodes inline base64 content', async () => {
            const {forge, fetch} = createForge([
                Response.json({
                    type: 'file',
                    sha: 'abc123',
                    encoding: 'base64',
                    content: 'aGVs\nbG8=\n',
                }),
            ]);

            assert.deepEquals(
                {
                    text: (await forge.getFileContents(getParams))?.text,
                    url: fetch.requests[0]?.url,
                },
                {
                    text: 'hello',
                    url: 'https://api.github.com/repos/example-owner/example-repo/contents/docs/read%20me.md?ref=main',
                },
            );
        });
        it('reads a large file from the blobs endpoint', async () => {
            const {forge, fetch} = createForge([
                Response.json({
                    type: 'file',
                    sha: 'abc123',
                    encoding: 'none',
                    content: '',
                }),
                Response.json({
                    content: 'aGVsbG8=',
                }),
            ]);

            assert.deepEquals(
                {
                    text: (await forge.getFileContents(getParams))?.text,
                    url: fetch.requests[1]?.url,
                },
                {
                    text: 'hello',
                    url: 'https://api.github.com/repos/example-owner/example-repo/git/blobs/abc123',
                },
            );
        });
        it('returns undefined for a missing path, a directory, and a submodule', async () => {
            const {forge} = createForge([
                createNotFoundResponse(),
                Response.json([
                    {
                        type: 'file',
                        sha: 'abc123',
                    },
                ]),
                Response.json({
                    type: 'submodule',
                    sha: 'abc123',
                }),
            ]);

            assert.deepEquals(
                [
                    await forge.getFileContents(getParams),
                    await forge.getFileContents(getParams),
                    await forge.getFileContents(getParams),
                ],
                [
                    undefined,
                    undefined,
                    undefined,
                ],
            );
        });
    });
});

const githubTestRepo = (await readTestRepos()).github;

/**
 * Writes to the real pull request in `.not-committed/test-repos.json`. The last test deletes the
 * current user's comments from it, but every run still adds reviews. The pull request is the
 * current user's own, and GitHub rejects approving, requesting changes on, or requesting a review
 * from your own pull request, so those aren't covered here.
 */
(githubTestRepo ? describe : describe.skip)(`${GithubForge.name} live writes`, () => {
    const {pullRequestNumber, ...repo} = assertWrap.isDefined(githubTestRepo);
    const forge = new GithubForge({
        repo,
        auth: {
            type: AuthType.Cli,
        },
        fetch: createSpacedFetch(),
    });

    it('reads the repo and rate limit', async () => {
        const [
            repoInfo,
            rateLimit,
        ] = await Promise.all([
            forge.getRepo(),
            forge.getRateLimit(),
        ]);

        assert.isTrue(repoInfo.webUrl.endsWith(`/${repo.owner}/${repo.name}`));
        assert.isAbove(rateLimit.limit, 0);
    });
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
    it('marks files viewed', async () => {
        assert.deepEquals(
            await forge.markFilesViewed({
                pullRequestNumber,
                paths: [
                    'forge-adapter-test.md',
                    'not-in-this-pull-request.md',
                ],
            }),
            {
                failedPaths: [
                    'not-in-this-pull-request.md',
                ],
            },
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
                    path: 'forge-adapter-test.md',
                    line: 2,
                    body: 'forge-adapter pending review comment test.',
                },
            ],
        });
        await forge.addPendingReviewComments({
            pullRequestNumber,
            reviewId: pendingReview.id,
            comments: [
                {
                    path: 'forge-adapter-test.md',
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
                foundPendingReviewId: foundPendingReview?.id,
                commentLines: comments.items.map((comment) => comment.line),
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
                            path: 'forge-adapter-test.md',
                            line: 1,
                            body: 'forge-adapter one-call review comment test.',
                        },
                    ],
                })
            ).state,
            ReviewState.Commented,
        );
    });
    it('gets pull request details', async () => {
        const details = assertWrap.isDefined(
            await forge.getPullRequestDetails({
                pullRequestNumber,
            }),
        );
        const {items: threads} = await forge.listReviewThreads({
            pullRequestNumber,
        });

        assert.deepEquals(
            {
                number: details.pullRequest.number,
                hasDiffStats: !!details.pullRequest.diffStats,
                hasReviews: details.reviews.length > 0,
                threadIds: details.threads.map((thread) => thread.id),
            },
            {
                number: pullRequestNumber,
                hasDiffStats: true,
                hasReviews: true,
                threadIds: threads.map((thread) => thread.id),
            },
        );
    });
    const everyInclude = {
        [PullRequestInclude.Checks]: true,
        [PullRequestInclude.Reviews]: true,
        [PullRequestInclude.Threads]: true,
        [PullRequestInclude.DiffStats]: true,
        [PullRequestInclude.MergeStatus]: true,
        [PullRequestInclude.ReadyAt]: true,
    } as const;

    it('lists pull requests with every include, matching their details', async () => {
        const [
            {items},
            details,
        ] = await Promise.all([
            forge.listPullRequests({
                state: PullRequestState.Open,
                include: everyInclude,
            }),
            forge.getPullRequestDetails({
                pullRequestNumber,
            }),
        ]);
        const listed = assertWrap.isDefined(
            items.find((pullRequest) => pullRequest.number === pullRequestNumber),
        );
        const fieldSelection = {
            reviewGate: true,
            mergeStatus: true,
            threadCounts: true,
            diffStats: true,
            commitCount: true,
            markedReadyAt: true,
            reviewRequests: true,
            latestVerdicts: true,
            viewerReviewStatus: true,
        } as const;

        assert.deepEquals(
            selectFrom(listed, fieldSelection),
            selectFrom(assertWrap.isDefined(details).pullRequest, fieldSelection),
        );
        assert.deepEquals(listed.reviewGate, {
            state: ReviewGateState.NotRequired,
            approvalsRequired: 0,
            approvalsLeft: 0,
        });
    });
    it('searches with every include', async () => {
        const output = await forge.searchPullRequests({
            isInvolved: true,
            state: PullRequestState.Open,
            maxCount: 5,
            include: everyInclude,
        });

        assert.isAtMost(output.items.length, 5);
        assert.isAbove(assertWrap.isDefined(output.rateLimit).cost, 0);
    });
    it('replies to, resolves, and reacts in a review thread', async () => {
        const {headSha} = assertWrap.isDefined(
            await forge.getPullRequest({
                number: pullRequestNumber,
            }),
        );
        const threadBody = `forge-adapter thread test ${toUtcIsoString(getNowInUtcTimezone())}.`;
        await forge.createReview({
            pullRequestNumber,
            commitSha: headSha,
            verdict: ReviewVerdict.Comment,
            comments: [
                {
                    path: 'forge-adapter-test.md',
                    line: 1,
                    body: threadBody,
                },
            ],
        });
        const thread = assertWrap.isDefined(
            (
                await forge.listReviewThreads({
                    pullRequestNumber,
                })
            ).items.find((listedThread) => listedThread.comments[0]?.body === threadBody),
        );
        const reply = await forge.replyToThread({
            pullRequestNumber,
            threadId: thread.id,
            body: 'forge-adapter thread reply test.',
        });

        async function readThread() {
            return assertWrap.isDefined(
                (
                    await forge.listReviewThreads({
                        pullRequestNumber,
                    })
                ).items.find((listedThread) => listedThread.id === thread.id),
            );
        }

        await forge.setThreadResolved({
            pullRequestNumber,
            threadId: thread.id,
            isResolved: true,
        });
        const resolvedThread = await readThread();
        await forge.setThreadResolved({
            pullRequestNumber,
            threadId: thread.id,
            isResolved: false,
        });
        await forge.setReaction({
            pullRequestNumber,
            commentId: reply.id,
            reaction: Reaction.Rocket,
            hasReacted: true,
        });
        await forge.setReaction({
            pullRequestNumber,
            commentId: reply.id,
            reaction: Reaction.Rocket,
            hasReacted: true,
        });
        const reactedThread = await readThread();
        await forge.setReaction({
            pullRequestNumber,
            commentId: reply.id,
            reaction: Reaction.Rocket,
            hasReacted: false,
        });
        const finalThread = await readThread();

        assert.deepEquals(
            {
                commentIds: finalThread.comments.map((comment) => comment.id),
                wasResolved: resolvedThread.isResolved,
                isResolved: finalThread.isResolved,
                reactedReactions: reactedThread.comments[1]?.reactions,
                finalReactions: finalThread.comments[1]?.reactions,
            },
            {
                commentIds: [
                    assertWrap.isDefined(thread.comments[0]).id,
                    reply.id,
                ],
                wasResolved: true,
                isResolved: false,
                reactedReactions: [
                    {
                        reaction: Reaction.Rocket,
                        count: 1,
                        hasViewerReacted: true,
                    },
                ],
                finalReactions: [],
            },
        );
    });
    it('finds the pull request for its head commit', async () => {
        const {headSha} = assertWrap.isDefined(
            await forge.getPullRequest({
                number: pullRequestNumber,
            }),
        );

        assert.deepEquals(
            {
                found: (
                    await forge.findPullRequestForCommit({
                        commitSha: headSha,
                    })
                )?.number,
                missing: await forge.findPullRequestForCommit({
                    commitSha: '0000000000000000000000000000000000000000',
                }),
            },
            {
                found: pullRequestNumber,
                missing: undefined,
            },
        );
    });
    it('resolves a missing release tag to undefined', async () => {
        assert.isUndefined(
            await forge.getReleaseByTag({
                tagName: 'forge-adapter-missing-tag',
            }),
        );
    });
    it('marks a release latest and uploads an asset, then deletes both', async () => {
        const repoApiPath = `repos/${repo.owner}/${repo.name}`;
        const tagName = `forge-adapter-release-${Date.now()}`;
        const release = await forge.createRelease({
            tagName,
            name: tagName,
            body: 'Created and removed by the forge-adapter live tests.',
            /** Immutable releases refuse uploads once published, so the asset goes on a draft. */
            isDraft: true,
            isLatest: false,
        });

        try {
            const asset = await forge.uploadReleaseAsset({
                releaseId: release.id,
                name: 'forge-adapter.txt',
                contents: new TextEncoder().encode('forge-adapter asset'),
                contentType: 'text/plain',
            });
            const updated = await forge.updateRelease({
                releaseId: release.id,
                isDraft: false,
                isLatest: true,
            });
            const latest = await runCommand({
                command: 'gh',
                args: [
                    'api',
                    `${repoApiPath}/releases/latest`,
                    '--jq',
                    '.id',
                ],
            });

            assert.deepEquals(
                {
                    asset: {
                        name: asset.name,
                        size: asset.size,
                        /** A draft's download URL uses a placeholder tag. */
                        isDownloadUrlForFile: asset.downloadUrl.endsWith('/forge-adapter.txt'),
                    },
                    latestId: latest.stdout.trim(),
                    updated: updated.id,
                },
                {
                    asset: {
                        name: 'forge-adapter.txt',
                        size: 19,
                        isDownloadUrlForFile: true,
                    },
                    latestId: release.id,
                    updated: release.id,
                },
            );
        } finally {
            await runCommand({
                command: 'gh',
                args: [
                    'api',
                    '--method',
                    'DELETE',
                    `${repoApiPath}/releases/${release.id}`,
                ],
            });
            await runCommand({
                command: 'gh',
                args: [
                    'api',
                    '--method',
                    'DELETE',
                    `${repoApiPath}/git/refs/tags/${tagName}`,
                ],
            });
        }
    });
    describe('scratch pull requests', () => {
        const repoApiPath = `repos/${repo.owner}/${repo.name}`;

        async function runGh({
            args,
            stdin,
        }: Readonly<{args: ReadonlyArray<string>; stdin?: string}>) {
            const output = await runCommand({
                command: 'gh',
                args: [
                    'api',
                    ...args,
                ],
                stdin,
            });
            return {
                ...output,
                isSuccess: output.exitCode === 0,
            };
        }

        /**
         * Creates a base branch, a head branch with one file on it, and a pull request between
         * them, so nothing touches the default branch or the shared test pull request. Deletes
         * everything it created afterwards.
         */
        async function withScratchPullRequest(
            {isDraft}: Readonly<{isDraft: boolean}>,
            callback: (
                scratch: Readonly<{
                    pullRequest: Awaited<ReturnType<typeof forge.createPullRequest>>;
                    headBranch: string;
                    filePath: string;
                }>,
            ) => Promise<void>,
        ) {
            const id = Date.now();
            const baseBranch = `forge-adapter-scratch-base-${id}`;
            const headBranch = `forge-adapter-scratch-head-${id}`;
            const filePath = `forge-adapter-scratch/${id}.md`;
            const defaultBranchSha = assertWrap.isString(
                (
                    await runGh({
                        args: [
                            `${repoApiPath}/git/ref/heads/${(await forge.getRepo()).defaultBranch}`,
                            '--jq',
                            '.object.sha',
                        ],
                    })
                ).stdout.trim(),
            );
            const createdBranches = await awaitedBlockingMap(
                [
                    baseBranch,
                    headBranch,
                ],
                async (branch) => {
                    const {isSuccess, stderr} = await runGh({
                        args: [
                            '--method',
                            'POST',
                            `${repoApiPath}/git/refs`,
                            '-f',
                            `ref=refs/heads/${branch}`,
                            '-f',
                            `sha=${defaultBranchSha}`,
                        ],
                    });
                    assert.isTrue(isSuccess, stderr);
                    return branch;
                },
            );
            const {isSuccess, stderr} = await runGh({
                args: [
                    '--method',
                    'PUT',
                    `${repoApiPath}/contents/${filePath}`,
                    '-f',
                    `branch=${headBranch}`,
                    '-f',
                    'message=forge-adapter scratch file',
                    '-f',
                    `content=${Buffer.from('# Scratch\nsecond line\n').toString('base64')}`,
                ],
            });
            assert.isTrue(isSuccess, stderr);
            const pullRequest = await forge.createPullRequest({
                title: `forge-adapter scratch ${id}`,
                body: 'Created and removed by the forge-adapter live tests.',
                baseBranch,
                headBranch,
                isDraft,
            });

            try {
                await callback({
                    pullRequest,
                    headBranch,
                    filePath,
                });
            } finally {
                await runGh({
                    args: [
                        '--method',
                        'PATCH',
                        `${repoApiPath}/pulls/${pullRequest.number}`,
                        '-f',
                        'state=closed',
                    ],
                });
                await awaitedBlockingMap(createdBranches.toReversed(), async (branch) => {
                    await runGh({
                        args: [
                            '--method',
                            'DELETE',
                            `${repoApiPath}/git/refs/heads/${branch}`,
                        ],
                    });
                });
            }
        }

        it('creates, reads, comments on, and renders', async () => {
            await withScratchPullRequest(
                {
                    isDraft: true,
                },
                async ({pullRequest, filePath}) => {
                    const [
                        changedFiles,
                        file,
                        directory,
                        missing,
                        markdown,
                    ] = await Promise.all([
                        forge.listChangedFiles({
                            pullRequestNumber: pullRequest.number,
                        }),
                        forge.getFileContents({
                            ref: pullRequest.headBranch,
                            path: filePath,
                        }),
                        forge.getFileContents({
                            ref: pullRequest.headBranch,
                            path: dirname(filePath),
                        }),
                        forge.getFileContents({
                            ref: pullRequest.headBranch,
                            path: 'forge-adapter-scratch/missing.md',
                        }),
                        forge.renderMarkdown({
                            text: '# Title',
                        }),
                    ]);

                    assert.deepEquals(
                        {
                            isDraft: pullRequest.isDraft,
                            changedFiles: changedFiles.items,
                            text: file?.text,
                            directory,
                            missing,
                            hasHeading: markdown.includes('<h1'),
                        },
                        {
                            isDraft: true,
                            changedFiles: [
                                {
                                    path: filePath,
                                    previousPath: undefined,
                                    status: ChangedFileStatus.Added,
                                    additions: 2,
                                    deletions: 0,
                                    hasLineDiff: true,
                                },
                            ],
                            text: '# Scratch\nsecond line\n',
                            directory: undefined,
                            missing: undefined,
                            hasHeading: true,
                        },
                    );

                    const review = await forge.createReview({
                        pullRequestNumber: pullRequest.number,
                        commitSha: pullRequest.headSha,
                        verdict: ReviewVerdict.Comment,
                        body: 'forge-adapter whole-file review test.',
                        comments: [
                            {
                                path: filePath,
                                body: 'Whole-file comment.',
                            },
                            {
                                path: filePath,
                                line: 2,
                                body: 'Line comment.',
                            },
                        ],
                    });
                    const fileThread = assertWrap.isDefined(
                        (
                            await forge.listReviewThreads({
                                pullRequestNumber: pullRequest.number,
                            })
                        ).items.find((thread) => thread.isFileLevel),
                    );
                    await forge.setReaction({
                        pullRequestNumber: pullRequest.number,
                        commentId: assertWrap.isDefined(fileThread.comments[0]).id,
                        reaction: Reaction.Rocket,
                        hasReacted: true,
                    });
                    const {items: threads} = await forge.listReviewThreads({
                        pullRequestNumber: pullRequest.number,
                        include: {
                            [ItemInclude.ReactionUsers]: true,
                            [ItemInclude.AuthorRoles]: true,
                        },
                    });
                    const {items: reviews} = await forge.listReviews({
                        pullRequestNumber: pullRequest.number,
                        include: {
                            [ItemInclude.AuthorRoles]: true,
                        },
                    });
                    const currentUser = await forge.getCurrentUser();

                    assert.deepEquals(
                        {
                            state: review.state,
                            body: review.body,
                            threads: threads
                                .map((thread) => {
                                    return selectFrom(thread, {
                                        isFileLevel: true,
                                        line: true,
                                    });
                                })
                                .toSorted((first, second) => {
                                    return String(first.isFileLevel).localeCompare(
                                        String(second.isFileLevel),
                                    );
                                }),
                            reactionUsernames: threads
                                .flatMap((thread) => thread.comments)
                                .flatMap((comment) => comment.reactions)
                                .flatMap((reaction) => reaction.users)
                                .map((user) => user.username),
                            reviewAuthorRoles: reviews.map(
                                (listedReview) => listedReview.authorRole,
                            ),
                        },
                        {
                            state: ReviewState.Commented,
                            body: 'forge-adapter whole-file review test.',
                            threads: [
                                {
                                    isFileLevel: false,
                                    line: 2,
                                },
                                {
                                    isFileLevel: true,
                                    line: undefined,
                                },
                            ],
                            reactionUsernames: [
                                currentUser.username,
                            ],
                            reviewAuthorRoles: [
                                AuthorRole.Owner,
                            ],
                        },
                    );
                },
            );
        });
        it('merges and deletes the head branch', async () => {
            await withScratchPullRequest(
                {
                    isDraft: false,
                },
                async ({pullRequest, headBranch}) => {
                    const output = await forge.mergePullRequest({
                        pullRequestNumber: pullRequest.number,
                        method: MergeMethod.Squash,
                        expectedHeadSha: pullRequest.headSha,
                        isBranchDeletedAfter: true,
                    });
                    const mergedPullRequest = assertWrap.isDefined(
                        await forge.getPullRequest({
                            number: pullRequest.number,
                        }),
                    );
                    const headBranchLookup = await runGh({
                        args: [
                            `${repoApiPath}/git/ref/heads/${headBranch}`,
                        ],
                    });

                    assert.deepEquals(
                        {
                            output,
                            state: mergedPullRequest.state,
                            isHeadBranchGone: !headBranchLookup.isSuccess,
                        },
                        {
                            output: {
                                isMerged: true,
                            },
                            state: PullRequestState.Merged,
                            isHeadBranchGone: true,
                        },
                    );
                },
            );
        });
        it('refuses an auto-merge the repo does not allow', async () => {
            await withScratchPullRequest(
                {
                    isDraft: false,
                },
                async ({pullRequest}) => {
                    await assert.throws(
                        forge.mergePullRequest({
                            pullRequestNumber: pullRequest.number,
                            method: MergeMethod.Squash,
                            isAutoMerge: true,
                        }),
                        {
                            matchConstructor: MergeBlockedError,
                        },
                    );
                },
            );
        });
    });
    it('lists CI runs, jobs, and a job log', async () => {
        /** The test repo has no workflows, so this reads a public repo that does. */
        const workflowForge = new GithubForge({
            repo: {
                owner: 'electrovir',
                name: 'augment-vir',
            },
            auth: {
                type: AuthType.Cli,
            },
            fetch: createSpacedFetch(),
        });
        const {items, isTruncated} = await workflowForge.listCiRuns({
            workflow: 'tests.yml',
            maxCount: 3,
        });
        const completedRun = assertWrap.isDefined(
            items.find((run) => run.status === CiStatus.Completed),
        );
        const jobs = await workflowForge.listCiJobs({
            ciRunId: completedRun.id,
        });
        const log = await workflowForge.getJobLog({
            jobId: assertWrap.isDefined(jobs[0]).id,
        });

        assert.isLengthExactly(items, 3);
        assert.isTrue(isTruncated);
        assert.isAbove(jobs.length, 0);
        assert.isTrue(jobs.every((job) => job.ciRunId === completedRun.id));
        assert.isAbove(log.length, 0);
    });
    it('deletes its comments from the pull request', async () => {
        const {username} = await forge.getCurrentUser();

        async function readOwnCommentIds() {
            const [
                {items: issueComments},
                {items: threads},
            ] = await Promise.all([
                forge.listIssueComments({
                    pullRequestNumber,
                }),
                forge.listReviewThreads({
                    pullRequestNumber,
                }),
            ]);

            return {
                issueCommentIds: issueComments
                    .filter((comment) => comment.author?.username === username)
                    .map((comment) => comment.id),
                reviewCommentIds: threads
                    .flatMap((thread) => thread.comments)
                    .filter((comment) => comment.author?.username === username)
                    .map((comment) => comment.id),
            };
        }

        const {issueCommentIds, reviewCommentIds} = await readOwnCommentIds();

        /** GitHub refuses to delete a submitted review, so only the comments in them go. */
        await Promise.all([
            ...issueCommentIds.map(async (id) => {
                await forge.graphql({
                    query: 'mutation($input: DeleteIssueCommentInput!) { deleteIssueComment(input: $input) { clientMutationId } }',
                    variables: {
                        input: {
                            id,
                        },
                    },
                    responseShape: unknownShape(),
                });
            }),
            ...reviewCommentIds.map(async (id) => {
                await forge.graphql({
                    query: 'mutation($input: DeletePullRequestReviewCommentInput!) { deletePullRequestReviewComment(input: $input) { clientMutationId } }',
                    variables: {
                        input: {
                            id,
                        },
                    },
                    responseShape: unknownShape(),
                });
            }),
        ]);

        assert.deepEquals(await readOwnCommentIds(), {
            issueCommentIds: [],
            reviewCommentIds: [],
        });
    });
});

describe(`${GithubForge.name} search filters`, () => {
    function readSearchQuery(fetch: ReturnType<typeof createMockFetch>) {
        return assertWrapValidShape(
            JSON.parse(assertWrap.isString(fetch.requests[0]?.init?.body)),
            defineShape({
                variables: {
                    query: '',
                },
            }),
        ).variables.query;
    }

    function createSearchResponse() {
        return Response.json({
            data: {
                rateLimit: {
                    cost: 1,
                    limit: 5000,
                    remaining: 4999,
                    resetAt: '2026-10-30T13:00:00Z',
                },
                search: createGithubSearchPage([
                    createGithubPullRequestNode(),
                ]),
            },
        });
    }

    it('sends every filter as a search qualifier', async () => {
        const {forge, fetch} = createForge([
            createSearchResponse(),
        ]);
        const output = await forge.searchPullRequests({
            state: PullRequestState.Open,
            isAuthored: true,
            isReviewedByViewer: true,
            isRequestedDirectly: true,
            isDraft: false,
            hasAssignees: false,
            isArchivedExcluded: true,
            repos: [
                exampleRepo,
            ],
            not: {
                isAssigned: true,
            },
        });

        assert.deepEquals(
            {
                count: output.items.length,
                cost: output.rateLimit?.cost,
                query: readSearchQuery(fetch),
            },
            {
                count: 1,
                cost: 1,
                query: 'is:pr is:open user-review-requested:@me reviewed-by:@me author:@me draft:false no:assignee archived:false -assignee:@me repo:example-owner/example-repo sort:created-desc',
            },
        );
    });
    it('matches the host its own forge is on', async () => {
        const {forge, fetch} = createForge(
            [
                createSearchResponse(),
            ],
            'ghe.example.com',
        );
        await forge.searchPullRequests({
            repos: [
                exampleRepo,
                {
                    ...exampleRepo,
                    host: 'ghe.example.com',
                },
            ],
        });

        assert.strictEquals(
            readSearchQuery(fetch),
            'is:pr repo:example-owner/example-repo sort:created-desc',
        );
    });
    it('finds nothing without a request when no pull request can match', async () => {
        const {forge, fetch} = createForge([]);
        const outputs = await Promise.all([
            forge.searchPullRequests({
                repos: [
                    {
                        ...exampleRepo,
                        host: 'ghe.example.com',
                    },
                ],
            }),
            forge.searchPullRequests({
                repos: [],
            }),
            forge.searchPullRequests({
                isAuthored: true,
                not: {
                    isAuthored: true,
                },
            }),
        ]);

        assert.deepEquals(
            {
                outputs,
                requestCount: fetch.requests.length,
            },
            {
                outputs: createArray(3, () => {
                    return {
                        items: [],
                        isTruncated: false,
                        rateLimit: undefined,
                    };
                }),
                requestCount: 0,
            },
        );
    });
    it('rejects more repos than a search holds without a request', async () => {
        const {forge, fetch} = createForge([]);

        await assert.throws(
            forge.searchPullRequests({
                excludedRepos: createArray(maxGithubSearchRepoCount + 1, (index) => {
                    return {
                        ...exampleRepo,
                        name: `repo${index}`,
                    };
                }),
            }),
            {
                matchMessage: 'Cannot search 101 repos at once',
            },
        );
        assert.isLengthExactly(fetch.requests, 0);
    });
});

const searchFilterTestRepo =
    githubTestRepo &&
    selectFrom(githubTestRepo, {
        owner: true,
        name: true,
    });

/** Reads only. Every query is scoped to `repos`, or to the repos of another query's results. */
(searchFilterTestRepo ? describe : describe.skip)(`${GithubForge.name} live search filters`, () => {
    const testRepo = {
        host: 'github.com',
        ...assertWrap.isDefined(searchFilterTestRepo),
    };
    const forge = new GithubForge({
        auth: {
            type: AuthType.Cli,
        },
        fetch: createSpacedFetch(),
    });

    async function searchNumbers(params: Parameters<typeof forge.searchPullRequests>[0]) {
        const {items} = await forge.searchPullRequests(params);
        return items.map((item) => `${item.baseRepo.owner}/${item.baseRepo.name}#${item.number}`);
    }

    function selectSearchedNumbers(
        params: Readonly<
            Omit<NonNullable<Parameters<typeof forge.searchPullRequests>[0]>, 'include'>
        >,
    ) {
        return searchNumbers({
            ...params,
            repos: [
                testRepo,
            ],
        });
    }

    it('filters on authored, and its negation', async () => {
        const [
            viewer,
            all,
            authored,
            notAuthored,
        ] = await Promise.all([
            forge.getCurrentUser(),
            forge.searchPullRequests({
                repos: [
                    testRepo,
                ],
            }),
            forge.searchPullRequests({
                repos: [
                    testRepo,
                ],
                isAuthored: true,
            }),
            selectSearchedNumbers({
                not: {
                    isAuthored: true,
                },
            }),
        ]);

        assert.deepEquals(
            {
                authors: authored.items.map((item) => item.author?.username),
                counts: [
                    authored.items.length,
                    notAuthored.length,
                ],
            },
            {
                authors: authored.items.map(() => viewer.username),
                counts: [
                    all.items.length,
                    0,
                ],
            },
        );
        assert.isAbove(authored.items.length, 0);
    });
    it('splits on draft and on assignees', async () => {
        const [
            all,
            drafts,
            nonDrafts,
            assigned,
            unassigned,
        ] = await Promise.all([
            forge.searchPullRequests({
                repos: [
                    testRepo,
                ],
            }),
            forge.searchPullRequests({
                repos: [
                    testRepo,
                ],
                isDraft: true,
            }),
            forge.searchPullRequests({
                repos: [
                    testRepo,
                ],
                isDraft: false,
            }),
            forge.searchPullRequests({
                repos: [
                    testRepo,
                ],
                hasAssignees: true,
            }),
            forge.searchPullRequests({
                repos: [
                    testRepo,
                ],
                hasAssignees: false,
            }),
        ]);

        assert.deepEquals(
            {
                drafts: drafts.items.map((item) => item.isDraft),
                nonDrafts: nonDrafts.items.map((item) => item.isDraft),
                total: [
                    drafts.items.length + nonDrafts.items.length,
                    assigned.items.length + unassigned.items.length,
                ],
                assigned: assigned.items.map((item) => item.assignees.length > 0),
                unassigned: unassigned.items.map((item) => item.assignees.length > 0),
            },
            {
                drafts: drafts.items.map(() => true),
                nonDrafts: nonDrafts.items.map(() => false),
                total: [
                    all.items.length,
                    all.items.length,
                ],
                assigned: assigned.items.map(() => true),
                unassigned: unassigned.items.map(() => false),
            },
        );
    });
    it('combines filters on the same field', async () => {
        const [
            assignedToOthers,
            hasAssignees,
            assigned,
            nonDraftAuthored,
            nonDraft,
            authored,
        ] = await Promise.all([
            selectSearchedNumbers({
                hasAssignees: true,
                not: {
                    isAssigned: true,
                },
            }),
            selectSearchedNumbers({
                hasAssignees: true,
            }),
            selectSearchedNumbers({
                isAssigned: true,
            }),
            selectSearchedNumbers({
                isDraft: false,
                isAuthored: true,
            }),
            selectSearchedNumbers({
                isDraft: false,
            }),
            selectSearchedNumbers({
                isAuthored: true,
            }),
        ]);

        assert.deepEquals(
            [
                assignedToOthers,
                nonDraftAuthored,
            ],
            [
                hasAssignees.filter((id) => !assigned.includes(id)),
                nonDraft.filter((id) => authored.includes(id)),
            ],
        );
    });
    it('filters on repos, and leaves out excluded repos', async () => {
        const authoredElsewhere = await searchNumbers({
            isAuthored: true,
            excludedRepos: [
                testRepo,
            ],
            maxCount: 30,
        });
        const inTestRepo = await selectSearchedNumbers({});

        assert.deepEquals(
            {
                excludedFound: authoredElsewhere.filter((id) => {
                    return id.startsWith(`${testRepo.owner}/${testRepo.name}#`);
                }),
                onlyTestRepo: inTestRepo.filter(
                    (id) => !id.startsWith(`${testRepo.owner}/${testRepo.name}#`),
                ),
            },
            {
                excludedFound: [],
                onlyTestRepo: [],
            },
        );
        assert.isAbove(inTestRepo.length, 0);
    });
    it('keeps the order when searching with the most repos', async () => {
        const [
            alone,
            withMost,
        ] = await Promise.all([
            selectSearchedNumbers({}),
            searchNumbers({
                repos: [
                    testRepo,
                    ...createArray(maxGithubSearchRepoCount - 1, (index) => {
                        return {
                            ...testRepo,
                            name: `forge-adapter-no-such-repo-${index}`,
                        };
                    }),
                ],
            }),
        ]);

        assert.deepEquals(withMost, alone);
        assert.isAbove(alone.length, 1);
    });
    it('rejects more than the most repos', async () => {
        await assert.throws(
            forge.searchPullRequests({
                repos: createArray(maxGithubSearchRepoCount + 1, (index) => {
                    return {
                        ...testRepo,
                        name: `forge-adapter-no-such-repo-${index}`,
                    };
                }),
            }),
            {
                matchMessage: 'Cannot search 101 repos at once',
            },
        );
    });
    it('excludes archived repos', async () => {
        /** A public repo that GitHub archived. */
        const archivedRepo = {
            host: 'github.com',
            owner: 'atom',
            name: 'atom',
        };
        const [
            withArchived,
            withoutArchived,
        ] = await Promise.all([
            searchNumbers({
                repos: [
                    archivedRepo,
                ],
                maxCount: 1,
            }),
            searchNumbers({
                repos: [
                    archivedRepo,
                ],
                isArchivedExcluded: true,
                maxCount: 1,
            }),
        ]);

        assert.deepEquals(
            [
                withArchived.length,
                withoutArchived,
            ],
            [
                1,
                [],
            ],
        );
    });
    it('splits review requests into direct, any, and none', async () => {
        const requested = await forge.searchPullRequests({
            state: PullRequestState.Open,
            isReviewRequested: true,
        });
        const requestedRepos = [
            ...new Map(
                requested.items.map((item) => {
                    return [
                        `${item.baseRepo.owner}/${item.baseRepo.name}`,
                        item.baseRepo,
                    ];
                }),
            ).values(),
        ];
        const [
            direct,
            directAndAny,
            notRequested,
            everything,
        ] = await Promise.all([
            searchNumbers({
                state: PullRequestState.Open,
                isRequestedDirectly: true,
            }),
            searchNumbers({
                state: PullRequestState.Open,
                isRequestedDirectly: true,
                isReviewRequested: true,
            }),
            searchNumbers({
                state: PullRequestState.Open,
                repos: requestedRepos,
                not: {
                    isReviewRequested: true,
                },
            }),
            searchNumbers({
                state: PullRequestState.Open,
                repos: requestedRepos,
            }),
        ]);
        const requestedNumbers = requested.items.map((item) => {
            return `${item.baseRepo.owner}/${item.baseRepo.name}#${item.number}`;
        });

        assert.deepEquals(
            {
                directIsRequested: direct.filter((id) => !requestedNumbers.includes(id)),
                bothIsDirect: directAndAny,
                overlap: notRequested.filter((id) => requestedNumbers.includes(id)),
                missing: everything.filter((id) => {
                    return !requestedNumbers.includes(id) && !notRequested.includes(id);
                }),
            },
            {
                directIsRequested: [],
                bothIsDirect: direct,
                overlap: [],
                missing: [],
            },
        );
    });
    it('filters on pull requests the viewer reviewed', async () => {
        const [
            reviewed,
            all,
        ] = await Promise.all([
            selectSearchedNumbers({
                isReviewedByViewer: true,
            }),
            selectSearchedNumbers({}),
        ]);

        assert.isAbove(reviewed.length, 0);
        assert.isAtMost(reviewed.length, all.length);
        assert.deepEquals(
            reviewed.filter((id) => !all.includes(id)),
            [],
        );
    });
    it('filters on assigned to the viewer, and its negation', async () => {
        const [
            assigned,
            notAssigned,
            all,
        ] = await Promise.all([
            selectSearchedNumbers({
                isAssigned: true,
            }),
            selectSearchedNumbers({
                not: {
                    isAssigned: true,
                },
            }),
            selectSearchedNumbers({}),
        ]);

        assert.deepEquals(
            [
                assigned.filter((id) => notAssigned.includes(id)),
                assigned.length + notAssigned.length,
            ],
            [
                [],
                all.length,
            ],
        );
    });
});
