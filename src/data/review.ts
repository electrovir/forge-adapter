import {fullDateShape} from 'date-vir';
import {defineShape, enumShape, optionalShape} from 'object-shape-tester';
import {forgeUserShape} from './forge-user.js';
import {positiveIntegerShape} from './integer-shapes.js';

/**
 * The states a pull request review can be in.
 *
 * @category Internal
 */
export enum ReviewState {
    /** Started but not submitted yet. Only its author can see it. */
    Pending = 'pending',
    Approved = 'approved',
    ChangesRequested = 'changes-requested',
    Commented = 'commented',
    /** An approval or change request that a maintainer dismissed. */
    Dismissed = 'dismissed',
}

/**
 * What a submitted review tells the pull request's author.
 *
 * @category Internal
 */
export enum ReviewVerdict {
    Approve = 'approve',
    RequestChanges = 'request-changes',
    Comment = 'comment',
}

/**
 * Shape definition for {@link Review}.
 *
 * @category Internal
 */
export const reviewShape = defineShape({
    /** Opaque. Only pass it back to the same forge. */
    id: '',
    /** `undefined` when the account was deleted. */
    author: optionalShape(forgeUserShape, {
        alsoUndefined: true,
    }),
    state: enumShape(ReviewState),
    /** The commit the review was left on. `undefined` when the forge no longer has that commit. */
    commitSha: optionalShape('', {
        alsoUndefined: true,
    }),
    /** Raw markdown. Empty when the review has no summary. */
    body: '',
    /** The review's web page. */
    url: '',
    /** `undefined` while the review is pending. */
    submittedAt: optionalShape(fullDateShape, {
        alsoUndefined: true,
    }),
});

/**
 * A pull request review.
 *
 * @category Internal
 */
export type Review = typeof reviewShape.runtimeType;

/**
 * Shape definition for {@link ReviewComment}.
 *
 * @category Internal
 */
export const reviewCommentShape = defineShape({
    /** Opaque. Only pass it back to the same forge. */
    id: '',
    path: '',
    /**
     * `undefined` for whole-file comments. When {@link ReviewComment.isOutdated} is `true`, this is
     * the line in the commit the comment was left on, not in the pull request's head.
     */
    line: optionalShape(0, {
        alsoUndefined: true,
    }),
    /**
     * `true` when the pull request's head no longer has the commented line. Only GitHub reports
     * this: Gitea, Forgejo, and GitLab always set `false`, because their APIs expose no per-comment
     * outdated flag.
     */
    isOutdated: false,
    /** Raw markdown. */
    body: '',
    /** The comment's web page. */
    url: '',
});

/**
 * A comment on a specific file, left as part of a review.
 *
 * @category Internal
 */
export type ReviewComment = typeof reviewCommentShape.runtimeType;

/**
 * Shape definition for {@link NewReviewComment}.
 *
 * @category Internal
 */
export const newReviewCommentShape = defineShape({
    path: '',
    /**
     * A line number in the file at the review's commit. Leave it out to comment on the whole file,
     * which needs `ForgeCapability.FileReviewComments`.
     */
    line: optionalShape(positiveIntegerShape(), {
        alsoUndefined: true,
    }),
    /** Raw markdown. */
    body: '',
});

/**
 * A new review comment on a single line, on the new side of the diff, or on a whole file when it
 * has no `line`.
 *
 * @category Internal
 */
export type NewReviewComment = typeof newReviewCommentShape.runtimeType;

const isVerdictState: Readonly<Record<ReviewState, boolean>> = {
    [ReviewState.Approved]: true,
    [ReviewState.ChangesRequested]: true,
    [ReviewState.Dismissed]: true,
    [ReviewState.Commented]: false,
    [ReviewState.Pending]: false,
};

/**
 * Each reviewer's latest approval or change request from a list of reviews given oldest first,
 * keeping that order. Comment-only and pending reviews are skipped since they don't change whether
 * a reviewer approved, and so are reviews whose author was deleted. A reviewer whose latest review
 * was dismissed has no verdict, even if an earlier review of theirs was an approval.
 *
 * @category Util
 */
export function pickLatestVerdicts<
    const SomeReview extends Readonly<Pick<Review, 'author' | 'state'>>,
>(reviews: ReadonlyArray<SomeReview>) {
    const latestByAuthor = reviews
        .filter((review) => isVerdictState[review.state])
        .reduce<Readonly<Record<string, SomeReview>>>((latest, review) => {
            return review.author
                ? {
                      ...latest,
                      [review.author.username]: review,
                  }
                : latest;
        }, {});

    return reviews.filter((review) => {
        return (
            review.author &&
            review.state !== ReviewState.Dismissed &&
            latestByAuthor[review.author.username] === review
        );
    });
}
