// cspell:ignore prettyref Fheads Fmain
import {assert} from '@augment-vir/assert';
import {HttpMethod, selectFrom} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {CiStatus} from '../../data/ci.js';
import {ForgeCapability} from '../../data/forge-capability.js';
import {PullRequestInclude} from '../../data/pull-request-include.js';
import {ReviewVerdict} from '../../data/review.js';
import {UnsupportedForgeOperationError} from '../../errors/unsupported-forge-operation.error.js';
import {
    createGiteaTestForge,
    createVersionRoute,
    respond,
    viewerRoute,
} from '../gitea/gitea-fetch.mock.js';
import {
    createGiteaPullRequestDetails,
    createGiteaReview,
    createGiteaReviewComment,
    createGiteaUser,
} from '../gitea/gitea-responses.mock.js';
import {giteaReviewBodyPlaceholder, GiteaReviewState} from '../gitea/gitea-review.js';
import {ForgejoForge} from './forgejo-forge.js';

describe(ForgejoForge.name, () => {
    it('adds assignees by replacing the whole list', async () => {
        await Promise.all(
            [
                {
                    assignees: [
                        createGiteaUser({
                            login: 'existing-user',
                        }),
                        createGiteaUser({
                            login: 'new-user',
                        }),
                    ],
                    expected: [
                        'existing-user',
                        'new-user',
                    ],
                },
                {
                    assignees: null,
                    expected: [
                        'new-user',
                    ],
                },
            ].map(async ({assignees, expected}) => {
                const {forge, requests} = createGiteaTestForge(ForgejoForge, {
                    'GET /issues/5': respond({
                        assignees,
                    }),
                    'PATCH /issues/5': respond({}),
                });
                await forge.addAssignees({
                    pullRequestNumber: 5,
                    usernames: [
                        'new-user',
                    ],
                });

                assert.deepEquals(
                    requests.map((request) => {
                        return {
                            method: request.method,
                            path: request.url.pathname,
                            body: request.body,
                        };
                    }),
                    [
                        {
                            method: HttpMethod.Get,
                            path: '/api/v1/repos/example-owner/example-repo/issues/5',
                            body: undefined,
                        },
                        {
                            method: HttpMethod.Patch,
                            path: '/api/v1/repos/example-owner/example-repo/issues/5',
                            body: {
                                assignees: expected,
                            },
                        },
                    ],
                );
            }),
        );
    });
    it('fills in a missing review body and hides it again', async () => {
        const {forge, requests} = createGiteaTestForge(ForgejoForge, {
            'POST /pulls/5/reviews': respond(
                createGiteaReview({
                    state: GiteaReviewState.Pending,
                    body: giteaReviewBodyPlaceholder,
                }),
            ),
        });

        assert.deepEquals(
            {
                body: (
                    await forge.createReview({
                        pullRequestNumber: 5,
                        commitSha: 'head-commit',
                    })
                ).body,
                sentBody: requests.map((request) => request.body),
            },
            {
                body: '',
                sentBody: [
                    {
                        event: GiteaReviewState.Pending,
                        body: giteaReviewBodyPlaceholder,
                        commit_id: 'head-commit',
                    },
                ],
            },
        );
    });
    it('fills in a missing body when submitting a pending review', async () => {
        const {forge, requests} = createGiteaTestForge(ForgejoForge, {
            'POST /pulls/5/reviews/20': respond(
                createGiteaReview({
                    body: giteaReviewBodyPlaceholder,
                }),
            ),
        });
        await forge.submitPendingReview({
            pullRequestNumber: 5,
            reviewId: '20',
            verdict: ReviewVerdict.Comment,
        });

        assert.deepEquals(requests[0]?.body, {
            event: GiteaReviewState.Comment,
            body: giteaReviewBodyPlaceholder,
        });
    });
    it('sets thread capabilities from the Forgejo version', async () => {
        const capabilities = await Promise.all(
            [
                '1.21.11-1',
                '17.0.0-99-322c239+gitea-1.22.0',
                '18.0.0-dev-1-abc+gitea-1.22.0',
            ].map(async (version) => {
                const allCapabilities = await createGiteaTestForge(
                    ForgejoForge,
                    createVersionRoute(version),
                ).forge.getCapabilities();

                return {
                    version,
                    canReply: allCapabilities[ForgeCapability.ReplyToThread],
                    canResolve: allCapabilities[ForgeCapability.SetThreadResolved],
                };
            }),
        );

        assert.deepEquals(capabilities, [
            {
                version: '1.21.11-1',
                canReply: false,
                canResolve: false,
            },
            {
                version: '17.0.0-99-322c239+gitea-1.22.0',
                canReply: true,
                canResolve: false,
            },
            {
                version: '18.0.0-dev-1-abc+gitea-1.22.0',
                canReply: true,
                canResolve: true,
            },
        ]);
    });
    it('gates fast-forward merges by server version and never has file review comments', async () => {
        const results = await Promise.all(
            [
                '1.21.11-1',
                '7.0.0+gitea-1.22.0',
                '17.0.0-99-322c239+gitea-1.22.0',
            ].map(async (version) => {
                const capabilities = await createGiteaTestForge(
                    ForgejoForge,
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
                '1.21.11-1',
                '7.0.0+gitea-1.22.0',
                '17.0.0-99-322c239+gitea-1.22.0',
            ].map((version, index) => {
                return {
                    version,
                    canFastForward: index > 0,
                    hasFileComments: false,
                };
            }),
        );
    });
    it("can't resolve threads before Forgejo 18", async () => {
        const {forge, requests} = createGiteaTestForge(
            ForgejoForge,
            createVersionRoute('17.0.0-99-322c239+gitea-1.22.0'),
        );

        await assert.throws(
            forge.setThreadResolved({
                pullRequestNumber: 5,
                threadId: '10/20',
                isResolved: true,
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
        assert.deepEquals(
            requests.map((request) => request.url.pathname),
            [
                '/api/v1/version',
            ],
        );
    });
    it('keeps comments on the same line in different reviews in separate threads', async () => {
        const {forge} = createGiteaTestForge(ForgejoForge, {
            ...createVersionRoute('17.0.0-99-322c239+gitea-1.22.0'),
            ...viewerRoute,
            'GET /pulls/5': respond(createGiteaPullRequestDetails()),
            'GET /pulls/5/reviews': respond(
                [
                    createGiteaReview({
                        id: 20,
                        comments_count: 2,
                    }),
                    createGiteaReview({
                        id: 21,
                        comments_count: 1,
                    }),
                ],
                2,
            ),
            'GET /pulls/5/reviews/20/comments': respond([
                createGiteaReviewComment({
                    id: 30,
                    position: 4,
                    extra_lines_count: 2,
                }),
                createGiteaReviewComment({
                    id: 31,
                    position: 4,
                    extra_lines_count: 2,
                    created_at: '2026-10-29T12:01:00Z',
                }),
            ]),
            'GET /pulls/5/reviews/21/comments': respond([
                createGiteaReviewComment({
                    id: 32,
                    pull_request_review_id: 21,
                    position: 4,
                    extra_lines_count: 2,
                    created_at: '2026-10-29T12:02:00Z',
                }),
            ]),
            'GET /issues/comments/30/reactions': respond(null),
            'GET /issues/comments/31/reactions': respond(null),
            'GET /issues/comments/32/reactions': respond(null),
        });

        assert.deepEquals(
            (
                await forge.listReviewThreads({
                    pullRequestNumber: 5,
                })
            ).items.map((thread) => {
                return {
                    id: thread.id,
                    line: thread.line,
                    commentIds: thread.comments.map((comment) => comment.id),
                };
            }),
            [
                {
                    id: '20/30',
                    line: 6,
                    commentIds: [
                        '30',
                        '31',
                    ],
                },
                {
                    id: '21/32',
                    line: 6,
                    commentIds: [
                        '32',
                    ],
                },
            ],
        );
    });
    it('filters pull requests by head branch on the server', async () => {
        const {forge, requests} = createGiteaTestForge(ForgejoForge, {
            'GET /pulls': respond(
                [
                    createGiteaPullRequestDetails(),
                ],
                1,
            ),
        });

        assert.deepEquals(
            {
                number: (
                    await forge.getPullRequest({
                        headBranch: 'feature',
                    })
                )?.number,
                search: requests.map((request) => request.url.search),
            },
            {
                number: 5,
                search: [
                    '?state=open&head=feature&page=1&limit=50',
                ],
            },
        );
    });
    it('reads diff stats from the list without fetching each pull request', async () => {
        const {forge, requests} = createGiteaTestForge(ForgejoForge, {
            'GET /pulls': respond(
                [
                    createGiteaPullRequestDetails(),
                ],
                1,
            ),
            'GET /pulls/5/commits': respond([], 4),
        });
        const {items} = await forge.listPullRequests({
            include: {
                [PullRequestInclude.DiffStats]: true,
            },
        });

        assert.deepEquals(
            {
                items: items.map((pullRequest) => {
                    return selectFrom(pullRequest, {
                        diffStats: true,
                        commitCount: true,
                    });
                }),
                paths: requests.map((request) => request.url.pathname),
            },
            {
                items: [
                    {
                        diffStats: {
                            additions: 12,
                            deletions: 3,
                            changedFiles: 2,
                        },
                        commitCount: 4,
                    },
                ],
                paths: [
                    '/api/v1/repos/example-owner/example-repo/pulls',
                    '/api/v1/repos/example-owner/example-repo/pulls/5/commits',
                ],
            },
        );
    });
    it("replies by adding a comment to the thread's first review at the same lines", async () => {
        const {forge, requests} = createGiteaTestForge(ForgejoForge, {
            ...createVersionRoute('17.0.0-99-322c239+gitea-1.22.0'),
            'GET /pulls/5/reviews/20/comments': respond([
                createGiteaReviewComment({
                    id: 29,
                }),
                createGiteaReviewComment({
                    position: 0,
                    original_position: 2,
                    extra_lines_count: 1,
                }),
            ]),
            'POST /pulls/5/reviews/20/comments': respond(
                createGiteaReviewComment({
                    id: 33,
                    user: null,
                    position: 0,
                    original_position: 2,
                    extra_lines_count: 1,
                    body: 'Reply.',
                }),
            ),
        });
        const reply = await forge.replyToThread({
            pullRequestNumber: 5,
            threadId: '20/30',
            body: 'Reply.',
        });

        assert.deepEquals(
            {
                replyId: reply.id,
                replyAuthor: reply.author,
                sentBody: requests.find((request) => request.method === HttpMethod.Post)?.body,
            },
            {
                replyId: '33',
                replyAuthor: undefined,
                sentBody: {
                    body: 'Reply.',
                    path: 'src/index.ts',
                    new_position: 0,
                    old_position: 2,
                    extra_lines_count: 1,
                },
            },
        );
    });
    it("rejects a reply to a thread that isn't there", async () => {
        const {forge} = createGiteaTestForge(ForgejoForge, {
            ...createVersionRoute('17.0.0-99-322c239+gitea-1.22.0'),
            'GET /pulls/5/reviews/20/comments': respond([]),
        });

        await assert.throws(
            forge.replyToThread({
                pullRequestNumber: 5,
                threadId: '20/30',
                body: 'Reply.',
            }),
            {
                matchMessage: "Review thread '20/30' wasn't found on pull request #5.",
            },
        );
    });
});

describe(`${ForgejoForge.name} CI`, () => {
    const forgejoRun = {
        id: 42,
        workflow_id: 'tests.yml',
        commit_sha: 'abc123',
        prettyref: 'main',
        status: 'success',
        html_url: 'https://codeberg.example.com/example-owner/example-repo/actions/runs/3',
        created: '2026-11-01T10:00:00Z',
        started: '2026-11-01T10:00:05Z',
    };

    it('gates CI by server version and never reruns failed jobs', async () => {
        const results = await Promise.all(
            [
                '15.0.0',
                '17.0.0-99-322c239+gitea-1.22.0',
            ].map(async (version) => {
                return selectFrom(
                    await createGiteaTestForge(
                        ForgejoForge,
                        createVersionRoute(version),
                    ).forge.getCapabilities(),
                    {
                        [ForgeCapability.CiRuns]: true,
                        [ForgeCapability.DeleteCiRun]: true,
                        [ForgeCapability.CiJobLogs]: true,
                        [ForgeCapability.RerunFailedJobs]: true,
                        [ForgeCapability.ReleaseAssets]: true,
                        [ForgeCapability.SetReleaseLatest]: true,
                    },
                );
            }),
        );

        assert.deepEquals(
            results,
            [
                false,
                true,
            ].map((isNew) => {
                return {
                    [ForgeCapability.CiRuns]: isNew,
                    [ForgeCapability.DeleteCiRun]: isNew,
                    [ForgeCapability.CiJobLogs]: isNew,
                    [ForgeCapability.RerunFailedJobs]: false,
                    [ForgeCapability.ReleaseAssets]: true,
                    [ForgeCapability.SetReleaseLatest]: false,
                };
            }),
        );
    });
    it('lists runs with the server filtering by workflow and ref', async () => {
        const {forge, requests} = createGiteaTestForge(ForgejoForge, {
            ...createVersionRoute('17.0.0'),
            'GET /actions/runs': respond({
                workflow_runs: [
                    forgejoRun,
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
                ids: [
                    filtered.items.map((run) => run.id),
                    unfiltered.items.map((run) => run.id),
                ],
                searches: requests
                    .filter((request) => request.url.pathname.endsWith('/actions/runs'))
                    .map((request) => request.url.search),
            },
            {
                ids: [
                    [
                        '42',
                    ],
                    [
                        '42',
                    ],
                ],
                searches: [
                    '?page=1&limit=50&workflow_id=tests.yml&ref=refs%2Fheads%2Fmain',
                    '?page=1&limit=50',
                ],
            },
        );
    });
    it('treats a null run list as empty', async () => {
        const {forge} = createGiteaTestForge(ForgejoForge, {
            ...createVersionRoute('17.0.0'),
            'GET /actions/runs': respond({
                workflow_runs: null,
            }),
        });

        assert.deepEquals((await forge.listCiRuns()).items, []);
    });
    it('lists jobs from a plain array', async () => {
        const {forge} = createGiteaTestForge(ForgejoForge, {
            ...createVersionRoute('17.0.0'),
            'GET /actions/runs/42/jobs': respond([
                {
                    id: 7,
                    run_id: 42,
                    name: 'test',
                    status: 'running',
                    html_url: null,
                },
            ]),
        });

        assert.deepEquals(
            await forge.listCiJobs({
                ciRunId: '42',
            }),
            [
                {
                    id: '7',
                    ciRunId: '42',
                    name: 'test',
                    status: CiStatus.Running,
                    conclusion: undefined,
                    url: '',
                    startedAt: undefined,
                    completedAt: undefined,
                },
            ],
        );
    });
    it('does not rerun failed jobs', async () => {
        const {forge} = createGiteaTestForge(ForgejoForge, createVersionRoute('17.0.0'));

        await assert.throws(
            forge.rerunFailedJobs({
                ciRunId: '42',
            }),
            {
                matchConstructor: UnsupportedForgeOperationError,
            },
        );
    });
});
