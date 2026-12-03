import {check} from '@augment-vir/assert';
import {createUtcFullDate, toTimestamp} from 'date-vir';
import {defineShape, nullableShape} from 'object-shape-tester';
import {rollUpCheckState, type Check} from '../../data/check-summary.js';
import {CiConclusion, CiStatus} from '../../data/ci.js';
import {type ForgeUser} from '../../data/forge-user.js';
import {PullRequestSort} from '../../data/pull-request.js';
import {createViewerReviewStatus} from '../../data/viewer-review-status.js';
import {filterPullRequests} from '../../forge/filter-pull-requests.js';
import {type SearchPullRequestsParams} from '../../forge/git-forge.js';
import {
    mapGiteaPullRequest,
    mapGiteaTeam,
    type giteaPullRequestDetailsShape,
    type giteaPullRequestShape,
} from './gitea-pull-request.js';
import {GiteaReviewState, mapGiteaReview, type giteaReviewShape} from './gitea-review.js';

/**
 * Gitea's commit status `status` values.
 *
 * @category Internal
 */
export enum GiteaStatusState {
    Pending = 'pending',
    Success = 'success',
    Error = 'error',
    Failure = 'failure',
    Warning = 'warning',
    Skipped = 'skipped',
}

const ciFieldsByGiteaState: Readonly<
    Record<
        GiteaStatusState,
        Readonly<{
            status: CiStatus;
            conclusion?: CiConclusion;
        }>
    >
> = {
    [GiteaStatusState.Pending]: {
        status: CiStatus.Queued,
    },
    [GiteaStatusState.Success]: {
        status: CiStatus.Completed,
        conclusion: CiConclusion.Success,
    },
    [GiteaStatusState.Error]: {
        status: CiStatus.Completed,
        conclusion: CiConclusion.Failure,
    },
    [GiteaStatusState.Failure]: {
        status: CiStatus.Completed,
        conclusion: CiConclusion.Failure,
    },
    [GiteaStatusState.Warning]: {
        status: CiStatus.Completed,
        conclusion: CiConclusion.Neutral,
    },
    [GiteaStatusState.Skipped]: {
        status: CiStatus.Completed,
        conclusion: CiConclusion.Skipped,
    },
};

/**
 * Shape definition for a Gitea `CombinedStatus`.
 *
 * @category Internal
 */
export const giteaCombinedStatusShape = defineShape({
    /** `null` when the commit has no statuses. */
    statuses: nullableShape([
        {
            context: '',
            /** The combined status has a `state` of its own, but each status in it has `status`. */
            status: '',
            description: '',
            target_url: '',
        },
    ]),
});

/**
 * Shape definition for an issue from Gitea's `/repos/issues/search`.
 *
 * @category Internal
 */
export const giteaSearchedIssueShape = defineShape({
    number: 0,
    created_at: '',
    updated_at: '',
    repository: {
        owner: '',
        name: '',
    },
    pull_request: nullableShape({
        merged: false,
    }),
});

/**
 * An issue from Gitea's `/repos/issues/search`.
 *
 * @category Internal
 */
export type GiteaSearchedIssue = typeof giteaSearchedIssueShape.runtimeType;

/**
 * A raw Gitea commit status, from a `CombinedStatus`.
 *
 * @category Internal
 */
export type GiteaStatus = NonNullable<
    (typeof giteaCombinedStatusShape.runtimeType)['statuses']
>[number];

/**
 * Converts the statuses of a Gitea `CombinedStatus` to {@link Check} entries. Gitea already keeps
 * only the latest status per context. Unknown states count as neutral. A commit status has no start
 * time, and `ciRunId` stays `undefined` since a status's `target_url` holds a run's number in its
 * repo on some server versions, and its id on others.
 *
 * @category Internal
 */
export function mapGiteaChecks(statuses: ReadonlyArray<Readonly<GiteaStatus>>) {
    return statuses.map((entry): Check => {
        const outcome = check.isEnumValue(entry.status, GiteaStatusState)
            ? ciFieldsByGiteaState[entry.status]
            : {
                  status: CiStatus.Completed,
                  conclusion: CiConclusion.Neutral,
              };

        return {
            name: entry.context,
            workflowName: undefined,
            /** Gitea's API doesn't report which statuses branch protection requires. */
            isRequired: false,
            state: rollUpCheckState(outcome),
            ...outcome,
            description: entry.description,
            url: entry.target_url,
            startedAt: undefined,
            ciRunId: undefined,
        };
    });
}

function toSortValue(isoString: string) {
    return toTimestamp(createUtcFullDate(isoString));
}

const issueComparators: Readonly<
    Record<
        PullRequestSort,
        (first: Readonly<GiteaSearchedIssue>, second: Readonly<GiteaSearchedIssue>) => number
    >
> = {
    [PullRequestSort.CreatedAscending](first, second) {
        return toSortValue(first.created_at) - toSortValue(second.created_at);
    },
    [PullRequestSort.CreatedDescending](first, second) {
        return toSortValue(second.created_at) - toSortValue(first.created_at);
    },
    [PullRequestSort.UpdatedAscending](first, second) {
        return toSortValue(first.updated_at) - toSortValue(second.updated_at);
    },
    [PullRequestSort.UpdatedDescending](first, second) {
        return toSortValue(second.updated_at) - toSortValue(first.updated_at);
    },
};

/**
 * Sorts searched issues, since Gitea's search only returns newest first.
 *
 * @category Internal
 */
export function sortGiteaSearchedIssues(
    issues: ReadonlyArray<Readonly<GiteaSearchedIssue>>,
    sort: PullRequestSort,
) {
    return issues.toSorted(issueComparators[sort]);
}

/**
 * Builds the current user's review status from a pull request's reviews, which include Gitea's
 * review request rows.
 *
 * @category Internal
 */
export function mapGiteaViewerReviewStatus({
    pullRequest,
    reviews,
    viewerUsername,
    viewerTeamIds,
}: Readonly<{
    pullRequest: Readonly<typeof giteaPullRequestShape.runtimeType>;
    reviews: ReadonlyArray<Readonly<typeof giteaReviewShape.runtimeType>>;
    viewerUsername: string;
    viewerTeamIds: ReadonlyArray<number>;
}>) {
    const requests = reviews.filter((review) => review.state === GiteaReviewState.RequestReview);
    const request =
        requests.find((review) => review.user?.login === viewerUsername) ||
        requests.find((review) => review.team && viewerTeamIds.includes(review.team.id));
    const viewerReviews = reviews.filter((review) => review.user?.login === viewerUsername);
    /** The pending review has no `submittedAt`. */
    const latestReview = viewerReviews
        .flatMap((review) => {
            const mapped = mapGiteaReview(review);
            return mapped
                ? [
                      {
                          state: mapped.state,
                          submittedAt: mapped.submittedAt,
                          commitSha: mapped.commitSha,
                          isOnHead: review.commit_id === pullRequest.head.sha,
                      },
                  ]
                : [];
        })
        .at(-1);

    return createViewerReviewStatus({
        isAuthor: pullRequest.user?.login === viewerUsername,
        request: request
            ? {
                  team: request.team ? mapGiteaTeam(request.team) : undefined,
                  /** Gitea's API doesn't say whether a request came from CODEOWNERS. */
                  isCodeOwner: false,
                  requestedAt: createUtcFullDate(request.submitted_at),
              }
            : undefined,
        latestReview,
        hasPendingDraft: viewerReviews.some((review) => review.state === GiteaReviewState.Pending),
    });
}

/**
 * Applies the search filters Gitea's search can't, to pull requests already fetched. Whether the
 * current user is requested directly, or through one of their teams, comes from the pull request's
 * requested reviewers.
 *
 * @category Internal
 */
export function filterGiteaPullRequests({
    rawPullRequests,
    host,
    viewer,
    viewerTeamIds,
    filters: {isArchivedExcluded, isRequestedDirectly, not, ...mappedFilters},
}: Readonly<{
    rawPullRequests: ReadonlyArray<Readonly<typeof giteaPullRequestDetailsShape.runtimeType>>;
    host: string;
    viewer: Readonly<ForgeUser>;
    /** Needed for `not.isReviewRequested`. */
    viewerTeamIds: ReadonlyArray<number>;
    filters: Readonly<
        Pick<
            SearchPullRequestsParams,
            | 'isDraft'
            | 'hasAssignees'
            | 'repos'
            | 'excludedRepos'
            | 'isArchivedExcluded'
            | 'isRequestedDirectly'
            | 'not'
        >
    >;
}>) {
    return filterPullRequests({
        pullRequests: rawPullRequests.map((rawPullRequest) => {
            return {
                ...mapGiteaPullRequest(rawPullRequest, host),
                rawPullRequest,
            };
        }),
        filters: {
            ...mappedFilters,
            not: {
                isAuthored: not?.isAuthored,
                isAssigned: not?.isAssigned,
            },
        },
        viewer,
    })
        .map(({rawPullRequest}) => rawPullRequest)
        .filter((rawPullRequest) => {
            const isRequestedFromViewer = !!rawPullRequest.requested_reviewers?.some((user) => {
                return user.login === viewer.username;
            });
            return (
                (!isArchivedExcluded || !rawPullRequest.base.repo.archived) &&
                (!isRequestedDirectly || isRequestedFromViewer) &&
                (!not?.isReviewRequested ||
                    !(
                        isRequestedFromViewer ||
                        rawPullRequest.requested_reviewers_teams?.some((team) => {
                            return viewerTeamIds.includes(team.id);
                        })
                    ))
            );
        });
}
