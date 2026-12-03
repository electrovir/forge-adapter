import {assertWrap, check} from '@augment-vir/assert';
import {
    arrayToObject,
    getObjectTypedValues,
    omitObjectKeys,
    type PartialWithUndefined,
} from '@augment-vir/common';
import {createUtcFullDate} from 'date-vir';
import {
    assertWrapValidShape,
    defineShape,
    enumShape,
    exactShape,
    nullableShape,
    optionalShape,
    unionShape,
    type RuntimeTypeOf,
    type Shape,
} from 'object-shape-tester';
import {
    emptyCheckCounts,
    summarizeCheckCounts,
    summarizeChecks,
    type Check,
} from '../../data/check-summary.js';
import {type ForgeTeam} from '../../data/forge-team.js';
import {checkStateMergeBlockers, createMergeStatus, MergeBlocker} from '../../data/merge-status.js';
import {
    PullRequestInclude,
    type FullPullRequest,
    type PullRequestIncludeFields,
    type PullRequestIncludeSelection,
    type PullRequestWithAnyIncludes,
} from '../../data/pull-request-include.js';
import {type PullRequest} from '../../data/pull-request.js';
import {ReviewGateState} from '../../data/review-gate.js';
import {type ReviewRequest} from '../../data/review-request.js';
import {countThreads} from '../../data/review-thread.js';
import {pickLatestVerdicts} from '../../data/review.js';
import {createViewerReviewStatus} from '../../data/viewer-review-status.js';
import {
    githubActorFields,
    githubActorShape,
    githubConnectionPageFields,
    githubPageInfoShape,
    GithubPullRequestState,
    mapGithubActor,
    mapGithubAuthorRole,
    type githubPullRequestShape,
} from './github-pull-request.js';
import {
    githubReviewFields,
    githubReviewShape,
    GithubReviewState,
    mapGithubReview,
    reviewStatesByGithubState,
} from './github-review.js';
import {countGithubChecks, githubCheckCountsRollupShape} from './github-search.js';

/**
 * GitHub's GraphQL `PullRequestReviewDecision` values.
 *
 * @category Internal
 */
export enum GithubReviewDecision {
    Approved = 'APPROVED',
    ChangesRequested = 'CHANGES_REQUESTED',
    ReviewRequired = 'REVIEW_REQUIRED',
}

/**
 * GitHub's GraphQL `MergeStateStatus` values.
 *
 * @category Internal
 */
export enum GithubMergeStateStatus {
    Behind = 'BEHIND',
    Blocked = 'BLOCKED',
    Clean = 'CLEAN',
    Dirty = 'DIRTY',
    /** Deprecated by GitHub, which reports drafts as `BLOCKED` or `DIRTY` instead. */
    Draft = 'DRAFT',
    HasHooks = 'HAS_HOOKS',
    Unknown = 'UNKNOWN',
    /** Mergeable, but a check that isn't required is failing. */
    Unstable = 'UNSTABLE',
}

/**
 * The GraphQL selection for a `RequestedReviewer`, matching {@link githubRequestedReviewerShape}.
 *
 * @category Internal
 */
export const githubRequestedReviewerFields =
    '__typename ... on Actor { login avatarUrl url } ... on User { name } ... on Team { slug name avatarUrl url }';

/**
 * Shape definition for a GitHub GraphQL `RequestedReviewer`, which is `null` when the requested
 * account was deleted.
 *
 * @category Internal
 */
export const githubRequestedReviewerShape = nullableShape(
    unionShape(
        defineShape({
            __typename: exactShape('Team'),
            slug: '',
            name: '',
            avatarUrl: nullableShape(''),
            url: '',
        }),
        /** Users and bots, but also mannequins, which aren't real accounts. */
        githubActorShape,
        /** `EnterpriseTeam`, which has no slug that `requestReviewers` takes. */
        defineShape({
            __typename: '',
        }),
    ),
);

/**
 * A GitHub GraphQL `RequestedReviewer`.
 *
 * @category Internal
 */
export type GithubRequestedReviewer = typeof githubRequestedReviewerShape.runtimeType;

const requestedUserTypes: ReadonlyArray<string> = [
    'User',
    'Bot',
];

/**
 * Converts a GitHub GraphQL `RequestedReviewer` to a {@link ReviewRequest}. Resolves to `undefined`
 * for a deleted account, a mannequin, or an enterprise team, none of which can be requested again.
 *
 * @category Internal
 */
export function mapGithubRequestedReviewer(reviewer: Readonly<GithubRequestedReviewer>) {
    if (reviewer && 'slug' in reviewer) {
        return {
            user: undefined,
            team: {
                slug: reviewer.slug,
                name: reviewer.name,
                avatarUrl: reviewer.avatarUrl || undefined,
                webUrl: reviewer.url,
            } satisfies ForgeTeam,
        } satisfies ReviewRequest;
    } else if (
        reviewer &&
        'login' in reviewer &&
        requestedUserTypes.includes(reviewer.__typename)
    ) {
        return {
            user: mapGithubActor(reviewer),
            team: undefined,
        } satisfies ReviewRequest;
    } else {
        return undefined;
    }
}

/**
 * A GraphQL selection that one or more {@link PullRequestInclude} members need.
 *
 * @category Internal
 */
export enum GithubIncludeFragment {
    CheckCounts = 'check-counts',
    ReviewDecision = 'review-decision',
    BaseRules = 'base-rules',
    ViewerReviewRequest = 'viewer-review-request',
    ReviewRequests = 'review-requests',
    Reviews = 'reviews',
    ReviewRequestedEvents = 'review-requested-events',
    Threads = 'threads',
    DiffStats = 'diff-stats',
    MergeState = 'merge-state',
    ReadyAt = 'ready-at',
}

/**
 * GitHub's largest page size. Connections that overflow it are paged through separately, by pull
 * request node id.
 */
const firstPageSize = 100;

/** A whole search page, so a page that selects only fast includes needs one include request. */
const maxIncludeBatchSize = 50;

/** The type GitHub gives a ruleset rule that requires pull requests. */
const pullRequestRuleType = 'PULL_REQUEST';
/** Rulesets in evaluate mode or disabled don't block merging. */
const activeRuleEnforcement = 'ACTIVE';

/**
 * Each {@link GithubIncludeFragment}'s GraphQL selection on a `PullRequest`, with the shape it
 * returns. Fragments only alias fields that another fragment, or `getPullRequestDetails`, selects
 * with different arguments.
 *
 * @category Internal
 */
export const githubIncludeFragments = {
    [GithubIncludeFragment.CheckCounts]: {
        maxBatchSize: maxIncludeBatchSize,
        fields: 'checkCounts: commits(last: 1) { nodes { commit { statusCheckRollup { contexts { checkRunCountsByState { state count } statusContextCountsByState { state count } } } } } }',
        shape: defineShape({
            checkCounts: {
                nodes: [
                    {
                        commit: {
                            statusCheckRollup: nullableShape(githubCheckCountsRollupShape),
                        },
                    },
                ],
            },
        }),
    },
    [GithubIncludeFragment.ReviewDecision]: {
        maxBatchSize: maxIncludeBatchSize,
        fields: 'reviewDecision',
        shape: defineShape({
            /** `null` when the base branch requires no reviews. */
            reviewDecision: nullableShape(enumShape(GithubReviewDecision)),
        }),
    },
    [GithubIncludeFragment.BaseRules]: {
        maxBatchSize: maxIncludeBatchSize,
        /**
         * Users without admin access can read `refUpdateRule` and `rules`, but
         * `branchProtectionRule` reads `null` for them.
         */
        fields: `baseRef { refUpdateRule { requiredApprovingReviewCount requiresConversationResolution } rules(first: ${firstPageSize}) { nodes { type repositoryRuleset { enforcement } parameters { ... on PullRequestParameters { requiredApprovingReviewCount requiredReviewThreadResolution } } } } }`,
        shape: defineShape({
            /** `null` when the base branch was deleted. */
            baseRef: nullableShape(
                defineShape({
                    /** The classic branch protection rule. `null` when there is none. */
                    refUpdateRule: nullableShape(
                        defineShape({
                            requiredApprovingReviewCount: nullableShape(0),
                            requiresConversationResolution: false,
                        }),
                    ),
                    /** Ruleset rules, from the repo and its organization. */
                    rules: nullableShape(
                        defineShape({
                            nodes: [
                                {
                                    type: '',
                                    repositoryRuleset: nullableShape(
                                        defineShape({
                                            enforcement: '',
                                        }),
                                    ),
                                    /** Empty for rules other than `PULL_REQUEST`. */
                                    parameters: nullableShape(
                                        defineShape({
                                            requiredApprovingReviewCount: optionalShape(0, {
                                                alsoUndefined: true,
                                            }),
                                            requiredReviewThreadResolution: optionalShape(false, {
                                                alsoUndefined: true,
                                            }),
                                        }),
                                    ),
                                },
                            ],
                        }),
                    ),
                }),
            ),
        }),
    },
    [GithubIncludeFragment.ViewerReviewRequest]: {
        maxBatchSize: maxIncludeBatchSize,
        fields: `viewerLatestReviewRequest { asCodeOwner requestedReviewer { ${githubRequestedReviewerFields} } }`,
        shape: defineShape({
            viewerLatestReviewRequest: nullableShape(
                defineShape({
                    asCodeOwner: false,
                    requestedReviewer: githubRequestedReviewerShape,
                }),
            ),
        }),
    },
    [GithubIncludeFragment.ReviewRequests]: {
        maxBatchSize: maxIncludeBatchSize,
        fields: `reviewRequests(first: ${firstPageSize}) { ${githubConnectionPageFields} nodes { requestedReviewer { ${githubRequestedReviewerFields} } } }`,
        shape: defineShape({
            reviewRequests: {
                pageInfo: githubPageInfoShape,
                nodes: [
                    {
                        requestedReviewer: githubRequestedReviewerShape,
                    },
                ],
            },
        }),
    },
    [GithubIncludeFragment.Reviews]: {
        maxBatchSize: 25,
        fields: `reviews(first: ${firstPageSize}) { ${githubConnectionPageFields} nodes { ${githubReviewFields} } }`,
        shape: defineShape({
            reviews: {
                pageInfo: githubPageInfoShape,
                nodes: [
                    githubReviewShape,
                ],
            },
        }),
    },
    [GithubIncludeFragment.ReviewRequestedEvents]: {
        maxBatchSize: maxIncludeBatchSize,
        fields: `reviewRequestedEvents: timelineItems(last: 20, itemTypes: [REVIEW_REQUESTED_EVENT]) { nodes { ... on ReviewRequestedEvent { createdAt actor { ${githubActorFields} } requestedReviewer { ${githubRequestedReviewerFields} } } } }`,
        shape: defineShape({
            reviewRequestedEvents: {
                nodes: [
                    {
                        createdAt: '',
                        actor: nullableShape(githubActorShape),
                        requestedReviewer: githubRequestedReviewerShape,
                    },
                ],
            },
        }),
    },
    [GithubIncludeFragment.Threads]: {
        maxBatchSize: maxIncludeBatchSize,
        fields: `reviewThreads(first: ${firstPageSize}) { ${githubConnectionPageFields} nodes { isResolved } }`,
        shape: defineShape({
            reviewThreads: {
                pageInfo: githubPageInfoShape,
                nodes: [
                    {
                        isResolved: false,
                    },
                ],
            },
        }),
    },
    [GithubIncludeFragment.DiffStats]: {
        maxBatchSize: maxIncludeBatchSize,
        fields: 'additions deletions changedFiles commitCount: commits { totalCount }',
        shape: defineShape({
            additions: 0,
            deletions: 0,
            changedFiles: 0,
            commitCount: {
                totalCount: 0,
            },
        }),
    },
    [GithubIncludeFragment.MergeState]: {
        maxBatchSize: 10,
        fields: 'mergeStateStatus',
        shape: defineShape({
            mergeStateStatus: enumShape(GithubMergeStateStatus),
        }),
    },
    [GithubIncludeFragment.ReadyAt]: {
        maxBatchSize: maxIncludeBatchSize,
        fields: 'readyForReviewEvents: timelineItems(last: 1, itemTypes: [READY_FOR_REVIEW_EVENT]) { nodes { ... on ReadyForReviewEvent { createdAt } } }',
        shape: defineShape({
            readyForReviewEvents: {
                nodes: [
                    {
                        createdAt: '',
                    },
                ],
            },
        }),
    },
} satisfies Readonly<
    Record<
        GithubIncludeFragment,
        {
            fields: string;
            shape: Shape;
            /**
             * The most pull requests one include request can select this for. GitHub gives up on a
             * slow query with an HTTP 502 or 504, so slow fields get smaller batches.
             */
            maxBatchSize: number;
        }
    >
>;

/**
 * How many pull requests each include request covers, for `fragments`.
 *
 * @category Internal
 */
export function readGithubIncludeBatchSize(fragments: ReadonlyArray<GithubIncludeFragment>) {
    return Math.min(...fragments.map((fragment) => githubIncludeFragments[fragment].maxBatchSize));
}

/**
 * The fragments each {@link PullRequestInclude} reads.
 *
 * @category Internal
 */
export const githubIncludeFragmentsByInclude: Readonly<
    Record<PullRequestInclude, ReadonlyArray<GithubIncludeFragment>>
> = {
    [PullRequestInclude.Checks]: [
        GithubIncludeFragment.CheckCounts,
    ],
    [PullRequestInclude.Reviews]: [
        GithubIncludeFragment.ReviewDecision,
        GithubIncludeFragment.BaseRules,
        GithubIncludeFragment.ViewerReviewRequest,
        GithubIncludeFragment.ReviewRequests,
        GithubIncludeFragment.Reviews,
        GithubIncludeFragment.ReviewRequestedEvents,
    ],
    [PullRequestInclude.Threads]: [
        GithubIncludeFragment.Threads,
    ],
    [PullRequestInclude.DiffStats]: [
        GithubIncludeFragment.DiffStats,
    ],
    [PullRequestInclude.MergeStatus]: [
        GithubIncludeFragment.MergeState,
        GithubIncludeFragment.ReviewDecision,
        GithubIncludeFragment.CheckCounts,
        GithubIncludeFragment.BaseRules,
        GithubIncludeFragment.Threads,
    ],
    [PullRequestInclude.ReadyAt]: [
        GithubIncludeFragment.ReadyAt,
    ],
    /** `authorAssociation` is part of the base pull request fields. */
    [PullRequestInclude.AuthorRoles]: [],
};

/**
 * What each fetched {@link GithubIncludeFragment} returned for one pull request. Fragments that
 * weren't fetched are missing.
 *
 * @category Internal
 */
export type GithubIncludeData = PartialWithUndefined<{
    [Fragment in GithubIncludeFragment]: RuntimeTypeOf<
        (typeof githubIncludeFragments)[Fragment]['shape']
    >;
}>;

/**
 * The selected includes, in {@link PullRequestInclude} order.
 *
 * @category Internal
 */
export function readSelectedIncludes(include: Readonly<PullRequestIncludeSelection> | undefined) {
    return getObjectTypedValues(PullRequestInclude).filter((entry) => include?.[entry]);
}

/**
 * Every fragment that the selected includes need, each once.
 *
 * @category Internal
 */
export function selectGithubIncludeFragments(includes: ReadonlyArray<PullRequestInclude>) {
    return getObjectTypedValues(GithubIncludeFragment).filter((fragment) => {
        return includes.some((include) => {
            return githubIncludeFragmentsByInclude[include].includes(fragment);
        });
    });
}

/**
 * The GraphQL selection for `fragments` on a `PullRequest`.
 *
 * @category Internal
 */
export function createGithubIncludeFields(fragments: ReadonlyArray<GithubIncludeFragment>) {
    return fragments.map((fragment) => githubIncludeFragments[fragment].fields).join(' ');
}

/**
 * Validates each of `fragments` in a pull request node that selected them.
 *
 * @category Internal
 */
export function readGithubIncludeData({
    node,
    fragments,
}: Readonly<{
    node: unknown;
    fragments: ReadonlyArray<GithubIncludeFragment>;
}>) {
    return arrayToObject(fragments, (fragment) => {
        return {
            key: fragment,
            value: assertWrapValidShape(node, githubIncludeFragments[fragment].shape),
        };
    }) satisfies Partial<Record<GithubIncludeFragment, unknown>> as GithubIncludeData;
}

function readCheckRollup(data: Readonly<GithubIncludeData>) {
    return data[GithubIncludeFragment.CheckCounts]?.checkCounts.nodes[0]?.commit.statusCheckRollup;
}

/**
 * The key for a pull request's listed checks in a cache. Any new or finished run changes GitHub's
 * raw counts, so an unchanged key means the checks haven't changed.
 *
 * @category Internal
 */
export function createGithubChecksCacheKey({
    pullRequest,
    data,
}: Readonly<{
    pullRequest: Readonly<Pick<typeof githubPullRequestShape.runtimeType, 'id' | 'headRefOid'>>;
    data: Readonly<GithubIncludeData>;
}>) {
    return JSON.stringify([
        pullRequest.id,
        pullRequest.headRefOid,
        readCheckRollup(data)?.contexts,
    ]);
}

/**
 * Whether the selected includes need each check listed, which costs a request per pull request.
 * Only failing or pending checks are worth listing: `checkSummary` lists them by name, and a
 * `BLOCKED` merge state needs to know whether a required one is among them.
 *
 * @category Internal
 */
export function isListingGithubChecks({
    data,
    includes,
}: Readonly<{
    data: Readonly<GithubIncludeData>;
    includes: ReadonlyArray<PullRequestInclude>;
}>) {
    const rollup = readCheckRollup(data);
    const counts = rollup ? countGithubChecks(rollup) : emptyCheckCounts;
    const isBlocked =
        data[GithubIncludeFragment.MergeState]?.mergeStateStatus === GithubMergeStateStatus.Blocked;

    return (
        !!(counts.failure || counts.pending) &&
        (includes.includes(PullRequestInclude.Checks) ||
            (includes.includes(PullRequestInclude.MergeStatus) && isBlocked))
    );
}

function isPossiblyReplyOnly(review: Readonly<typeof githubReviewShape.runtimeType>) {
    return review.state === GithubReviewState.Commented && !review.body.trim();
}

/**
 * GitHub records every reply to a review thread as a comment-only review with an empty body, which
 * only its comments can tell apart from a real one. These are the current user's empty comment-only
 * reviews after their latest review that's clearly real, whose comments
 * {@link buildGithubIncludeFields} needs as `replyOnlyReviewIds`.
 *
 * @category Internal
 */
export function findUnclearGithubViewerReviewIds({
    data,
    viewerUsername,
}: Readonly<{
    data: Readonly<GithubIncludeData>;
    viewerUsername: string;
}>) {
    const submittedReviews = (data[GithubIncludeFragment.Reviews]?.reviews.nodes || []).filter(
        (review) => {
            return (
                review.author?.login === viewerUsername &&
                review.state !== GithubReviewState.Pending
            );
        },
    );
    const lastClearIndex = submittedReviews.findLastIndex((review) => !isPossiblyReplyOnly(review));

    return submittedReviews.slice(lastClearIndex + 1).map((review) => review.id);
}

/**
 * Everything {@link buildGithubIncludeFields} reads for one pull request.
 *
 * @category Internal
 */
export type GithubIncludeContext = {
    pullRequest: Readonly<typeof githubPullRequestShape.runtimeType>;
    /** With every page of `reviews`, `reviewRequests`, and `reviewThreads` already collected. */
    data: Readonly<GithubIncludeData>;
    /** Every check on the head commit, deduped. `undefined` when they weren't listed. */
    checks: ReadonlyArray<Readonly<Check>> | undefined;
    viewerUsername: string;
    /** Reviews from {@link findUnclearGithubViewerReviewIds} whose every comment is a reply. */
    replyOnlyReviewIds: ReadonlyArray<string>;
    ignoredCheckNames: ReadonlyArray<string> | undefined;
};

const reviewGateStates: Readonly<Record<GithubReviewDecision, ReviewGateState>> = {
    [GithubReviewDecision.Approved]: ReviewGateState.Approved,
    [GithubReviewDecision.ChangesRequested]: ReviewGateState.ChangesRequested,
    [GithubReviewDecision.ReviewRequired]: ReviewGateState.ReviewRequired,
};

/**
 * GitHub doesn't say which approvals count toward the requirement (stale ones, ones from users
 * without write access, and code owner approvals all differ), so only a met requirement has a known
 * count left.
 */
const approvalsLeftByState: Readonly<Record<ReviewGateState, number | undefined>> = {
    [ReviewGateState.Approved]: 0,
    [ReviewGateState.NotRequired]: 0,
    [ReviewGateState.ChangesRequested]: undefined,
    [ReviewGateState.ReviewRequired]: undefined,
};

const isReviewBlockingDecision: Readonly<Record<GithubReviewDecision, boolean>> = {
    [GithubReviewDecision.Approved]: false,
    [GithubReviewDecision.ChangesRequested]: true,
    [GithubReviewDecision.ReviewRequired]: true,
};

function readActivePullRequestRules(data: Readonly<GithubIncludeData>) {
    return (
        assertWrap.isDefined(data[GithubIncludeFragment.BaseRules]).baseRef?.rules?.nodes || []
    ).filter((rule) => {
        return (
            rule.type === pullRequestRuleType &&
            rule.repositoryRuleset?.enforcement === activeRuleEnforcement
        );
    });
}

/**
 * The most approvals any rule on the base branch requires. `undefined` when the base branch was
 * deleted.
 */
function readApprovalsRequired(data: Readonly<GithubIncludeData>) {
    const baseRef = assertWrap.isDefined(data[GithubIncludeFragment.BaseRules]).baseRef;

    return baseRef
        ? Math.max(
              baseRef.refUpdateRule?.requiredApprovingReviewCount ?? 0,
              ...readActivePullRequestRules(data).map((rule) => {
                  return rule.parameters?.requiredApprovingReviewCount ?? 0;
              }),
          )
        : undefined;
}

function isThreadResolutionRequired(data: Readonly<GithubIncludeData>) {
    return (
        !!assertWrap.isDefined(data[GithubIncludeFragment.BaseRules]).baseRef?.refUpdateRule
            ?.requiresConversationResolution ||
        readActivePullRequestRules(data).some((rule) => {
            return rule.parameters?.requiredReviewThreadResolution;
        })
    );
}

function mapReviewGate({data}: Readonly<GithubIncludeContext>) {
    const approvalsRequired = readApprovalsRequired(data);
    const reviewDecision = assertWrap.isDefined(
        data[GithubIncludeFragment.ReviewDecision],
    ).reviewDecision;
    /**
     * GitHub's decision is `null` on every pull request seen whose base branch requires no
     * approvals, but it doesn't document why it's `null`, so it's only trusted when the rules
     * agree.
     */
    const state = reviewDecision
        ? reviewGateStates[reviewDecision]
        : approvalsRequired === 0
          ? ReviewGateState.NotRequired
          : undefined;

    return {
        state,
        approvalsRequired,
        approvalsLeft: state ? approvalsLeftByState[state] : undefined,
    };
}

function mapViewerReviewStatus({
    pullRequest,
    data,
    viewerUsername,
    replyOnlyReviewIds,
}: Readonly<GithubIncludeContext>) {
    const request = assertWrap.isDefined(
        data[GithubIncludeFragment.ViewerReviewRequest],
    ).viewerLatestReviewRequest;
    const team = request ? mapGithubRequestedReviewer(request.requestedReviewer)?.team : undefined;
    const requestedAt = assertWrap
        .isDefined(data[GithubIncludeFragment.ReviewRequestedEvents])
        .reviewRequestedEvents.nodes.findLast((event) => {
            const reviewer = event.requestedReviewer;
            return team
                ? !!reviewer && 'slug' in reviewer && reviewer.slug === team.slug
                : !!reviewer && 'login' in reviewer && reviewer.login === viewerUsername;
        })?.createdAt;
    const viewerReviews = assertWrap
        .isDefined(data[GithubIncludeFragment.Reviews])
        .reviews.nodes.filter((review) => review.author?.login === viewerUsername);
    const latestReview = viewerReviews.findLast((review) => {
        return !replyOnlyReviewIds.includes(review.id);
    });

    return createViewerReviewStatus({
        isAuthor: pullRequest.author?.login === viewerUsername,
        request: request
            ? {
                  team,
                  isCodeOwner: request.asCodeOwner,
                  requestedAt: requestedAt ? createUtcFullDate(requestedAt) : undefined,
              }
            : undefined,
        latestReview: latestReview
            ? {
                  state: reviewStatesByGithubState[latestReview.state],
                  submittedAt: latestReview.submittedAt
                      ? createUtcFullDate(latestReview.submittedAt)
                      : undefined,
                  commitSha: latestReview.commit?.oid,
                  isOnHead: latestReview.commit?.oid === pullRequest.headRefOid,
              }
            : undefined,
        hasPendingDraft: viewerReviews.some((review) => {
            return review.state === GithubReviewState.Pending;
        }),
    });
}

/** What GitHub's `BLOCKED` merge state is waiting on, from the rules the current user can read. */
function findBlockedReasons({pullRequest, data, checks}: Readonly<GithubIncludeContext>) {
    const reviewDecision = assertWrap.isDefined(
        data[GithubIncludeFragment.ReviewDecision],
    ).reviewDecision;
    const requiredCheckState = summarizeChecks({
        checks: (checks || []).filter((entry) => entry.isRequired),
    }).state;
    const hasUnresolvedThreads = assertWrap
        .isDefined(data[GithubIncludeFragment.Threads])
        .reviewThreads.nodes.some((thread) => !thread.isResolved);
    const reasons = [
        reviewDecision && isReviewBlockingDecision[reviewDecision]
            ? MergeBlocker.Reviews
            : undefined,
        requiredCheckState ? checkStateMergeBlockers[requiredCheckState] : undefined,
        hasUnresolvedThreads && isThreadResolutionRequired(data)
            ? MergeBlocker.UnresolvedThreads
            : undefined,
    ].filter(check.isTruthy);

    /** A draft alone is reported as `BLOCKED`, and the draft blocker already covers it. */
    return reasons.length || pullRequest.isDraft
        ? reasons
        : [
              MergeBlocker.Policy,
          ];
}

const mergeStates: Readonly<
    Record<
        GithubMergeStateStatus,
        (context: Readonly<GithubIncludeContext>) => {
            canMerge: boolean | undefined;
            blockers: MergeBlocker[];
        }
    >
> = {
    [GithubMergeStateStatus.Behind]() {
        return {
            canMerge: false,
            blockers: [
                MergeBlocker.BehindBase,
            ],
        };
    },
    [GithubMergeStateStatus.Blocked](context) {
        return {
            canMerge: false,
            blockers: findBlockedReasons(context),
        };
    },
    [GithubMergeStateStatus.Clean]() {
        return {
            canMerge: true,
            blockers: [],
        };
    },
    [GithubMergeStateStatus.Dirty]() {
        return {
            canMerge: false,
            blockers: [
                MergeBlocker.Conflicts,
            ],
        };
    },
    [GithubMergeStateStatus.Draft]() {
        return {
            canMerge: false,
            blockers: [
                MergeBlocker.Draft,
            ],
        };
    },
    [GithubMergeStateStatus.HasHooks]() {
        return {
            canMerge: true,
            blockers: [],
        };
    },
    [GithubMergeStateStatus.Unknown]() {
        return {
            canMerge: undefined,
            blockers: [],
        };
    },
    [GithubMergeStateStatus.Unstable]() {
        return {
            canMerge: true,
            blockers: [],
        };
    },
};

function mapMergeStatus(context: Readonly<GithubIncludeContext>) {
    const mergeState =
        mergeStates[
            assertWrap.isDefined(context.data[GithubIncludeFragment.MergeState]).mergeStateStatus
        ](context);

    return createMergeStatus({
        canMerge: mergeState.canMerge,
        blockers: [
            ...mergeState.blockers,
            context.pullRequest.isDraft ? MergeBlocker.Draft : undefined,
            context.pullRequest.state === GithubPullRequestState.Open
                ? undefined
                : MergeBlocker.NotOpen,
        ].filter(check.isTruthy),
    });
}

const includeBuilders: {
    readonly [Include in PullRequestInclude]: (
        context: Readonly<GithubIncludeContext>,
    ) => PullRequestIncludeFields[Include];
} = {
    [PullRequestInclude.Checks]({data, checks, ignoredCheckNames}) {
        const rollup = readCheckRollup(data);

        return {
            checkSummary: checks
                ? summarizeChecks({
                      checks,
                      ignoredCheckNames,
                  })
                : summarizeCheckCounts(rollup ? countGithubChecks(rollup) : emptyCheckCounts),
        };
    },
    [PullRequestInclude.Reviews](context) {
        return {
            reviewRequests: assertWrap
                .isDefined(context.data[GithubIncludeFragment.ReviewRequests])
                .reviewRequests.nodes.map((request) => {
                    return mapGithubRequestedReviewer(request.requestedReviewer);
                })
                .filter(check.isTruthy)
                .map((reviewRequest) => {
                    const event = assertWrap
                        .isDefined(context.data[GithubIncludeFragment.ReviewRequestedEvents])
                        .reviewRequestedEvents.nodes.findLast((entry) => {
                            return check.deepEquals(
                                mapGithubRequestedReviewer(entry.requestedReviewer),
                                reviewRequest,
                            );
                        });

                    return {
                        ...reviewRequest,
                        requestedBy: event?.actor ? mapGithubActor(event.actor) : undefined,
                        requestedAt: event ? createUtcFullDate(event.createdAt) : undefined,
                    } satisfies ReviewRequest;
                }),
            latestVerdicts: pickLatestVerdicts(
                assertWrap
                    .isDefined(context.data[GithubIncludeFragment.Reviews])
                    .reviews.nodes.map((review) => {
                        /** The role belongs to a review the caller selected `AuthorRoles` on. */
                        return omitObjectKeys(mapGithubReview(review), [
                            'authorRole',
                        ]);
                    }),
            ),
            viewerReviewStatus: mapViewerReviewStatus(context),
            reviewGate: mapReviewGate(context),
        };
    },
    [PullRequestInclude.Threads]({data}) {
        return {
            threadCounts: countThreads(
                assertWrap.isDefined(data[GithubIncludeFragment.Threads]).reviewThreads.nodes,
            ),
        };
    },
    [PullRequestInclude.DiffStats]({data}) {
        const diffStats = assertWrap.isDefined(data[GithubIncludeFragment.DiffStats]);

        return {
            diffStats: {
                additions: diffStats.additions,
                deletions: diffStats.deletions,
                changedFiles: diffStats.changedFiles,
            },
            commitCount: diffStats.commitCount.totalCount,
        };
    },
    [PullRequestInclude.MergeStatus](context) {
        return {
            mergeStatus: mapMergeStatus(context),
        };
    },
    [PullRequestInclude.AuthorRoles]({pullRequest}) {
        return {
            authorRole: mapGithubAuthorRole(pullRequest.authorAssociation),
        };
    },
    [PullRequestInclude.ReadyAt]({data}) {
        const readyAt = assertWrap
            .isDefined(data[GithubIncludeFragment.ReadyAt])
            .readyForReviewEvents.nodes.at(-1)?.createdAt;

        return {
            markedReadyAt: readyAt ? createUtcFullDate(readyAt) : undefined,
        };
    },
};

/**
 * The fields of each include in `includes`. `context.data` must have every fragment they need, from
 * {@link selectGithubIncludeFragments}.
 *
 * @category Internal
 */
export function buildGithubIncludeFields({
    includes,
    context,
}: Readonly<{
    includes: ReadonlyArray<PullRequestInclude>;
    context: Readonly<GithubIncludeContext>;
}>) {
    return includes.reduce<Partial<Omit<PullRequestWithAnyIncludes, keyof PullRequest>>>(
        (fields, include) => {
            return {
                ...fields,
                ...includeBuilders[include](context),
            };
        },
        {},
    );
}

/**
 * Every include's fields, for `getPullRequestDetails`.
 *
 * @category Internal
 */
export function buildAllGithubIncludeFields(context: Readonly<GithubIncludeContext>) {
    return {
        ...includeBuilders[PullRequestInclude.Checks](context),
        ...includeBuilders[PullRequestInclude.Reviews](context),
        ...includeBuilders[PullRequestInclude.Threads](context),
        ...includeBuilders[PullRequestInclude.DiffStats](context),
        ...includeBuilders[PullRequestInclude.MergeStatus](context),
        ...includeBuilders[PullRequestInclude.ReadyAt](context),
    } satisfies Omit<FullPullRequest, keyof PullRequest>;
}
