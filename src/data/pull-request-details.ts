import {defineShape} from 'object-shape-tester';
import {type AuthorRoleFields} from './author-role.js';
import {checkShape, type Check} from './check-summary.js';
import {
    type IncludedPullRequestComment,
    type IncludedReview,
    type IncludedReviewThread,
    type IsItemIncluded,
    type ItemInclude,
    type ItemIncludeSelection,
    type PullRequestCommentWithAnyIncludes,
    type ReviewThreadWithAnyIncludes,
} from './item-include.js';
import {fullPullRequestShape, type FullPullRequest} from './pull-request-include.js';
import {pullRequestCommentShape, reviewThreadShape} from './review-thread.js';
import {reviewShape} from './review.js';

/**
 * Shape definition for {@link PullRequestDetails} with no {@link ItemInclude} selected.
 *
 * @category Internal
 */
export const pullRequestDetailsShape = defineShape({
    /** With every `PullRequestInclude` field except `AuthorRoles`. */
    pullRequest: fullPullRequestShape,
    /** Every check on the head commit, with re-runs collapsed to their latest result. */
    checks: [
        checkShape,
    ],
    /** Every review, oldest first, including the current user's pending review. */
    reviews: [
        reviewShape,
    ],
    threads: [
        reviewThreadShape,
    ],
    /** The conversation, oldest first. */
    comments: [
        pullRequestCommentShape,
    ],
});

/**
 * Everything a pull request dashboard or pane shows, in one call. `Selection` adds
 * {@link ItemInclude} fields throughout: `authorRole` on the pull request, its reviews, and every
 * comment, and `users` on every reaction.
 *
 * @category Internal
 */
export type PullRequestDetails<
    Selection extends Readonly<ItemIncludeSelection> = Readonly<ItemIncludeSelection>,
> = {
    pullRequest: IsItemIncluded<Selection, ItemInclude.AuthorRoles> extends true
        ? FullPullRequest & AuthorRoleFields
        : FullPullRequest;
    checks: Check[];
    reviews: IncludedReview<Selection>[];
    threads: IncludedReviewThread<Selection>[];
    comments: IncludedPullRequestComment<Selection>[];
};

/**
 * What a forge's `getPullRequestDetails` implementation returns: details with any
 * {@link ItemInclude} fields.
 *
 * @category Internal
 */
export type PullRequestDetailsWithAnyIncludes = Omit<
    PullRequestDetails,
    'pullRequest' | 'reviews' | 'threads' | 'comments'
> & {
    pullRequest: FullPullRequest & Partial<AuthorRoleFields>;
    reviews: ReadonlyArray<IncludedReview<Record<ItemInclude.AuthorRoles, true>>>;
    threads: ReadonlyArray<ReviewThreadWithAnyIncludes>;
    comments: ReadonlyArray<PullRequestCommentWithAnyIncludes>;
};
