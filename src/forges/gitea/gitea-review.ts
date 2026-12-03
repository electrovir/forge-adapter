import {createUtcFullDate, toTimestamp} from 'date-vir';
import {defineShape, enumShape, nullableShape, optionalShape} from 'object-shape-tester';
import {type IssueComment} from '../../data/issue-comment.js';
import {ReviewState, ReviewVerdict, type Review, type ReviewComment} from '../../data/review.js';
import {giteaUserShape, mapGiteaUser} from './gitea-pull-request.js';

/**
 * Gitea's `PullReview` `state` values.
 *
 * @category Internal
 */
export enum GiteaReviewState {
    Pending = 'PENDING',
    Approved = 'APPROVED',
    RequestChanges = 'REQUEST_CHANGES',
    Comment = 'COMMENT',
    /** Not a review: an open request for one, from a user or a team. */
    RequestReview = 'REQUEST_REVIEW',
}

const reviewStatesByGiteaState: Readonly<Record<GiteaReviewState, ReviewState | undefined>> = {
    [GiteaReviewState.Pending]: ReviewState.Pending,
    [GiteaReviewState.Approved]: ReviewState.Approved,
    [GiteaReviewState.RequestChanges]: ReviewState.ChangesRequested,
    [GiteaReviewState.Comment]: ReviewState.Commented,
    [GiteaReviewState.RequestReview]: undefined,
};

/**
 * Maps this package's {@link ReviewVerdict} to the review `event` Gitea accepts.
 *
 * @category Internal
 */
export const giteaReviewEvents: Readonly<Record<ReviewVerdict, GiteaReviewState>> = {
    [ReviewVerdict.Approve]: GiteaReviewState.Approved,
    [ReviewVerdict.RequestChanges]: GiteaReviewState.RequestChanges,
    [ReviewVerdict.Comment]: GiteaReviewState.Comment,
};

/**
 * Gitea and Forgejo reject a review with a blank body unless it's an approval or, on some servers,
 * has file comments. This invisible body fills in when the caller gives none, since Go's
 * `strings.TrimSpace` doesn't count it as blank, and maps back to `''`.
 *
 * @category Internal
 */
export const giteaReviewBodyPlaceholder = '\u200B';

/**
 * Shape definition for a Gitea `PullReview`.
 *
 * @category Internal
 */
export const giteaReviewShape = defineShape({
    id: 0,
    /** `null` for team review requests. */
    user: nullableShape(giteaUserShape),
    team: nullableShape({
        id: 0,
        name: '',
    }),
    state: enumShape(GiteaReviewState),
    body: '',
    commit_id: '',
    dismissed: false,
    /**
     * Whether an approval or change request counts toward branch protection. Also set on review
     * request rows for reviewers whose review would count.
     */
    official: false,
    /** Whether commits were pushed after the review. */
    stale: false,
    /** File comments in the review, including replies other users added to its threads. */
    comments_count: 0,
    /** When the review was created, even while it's pending. */
    submitted_at: '',
    /**
     * Bumped when the review is submitted or dismissed, and when a base branch change recalculates
     * which approvals are official. Missing on older servers.
     */
    updated_at: optionalShape('', {
        alsoUndefined: true,
    }),
    html_url: '',
});

/**
 * Shape definition for a Gitea `PullReviewComment`.
 *
 * @category Internal
 */
export const giteaReviewCommentShape = defineShape({
    id: 0,
    pull_request_review_id: 0,
    user: nullableShape(giteaUserShape),
    /** Set on the first comment of a resolved conversation. */
    resolver: nullableShape(giteaUserShape),
    path: '',
    /** The line on the new side of the diff. `0` for comments on the old side. */
    position: 0,
    /** The line on the old side of the diff. `0` for comments on the new side. */
    original_position: 0,
    /** How many more lines a multi-line comment covers after its first one. Forgejo only. */
    extra_lines_count: optionalShape(0, {
        alsoUndefined: true,
    }),
    diff_hunk: '',
    body: '',
    html_url: '',
    created_at: '',
});

/**
 * Shape definition for a Gitea issue `Comment`.
 *
 * @category Internal
 */
export const giteaIssueCommentShape = defineShape({
    id: 0,
    user: nullableShape(giteaUserShape),
    body: '',
    html_url: '',
    created_at: '',
});

/**
 * Converts a Gitea `PullReview` to a {@link Review}. Resolves to `undefined` for review requests.
 *
 * @category Internal
 */
export function mapGiteaReview(review: Readonly<typeof giteaReviewShape.runtimeType>) {
    const state = review.dismissed ? ReviewState.Dismissed : reviewStatesByGiteaState[review.state];

    if (!state) {
        return undefined;
    }

    return {
        id: String(review.id),
        author: review.user ? mapGiteaUser(review.user) : undefined,
        state,
        commitSha: review.commit_id || undefined,
        body: review.body === giteaReviewBodyPlaceholder ? '' : review.body,
        url: review.html_url,
        /**
         * Gitea's `submitted_at` is when the pending review was created. `updated_at` is closer to
         * the submission, except that dismissing a review bumps it.
         */
        submittedAt:
            state === ReviewState.Pending
                ? undefined
                : createUtcFullDate(
                      (!review.dismissed && review.updated_at) || review.submitted_at,
                  ),
    } satisfies Review;
}

/**
 * The last line a review comment covers on the new side of the diff, or `undefined` for comments on
 * the old side.
 *
 * @category Internal
 */
export function getGiteaCommentLine(
    comment: Readonly<
        Pick<typeof giteaReviewCommentShape.runtimeType, 'position' | 'extra_lines_count'>
    >,
) {
    return comment.position ? comment.position + (comment.extra_lines_count ?? 0) : undefined;
}

/**
 * Orders items oldest comment first, then by comment id, since Gitea lists a review's comments in
 * an order that varies between requests.
 *
 * @category Internal
 */
export function sortGiteaReviewComments<Item>({
    items,
    toComment,
}: Readonly<{
    items: ReadonlyArray<Item>;
    toComment: (
        item: Item,
    ) => Readonly<Pick<typeof giteaReviewCommentShape.runtimeType, 'id' | 'created_at'>>;
}>) {
    return items.toSorted((first, second) => {
        const firstComment = toComment(first);
        const secondComment = toComment(second);

        return (
            toTimestamp(createUtcFullDate(firstComment.created_at)) -
                toTimestamp(createUtcFullDate(secondComment.created_at)) ||
            firstComment.id - secondComment.id
        );
    });
}

/**
 * Converts a Gitea `PullReviewComment` to a {@link ReviewComment}.
 *
 * @category Internal
 */
export function mapGiteaReviewComment(
    comment: Readonly<typeof giteaReviewCommentShape.runtimeType>,
) {
    return {
        id: String(comment.id),
        path: comment.path,
        line: getGiteaCommentLine(comment),
        isOutdated: false,
        body: comment.body,
        url: comment.html_url,
    } satisfies ReviewComment;
}

/**
 * Converts a Gitea issue `Comment` to an {@link IssueComment}.
 *
 * @category Internal
 */
export function mapGiteaIssueComment(comment: Readonly<typeof giteaIssueCommentShape.runtimeType>) {
    return {
        id: String(comment.id),
        author: comment.user ? mapGiteaUser(comment.user) : undefined,
        body: comment.body,
        url: comment.html_url,
        createdAt: createUtcFullDate(comment.created_at),
    } satisfies IssueComment;
}
