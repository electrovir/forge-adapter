import {assert} from '@augment-vir/assert';
import {getObjectTypedValues} from '@augment-vir/common';
import {describe, it, itCases} from '@augment-vir/test';
import {createUtcFullDate} from 'date-vir';
import {AuthorRole} from '../../data/author-role.js';
import {CheckState, type Check} from '../../data/check-summary.js';
import {CiConclusion, CiStatus} from '../../data/ci.js';
import {MergeBlocker} from '../../data/merge-status.js';
import {PullRequestInclude} from '../../data/pull-request-include.js';
import {ReviewGateState} from '../../data/review-gate.js';
import {ReviewState} from '../../data/review.js';
import {ViewerReviewAction} from '../../data/viewer-review-status.js';
import {
    buildAllGithubIncludeFields,
    buildGithubIncludeFields,
    createGithubChecksCacheKey,
    createGithubIncludeFields,
    findUnclearGithubViewerReviewIds,
    GithubIncludeFragment,
    GithubMergeStateStatus,
    GithubReviewDecision,
    isListingGithubChecks,
    mapGithubRequestedReviewer,
    readGithubIncludeBatchSize,
    readGithubIncludeData,
    readSelectedIncludes,
    selectGithubIncludeFragments,
    type GithubIncludeContext,
} from './github-pull-request-include.js';
import {GithubAuthorAssociation, GithubPullRequestState} from './github-pull-request.js';
import {
    createGithubActor,
    createGithubConnectionPage,
    createGithubIncludeNode,
    createGithubPullRequestNode,
    createGithubReviewNode,
    type GithubIncludeNode,
} from './github-responses.mock.js';
import {GithubReviewState} from './github-review.js';
import {GithubCheckConclusion} from './github-search.js';

const allFragments = getObjectTypedValues(GithubIncludeFragment);

const exampleTeam = {
    __typename: 'Team',
    slug: 'reviewers',
    name: 'Reviewers',
    avatarUrl: null,
    url: 'https://github.com/orgs/example-owner/teams/reviewers',
} as const;

function createContext({
    node,
    pullRequest,
    ...overrides
}: Readonly<
    Partial<Omit<GithubIncludeContext, 'data' | 'pullRequest'>> & {
        node?: Partial<GithubIncludeNode> | undefined;
        pullRequest?: Partial<GithubIncludeContext['pullRequest']> | undefined;
    }
> = {}): GithubIncludeContext {
    return {
        pullRequest: createGithubPullRequestNode(pullRequest),
        data: readGithubIncludeData({
            node: createGithubIncludeNode(node),
            fragments: allFragments,
        }),
        checks: undefined,
        viewerUsername: 'viewer-user',
        replyOnlyReviewIds: [],
        ignoredCheckNames: undefined,
        ...overrides,
    };
}

function createCheck(overrides: Partial<Check> = {}): Check {
    return {
        name: 'test',
        workflowName: 'Tests',
        isRequired: false,
        state: CheckState.Success,
        status: CiStatus.Completed,
        conclusion: CiConclusion.Success,
        description: '',
        url: 'https://github.com/example-owner/example-repo/actions/runs/1/job/1',
        startedAt: undefined,
        ciRunId: undefined,
        ...overrides,
    };
}

function createCheckCounts(
    counts: ReadonlyArray<{state: string; count: number}>,
): GithubIncludeNode['checkCounts'] {
    return {
        nodes: [
            {
                commit: {
                    statusCheckRollup: {
                        contexts: {
                            checkRunCountsByState: [
                                ...counts,
                            ],
                            statusContextCountsByState: [],
                        },
                    },
                },
            },
        ],
    };
}

function createPullRequestRule({
    requiredApprovingReviewCount,
    requiredReviewThreadResolution,
    enforcement = 'ACTIVE',
}: Readonly<{
    requiredApprovingReviewCount: number;
    requiredReviewThreadResolution: boolean;
    enforcement?: string | undefined;
}>) {
    return {
        type: 'PULL_REQUEST',
        repositoryRuleset: {
            enforcement,
        },
        parameters: {
            requiredApprovingReviewCount,
            requiredReviewThreadResolution,
        },
    };
}

function buildInclude<const Include extends PullRequestInclude>(
    include: Include,
    context: Readonly<GithubIncludeContext>,
) {
    return buildGithubIncludeFields({
        includes: [
            include,
        ],
        context,
    });
}

describe(mapGithubRequestedReviewer.name, () => {
    itCases(mapGithubRequestedReviewer, [
        {
            it: 'maps a team',
            input: exampleTeam,
            expect: {
                user: undefined,
                team: {
                    slug: 'reviewers',
                    name: 'Reviewers',
                    avatarUrl: undefined,
                    webUrl: 'https://github.com/orgs/example-owner/teams/reviewers',
                },
            },
        },
        {
            it: 'maps a bot',
            input: {
                ...createGithubActor('example-bot'),
                __typename: 'Bot',
            },
            expect: {
                user: {
                    username: 'example-bot',
                    displayName: 'Example User',
                    avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
                    profileUrl: 'https://github.com/example-bot',
                    isBot: true,
                },
                team: undefined,
            },
        },
        {
            it: 'skips a mannequin',
            input: {
                ...createGithubActor('imported-user'),
                __typename: 'Mannequin',
            },
            expect: undefined,
        },
        {
            it: 'skips an enterprise team',
            input: {
                __typename: 'EnterpriseTeam',
            },
            expect: undefined,
        },
        {
            it: 'skips a deleted account',
            input: null,
            expect: undefined,
        },
    ]);
});

describe(selectGithubIncludeFragments.name, () => {
    it('selects each needed fragment once, in fragment order', () => {
        assert.deepEquals(
            selectGithubIncludeFragments([
                PullRequestInclude.MergeStatus,
                PullRequestInclude.Checks,
            ]),
            [
                GithubIncludeFragment.CheckCounts,
                GithubIncludeFragment.ReviewDecision,
                GithubIncludeFragment.BaseRules,
                GithubIncludeFragment.Threads,
                GithubIncludeFragment.MergeState,
            ],
        );
    });
    it('selects nothing without includes', () => {
        assert.isLengthExactly(selectGithubIncludeFragments([]), 0);
    });
});

describe(readSelectedIncludes.name, () => {
    itCases(readSelectedIncludes, [
        {
            it: 'reads only the selected includes',
            input: {
                [PullRequestInclude.ReadyAt]: true,
                [PullRequestInclude.Checks]: true,
            },
            expect: [
                PullRequestInclude.Checks,
                PullRequestInclude.ReadyAt,
            ],
        },
        {
            it: 'reads nothing without a selection',
            input: undefined,
            expect: [],
        },
    ]);
});

describe(readGithubIncludeBatchSize.name, () => {
    itCases(readGithubIncludeBatchSize, [
        {
            it: 'fits a whole search page of fast fragments',
            input: [
                GithubIncludeFragment.DiffStats,
                GithubIncludeFragment.ReadyAt,
            ],
            expect: 50,
        },
        {
            it: 'shrinks to the slowest fragment',
            input: [
                GithubIncludeFragment.Reviews,
                GithubIncludeFragment.MergeState,
            ],
            expect: 10,
        },
    ]);
});

describe(createGithubIncludeFields.name, () => {
    it('joins the fragment selections', () => {
        assert.strictEquals(
            createGithubIncludeFields([
                GithubIncludeFragment.ReviewDecision,
                GithubIncludeFragment.MergeState,
            ]),
            'reviewDecision mergeStateStatus',
        );
    });
});

describe(readGithubIncludeData.name, () => {
    it('reads only the selected fragments', () => {
        assert.deepEquals(
            readGithubIncludeData({
                node: {
                    id: 'PR_pullRequest5',
                    mergeStateStatus: GithubMergeStateStatus.Blocked,
                },
                fragments: [
                    GithubIncludeFragment.MergeState,
                ],
            }),
            {
                [GithubIncludeFragment.MergeState]: {
                    id: 'PR_pullRequest5',
                    mergeStateStatus: GithubMergeStateStatus.Blocked,
                },
            },
        );
    });
    it('rejects a node missing a selected fragment', () => {
        assert.throws(() => {
            readGithubIncludeData({
                node: {
                    id: 'PR_pullRequest5',
                },
                fragments: [
                    GithubIncludeFragment.MergeState,
                ],
            });
        });
    });
});

describe(createGithubChecksCacheKey.name, () => {
    it('changes with the raw check counts', () => {
        const pullRequest = createGithubPullRequestNode();

        assert.notStrictEquals(
            createGithubChecksCacheKey({
                pullRequest,
                data: createContext().data,
            }),
            createGithubChecksCacheKey({
                pullRequest,
                data: createContext({
                    node: {
                        checkCounts: createCheckCounts([
                            {
                                state: GithubCheckConclusion.Success,
                                count: 1,
                            },
                        ]),
                    },
                }).data,
            }),
        );
    });
});

describe(isListingGithubChecks.name, () => {
    const failingNode = {
        checkCounts: createCheckCounts([
            {
                state: GithubCheckConclusion.Failure,
                count: 1,
            },
        ]),
    };

    function isListing({
        node,
        includes,
    }: Readonly<{
        node: Partial<GithubIncludeNode>;
        includes: ReadonlyArray<PullRequestInclude>;
    }>) {
        return isListingGithubChecks({
            data: createContext({
                node,
            }).data,
            includes,
        });
    }

    itCases(isListing, [
        {
            it: 'lists failing checks for their summary',
            input: {
                node: failingNode,
                includes: [
                    PullRequestInclude.Checks,
                ],
            },
            expect: true,
        },
        {
            it: 'lists pending checks when a blocked merge needs them',
            input: {
                node: {
                    checkCounts: createCheckCounts([
                        {
                            state: 'QUEUED',
                            count: 1,
                        },
                    ]),
                    mergeStateStatus: GithubMergeStateStatus.Blocked,
                },
                includes: [
                    PullRequestInclude.MergeStatus,
                ],
            },
            expect: true,
        },
        {
            it: 'skips failing checks that cannot be what blocks a merge',
            input: {
                node: failingNode,
                includes: [
                    PullRequestInclude.MergeStatus,
                ],
            },
            expect: false,
        },
        {
            it: 'skips failing checks when no include needs them',
            input: {
                node: failingNode,
                includes: [
                    PullRequestInclude.Reviews,
                ],
            },
            expect: false,
        },
        {
            it: 'skips a head commit without checks',
            input: {
                node: {},
                includes: [
                    PullRequestInclude.Checks,
                ],
            },
            expect: false,
        },
    ]);
});

describe(findUnclearGithubViewerReviewIds.name, () => {
    it("finds the viewer's empty comment-only reviews after their last clear one", () => {
        assert.deepEquals(
            findUnclearGithubViewerReviewIds({
                viewerUsername: 'viewer-user',
                data: createContext({
                    node: {
                        reviews: createGithubConnectionPage([
                            createGithubReviewNode({
                                id: 'PRR_olderEmpty',
                                author: createGithubActor('viewer-user'),
                                state: GithubReviewState.Commented,
                                body: '',
                            }),
                            createGithubReviewNode({
                                id: 'PRR_clear',
                                author: createGithubActor('viewer-user'),
                            }),
                            createGithubReviewNode({
                                id: 'PRR_empty',
                                author: createGithubActor('viewer-user'),
                                state: GithubReviewState.Commented,
                                body: ' ',
                            }),
                            createGithubReviewNode({
                                id: 'PRR_otherUser',
                                state: GithubReviewState.Commented,
                                body: '',
                            }),
                            createGithubReviewNode({
                                id: 'PRR_pending',
                                author: createGithubActor('viewer-user'),
                                state: GithubReviewState.Pending,
                                body: '',
                            }),
                        ]),
                    },
                }).data,
            }),
            [
                'PRR_empty',
            ],
        );
    });
    it('finds nothing without reviews', () => {
        assert.isLengthExactly(
            findUnclearGithubViewerReviewIds({
                viewerUsername: 'viewer-user',
                data: {},
            }),
            0,
        );
    });
});

describe(`${buildGithubIncludeFields.name} ${PullRequestInclude.Checks}`, () => {
    it('summarizes listed checks', () => {
        assert.deepEquals(
            buildInclude(
                PullRequestInclude.Checks,
                createContext({
                    checks: [
                        createCheck({
                            state: CheckState.Failure,
                        }),
                        createCheck({
                            name: 'Review Gate',
                            state: CheckState.Failure,
                        }),
                    ],
                    ignoredCheckNames: [
                        'Review Gate',
                    ],
                }),
            ),
            {
                checkSummary: {
                    state: CheckState.Failure,
                    counts: {
                        success: 0,
                        failure: 1,
                        pending: 0,
                        neutral: 0,
                    },
                    failing: [
                        createCheck({
                            state: CheckState.Failure,
                        }),
                    ],
                    pending: [],
                    isDeduped: true,
                },
            },
        );
    });
    it("summarizes GitHub's raw counts when checks weren't listed", () => {
        assert.deepEquals(
            buildInclude(
                PullRequestInclude.Checks,
                createContext({
                    node: {
                        checkCounts: createCheckCounts([
                            {
                                state: GithubCheckConclusion.Success,
                                count: 3,
                            },
                        ]),
                    },
                }),
            ).checkSummary,
            {
                state: CheckState.Success,
                counts: {
                    success: 3,
                    failure: 0,
                    pending: 0,
                    neutral: 0,
                },
                failing: [],
                pending: [],
                isDeduped: false,
            },
        );
    });
    it('summarizes a head commit without checks', () => {
        assert.isUndefined(
            buildInclude(PullRequestInclude.Checks, createContext()).checkSummary?.state,
        );
    });
});

describe(`${buildGithubIncludeFields.name} ${PullRequestInclude.Reviews}`, () => {
    it('maps requests, verdicts, the review gate, and a re-requested team review', () => {
        assert.deepEquals(
            buildInclude(
                PullRequestInclude.Reviews,
                createContext({
                    replyOnlyReviewIds: [
                        'PRR_reply',
                    ],
                    node: {
                        reviewDecision: GithubReviewDecision.Approved,
                        baseRef: {
                            refUpdateRule: {
                                requiredApprovingReviewCount: 1,
                                requiresConversationResolution: false,
                            },
                            rules: {
                                nodes: [
                                    createPullRequestRule({
                                        requiredApprovingReviewCount: 2,
                                        requiredReviewThreadResolution: false,
                                    }),
                                    createPullRequestRule({
                                        requiredApprovingReviewCount: 5,
                                        requiredReviewThreadResolution: false,
                                        enforcement: 'EVALUATE',
                                    }),
                                    {
                                        type: 'DELETION',
                                        repositoryRuleset: {
                                            enforcement: 'ACTIVE',
                                        },
                                        parameters: null,
                                    },
                                ],
                            },
                        },
                        viewerLatestReviewRequest: {
                            asCodeOwner: true,
                            requestedReviewer: exampleTeam,
                        },
                        reviewRequests: createGithubConnectionPage([
                            {
                                requestedReviewer: exampleTeam,
                            },
                            {
                                requestedReviewer: null,
                            },
                        ]),
                        reviewRequestedEvents: {
                            nodes: [
                                {
                                    createdAt: '2026-10-29T12:00:00Z',
                                    actor: createGithubActor('requester-user'),
                                    requestedReviewer: exampleTeam,
                                },
                                {
                                    createdAt: '2026-10-30T12:00:00Z',
                                    requestedReviewer: {
                                        ...exampleTeam,
                                        slug: 'other-team',
                                    },
                                },
                                {
                                    createdAt: '2026-10-30T12:00:00Z',
                                    requestedReviewer: createGithubActor('viewer-user'),
                                },
                            ],
                        },
                        reviews: createGithubConnectionPage([
                            createGithubReviewNode({
                                id: 'PRR_viewer',
                                author: createGithubActor('viewer-user'),
                                commit: {
                                    oid: 'older-commit',
                                },
                                submittedAt: '2026-10-28T12:00:00Z',
                            }),
                            createGithubReviewNode({
                                id: 'PRR_reply',
                                author: createGithubActor('viewer-user'),
                                state: GithubReviewState.Commented,
                                body: '',
                            }),
                            createGithubReviewNode(),
                        ]),
                    },
                }),
            ),
            {
                reviewRequests: [
                    {
                        user: undefined,
                        team: {
                            slug: 'reviewers',
                            name: 'Reviewers',
                            avatarUrl: undefined,
                            webUrl: 'https://github.com/orgs/example-owner/teams/reviewers',
                        },
                        requestedBy: {
                            username: 'requester-user',
                            displayName: 'Example User',
                            avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
                            profileUrl: 'https://github.com/requester-user',
                            isBot: false,
                        },
                        requestedAt: createUtcFullDate('2026-10-29T12:00:00Z'),
                    },
                ],
                latestVerdicts: [
                    {
                        id: 'PRR_viewer',
                        author: {
                            username: 'viewer-user',
                            displayName: 'Example User',
                            avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
                            profileUrl: 'https://github.com/viewer-user',
                            isBot: false,
                        },
                        state: ReviewState.Approved,
                        commitSha: 'older-commit',
                        body: 'Looks good.',
                        url: 'https://github.com/example-owner/example-repo/pull/5#pullrequestreview-1',
                        submittedAt: createUtcFullDate('2026-10-28T12:00:00Z'),
                    },
                    {
                        id: 'PRR_review1',
                        author: {
                            username: 'example-user',
                            displayName: 'Example User',
                            avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
                            profileUrl: 'https://github.com/example-user',
                            isBot: false,
                        },
                        state: ReviewState.Approved,
                        commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                        body: 'Looks good.',
                        url: 'https://github.com/example-owner/example-repo/pull/5#pullrequestreview-1',
                        submittedAt: createUtcFullDate('2026-10-29T15:43:37Z'),
                    },
                ],
                viewerReviewStatus: {
                    request: {
                        team: {
                            slug: 'reviewers',
                            name: 'Reviewers',
                            avatarUrl: undefined,
                            webUrl: 'https://github.com/orgs/example-owner/teams/reviewers',
                        },
                        isCodeOwner: true,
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
                reviewGate: {
                    state: ReviewGateState.Approved,
                    approvalsRequired: 2,
                    approvalsLeft: 0,
                },
            },
        );
    });
    it('finds a direct request and a pending draft', () => {
        assert.deepEquals(
            buildInclude(
                PullRequestInclude.Reviews,
                createContext({
                    pullRequest: {
                        author: null,
                    },
                    node: {
                        viewerLatestReviewRequest: {
                            asCodeOwner: false,
                            requestedReviewer: createGithubActor('viewer-user'),
                        },
                        reviewRequestedEvents: {
                            nodes: [
                                {
                                    createdAt: '2026-10-29T12:00:00Z',
                                    requestedReviewer: createGithubActor('viewer-user'),
                                },
                                {
                                    createdAt: '2026-10-30T12:00:00Z',
                                    requestedReviewer: null,
                                },
                            ],
                        },
                        reviews: createGithubConnectionPage([
                            createGithubReviewNode({
                                author: createGithubActor('viewer-user'),
                                state: GithubReviewState.Commented,
                                submittedAt: null,
                            }),
                            createGithubReviewNode({
                                author: createGithubActor('viewer-user'),
                                state: GithubReviewState.Pending,
                                submittedAt: null,
                            }),
                        ]),
                    },
                }),
            ).viewerReviewStatus,
            {
                request: {
                    team: undefined,
                    isCodeOwner: false,
                    requestedAt: createUtcFullDate('2026-10-29T12:00:00Z'),
                    isReRequest: false,
                },
                latestReview: {
                    state: ReviewState.Pending,
                    submittedAt: undefined,
                    commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
                    isOnHead: true,
                },
                hasPendingDraft: true,
                action: ViewerReviewAction.DraftInProgress,
            },
        );
    });
    it("leaves a request's time undefined when its event is missing", () => {
        assert.isUndefined(
            buildInclude(
                PullRequestInclude.Reviews,
                createContext({
                    node: {
                        viewerLatestReviewRequest: {
                            asCodeOwner: false,
                            requestedReviewer: createGithubActor('viewer-user'),
                        },
                    },
                }),
            ).viewerReviewStatus?.request?.requestedAt,
        );
    });
    it('reports authorship without a request', () => {
        assert.strictEquals(
            buildInclude(
                PullRequestInclude.Reviews,
                createContext({
                    viewerUsername: 'example-user',
                }),
            ).viewerReviewStatus?.action,
            ViewerReviewAction.Author,
        );
    });

    function readReviewGate(node: Readonly<Partial<GithubIncludeNode>>) {
        return buildInclude(
            PullRequestInclude.Reviews,
            createContext({
                node,
            }),
        ).reviewGate;
    }

    itCases(readReviewGate, [
        {
            it: 'reads no decision as not required when no rule requires approvals',
            input: {},
            expect: {
                state: ReviewGateState.NotRequired,
                approvalsRequired: 0,
                approvalsLeft: 0,
            },
        },
        {
            it: "doesn't trust no decision when a rule requires approvals",
            input: {
                baseRef: {
                    refUpdateRule: {
                        requiredApprovingReviewCount: 1,
                        requiresConversationResolution: false,
                    },
                    rules: null,
                },
            },
            expect: {
                state: undefined,
                approvalsRequired: 1,
                approvalsLeft: undefined,
            },
        },
        {
            it: "can't tell what a deleted base branch requires",
            input: {
                baseRef: null,
            },
            expect: {
                state: undefined,
                approvalsRequired: undefined,
                approvalsLeft: undefined,
            },
        },
        {
            it: "can't tell how many approvals a change request leaves",
            input: {
                reviewDecision: GithubReviewDecision.ChangesRequested,
                baseRef: {
                    refUpdateRule: {
                        requiredApprovingReviewCount: null,
                        requiresConversationResolution: false,
                    },
                    rules: {
                        nodes: [
                            {
                                type: 'PULL_REQUEST',
                                repositoryRuleset: null,
                                parameters: {},
                            },
                            {
                                type: 'PULL_REQUEST',
                                repositoryRuleset: {
                                    enforcement: 'ACTIVE',
                                },
                                parameters: null,
                            },
                        ],
                    },
                },
            },
            expect: {
                state: ReviewGateState.ChangesRequested,
                approvalsRequired: 0,
                approvalsLeft: undefined,
            },
        },
    ]);
});

describe(`${buildGithubIncludeFields.name} ${PullRequestInclude.Threads}`, () => {
    it('counts resolved threads', () => {
        assert.deepEquals(
            buildInclude(
                PullRequestInclude.Threads,
                createContext({
                    node: {
                        reviewThreads: createGithubConnectionPage([
                            {
                                isResolved: true,
                            },
                            {
                                isResolved: false,
                            },
                        ]),
                    },
                }),
            ),
            {
                threadCounts: {
                    resolved: 1,
                    total: 2,
                },
            },
        );
    });
});

describe(`${buildGithubIncludeFields.name} ${PullRequestInclude.DiffStats}`, () => {
    it('maps diff stats and the commit count', () => {
        assert.deepEquals(buildInclude(PullRequestInclude.DiffStats, createContext()), {
            diffStats: {
                additions: 10,
                deletions: 2,
                changedFiles: 3,
            },
            commitCount: 1,
        });
    });
});

describe(`${buildGithubIncludeFields.name} ${PullRequestInclude.ReadyAt}`, () => {
    it('reads when the pull request was last marked ready', () => {
        assert.deepEquals(
            buildInclude(
                PullRequestInclude.ReadyAt,
                createContext({
                    node: {
                        readyForReviewEvents: {
                            nodes: [
                                {
                                    createdAt: '2026-10-29T12:00:00Z',
                                },
                            ],
                        },
                    },
                }),
            ),
            {
                markedReadyAt: createUtcFullDate('2026-10-29T12:00:00Z'),
            },
        );
    });
    it('never falls back to when the pull request was created', () => {
        assert.deepEquals(buildInclude(PullRequestInclude.ReadyAt, createContext()), {
            markedReadyAt: undefined,
        });
    });
});

describe(`${buildGithubIncludeFields.name} ${PullRequestInclude.MergeStatus}`, () => {
    function readMergeStatus(context: Readonly<GithubIncludeContext>) {
        return buildInclude(PullRequestInclude.MergeStatus, context).mergeStatus;
    }

    const blockedNode = {
        mergeStateStatus: GithubMergeStateStatus.Blocked,
    };

    itCases(readMergeStatus, [
        {
            it: 'can merge a clean pull request',
            input: createContext(),
            expect: {
                canMerge: true,
                blockers: [],
            },
        },
        {
            it: 'can merge with hooks',
            input: createContext({
                node: {
                    mergeStateStatus: GithubMergeStateStatus.HasHooks,
                },
            }),
            expect: {
                canMerge: true,
                blockers: [],
            },
        },
        {
            it: "can merge with a failing check that isn't required",
            input: createContext({
                node: {
                    mergeStateStatus: GithubMergeStateStatus.Unstable,
                },
            }),
            expect: {
                canMerge: true,
                blockers: [],
            },
        },
        {
            it: 'blocks on conflicts',
            input: createContext({
                node: {
                    mergeStateStatus: GithubMergeStateStatus.Dirty,
                },
            }),
            expect: {
                canMerge: false,
                blockers: [
                    MergeBlocker.Conflicts,
                ],
            },
        },
        {
            it: 'blocks on falling behind the base branch',
            input: createContext({
                node: {
                    mergeStateStatus: GithubMergeStateStatus.Behind,
                },
            }),
            expect: {
                canMerge: false,
                blockers: [
                    MergeBlocker.BehindBase,
                ],
            },
        },
        {
            it: 'blocks on the deprecated draft state',
            input: createContext({
                node: {
                    mergeStateStatus: GithubMergeStateStatus.Draft,
                },
            }),
            expect: {
                canMerge: false,
                blockers: [
                    MergeBlocker.Draft,
                ],
            },
        },
        {
            it: "doesn't know while GitHub is still computing",
            input: createContext({
                node: {
                    mergeStateStatus: GithubMergeStateStatus.Unknown,
                },
            }),
            expect: {
                canMerge: undefined,
                blockers: [],
            },
        },
        {
            it: 'blocks a closed pull request',
            input: createContext({
                pullRequest: {
                    state: GithubPullRequestState.Closed,
                },
            }),
            expect: {
                canMerge: false,
                blockers: [
                    MergeBlocker.NotOpen,
                ],
            },
        },
        {
            it: 'finds every reason a blocked pull request is waiting on',
            input: createContext({
                checks: [
                    createCheck({
                        isRequired: true,
                        state: CheckState.Pending,
                    }),
                    createCheck({
                        name: 'optional',
                        state: CheckState.Failure,
                    }),
                ],
                node: {
                    ...blockedNode,
                    reviewDecision: GithubReviewDecision.ReviewRequired,
                    baseRef: {
                        refUpdateRule: null,
                        rules: {
                            nodes: [
                                createPullRequestRule({
                                    requiredApprovingReviewCount: 1,
                                    requiredReviewThreadResolution: true,
                                }),
                            ],
                        },
                    },
                    reviewThreads: createGithubConnectionPage([
                        {
                            isResolved: false,
                        },
                    ]),
                },
            }),
            expect: {
                canMerge: false,
                blockers: [
                    MergeBlocker.ChecksPending,
                    MergeBlocker.Reviews,
                    MergeBlocker.UnresolvedThreads,
                ],
            },
        },
        {
            it: 'blocks on unresolved threads that branch protection requires resolving',
            input: createContext({
                node: {
                    ...blockedNode,
                    reviewDecision: GithubReviewDecision.Approved,
                    baseRef: {
                        refUpdateRule: {
                            requiredApprovingReviewCount: 1,
                            requiresConversationResolution: true,
                        },
                        rules: null,
                    },
                    reviewThreads: createGithubConnectionPage([
                        {
                            isResolved: false,
                        },
                    ]),
                },
            }),
            expect: {
                canMerge: false,
                blockers: [
                    MergeBlocker.UnresolvedThreads,
                ],
            },
        },
        {
            it: "blames a rule it can't read for an unexplained block",
            input: createContext({
                node: {
                    ...blockedNode,
                    reviewThreads: createGithubConnectionPage([
                        {
                            isResolved: false,
                        },
                    ]),
                },
            }),
            expect: {
                canMerge: false,
                blockers: [
                    MergeBlocker.Policy,
                ],
            },
        },
        {
            it: 'blames only the draft for a blocked draft',
            input: createContext({
                pullRequest: {
                    isDraft: true,
                },
                node: blockedNode,
            }),
            expect: {
                canMerge: false,
                blockers: [
                    MergeBlocker.Draft,
                ],
            },
        },
    ]);
});

describe(buildAllGithubIncludeFields.name, () => {
    it('builds every include', () => {
        assert.deepEquals(Object.keys(buildAllGithubIncludeFields(createContext())).toSorted(), [
            'checkSummary',
            'commitCount',
            'diffStats',
            'latestVerdicts',
            'markedReadyAt',
            'mergeStatus',
            'reviewGate',
            'reviewRequests',
            'threadCounts',
            'viewerReviewStatus',
        ]);
    });
});

describe(`${buildGithubIncludeFields.name} ${PullRequestInclude.AuthorRoles}`, () => {
    it("maps the pull request author's association", () => {
        assert.strictEquals(
            buildGithubIncludeFields({
                includes: [
                    PullRequestInclude.AuthorRoles,
                ],
                context: createContext({
                    pullRequest: {
                        authorAssociation: GithubAuthorAssociation.Collaborator,
                    },
                }),
            }).authorRole,
            AuthorRole.Collaborator,
        );
    });
});

describe(buildGithubIncludeFields.name, () => {
    it('builds only the given includes', () => {
        assert.deepEquals(
            buildGithubIncludeFields({
                includes: [
                    PullRequestInclude.Threads,
                    PullRequestInclude.ReadyAt,
                ],
                context: createContext(),
            }),
            {
                threadCounts: {
                    resolved: 0,
                    total: 0,
                },
                markedReadyAt: undefined,
            },
        );
    });
});
