import {assert} from '@augment-vir/assert';
import {getEnumValues} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {createUtcFullDate} from 'date-vir';
import {CheckState} from '../../data/check-summary.js';
import {CiConclusion, CiStatus} from '../../data/ci.js';
import {PullRequestSort} from '../../data/pull-request.js';
import {ReviewState} from '../../data/review.js';
import {ViewerReviewAction} from '../../data/viewer-review-status.js';
import {
    createGiteaPullRequest,
    createGiteaPullRequestDetails,
    createGiteaReview,
    createGiteaSearchedIssue,
    createGiteaUser,
} from './gitea-responses.mock.js';
import {GiteaReviewState} from './gitea-review.js';
import {
    filterGiteaPullRequests,
    GiteaStatusState,
    mapGiteaChecks,
    mapGiteaViewerReviewStatus,
    sortGiteaSearchedIssues,
} from './gitea-search.js';

describe(mapGiteaChecks.name, () => {
    it('maps every status, counting unknown states as neutral', () => {
        assert.deepEquals(
            mapGiteaChecks([
                {
                    context: 'ci/test',
                    status: GiteaStatusState.Error,
                    description: 'it broke',
                    target_url: 'https://ci.example.com/1',
                },
                {
                    context: 'ci/lint',
                    status: 'something-new',
                    description: '',
                    target_url: '',
                },
            ]),
            [
                {
                    name: 'ci/test',
                    workflowName: undefined,
                    isRequired: false,
                    state: CheckState.Failure,
                    status: CiStatus.Completed,
                    conclusion: CiConclusion.Failure,
                    description: 'it broke',
                    url: 'https://ci.example.com/1',
                    startedAt: undefined,
                    ciRunId: undefined,
                },
                {
                    name: 'ci/lint',
                    workflowName: undefined,
                    isRequired: false,
                    state: CheckState.Neutral,
                    status: CiStatus.Completed,
                    conclusion: CiConclusion.Neutral,
                    description: '',
                    url: '',
                    startedAt: undefined,
                    ciRunId: undefined,
                },
            ],
        );
    });
});

describe(sortGiteaSearchedIssues.name, () => {
    const older = createGiteaSearchedIssue({
        number: 1,
        created_at: '2026-10-01T00:00:00Z',
        updated_at: '2026-10-20T00:00:00Z',
    });
    const newer = createGiteaSearchedIssue({
        number: 2,
        created_at: '2026-10-02T00:00:00Z',
        updated_at: '2026-10-10T00:00:00Z',
    });

    it('sorts by every order', () => {
        assert.deepEquals(
            getEnumValues(PullRequestSort).map((sort) => {
                return sortGiteaSearchedIssues(
                    [
                        older,
                        newer,
                    ],
                    sort,
                ).map((issue) => issue.number);
            }),
            [
                [
                    1,
                    2,
                ],
                [
                    2,
                    1,
                ],
                [
                    2,
                    1,
                ],
                [
                    1,
                    2,
                ],
            ],
        );
    });
});

describe(mapGiteaViewerReviewStatus.name, () => {
    const viewer = createGiteaUser({
        login: 'viewer-user',
    });

    it('finds a team request and the latest review', () => {
        assert.deepEquals(
            mapGiteaViewerReviewStatus({
                viewerUsername: 'viewer-user',
                viewerTeamIds: [
                    7,
                ],
                pullRequest: createGiteaPullRequest(),
                reviews: [
                    createGiteaReview({
                        user: viewer,
                        state: GiteaReviewState.Approved,
                        commit_id: 'older-commit',
                        submitted_at: '2026-10-28T11:00:00Z',
                        updated_at: '2026-10-28T12:00:00Z',
                    }),
                    createGiteaReview({
                        user: null,
                        team: {
                            id: 8,
                            name: 'other-team',
                        },
                        state: GiteaReviewState.RequestReview,
                    }),
                    createGiteaReview({
                        user: null,
                        team: {
                            id: 7,
                            name: 'reviewers',
                        },
                        state: GiteaReviewState.RequestReview,
                        submitted_at: '2026-10-29T12:00:00Z',
                    }),
                ],
            }),
            {
                request: {
                    team: {
                        slug: 'reviewers',
                        name: 'reviewers',
                        avatarUrl: undefined,
                        webUrl: undefined,
                    },
                    isCodeOwner: false,
                    requestedAt: createUtcFullDate('2026-10-29T12:00:00Z'),
                    isReRequest: true,
                },
                latestReview: {
                    state: ReviewState.Approved,
                    submittedAt: createUtcFullDate('2026-10-28T12:00:00Z'),
                    commitSha: 'older-commit',
                    isOnHead: false,
                },
                hasPendingDraft: false,
                action: ViewerReviewAction.ReReviewRequested,
            },
        );
    });
    it('reports the unsubmitted review as the latest review', () => {
        assert.deepEquals(
            mapGiteaViewerReviewStatus({
                viewerUsername: 'viewer-user',
                viewerTeamIds: [],
                pullRequest: createGiteaPullRequest(),
                reviews: [
                    createGiteaReview({
                        user: viewer,
                        state: GiteaReviewState.Approved,
                        commit_id: 'older-commit',
                    }),
                    createGiteaReview({
                        user: viewer,
                        state: GiteaReviewState.Pending,
                        commit_id: 'older-commit',
                    }),
                ],
            }),
            {
                request: undefined,
                latestReview: {
                    state: ReviewState.Pending,
                    submittedAt: undefined,
                    commitSha: 'older-commit',
                    isOnHead: false,
                },
                hasPendingDraft: true,
                action: ViewerReviewAction.DraftInProgress,
            },
        );
    });
    it('prefers a direct request', () => {
        assert.deepEquals(
            mapGiteaViewerReviewStatus({
                viewerUsername: 'viewer-user',
                viewerTeamIds: [],
                pullRequest: createGiteaPullRequest({
                    user: null,
                }),
                reviews: [
                    createGiteaReview({
                        user: viewer,
                        state: GiteaReviewState.RequestReview,
                        commit_id: '',
                    }),
                ],
            }).request,
            {
                team: undefined,
                isCodeOwner: false,
                requestedAt: createUtcFullDate('2026-10-29T12:00:00Z'),
                isReRequest: false,
            },
        );
    });
    it('reports authorship', () => {
        assert.strictEquals(
            mapGiteaViewerReviewStatus({
                viewerUsername: 'example-user',
                viewerTeamIds: [],
                pullRequest: createGiteaPullRequest(),
                reviews: [
                    createGiteaReview(),
                ],
            }).action,
            ViewerReviewAction.Author,
        );
    });
});

describe(filterGiteaPullRequests.name, () => {
    const viewer = {
        username: 'viewer-user',
        displayName: '',
        avatarUrl: '',
        profileUrl: '',
        isBot: false,
    };
    const otherUser = createGiteaUser({
        login: 'other-user',
    });
    const viewerUser = createGiteaUser({
        login: 'viewer-user',
    });
    const requestedFromTeam = {
        id: 7,
        name: 'reviewers',
    };
    const basePullRequest = createGiteaPullRequestDetails({
        user: otherUser,
        assignees: null,
        requested_reviewers: null,
        requested_reviewers_teams: null,
    });
    const pullRequests = {
        plain: createGiteaPullRequestDetails({
            ...basePullRequest,
            number: 1,
        }),
        authoredDraft: createGiteaPullRequestDetails({
            ...basePullRequest,
            number: 2,
            user: viewerUser,
            draft: true,
        }),
        assigned: createGiteaPullRequestDetails({
            ...basePullRequest,
            number: 3,
            assignees: [
                viewerUser,
            ],
        }),
        archived: createGiteaPullRequestDetails({
            ...basePullRequest,
            number: 4,
            base: {
                ...basePullRequest.base,
                repo: {
                    ...basePullRequest.base.repo,
                    name: 'archived-repo',
                    archived: true,
                },
            },
        }),
        requestedDirectly: createGiteaPullRequestDetails({
            ...basePullRequest,
            number: 5,
            requested_reviewers: [
                viewerUser,
            ],
        }),
        requestedViaTeam: createGiteaPullRequestDetails({
            ...basePullRequest,
            number: 6,
            requested_reviewers: [
                otherUser,
            ],
            requested_reviewers_teams: [
                requestedFromTeam,
            ],
        }),
        requestedFromOtherTeam: createGiteaPullRequestDetails({
            ...basePullRequest,
            number: 7,
            requested_reviewers_teams: [
                {
                    id: 99,
                    name: 'other-team',
                },
            ],
        }),
    };

    function filter(
        filters: Parameters<typeof filterGiteaPullRequests>[0]['filters'],
        viewerTeamIds: ReadonlyArray<number> = [],
    ) {
        return filterGiteaPullRequests({
            rawPullRequests: Object.values(pullRequests),
            host: 'gitea.example.com',
            viewer,
            viewerTeamIds,
            filters,
        }).map((pullRequest) => pullRequest.number);
    }

    it('keeps everything without filters', () => {
        assert.isLengthExactly(filter({}), Object.keys(pullRequests).length);
    });
    it('filters by draft', () => {
        assert.deepEquals(
            [
                filter({
                    isDraft: true,
                }),
                filter({
                    isDraft: false,
                }).includes(2),
            ],
            [
                [
                    2,
                ],
                false,
            ],
        );
    });
    it('filters by assignees', () => {
        assert.deepEquals(
            [
                filter({
                    hasAssignees: true,
                }),
                filter({
                    hasAssignees: false,
                }).includes(3),
            ],
            [
                [
                    3,
                ],
                false,
            ],
        );
    });
    it('filters by repo lists', () => {
        const archivedRepo = {
            host: 'gitea.example.com',
            owner: 'example-owner',
            name: 'archived-repo',
        };
        assert.deepEquals(
            [
                filter({
                    repos: [
                        archivedRepo,
                    ],
                }),
                filter({
                    excludedRepos: [
                        archivedRepo,
                    ],
                }).includes(4),
            ],
            [
                [
                    4,
                ],
                false,
            ],
        );
    });
    it('leaves out archived repos', () => {
        assert.deepEquals(
            [
                filter({
                    isArchivedExcluded: true,
                }).includes(4),
                filter({}).includes(4),
            ],
            [
                false,
                true,
            ],
        );
    });
    it('narrows review requests to the current user themselves', () => {
        assert.deepEquals(
            filter(
                {
                    isRequestedDirectly: true,
                },
                [
                    7,
                ],
            ),
            [
                5,
            ],
        );
    });
    it('applies the negations', () => {
        assert.deepEquals(
            [
                filter({
                    not: {
                        isAuthored: true,
                    },
                }).includes(2),
                filter({
                    not: {
                        isAssigned: true,
                    },
                }).includes(3),
                filter(
                    {
                        not: {
                            isReviewRequested: true,
                        },
                    },
                    [
                        7,
                    ],
                ),
            ],
            [
                false,
                false,
                [
                    1,
                    2,
                    3,
                    4,
                    7,
                ],
            ],
        );
    });
    it('treats a negated review request as direct only without team ids', () => {
        assert.deepEquals(
            filter({
                not: {
                    isReviewRequested: true,
                },
            }),
            [
                1,
                2,
                3,
                4,
                6,
                7,
            ],
        );
    });
});
