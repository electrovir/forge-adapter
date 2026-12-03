import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {createUtcFullDate} from 'date-vir';
import {AuthorRole} from '../../data/author-role.js';
import {CheckState} from '../../data/check-summary.js';
import {MergeBlocker} from '../../data/merge-status.js';
import {PullRequestInclude} from '../../data/pull-request-include.js';
import {ReviewGateState} from '../../data/review-gate.js';
import {ReviewState} from '../../data/review.js';
import {ViewerReviewAction} from '../../data/viewer-review-status.js';
import {
    convertGiteaGlob,
    evaluateGiteaRequiredStatus,
    findGiteaMarkedReadyAt,
    giteaIncludeBuilders,
    mapGiteaDiffStats,
    mapGiteaMergeStatus,
    mapGiteaReviewGate,
    mapGiteaReviewRequests,
    type GiteaBranchRules,
    type GiteaIncludeSources,
} from './gitea-pull-request-includes.js';
import {GiteaIssueState} from './gitea-pull-request.js';
import {
    createGiteaBranch,
    createGiteaBranchProtection,
    createGiteaProtectedBranch,
    createGiteaPullRequestDetails,
    createGiteaReview,
    createGiteaReviewComment,
    createGiteaTimelineEvent,
    createGiteaUser,
} from './gitea-responses.mock.js';
import {GiteaReviewState} from './gitea-review.js';
import {GiteaStatusState} from './gitea-search.js';

const protectedRules: GiteaBranchRules = {
    branch: createGiteaProtectedBranch({
        required_approvals: 1,
    }),
    protection: createGiteaBranchProtection(),
};

const officialApproval = createGiteaReview({
    state: GiteaReviewState.Approved,
    official: true,
});

const officialChangeRequest = createGiteaReview({
    id: 21,
    state: GiteaReviewState.RequestChanges,
    official: true,
});

function createStatus({context, state}: Readonly<{context: string; state: string}>) {
    return {
        context,
        status: state,
        description: '',
        target_url: '',
    };
}

describe(convertGiteaGlob.name, () => {
    function matchGlob(glob: string, texts: ReadonlyArray<string>) {
        const pattern = convertGiteaGlob(glob);
        return texts.map((text) => pattern?.test(text));
    }

    it('matches across slashes and anchors both ends', () => {
        assert.deepEquals(
            matchGlob('ci/*', [
                'ci/test',
                'ci/a/b',
                'cd/test',
                'x ci/test',
            ]),
            [
                true,
                true,
                false,
                false,
            ],
        );
    });
    it('supports single characters, classes, alternatives, and escapes', () => {
        assert.deepEquals(
            [
                matchGlob('ci/?', [
                    'ci/a',
                    'ci/ab',
                ]),
                matchGlob('[ab^]x', [
                    'bx',
                    '^x',
                    'cx',
                ]),
                matchGlob('[!ab]x', [
                    'cx',
                    'ax',
                ]),
                matchGlob('{lint,test}', [
                    'lint',
                    'test',
                    'build',
                ]),
                matchGlob(String.raw`\*.b}`, [
                    '*.b}',
                    '*xb}',
                ]),
                matchGlob('a,b', [
                    'a,b',
                ]),
                matchGlob('', [
                    '',
                    'a',
                ]),
            ],
            [
                [
                    true,
                    false,
                ],
                [
                    true,
                    true,
                    false,
                ],
                [
                    true,
                    false,
                ],
                [
                    true,
                    true,
                    false,
                ],
                [
                    true,
                    false,
                ],
                [
                    true,
                ],
                [
                    true,
                    false,
                ],
            ],
        );
    });
    it("returns undefined for globs that don't compile", () => {
        assert.deepEquals(
            [
                convertGiteaGlob('{lint'),
                convertGiteaGlob('[z-a]'),
            ],
            [
                undefined,
                undefined,
            ],
        );
    });
});

describe(evaluateGiteaRequiredStatus.name, () => {
    it('takes the worst status when no contexts are required', () => {
        assert.deepEquals(
            [
                evaluateGiteaRequiredStatus({
                    statuses: [],
                    requiredContexts: [],
                }),
                evaluateGiteaRequiredStatus({
                    statuses: [
                        createStatus({
                            context: 'ci/test',
                            state: GiteaStatusState.Skipped,
                        }),
                        createStatus({
                            context: 'ci/lint',
                            state: GiteaStatusState.Failure,
                        }),
                        createStatus({
                            context: 'ci/build',
                            state: GiteaStatusState.Success,
                        }),
                    ],
                    requiredContexts: [
                        '{broken',
                    ],
                }),
            ],
            [
                undefined,
                GiteaStatusState.Failure,
            ],
        );
    });
    it('only reads the required contexts, counting missing ones as pending', () => {
        assert.deepEquals(
            [
                evaluateGiteaRequiredStatus({
                    statuses: [
                        createStatus({
                            context: 'ci/test',
                            state: GiteaStatusState.Success,
                        }),
                        createStatus({
                            context: 'other',
                            state: GiteaStatusState.Failure,
                        }),
                    ],
                    requiredContexts: [
                        'ci/*',
                    ],
                }),
                evaluateGiteaRequiredStatus({
                    statuses: [
                        createStatus({
                            context: 'ci/test',
                            state: GiteaStatusState.Success,
                        }),
                        createStatus({
                            context: 'deploy',
                            state: 'something-new',
                        }),
                    ],
                    requiredContexts: [
                        'ci/*',
                        'deploy',
                    ],
                }),
            ],
            [
                GiteaStatusState.Success,
                GiteaStatusState.Pending,
            ],
        );
    });
});

describe(findGiteaMarkedReadyAt.name, () => {
    it('finds the last title change that removed a draft prefix', () => {
        assert.deepEquals(
            findGiteaMarkedReadyAt([
                createGiteaTimelineEvent(),
                createGiteaTimelineEvent({
                    old_title: 'Add a feature',
                    new_title: '[wip] Add a feature',
                    created_at: '2026-10-29T11:30:00Z',
                }),
                createGiteaTimelineEvent({
                    old_title: '[wip] Add a feature',
                    new_title: 'Add a feature',
                    created_at: '2026-10-29T12:00:00Z',
                }),
                createGiteaTimelineEvent({
                    type: 'comment',
                    old_title: '',
                    new_title: '',
                    created_at: '2026-10-29T13:00:00Z',
                }),
            ]),
            createUtcFullDate('2026-10-29T12:00:00Z'),
        );
    });
    it('is undefined when no title change removed a prefix', () => {
        assert.isUndefined(
            findGiteaMarkedReadyAt([
                createGiteaTimelineEvent({
                    old_title: 'WIP: Add a feature',
                    new_title: 'WIP: Add features',
                }),
            ]),
        );
    });
});

describe(mapGiteaReviewRequests.name, () => {
    it('maps user and team requests and fills in missing lists', () => {
        assert.deepEquals(
            [
                mapGiteaReviewRequests(createGiteaPullRequestDetails()).map((request) => {
                    return request.user?.username || request.team?.slug;
                }),
                mapGiteaReviewRequests({
                    requested_reviewers: null,
                    requested_reviewers_teams: null,
                }),
            ],
            [
                [
                    'requested-user',
                    'reviewers',
                ],
                [],
            ],
        );
    });
});

describe(`${mapGiteaReviewRequests.name} timeline`, () => {
    it('credits the latest request event, ignoring removals and other events', () => {
        const requester = createGiteaUser({
            login: 'requester-user',
        });

        assert.deepEquals(
            mapGiteaReviewRequests(createGiteaPullRequestDetails(), [
                createGiteaTimelineEvent(),
                createGiteaTimelineEvent({
                    type: 'review_request',
                    created_at: '2026-10-29T12:00:00Z',
                    assignee: createGiteaUser({
                        login: 'requested-user',
                    }),
                }),
                createGiteaTimelineEvent({
                    type: 'review_request',
                    created_at: '2026-10-29T13:00:00Z',
                    user: requester,
                    assignee: createGiteaUser({
                        login: 'requested-user',
                    }),
                }),
                createGiteaTimelineEvent({
                    type: 'review_request',
                    created_at: '2026-10-29T14:00:00Z',
                    user: createGiteaUser({
                        login: 'remover-user',
                    }),
                    assignee: createGiteaUser({
                        login: 'requested-user',
                    }),
                    removed_assignee: true,
                }),
                createGiteaTimelineEvent({
                    type: 'review_request',
                    created_at: '2026-10-29T15:00:00Z',
                    assignee_team: {
                        name: 'reviewers',
                    },
                }),
            ]).map((request) => {
                return {
                    name: request.user?.username || request.team?.slug,
                    requestedBy: request.requestedBy?.username,
                    requestedAt: request.requestedAt,
                };
            }),
            [
                {
                    name: 'requested-user',
                    requestedBy: 'requester-user',
                    requestedAt: createUtcFullDate('2026-10-29T13:00:00Z'),
                },
                {
                    name: 'reviewers',
                    requestedBy: undefined,
                    requestedAt: createUtcFullDate('2026-10-29T15:00:00Z'),
                },
            ],
        );
    });
});

describe(mapGiteaReviewGate.name, () => {
    it('only counts official approvals that are not dismissed', () => {
        assert.deepEquals(
            mapGiteaReviewGate({
                branchRules: protectedRules,
                reviews: [
                    createGiteaReview({
                        state: GiteaReviewState.Approved,
                    }),
                    createGiteaReview({
                        state: GiteaReviewState.Approved,
                        official: true,
                        dismissed: true,
                    }),
                ],
            }),
            {
                state: ReviewGateState.ReviewRequired,
                approvalsRequired: 1,
                approvalsLeft: 1,
            },
        );
    });
    it('drops stale approvals only when the rule ignores them', () => {
        const staleApproval = createGiteaReview({
            ...officialApproval,
            stale: true,
        });

        assert.deepEquals(
            [
                mapGiteaReviewGate({
                    branchRules: protectedRules,
                    reviews: [
                        staleApproval,
                    ],
                }).state,
                mapGiteaReviewGate({
                    branchRules: {
                        ...protectedRules,
                        protection: createGiteaBranchProtection({
                            ignore_stale_approvals: true,
                        }),
                    },
                    reviews: [
                        staleApproval,
                    ],
                }).state,
                mapGiteaReviewGate({
                    branchRules: {
                        ...protectedRules,
                        protection: undefined,
                    },
                    reviews: [
                        staleApproval,
                    ],
                }).state,
                mapGiteaReviewGate({
                    branchRules: {
                        ...protectedRules,
                        protection: undefined,
                    },
                    reviews: [
                        officialApproval,
                    ],
                }).state,
            ],
            [
                ReviewGateState.Approved,
                ReviewGateState.ReviewRequired,
                undefined,
                ReviewGateState.Approved,
            ],
        );
    });
    it('blocks on change requests only when the rule does, and is unknown when it is hidden', () => {
        assert.deepEquals(
            [
                mapGiteaReviewGate({
                    branchRules: protectedRules,
                    reviews: [
                        officialApproval,
                        officialChangeRequest,
                    ],
                }).state,
                mapGiteaReviewGate({
                    branchRules: {
                        ...protectedRules,
                        protection: createGiteaBranchProtection({
                            block_on_rejected_reviews: true,
                        }),
                    },
                    reviews: [
                        officialApproval,
                        officialChangeRequest,
                    ],
                }).state,
                mapGiteaReviewGate({
                    branchRules: {
                        ...protectedRules,
                        protection: undefined,
                    },
                    reviews: [
                        officialChangeRequest,
                    ],
                }).state,
                mapGiteaReviewGate({
                    branchRules: {
                        branch: createGiteaBranch(),
                        protection: undefined,
                    },
                    reviews: [
                        officialChangeRequest,
                    ],
                }).state,
                mapGiteaReviewGate({
                    branchRules: undefined,
                    reviews: [],
                }).state,
            ],
            [
                ReviewGateState.Approved,
                ReviewGateState.ChangesRequested,
                undefined,
                ReviewGateState.NotRequired,
                undefined,
            ],
        );
    });
});

describe(mapGiteaMergeStatus.name, () => {
    const openPullRequest = createGiteaPullRequestDetails({
        merge_base: protectedRules.branch.commit.id,
    });

    it('blocks closed and merged pull requests', () => {
        assert.deepEquals(
            [
                createGiteaPullRequestDetails({
                    state: GiteaIssueState.Closed,
                }),
                createGiteaPullRequestDetails({
                    merged: true,
                }),
            ].map((pullRequest) => {
                return mapGiteaMergeStatus({
                    pullRequest,
                    branchRules: protectedRules,
                    reviews: [],
                    statuses: [],
                });
            }),
            [
                {
                    canMerge: false,
                    blockers: [
                        MergeBlocker.NotOpen,
                    ],
                },
                {
                    canMerge: false,
                    blockers: [
                        MergeBlocker.NotOpen,
                    ],
                },
            ],
        );
    });
    it('reads only the pull request on an unprotected or missing branch', () => {
        assert.deepEquals(
            [
                mapGiteaMergeStatus({
                    pullRequest: openPullRequest,
                    branchRules: {
                        branch: createGiteaBranch(),
                        protection: undefined,
                    },
                    reviews: [],
                    statuses: [],
                }),
                mapGiteaMergeStatus({
                    pullRequest: openPullRequest,
                    branchRules: undefined,
                    reviews: [],
                    statuses: [],
                }),
                mapGiteaMergeStatus({
                    pullRequest: {
                        ...openPullRequest,
                        mergeable: false,
                    },
                    branchRules: undefined,
                    reviews: [],
                    statuses: [],
                }),
            ],
            [
                {
                    canMerge: true,
                    blockers: [],
                },
                {
                    canMerge: undefined,
                    blockers: [],
                },
                {
                    canMerge: false,
                    blockers: [
                        MergeBlocker.Conflicts,
                    ],
                },
            ],
        );
    });
    it('merges when every readable rule passes', () => {
        assert.deepEquals(
            mapGiteaMergeStatus({
                pullRequest: openPullRequest,
                branchRules: protectedRules,
                reviews: [
                    officialApproval,
                ],
                statuses: [],
            }),
            {
                canMerge: true,
                blockers: [],
            },
        );
    });
    it('collects every blocker', () => {
        assert.deepEquals(
            mapGiteaMergeStatus({
                pullRequest: {
                    ...openPullRequest,
                    draft: true,
                    merge_base: 'older-commit',
                },
                branchRules: {
                    branch: createGiteaProtectedBranch({
                        required_approvals: 1,
                        enable_status_check: true,
                        status_check_contexts: null,
                    }),
                    protection: createGiteaBranchProtection({
                        block_on_outdated_branch: true,
                    }),
                },
                reviews: [],
                statuses: [
                    createStatus({
                        context: 'ci/test',
                        state: GiteaStatusState.Warning,
                    }),
                ],
            }),
            {
                canMerge: false,
                blockers: [
                    MergeBlocker.Checks,
                    MergeBlocker.Reviews,
                    MergeBlocker.BehindBase,
                    MergeBlocker.Draft,
                ],
            },
        );
    });
    it('waits for required checks that have not reported', () => {
        assert.deepEquals(
            [
                [],
                [
                    createStatus({
                        context: 'ci/test',
                        state: GiteaStatusState.Pending,
                    }),
                ],
            ].map((statuses) => {
                return mapGiteaMergeStatus({
                    pullRequest: openPullRequest,
                    branchRules: {
                        branch: createGiteaProtectedBranch({
                            enable_status_check: true,
                            status_check_contexts: [
                                'ci/*',
                            ],
                        }),
                        protection: createGiteaBranchProtection(),
                    },
                    reviews: [],
                    statuses,
                }).blockers;
            }),
            [
                [
                    MergeBlocker.ChecksPending,
                ],
                [
                    MergeBlocker.ChecksPending,
                ],
            ],
        );
    });
    it('blocks on change requests and official review requests the rule blocks on', () => {
        assert.deepEquals(
            [
                officialChangeRequest,
                createGiteaReview({
                    state: GiteaReviewState.RequestReview,
                    official: true,
                }),
            ].map((review) => {
                return mapGiteaMergeStatus({
                    pullRequest: openPullRequest,
                    branchRules: {
                        branch: createGiteaProtectedBranch(),
                        protection: createGiteaBranchProtection({
                            block_on_rejected_reviews: true,
                            block_on_official_review_requests: true,
                        }),
                    },
                    reviews: [
                        review,
                    ],
                    statuses: [],
                }).blockers;
            }),
            [
                [
                    MergeBlocker.Reviews,
                ],
                [
                    MergeBlocker.Reviews,
                ],
            ],
        );
    });
    it("can't tell when rules are hidden or unreadable through the API", () => {
        assert.deepEquals(
            [
                undefined,
                createGiteaBranchProtection({
                    protected_file_patterns: 'docs/**',
                }),
                createGiteaBranchProtection({
                    require_signed_commits: true,
                }),
                createGiteaBranchProtection({
                    block_on_codeowner_reviews: true,
                }),
            ].map((protection) => {
                return mapGiteaMergeStatus({
                    pullRequest: openPullRequest,
                    branchRules: {
                        branch: createGiteaProtectedBranch(),
                        protection,
                    },
                    reviews: [],
                    statuses: [],
                });
            }),
            [
                {
                    canMerge: undefined,
                    blockers: [],
                },
                {
                    canMerge: undefined,
                    blockers: [],
                },
                {
                    canMerge: undefined,
                    blockers: [],
                },
                {
                    canMerge: undefined,
                    blockers: [],
                },
            ],
        );
    });
    it('blocks on too few approvals even while stale approvals hide the count', () => {
        assert.deepEquals(
            [
                2,
                1,
            ].map((requiredApprovals) => {
                return mapGiteaMergeStatus({
                    pullRequest: openPullRequest,
                    branchRules: {
                        branch: createGiteaProtectedBranch({
                            required_approvals: requiredApprovals,
                        }),
                        protection: undefined,
                    },
                    reviews: [
                        {
                            ...officialApproval,
                            stale: true,
                        },
                    ],
                    statuses: [],
                });
            }),
            [
                {
                    canMerge: false,
                    blockers: [
                        MergeBlocker.Reviews,
                    ],
                },
                {
                    canMerge: undefined,
                    blockers: [],
                },
            ],
        );
    });
});

describe(mapGiteaDiffStats.name, () => {
    it('is undefined when any count is missing', () => {
        assert.deepEquals(
            [
                mapGiteaDiffStats(createGiteaPullRequestDetails()),
                mapGiteaDiffStats({
                    additions: 1,
                    deletions: 1,
                    changed_files: undefined,
                }),
            ],
            [
                {
                    additions: 12,
                    deletions: 3,
                    changedFiles: 2,
                },
                undefined,
            ],
        );
    });
});

describe('giteaIncludeBuilders', () => {
    function createSources(overrides: Partial<GiteaIncludeSources> = {}) {
        const calls: string[] = [];

        function track<Value>(name: string, value: Value) {
            return async () => {
                calls.push(name);
                return await Promise.resolve(value);
            };
        }

        const sources: GiteaIncludeSources = {
            pullRequest: createGiteaPullRequestDetails(),
            ignoredCheckNames: [
                'ci/ignored',
            ],
            isThreadPerReview: false,
            getViewerUsername: track('viewer', 'viewer-user'),
            getAuthorRole: track('authorRole', AuthorRole.Collaborator),
            getStatuses: track('statuses', [
                createStatus({
                    context: 'ci/test',
                    state: GiteaStatusState.Success,
                }),
                createStatus({
                    context: 'ci/ignored',
                    state: GiteaStatusState.Failure,
                }),
            ]),
            getBranchRules: track('branch', protectedRules),
            getReviews: track('reviews', [
                officialApproval,
                createGiteaReview({
                    id: 22,
                    state: GiteaReviewState.Pending,
                }),
            ]),
            getReviewComments: track('comments', [
                createGiteaReviewComment(),
            ]),
            getViewerTeamIds: track('teams', []),
            getDiffStats: track('diffStats', undefined),
            getCommitCount: track('commitCount', 4),
            getTimeline: track('timeline', []),
            ...overrides,
        };

        return {
            sources,
            calls,
        };
    }

    it('builds checks without the ignored ones', async () => {
        const {sources} = createSources();

        assert.strictEquals(
            (await giteaIncludeBuilders[PullRequestInclude.Checks](sources)).checkSummary.state,
            CheckState.Success,
        );
    });
    it('builds the pull request author role', async () => {
        const {sources, calls} = createSources();

        assert.deepEquals(
            {
                fields: await giteaIncludeBuilders[PullRequestInclude.AuthorRoles](sources),
                calls,
            },
            {
                fields: {
                    authorRole: AuthorRole.Collaborator,
                },
                calls: [
                    'authorRole',
                ],
            },
        );
    });
    it('has no author role for a pull request without an author', async () => {
        const {sources, calls} = createSources({
            pullRequest: createGiteaPullRequestDetails({
                user: null,
            }),
        });

        assert.deepEquals(
            {
                fields: await giteaIncludeBuilders[PullRequestInclude.AuthorRoles](sources),
                calls,
            },
            {
                fields: {
                    authorRole: undefined,
                },
                calls: [],
            },
        );
    });
    it('only reads the timeline when a review is requested', async () => {
        const callsPerRequest = await Promise.all(
            [
                {
                    requested_reviewers: null,
                    requested_reviewers_teams: null,
                },
                {
                    requested_reviewers: null,
                },
                {},
            ].map(async (requests) => {
                const {sources, calls} = createSources({
                    pullRequest: createGiteaPullRequestDetails(requests),
                });
                await giteaIncludeBuilders[PullRequestInclude.Reviews](sources);

                return calls.includes('timeline');
            }),
        );

        assert.deepEquals(callsPerRequest, [
            false,
            true,
            true,
        ]);
    });
    it('builds reviews from visible reviews, only looking up teams for a team request', async () => {
        const {sources, calls} = createSources();
        const reviews = await giteaIncludeBuilders[PullRequestInclude.Reviews](sources);
        const withTeamRequest = createSources({
            async getReviews() {
                return await Promise.resolve([
                    createGiteaReview({
                        user: null,
                        team: {
                            id: 7,
                            name: 'reviewers',
                        },
                        state: GiteaReviewState.RequestReview,
                    }),
                ]);
            },
            async getViewerTeamIds() {
                return await Promise.resolve([
                    7,
                ]);
            },
        });

        assert.deepEquals(
            {
                latestVerdicts: reviews.latestVerdicts.map((review) => review.state),
                reviewGate: reviews.reviewGate.state,
                calls: calls.toSorted(),
                teamAction: (
                    await giteaIncludeBuilders[PullRequestInclude.Reviews](withTeamRequest.sources)
                ).viewerReviewStatus.action,
            },
            {
                latestVerdicts: [
                    ReviewState.Approved,
                ],
                reviewGate: ReviewGateState.Approved,
                calls: [
                    'branch',
                    'reviews',
                    'timeline',
                    'viewer',
                ],
                teamAction: ViewerReviewAction.ReviewRequested,
            },
        );
    });
    it('counts threads, diff stats, and the ready time', async () => {
        const {sources} = createSources();

        assert.deepEquals(
            {
                ...(await giteaIncludeBuilders[PullRequestInclude.Threads](sources)),
                ...(await giteaIncludeBuilders[PullRequestInclude.DiffStats](sources)),
                ...(await giteaIncludeBuilders[PullRequestInclude.ReadyAt](sources)),
            },
            {
                threadCounts: {
                    resolved: 0,
                    total: 1,
                },
                diffStats: undefined,
                commitCount: 4,
                markedReadyAt: undefined,
            },
        );
    });
    it('only fetches what the merge status needs', async () => {
        const closed = createSources({
            pullRequest: createGiteaPullRequestDetails({
                state: GiteaIssueState.Closed,
            }),
        });
        const unprotected = createSources({
            async getBranchRules() {
                return await Promise.resolve({
                    branch: createGiteaBranch(),
                    protection: undefined,
                });
            },
        });
        const protectedWithoutChecks = createSources();
        const protectedWithChecks = createSources({
            async getBranchRules() {
                protectedWithChecks.calls.push('branch');
                return await Promise.resolve({
                    branch: createGiteaProtectedBranch({
                        enable_status_check: true,
                    }),
                    protection: createGiteaBranchProtection(),
                });
            },
        });

        await giteaIncludeBuilders[PullRequestInclude.MergeStatus](closed.sources);
        await giteaIncludeBuilders[PullRequestInclude.MergeStatus](unprotected.sources);
        await giteaIncludeBuilders[PullRequestInclude.MergeStatus](protectedWithoutChecks.sources);
        await giteaIncludeBuilders[PullRequestInclude.MergeStatus](protectedWithChecks.sources);

        assert.deepEquals(
            [
                closed.calls,
                unprotected.calls,
                protectedWithoutChecks.calls.toSorted(),
                protectedWithChecks.calls.toSorted(),
            ],
            [
                [],
                [],
                [
                    'branch',
                    'reviews',
                ],
                [
                    'branch',
                    'reviews',
                    'statuses',
                ],
            ],
        );
    });
});
