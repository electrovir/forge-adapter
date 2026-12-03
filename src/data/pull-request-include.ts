import {
    getObjectTypedKeys,
    mapEnumToObject,
    omitObjectKeys,
    type IsNever,
    type UnionToIntersection,
} from '@augment-vir/common';
import {fullDateShape} from 'date-vir';
import {defineShape, exactShape, intersectShape, optionalShape} from 'object-shape-tester';
import {authorRoleFieldsShape} from './author-role.js';
import {checkSummaryShape} from './check-summary.js';
import {nonNegativeIntegerShape} from './integer-shapes.js';
import {mergeStatusShape} from './merge-status.js';
import {pullRequestShape, type PullRequest} from './pull-request.js';
import {reviewGateShape} from './review-gate.js';
import {reviewRequestShape} from './review-request.js';
import {threadCountsShape} from './review-thread.js';
import {reviewShape} from './review.js';
import {viewerReviewStatusShape} from './viewer-review-status.js';

/**
 * Extra fields that `listPullRequests` and `searchPullRequests` add to each pull request when
 * selected in their `include` param. `getPullRequestDetails` includes all of them except
 * {@link PullRequestInclude.AuthorRoles}, which it takes through its own `include` param. Each costs
 * extra requests, which scale differently per forge:
 *
 * - GitHub: every include is a follow-up GraphQL query for each page of results, split into batches
 *   of pull requests. Merge status and reviews use smaller batches than the others.
 * - GitLab: checks, reviews, threads, diff stats, and merge status share one extra GraphQL query per
 *   page, so selecting more of them adds nothing. Ready-at is separate.
 * - Gitea and Forgejo: includes are REST requests per pull request, so they grow with the page size.
 *
 * @category Internal
 */
export enum PullRequestInclude {
    /**
     * Adds `checkSummary`.
     *
     * - GitHub: the first run, here and for {@link PullRequestInclude.MergeStatus}, also lists the
     *   checks of each pull request with failing or pending checks. That listing is cached across
     *   calls.
     * - GitLab: a pipeline with many jobs needs extra REST requests to page through them.
     * - Gitea and Forgejo: one request per pull request.
     */
    Checks = 'checks',
    /**
     * Adds `reviewRequests`, `latestVerdicts`, `viewerReviewStatus`, and `reviewGate`.
     *
     * Each review request also gets `requestedBy` and `requestedAt`.
     *
     * - GitHub: adds a timeline connection to the query for each batch.
     * - GitLab: also reads the current user once. Community Edition's GraphQL lacks the approval
     *   fields, so there they come from REST `/approvals`, one extra request per merge request.
     *   Each merge request that has review requests also costs one request for its activity notes,
     *   which give `requestedBy` and `requestedAt`.
     * - Gitea and Forgejo: one request per pull request, plus one read of the current user's teams
     *   when any pull request has a team review request, plus one read of the timeline.
     */
    Reviews = 'reviews',
    /**
     * Adds `threadCounts`.
     *
     * - GitHub: pull requests with more threads than one query returns need extra requests.
     * - Gitea and Forgejo: one request per review that has comments.
     */
    Threads = 'threads',
    /**
     * Adds `diffStats` and `commitCount`.
     *
     * - Gitea: two requests per pull request, because its list leaves out the diff stats.
     * - Forgejo: one request per pull request, for `commitCount` only.
     * - Gitea and Forgejo: `commitCount` is `undefined` when the server's `/pulls/{n}/commits`
     *   answers 500, as it does for a pull request closed without merging after its head branch was
     *   deleted.
     */
    DiffStats = 'diff-stats',
    /**
     * Adds `mergeStatus`.
     *
     * - GitHub: shares the check listing described on {@link PullRequestInclude.Checks}.
     * - Gitea and Forgejo: one request per distinct base branch, plus a read of the branch's
     *   protection rules when the current user is an admin. A protected base branch also costs a
     *   reviews request and a statuses request per pull request.
     */
    MergeStatus = 'merge-status',
    /**
     * Adds `markedReadyAt`.
     *
     * - GitLab: at least one request per pull request, reading its activity notes newest first until
     *   the ready note turns up.
     * - Gitea and Forgejo: one request per pull request for its timeline, plus one more for every
     *   page of events.
     */
    ReadyAt = 'ready-at',
    /**
     * Adds `authorRole` to the pull request. Review and comment lists take
     * `ItemInclude.AuthorRoles` for the same field.
     *
     * - GitHub: free.
     * - GitLab: one request per distinct author, cached by the forge across calls.
     * - Gitea and Forgejo: one to three requests per distinct author, cached the same way.
     */
    AuthorRoles = 'author-roles',
}

/**
 * Shape definition for {@link DiffStats}.
 *
 * @category Internal
 */
export const diffStatsShape = defineShape({
    additions: nonNegativeIntegerShape(),
    deletions: nonNegativeIntegerShape(),
    changedFiles: nonNegativeIntegerShape(),
});

/**
 * How big a pull request's diff is.
 *
 * @category Internal
 */
export type DiffStats = typeof diffStatsShape.runtimeType;

/**
 * Shape definitions for the fields that each {@link PullRequestInclude} adds.
 *
 * @category Internal
 */
export const pullRequestIncludeShapes = {
    [PullRequestInclude.Checks]: defineShape({
        /** Checks on the head commit, minus any in the call's `ignoredCheckNames`. */
        checkSummary: checkSummaryShape,
    }),
    [PullRequestInclude.Reviews]: defineShape({
        /**
         * Requests that haven't been answered yet: a reviewer drops out once they review, until
         * they're requested again. Teams only come from GitHub, Gitea, and Forgejo.
         */
        reviewRequests: [
            reviewRequestShape,
        ],
        /** Same as `GitForge.getLatestVerdicts`. */
        latestVerdicts: [
            reviewShape,
        ],
        viewerReviewStatus: viewerReviewStatusShape,
        reviewGate: reviewGateShape,
    }),
    [PullRequestInclude.Threads]: defineShape({
        /**
         * Forgejo makes every review one thread, so a review with several file comments counts
         * once.
         */
        threadCounts: threadCountsShape,
    }),
    [PullRequestInclude.DiffStats]: defineShape({
        /**
         * `undefined` when the forge can't compute it, such as Gitea and Forgejo for pull requests
         * pushed with AGit.
         */
        diffStats: optionalShape(diffStatsShape, {
            alsoUndefined: true,
        }),
        /** `undefined` when the forge doesn't report it. */
        commitCount: optionalShape(nonNegativeIntegerShape(), {
            alsoUndefined: true,
        }),
    }),
    [PullRequestInclude.MergeStatus]: defineShape({
        mergeStatus: mergeStatusShape,
    }),
    [PullRequestInclude.ReadyAt]: defineShape({
        /**
         * When the pull request last went from draft to ready for review, even if it's a draft
         * again since. `undefined` when it never was a draft, or the forge has no record of the
         * change. Gitea and Forgejo mark drafts with a title prefix, so this is the last title edit
         * that removed `WIP:` or `[WIP]`; a server configured with other prefixes isn't detected.
         * GitLab reports it only as English activity text, which this parses.
         */
        markedReadyAt: optionalShape(fullDateShape, {
            alsoUndefined: true,
        }),
    }),
    [PullRequestInclude.AuthorRoles]: authorRoleFieldsShape,
};

/**
 * The fields that each {@link PullRequestInclude} adds.
 *
 * @category Internal
 */
export type PullRequestIncludeFields = {
    [Include in PullRequestInclude]: (typeof pullRequestIncludeShapes)[Include]['runtimeType'];
};

/**
 * Shape definition for {@link PullRequestIncludeSelection}.
 *
 * @category Internal
 */
export const pullRequestIncludeSelectionShape = defineShape(
    mapEnumToObject(PullRequestInclude, () => {
        return optionalShape(exactShape(true), {
            alsoUndefined: true,
        });
    }),
);

/**
 * Which {@link PullRequestInclude} fields to add, such as `{[PullRequestInclude.Checks]: true}`.
 *
 * @category Internal
 */
export type PullRequestIncludeSelection = typeof pullRequestIncludeSelectionShape.runtimeType;

/**
 * The {@link PullRequestInclude} members that `Selection` sets to `true`. A member typed `true |
 * undefined` isn't guaranteed, so it's left out.
 *
 * @category Internal
 */
export type SelectedPullRequestInclude<Selection extends Readonly<PullRequestIncludeSelection>> = {
    [Include in keyof Selection]: Selection[Include] extends true ? Include : never;
}[keyof Selection] &
    PullRequestInclude;

/**
 * A {@link PullRequest} with the fields that `Selection` includes, such as `PullRequest &
 * {checkSummary: CheckSummary}` for `{[PullRequestInclude.Checks]: true}`.
 *
 * @category Internal
 */
export type IncludedPullRequest<Selection extends Readonly<PullRequestIncludeSelection>> =
    IsNever<SelectedPullRequestInclude<Selection>> extends true
        ? PullRequest
        : PullRequest &
              UnionToIntersection<PullRequestIncludeFields[SelectedPullRequestInclude<Selection>]>;

/**
 * A {@link PullRequest} with every {@link PullRequestInclude} field except
 * {@link PullRequestInclude.AuthorRoles}, which costs extra requests on most forges.
 *
 * @category Internal
 */
export type FullPullRequest = IncludedPullRequest<
    Record<Exclude<PullRequestInclude, PullRequestInclude.AuthorRoles>, true>
>;

/**
 * Shape definition for {@link FullPullRequest}.
 *
 * @category Internal
 */
export const fullPullRequestShape = intersectShape(
    pullRequestShape,
    pullRequestIncludeShapes[PullRequestInclude.Checks],
    pullRequestIncludeShapes[PullRequestInclude.Reviews],
    pullRequestIncludeShapes[PullRequestInclude.Threads],
    pullRequestIncludeShapes[PullRequestInclude.DiffStats],
    pullRequestIncludeShapes[PullRequestInclude.MergeStatus],
    pullRequestIncludeShapes[PullRequestInclude.ReadyAt],
);

/**
 * What a forge's `listPullRequests` and `searchPullRequests` implementations return: a
 * {@link PullRequest} with any of the {@link PullRequestInclude} fields. Set every field of each
 * selected include, even when its value is `undefined`. Unselected ones may be set too, such as
 * when the forge gets them for free, and are removed by {@link selectIncludedFields}.
 *
 * @category Internal
 */
export type PullRequestWithAnyIncludes = PullRequest &
    Partial<UnionToIntersection<PullRequestIncludeFields[PullRequestInclude]>>;

/**
 * Removes the {@link PullRequestInclude} fields that `selection` doesn't select, so a pull request's
 * runtime fields match {@link IncludedPullRequest}.
 *
 * @category Internal
 */
export function selectIncludedFields<
    const Selection extends Readonly<PullRequestIncludeSelection>,
>({
    pullRequest,
    selection,
}: Readonly<{
    /** Must already have every field that `selection` selects. */
    pullRequest: Readonly<PullRequestWithAnyIncludes>;
    selection: Selection | undefined;
}>): IncludedPullRequest<Selection> {
    const unselectedKeys = getObjectTypedKeys(pullRequestIncludeShapes)
        .filter((include) => !selection?.[include])
        .flatMap((include) => getObjectTypedKeys(pullRequestIncludeShapes[include].default));

    return omitObjectKeys(
        pullRequest,
        unselectedKeys,
    ) satisfies Readonly<PullRequest> as IncludedPullRequest<Selection>;
}
