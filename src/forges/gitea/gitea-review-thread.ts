import {assertWrap, check} from '@augment-vir/assert';
import {createUtcFullDate} from 'date-vir';
import {defineShape, nullableShape} from 'object-shape-tester';
import {Reaction, type ReactionGroup, type ReactionUsersFields} from '../../data/reaction.js';
import {type PullRequestComment, type ReviewThread} from '../../data/review-thread.js';
import {groupReactions} from '../group-reactions.js';
import {giteaUserShape, mapGiteaUser} from './gitea-pull-request.js';
import {
    getGiteaCommentLine,
    sortGiteaReviewComments,
    type giteaReviewCommentShape,
} from './gitea-review.js';

/**
 * Maps this package's {@link Reaction} to Gitea's reaction `content`.
 *
 * @category Internal
 */
export const giteaReactionContents: Readonly<Record<Reaction, string>> = {
    [Reaction.ThumbsUp]: '+1',
    [Reaction.ThumbsDown]: '-1',
    [Reaction.Laugh]: 'laugh',
    [Reaction.Hooray]: 'hooray',
    [Reaction.Confused]: 'confused',
    [Reaction.Heart]: 'heart',
    [Reaction.Rocket]: 'rocket',
    [Reaction.Eyes]: 'eyes',
};

/**
 * Shape definition for a Gitea `Reaction`.
 *
 * @category Internal
 */
export const giteaReactionShape = defineShape({
    user: nullableShape(giteaUserShape),
    content: '',
});

/**
 * A Gitea review comment with its reactions already fetched, since Gitea only lists reactions one
 * comment at a time.
 *
 * @category Internal
 */
export type GiteaReviewCommentWithReactions = {
    comment: Readonly<typeof giteaReviewCommentShape.runtimeType>;
    reactions: Array<ReactionGroup & ReactionUsersFields>;
};

/**
 * Groups a comment's reactions by kind, with the users who left each. Reactions outside
 * {@link Reaction}, which a server can allow, are left out.
 *
 * @category Internal
 */
export function mapGiteaReactions(
    reactions: ReadonlyArray<Readonly<typeof giteaReactionShape.runtimeType>>,
    viewerUsername: string,
) {
    return groupReactions({
        reactions: reactions.map((entry) => {
            return {
                key: entry.content,
                user: entry.user ? mapGiteaUser(entry.user) : undefined,
            };
        }),
        reactionKeys: giteaReactionContents,
        viewerUsername,
    });
}

/**
 * Converts a Gitea `PullReviewComment` to a {@link PullRequestComment}.
 *
 * @category Internal
 */
export function mapGiteaThreadComment({
    comment,
    reactions,
}: Readonly<GiteaReviewCommentWithReactions>) {
    return {
        id: String(comment.id),
        author: comment.user ? mapGiteaUser(comment.user) : undefined,
        body: comment.body,
        url: comment.html_url,
        createdAt: createUtcFullDate(comment.created_at),
        reactions,
    } satisfies PullRequestComment;
}

/**
 * Builds the opaque thread id from a thread's first comment.
 *
 * @category Internal
 */
export function createGiteaThreadId(comment: Readonly<typeof giteaReviewCommentShape.runtimeType>) {
    return `${comment.pull_request_review_id}/${comment.id}`;
}

/**
 * Reads the review id and first comment id back out of a thread id from {@link createGiteaThreadId}.
 *
 * @category Internal
 */
export function parseGiteaThreadId(threadId: string) {
    const parts = threadId.split('/');

    if (!check.isLengthExactly(parts, 2) || !parts.every((part) => /^\d+$/.test(part))) {
        throw new Error(
            `'${threadId}' isn't a Gitea review thread id. Get one from listReviewThreads.`,
        );
    }

    return {
        reviewId: parts[0],
        commentId: parts[1],
    };
}

/**
 * Groups review comments into threads the way the server's "Files changed" view does: every comment
 * on the same file and the same last line of the same side of the diff is one conversation. Gitea
 * groups across reviews, while Forgejo keeps each review's comments apart, which
 * `isThreadPerReview` picks. The first comment carries the thread's resolved state.
 *
 * @category Internal
 */
export function mapGiteaReviewThreads({
    comments,
    canToggleResolved,
    isThreadPerReview,
}: Readonly<{
    comments: ReadonlyArray<Readonly<GiteaReviewCommentWithReactions>>;
    canToggleResolved: boolean;
    isThreadPerReview: boolean;
}>) {
    const sortedComments = sortGiteaReviewComments({
        items: comments,
        toComment({comment}) {
            return comment;
        },
    });
    const groups = Map.groupBy(sortedComments, ({comment}) => {
        const extraLines = comment.extra_lines_count ?? 0;

        return [
            comment.path,
            /** Old side lines are negative, like the server's own `Line` column. */
            comment.position
                ? comment.position + extraLines
                : -(comment.original_position + extraLines),
            isThreadPerReview ? comment.pull_request_review_id : '',
        ].join('\n');
    });

    return [
        ...groups.values(),
    ].map((group): ReviewThread => {
        const first = assertWrap.isDefined(group[0]);

        return {
            id: createGiteaThreadId(first.comment),
            path: first.comment.path,
            line: getGiteaCommentLine(first.comment),
            isFileLevel: false,
            isResolved: !!first.comment.resolver,
            /** Gitea's API doesn't expose whether a comment's code has changed since. */
            isOutdated: false,
            canToggleResolved,
            diffHunk: first.comment.diff_hunk,
            comments: group.map(mapGiteaThreadComment),
        };
    });
}
