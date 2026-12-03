import {fullDateShape, isDateAfter} from 'date-vir';
import {defineShape, enumShape, optionalShape} from 'object-shape-tester';
import {forgeTeamShape} from './forge-team.js';
import {ReviewState} from './review.js';

/**
 * The one thing a dashboard should say about the current user's review of a pull request.
 *
 * @category Internal
 */
export enum ViewerReviewAction {
    /** The current user opened the pull request. */
    Author = 'author',
    ReviewRequested = 'review-requested',
    /** Review requested again after the current user's latest review. */
    ReReviewRequested = 're-review-requested',
    /** The current user has an unsubmitted review. */
    DraftInProgress = 'draft-in-progress',
    /** The current user requested changes and is waiting on the author. */
    ChangesRequested = 'changes-requested',
    Approved = 'approved',
    /** Approved, but commits were pushed after the approval. */
    ApprovedOutdated = 'approved-outdated',
    Commented = 'commented',
    /** The current user's latest review was dismissed. */
    Dismissed = 'dismissed',
    NotInvolved = 'not-involved',
}

/**
 * Shape definition for {@link ViewerReviewStatus}.
 *
 * @category Internal
 */
export const viewerReviewStatusShape = defineShape({
    /** The open request for the current user's review. */
    request: optionalShape(
        defineShape({
            /** Set when the request went to one of the current user's teams instead of to them. */
            team: optionalShape(forgeTeamShape, {
                alsoUndefined: true,
            }),
            /** `true` when the request came from a CODEOWNERS rule. */
            isCodeOwner: false,
            /** `undefined` when the forge no longer reports when the request was made. */
            requestedAt: optionalShape(fullDateShape, {
                alsoUndefined: true,
            }),
            isReRequest: false,
        }),
        {
            alsoUndefined: true,
        },
    ),
    /**
     * The current user's latest review, which is their unsubmitted review when they have one.
     * Comment-only reviews that just reply to an existing thread are skipped, since GitHub records
     * every thread reply as a review.
     */
    latestReview: optionalShape(
        defineShape({
            state: enumShape(ReviewState),
            /** `undefined` while the review is pending. */
            submittedAt: optionalShape(fullDateShape, {
                alsoUndefined: true,
            }),
            commitSha: optionalShape('', {
                alsoUndefined: true,
            }),
            /** `true` when the review was left on the pull request's current head commit. */
            isOnHead: false,
        }),
        {
            alsoUndefined: true,
        },
    ),
    hasPendingDraft: false,
    action: enumShape(ViewerReviewAction),
});

/**
 * Where the current user stands on reviewing a pull request.
 *
 * @category Internal
 */
export type ViewerReviewStatus = typeof viewerReviewStatusShape.runtimeType;

const latestReviewActions: Readonly<
    Record<ReviewState, (isOnHead: boolean) => ViewerReviewAction>
> = {
    [ReviewState.Pending]() {
        return ViewerReviewAction.DraftInProgress;
    },
    [ReviewState.Approved](isOnHead) {
        return isOnHead ? ViewerReviewAction.Approved : ViewerReviewAction.ApprovedOutdated;
    },
    [ReviewState.ChangesRequested]() {
        return ViewerReviewAction.ChangesRequested;
    },
    [ReviewState.Commented]() {
        return ViewerReviewAction.Commented;
    },
    [ReviewState.Dismissed]() {
        return ViewerReviewAction.Dismissed;
    },
};

/**
 * Builds a {@link ViewerReviewStatus} from what the forge reports.
 *
 * @category Util
 */
export function createViewerReviewStatus({
    isAuthor,
    request,
    latestReview,
    hasPendingDraft,
}: Readonly<{
    isAuthor: boolean;
    request: Readonly<Omit<NonNullable<ViewerReviewStatus['request']>, 'isReRequest'>> | undefined;
    latestReview: Readonly<NonNullable<ViewerReviewStatus['latestReview']>> | undefined;
    hasPendingDraft: boolean;
}>) {
    /**
     * Submitting a review clears its request, so a request that's still open after a review was
     * made after it, unless that review is still pending. The time comparison only matters when the
     * forge reports the request time.
     */
    const isReRequest = !!(
        request &&
        latestReview &&
        latestReview.state !== ReviewState.Pending &&
        (!request.requestedAt ||
            !latestReview.submittedAt ||
            isDateAfter({
                fullDate: request.requestedAt,
                relativeTo: latestReview.submittedAt,
            }))
    );

    const requestAction = isReRequest
        ? ViewerReviewAction.ReReviewRequested
        : ViewerReviewAction.ReviewRequested;

    const action = isAuthor
        ? ViewerReviewAction.Author
        : hasPendingDraft
          ? ViewerReviewAction.DraftInProgress
          : request
            ? requestAction
            : latestReview
              ? latestReviewActions[latestReview.state](latestReview.isOnHead)
              : ViewerReviewAction.NotInvolved;

    return {
        request: request
            ? {
                  ...request,
                  isReRequest,
              }
            : undefined,
        latestReview,
        hasPendingDraft,
        action,
    };
}
