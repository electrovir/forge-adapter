// cspell:words gobwas

import {check} from '@augment-vir/assert';
import {wrapInTry} from '@augment-vir/common';
import {createUtcFullDate} from 'date-vir';
import {defineShape, nullableShape, optionalShape} from 'object-shape-tester';
import {type AuthorRole} from '../../data/author-role.js';
import {summarizeChecks} from '../../data/check-summary.js';
import {createMergeStatus, MergeBlocker} from '../../data/merge-status.js';
import {
    PullRequestInclude,
    type DiffStats,
    type PullRequestIncludeFields,
} from '../../data/pull-request-include.js';
import {type RepoRef} from '../../data/repo-ref.js';
import {createReviewGate} from '../../data/review-gate.js';
import {type ReviewRequest} from '../../data/review-request.js';
import {countThreads} from '../../data/review-thread.js';
import {pickLatestVerdicts} from '../../data/review.js';
import {type createConcurrencyLimiter} from '../../http/request-helpers.js';
import {
    GiteaIssueState,
    giteaUserShape,
    mapGiteaTeam,
    mapGiteaUser,
    type giteaPullRequestDetailsShape,
} from './gitea-pull-request.js';
import {mapGiteaReviewThreads} from './gitea-review-thread.js';
import {
    GiteaReviewState,
    mapGiteaReview,
    type giteaReviewCommentShape,
    type giteaReviewShape,
} from './gitea-review.js';
import {
    GiteaStatusState,
    mapGiteaChecks,
    mapGiteaViewerReviewStatus,
    type GiteaStatus,
} from './gitea-search.js';

/**
 * A raw Gitea pull request from the list or a single pull request GET.
 *
 * @category Internal
 */
export type GiteaPullRequestDetails = typeof giteaPullRequestDetailsShape.runtimeType;

/**
 * A raw Gitea `PullReview`, which can also be a review request row.
 *
 * @category Internal
 */
export type GiteaReview = typeof giteaReviewShape.runtimeType;

/**
 * Shape definition for a Gitea `Branch`. Anyone who can read the repo can read it, unlike the
 * branch protection rule it reports some settings from.
 *
 * @category Internal
 */
export const giteaBranchShape = defineShape({
    commit: {
        id: '',
    },
    protected: false,
    required_approvals: 0,
    enable_status_check: false,
    /** Globs, not plain names. */
    status_check_contexts: nullableShape([
        '',
    ]),
    /** The name of the protection rule that applies to the branch. `''` when none does. */
    effective_branch_protection_name: optionalShape('', {
        alsoUndefined: true,
    }),
});

/**
 * Shape definition for the settings that decide whether a pull request can merge, from a Gitea
 * `BranchProtection`. Only repo admins can read it.
 *
 * @category Internal
 */
export const giteaBranchProtectionShape = defineShape({
    block_on_rejected_reviews: false,
    block_on_official_review_requests: false,
    block_on_outdated_branch: false,
    /** Missing on older servers. */
    ignore_stale_approvals: optionalShape(false, {
        alsoUndefined: true,
    }),
    /** Gitea only, and missing on older servers. */
    block_on_codeowner_reviews: optionalShape(false, {
        alsoUndefined: true,
    }),
    /** Semicolon separated globs. `''` when no files are protected. */
    protected_file_patterns: '',
    require_signed_commits: false,
});

/**
 * The branch protection that applies to a pull request's base branch.
 *
 * @category Internal
 */
export type GiteaBranchRules = Readonly<{
    branch: Readonly<typeof giteaBranchShape.runtimeType>;
    /** `undefined` when the branch is unprotected or the current user can't read its rule. */
    protection: Readonly<typeof giteaBranchProtectionShape.runtimeType> | undefined;
}>;

/**
 * Gitea's `TimelineComment` `type` values that this package acts on.
 *
 * @category Internal
 */
export enum GiteaTimelineEventType {
    ChangeTitle = 'change_title',
    ReviewRequest = 'review_request',
}

/**
 * Shape definition for the fields of a Gitea `TimelineComment` that `markedReadyAt` and review
 * requests read.
 *
 * @category Internal
 */
export const giteaTimelineEventShape = defineShape({
    type: '',
    /** `''` on every event but `change_title`. */
    old_title: '',
    new_title: '',
    created_at: '',
    /** The user who caused the event. Only read on `review_request` events. */
    user: nullableShape(giteaUserShape),
    /** The user a `review_request` event asked or stopped asking for a review. */
    assignee: nullableShape(giteaUserShape),
    /** The team a `review_request` event asked or stopped asking for a review. */
    assignee_team: nullableShape({
        name: '',
    }),
    /** `true` when a `review_request` event withdrew the request instead of making it. */
    removed_assignee: nullableShape(false),
});

/**
 * What the pull requests in one list or search call share while their includes are fetched.
 *
 * @category Internal
 */
export type GiteaIncludeCallContext = Readonly<{
    /** Every include request in the call goes through this, which bounds how many run at once. */
    limit: ReturnType<typeof createConcurrencyLimiter>;
    /** The current user's login name. */
    getViewerUsername: () => Promise<string>;
    /** The ids of the teams the current user belongs to. */
    getViewerTeamIds: () => Promise<ReadonlyArray<number>>;
    /** Fetched once per base branch. */
    getBranchRules: (
        params: Readonly<{
            repo: Readonly<RepoRef>;
            branchName: string;
            /** Whether the current user is an admin of `repo`. */
            canReadProtection: boolean;
        }>,
    ) => Promise<GiteaBranchRules | undefined>;
}>;

/**
 * Everything the pull request includes read, fetched only when first called.
 *
 * @category Internal
 */
export type GiteaIncludeSources = Readonly<{
    pullRequest: Readonly<GiteaPullRequestDetails>;
    ignoredCheckNames: ReadonlyArray<string> | undefined;
    isThreadPerReview: boolean;
    /** The current user's login name. */
    getViewerUsername: () => Promise<string>;
    /** The commit statuses on the head commit. */
    getStatuses: () => Promise<ReadonlyArray<Readonly<GiteaStatus>>>;
    /** Resolves to `undefined` when the base branch is gone. */
    getBranchRules: () => Promise<GiteaBranchRules | undefined>;
    /** Every review, including review request rows and other users' pending reviews. */
    getReviews: () => Promise<ReadonlyArray<Readonly<GiteaReview>>>;
    /** The file comments in every review the current user can see. */
    getReviewComments: () => Promise<
        ReadonlyArray<Readonly<typeof giteaReviewCommentShape.runtimeType>>
    >;
    /** The ids of the teams the current user belongs to. */
    getViewerTeamIds: () => Promise<ReadonlyArray<number>>;
    /** `undefined` when the forge can't say, such as when the user's access can't be looked up. */
    getAuthorRole: (username: string) => Promise<AuthorRole | undefined>;
    /** `undefined` when the diff stats can't be read. */
    getDiffStats: () => Promise<DiffStats | undefined>;
    /** `undefined` when the commit count can't be read. */
    getCommitCount: () => Promise<number | undefined>;
    /** Every timeline event, oldest first. */
    getTimeline: () => Promise<ReadonlyArray<Readonly<typeof giteaTimelineEventShape.runtimeType>>>;
}>;

/**
 * Site admins can see everyone's pending reviews.
 *
 * @category Internal
 */
export function isVisibleGiteaReview(review: Readonly<GiteaReview>, viewerUsername: string) {
    return review.state !== GiteaReviewState.Pending || review.user?.login === viewerUsername;
}

function escapeForRegExp(text: string) {
    return text.replaceAll(/[\\^$.*+?()[\]{}|/]/g, String.raw`\$&`);
}

/**
 * Converts a glob in the syntax Gitea and Forgejo match status check contexts with
 * (`github.com/gobwas/glob` without separators) to an anchored `RegExp`. `*` and `**` both match
 * any text, including `/`. `undefined` for a glob that doesn't compile, which the forges skip. A
 * `[` inside a character class is matched literally instead of nesting.
 *
 * @category Internal
 */
export function convertGiteaGlob(glob: string) {
    const {source, braceDepth} = (glob.match(/\\.|\[[^[\]]*\]|./gs) || []).reduce(
        (converted, token) => {
            if (token.length > 1 && token.startsWith('\\')) {
                return {
                    ...converted,
                    source: converted.source + escapeForRegExp(token.slice(1)),
                };
            } else if (token.length > 1 && token.startsWith('[')) {
                const isNegated = token[1] === '!';
                const characters = token.slice(isNegated ? 2 : 1, -1);

                return {
                    ...converted,
                    source: [
                        converted.source,
                        '[',
                        isNegated ? '^' : '',
                        characters.replaceAll(/[\\^[]/g, String.raw`\$&`),
                        ']',
                    ].join(''),
                };
            } else if (token === '*') {
                return {
                    ...converted,
                    source: `${converted.source}.*`,
                };
            } else if (token === '?') {
                return {
                    ...converted,
                    source: `${converted.source}.`,
                };
            } else if (token === '{') {
                return {
                    source: `${converted.source}(?:`,
                    braceDepth: converted.braceDepth + 1,
                };
            } else if (token === '}' && converted.braceDepth) {
                return {
                    source: `${converted.source})`,
                    braceDepth: converted.braceDepth - 1,
                };
            } else if (token === ',' && converted.braceDepth) {
                return {
                    ...converted,
                    source: `${converted.source}|`,
                };
            } else {
                return {
                    ...converted,
                    source: converted.source + escapeForRegExp(token),
                };
            }
        },
        {
            source: '',
            braceDepth: 0,
        },
    );

    return braceDepth
        ? undefined
        : wrapInTry(() => new RegExp(`^(?:${source})$`, 's'), {
              fallbackValue: undefined,
          });
}

/** Lower is worse, as in Gitea's and Forgejo's `CommitStatusPriorities`. */
const giteaStatusPriorities: Readonly<Record<GiteaStatusState, number>> = {
    [GiteaStatusState.Error]: 0,
    [GiteaStatusState.Failure]: 1,
    [GiteaStatusState.Warning]: 2,
    [GiteaStatusState.Pending]: 3,
    [GiteaStatusState.Success]: 4,
    [GiteaStatusState.Skipped]: 5,
};

function pickWorstStatusState(states: ReadonlyArray<GiteaStatusState>) {
    return states.toSorted((first, second) => {
        return giteaStatusPriorities[first] - giteaStatusPriorities[second];
    })[0];
}

/**
 * The state that branch protection's status check compares, the way Gitea's and Forgejo's
 * `MergeRequiredContextsCommitStatus` computes it: the worst state among the statuses each required
 * glob matches, with a glob that matches none counting as pending. With no globs, or none that
 * compile, it's the worst state of every status. `undefined` when there are no statuses at all.
 *
 * @category Internal
 */
export function evaluateGiteaRequiredStatus({
    statuses,
    requiredContexts,
}: Readonly<{
    statuses: ReadonlyArray<Readonly<GiteaStatus>>;
    requiredContexts: ReadonlyArray<string>;
}>) {
    const knownStatuses = statuses.flatMap((status) => {
        return check.isEnumValue(status.status, GiteaStatusState)
            ? [
                  {
                      context: status.context,
                      state: status.status,
                  },
              ]
            : [];
    });
    const patterns = requiredContexts.map(convertGiteaGlob).filter(check.isDefined);

    if (!patterns.length) {
        return pickWorstStatusState(knownStatuses.map((status) => status.state));
    }

    return pickWorstStatusState(
        patterns.map((pattern) => {
            return (
                pickWorstStatusState(
                    knownStatuses
                        .filter((status) => pattern.test(status.context))
                        .map((status) => status.state),
                ) ?? GiteaStatusState.Pending
            );
        }),
    );
}

/**
 * Only `success` passes a required status check: `warning` and `skipped` block merging too, unlike
 * how `checkSummary` counts them.
 */
const requiredStatusBlockers: Readonly<Record<GiteaStatusState, MergeBlocker | undefined>> = {
    [GiteaStatusState.Pending]: MergeBlocker.ChecksPending,
    [GiteaStatusState.Success]: undefined,
    [GiteaStatusState.Error]: MergeBlocker.Checks,
    [GiteaStatusState.Failure]: MergeBlocker.Checks,
    [GiteaStatusState.Warning]: MergeBlocker.Checks,
    [GiteaStatusState.Skipped]: MergeBlocker.Checks,
};

/**
 * The title prefix that new draft pull requests get, the first of Gitea's and Forgejo's default
 * `WORK_IN_PROGRESS_PREFIXES`.
 *
 * @category Internal
 */
export const giteaDraftTitlePrefix = 'WIP: ';

/** Gitea's and Forgejo's default `WORK_IN_PROGRESS_PREFIXES`. Servers can change them. */
const workInProgressPrefixes: ReadonlyArray<string> = [
    giteaDraftTitlePrefix.trim(),
    '[WIP]',
];

function hasWorkInProgressPrefix(title: string) {
    return workInProgressPrefixes.some((prefix) => title.toUpperCase().startsWith(prefix));
}

/**
 * When a pull request was last marked ready: Gitea and Forgejo mark drafts with a title prefix, so
 * this is the last title change that removed one. `undefined` when no title change did.
 *
 * @category Internal
 */
export function findGiteaMarkedReadyAt(
    events: ReadonlyArray<Readonly<typeof giteaTimelineEventShape.runtimeType>>,
) {
    const readyEvent = events.findLast((event) => {
        return (
            event.type === GiteaTimelineEventType.ChangeTitle &&
            hasWorkInProgressPrefix(event.old_title) &&
            !hasWorkInProgressPrefix(event.new_title)
        );
    });

    return readyEvent ? createUtcFullDate(readyEvent.created_at) : undefined;
}

/**
 * The open review requests on a pull request. Submitting a review removes the reviewer's request.
 * Who made each request and when come from the latest `review_request` timeline event for that
 * reviewer, which is missing when the request was made by something that leaves no event.
 *
 * @category Internal
 */
export function mapGiteaReviewRequests(
    pullRequest: Readonly<
        Pick<GiteaPullRequestDetails, 'requested_reviewers' | 'requested_reviewers_teams'>
    >,
    timeline: ReadonlyArray<Readonly<typeof giteaTimelineEventShape.runtimeType>> = [],
): ReviewRequest[] {
    const requestEvents = timeline.filter((event) => {
        return event.type === GiteaTimelineEventType.ReviewRequest && !event.removed_assignee;
    });

    function findRequester(isTarget: (event: Readonly<(typeof requestEvents)[number]>) => boolean) {
        const event = requestEvents.findLast(isTarget);

        return {
            requestedBy: event?.user ? mapGiteaUser(event.user) : undefined,
            requestedAt: event ? createUtcFullDate(event.created_at) : undefined,
        };
    }

    return [
        ...(pullRequest.requested_reviewers || []).map((user) => {
            return {
                user: mapGiteaUser(user),
                team: undefined,
                ...findRequester((event) => event.assignee?.login === user.login),
            };
        }),
        ...(pullRequest.requested_reviewers_teams || []).map((team) => {
            return {
                user: undefined,
                team: mapGiteaTeam(team),
                ...findRequester((event) => event.assignee_team?.name === team.name),
            };
        }),
    ];
}

function isOfficialReview(review: Readonly<GiteaReview>, state: GiteaReviewState) {
    return review.state === state && review.official && !review.dismissed;
}

/**
 * Counts reviews the way Gitea's and Forgejo's branch protection does. `approvalCount` is
 * `undefined` when stale approvals exist and the setting for whether they count can't be read.
 */
function analyzeGiteaReviews({
    branchRules,
    reviews,
}: Readonly<{
    branchRules: GiteaBranchRules;
    reviews: ReadonlyArray<Readonly<GiteaReview>>;
}>) {
    const approvals = reviews.filter((review) => {
        return isOfficialReview(review, GiteaReviewState.Approved);
    });
    const freshApprovalCount = approvals.filter((review) => !review.stale).length;
    const protection = branchRules.protection;
    const hasChangeRequest = reviews.some((review) => {
        return isOfficialReview(review, GiteaReviewState.RequestChanges);
    });

    return {
        approvalsRequired: branchRules.branch.protected ? branchRules.branch.required_approvals : 0,
        /** Includes stale approvals, so it's the most that can count. */
        maxApprovalCount: approvals.length,
        approvalCount:
            branchRules.branch.protected && !protection && freshApprovalCount < approvals.length
                ? undefined
                : protection?.ignore_stale_approvals
                  ? freshApprovalCount
                  : approvals.length,
        isBlockedByChangeRequest:
            hasChangeRequest && branchRules.branch.protected
                ? protection?.block_on_rejected_reviews
                : false,
        isBlockedByOfficialRequest:
            !!protection?.block_on_official_review_requests &&
            reviews.some((review) => isOfficialReview(review, GiteaReviewState.RequestReview)),
    };
}

/**
 * A pull request's `ReviewGate` from its base branch's protection and its reviews. Only official
 * approvals and change requests count. On a protected branch that the current user isn't an admin
 * of, stale approvals and change requests make the gate's state unknown, since whether they count
 * is in settings only admins can read.
 *
 * @category Internal
 */
export function mapGiteaReviewGate({
    branchRules,
    reviews,
}: Readonly<{
    branchRules: GiteaBranchRules | undefined;
    reviews: ReadonlyArray<Readonly<GiteaReview>>;
}>) {
    const analysis =
        branchRules &&
        analyzeGiteaReviews({
            branchRules,
            reviews,
        });

    return createReviewGate({
        approvalsRequired: analysis?.approvalsRequired,
        approvalCount: analysis?.approvalCount,
        isBlockedByChangeRequest: analysis?.isBlockedByChangeRequest,
    });
}

/**
 * A pull request's `MergeStatus` from its own flags, its base branch's protection, its reviews, and
 * its head commit's statuses.
 *
 * `canMerge` is `undefined` on a protected branch that the current user isn't an admin of, since
 * most of its rules are in settings only admins can read. It's also `undefined` when the rule
 * protects files, requires signed commits, or requires code owner reviews, since the API doesn't
 * say whether a pull request meets those. `blockers` can miss rules in either case.
 *
 * `mergeable` is `false` while the forge is still checking a new head for conflicts, so a pull
 * request can briefly show {@link MergeBlocker.Conflicts} after a push. `BehindBase` compares the
 * pull request's merge base to the base branch's head.
 *
 * @category Internal
 */
export function mapGiteaMergeStatus({
    pullRequest,
    branchRules,
    reviews,
    statuses,
}: Readonly<{
    pullRequest: Readonly<
        Pick<GiteaPullRequestDetails, 'state' | 'merged' | 'draft' | 'mergeable' | 'merge_base'>
    >;
    branchRules: GiteaBranchRules | undefined;
    reviews: ReadonlyArray<Readonly<GiteaReview>>;
    statuses: ReadonlyArray<Readonly<GiteaStatus>>;
}>) {
    if (pullRequest.state !== GiteaIssueState.Open || pullRequest.merged) {
        return createMergeStatus({
            canMerge: false,
            blockers: [
                MergeBlocker.NotOpen,
            ],
        });
    }

    const pullRequestBlockers = [
        pullRequest.draft ? MergeBlocker.Draft : undefined,
        /** Gitea reports drafts as unmergeable whether or not they conflict. */
        pullRequest.mergeable || pullRequest.draft ? undefined : MergeBlocker.Conflicts,
    ];

    if (!branchRules?.branch.protected) {
        return createMergeStatus({
            canMerge: branchRules ? true : undefined,
            blockers: pullRequestBlockers.filter(check.isDefined),
        });
    }

    const {branch, protection} = branchRules;
    const analysis = analyzeGiteaReviews({
        branchRules,
        reviews,
    });
    const requiredStatus = branch.enable_status_check
        ? evaluateGiteaRequiredStatus({
              statuses,
              requiredContexts: branch.status_check_contexts || [],
          })
        : GiteaStatusState.Success;
    const hasHiddenRules =
        !protection ||
        !!protection.protected_file_patterns.trim() ||
        protection.require_signed_commits ||
        !!protection.block_on_codeowner_reviews;

    return createMergeStatus({
        canMerge: hasHiddenRules ? undefined : true,
        blockers: [
            ...pullRequestBlockers,
            requiredStatus ? requiredStatusBlockers[requiredStatus] : MergeBlocker.ChecksPending,
            analysis.maxApprovalCount < analysis.approvalsRequired ||
            (analysis.approvalCount ?? Infinity) < analysis.approvalsRequired ||
            analysis.isBlockedByChangeRequest ||
            analysis.isBlockedByOfficialRequest
                ? MergeBlocker.Reviews
                : undefined,
            protection?.block_on_outdated_branch &&
            pullRequest.merge_base &&
            pullRequest.merge_base !== branch.commit.id
                ? MergeBlocker.BehindBase
                : undefined,
        ].filter(check.isDefined),
    });
}

/**
 * Builds each include's fields for one pull request, fetching only what that include reads.
 *
 * @category Internal
 */
export const giteaIncludeBuilders: {
    readonly [Include in PullRequestInclude]: (
        sources: GiteaIncludeSources,
    ) => Promise<PullRequestIncludeFields[Include]>;
} = {
    async [PullRequestInclude.Checks](sources) {
        return {
            checkSummary: summarizeChecks({
                checks: mapGiteaChecks(await sources.getStatuses()),
                ignoredCheckNames: sources.ignoredCheckNames,
            }),
        };
    },
    async [PullRequestInclude.Reviews](sources) {
        const [
            reviews,
            branchRules,
            viewerUsername,
        ] = await Promise.all([
            sources.getReviews(),
            sources.getBranchRules(),
            sources.getViewerUsername(),
        ]);
        const visibleReviews = reviews.filter((review) => {
            return isVisibleGiteaReview(review, viewerUsername);
        });
        const hasTeamRequest = reviews.some((review) => {
            return review.state === GiteaReviewState.RequestReview && !!review.team;
        });
        const hasOpenRequest =
            !!sources.pullRequest.requested_reviewers?.length ||
            !!sources.pullRequest.requested_reviewers_teams?.length;

        return {
            reviewRequests: mapGiteaReviewRequests(
                sources.pullRequest,
                hasOpenRequest ? await sources.getTimeline() : [],
            ),
            latestVerdicts: pickLatestVerdicts(
                visibleReviews.map(mapGiteaReview).filter(check.isDefined),
            ),
            viewerReviewStatus: mapGiteaViewerReviewStatus({
                pullRequest: sources.pullRequest,
                reviews: visibleReviews,
                viewerUsername,
                viewerTeamIds: hasTeamRequest ? await sources.getViewerTeamIds() : [],
            }),
            reviewGate: mapGiteaReviewGate({
                branchRules,
                reviews,
            }),
        };
    },
    async [PullRequestInclude.Threads](sources) {
        return {
            threadCounts: countThreads(
                mapGiteaReviewThreads({
                    comments: (await sources.getReviewComments()).map((comment) => {
                        return {
                            comment,
                            reactions: [],
                        };
                    }),
                    canToggleResolved: false,
                    isThreadPerReview: sources.isThreadPerReview,
                }),
            ),
        };
    },
    async [PullRequestInclude.DiffStats](sources) {
        const [
            diffStats,
            commitCount,
        ] = await Promise.all([
            sources.getDiffStats(),
            sources.getCommitCount(),
        ]);

        return {
            diffStats,
            commitCount,
        };
    },
    async [PullRequestInclude.MergeStatus](sources) {
        const isOpen =
            sources.pullRequest.state === GiteaIssueState.Open && !sources.pullRequest.merged;
        const branchRules = isOpen ? await sources.getBranchRules() : undefined;
        const isProtected = !!branchRules?.branch.protected;
        const [
            reviews,
            statuses,
        ] = await Promise.all([
            isProtected ? sources.getReviews() : [],
            isProtected && branchRules.branch.enable_status_check ? sources.getStatuses() : [],
        ]);

        return {
            mergeStatus: mapGiteaMergeStatus({
                pullRequest: sources.pullRequest,
                branchRules,
                reviews,
                statuses,
            }),
        };
    },
    async [PullRequestInclude.ReadyAt](sources) {
        return {
            markedReadyAt: findGiteaMarkedReadyAt(await sources.getTimeline()),
        };
    },
    async [PullRequestInclude.AuthorRoles](sources) {
        return {
            authorRole: sources.pullRequest.user
                ? await sources.getAuthorRole(sources.pullRequest.user.login)
                : undefined,
        };
    },
};

/**
 * Converts a Gitea pull request's diff stats to {@link DiffStats}. `undefined` when the forge left
 * them out.
 *
 * @category Internal
 */
export function mapGiteaDiffStats(
    pullRequest: Readonly<
        Pick<GiteaPullRequestDetails, 'additions' | 'deletions' | 'changed_files'>
    >,
) {
    return pullRequest.additions == undefined ||
        pullRequest.deletions == undefined ||
        pullRequest.changed_files == undefined
        ? undefined
        : {
              additions: pullRequest.additions,
              deletions: pullRequest.deletions,
              changedFiles: pullRequest.changed_files,
          };
}
