// cspell:words unresolve

import {fullDateShape} from 'date-vir';
import {defineShape, optionalShape} from 'object-shape-tester';
import {forgeUserShape} from './forge-user.js';
import {nonNegativeIntegerShape} from './integer-shapes.js';
import {reactionGroupShape} from './reaction.js';

/**
 * Shape definition for {@link PullRequestComment}.
 *
 * @category Internal
 */
export const pullRequestCommentShape = defineShape({
    /** Opaque. Only pass it back to the same forge. */
    id: '',
    /** `undefined` when the account was deleted. */
    author: optionalShape(forgeUserShape, {
        alsoUndefined: true,
    }),
    /** Raw markdown. */
    body: '',
    /** The comment's web page. */
    url: '',
    createdAt: fullDateShape,
    /**
     * Only reactions that at least one user left. `users` is added only by
     * `ItemInclude.ReactionUsers`.
     */
    reactions: [
        reactionGroupShape,
    ],
});

/**
 * A comment in a pull request's conversation or in a review thread, with its reactions.
 *
 * @category Internal
 */
export type PullRequestComment = typeof pullRequestCommentShape.runtimeType;

/**
 * Shape definition for {@link ReviewThread}.
 *
 * @category Internal
 */
export const reviewThreadShape = defineShape({
    /** Opaque. Only pass it back to the same forge. */
    id: '',
    path: '',
    /**
     * `undefined` for whole-file threads and for threads whose line no longer exists. Use
     * `isFileLevel` to tell them apart.
     */
    line: optionalShape(0, {
        alsoUndefined: true,
    }),
    /**
     * `true` for a thread left on the whole file instead of on a line. Always `false` on Gitea and
     * Forgejo, which can't create or represent whole-file comments.
     */
    isFileLevel: false,
    isResolved: false,
    /** `true` when the code the thread was left on has since changed. */
    isOutdated: false,
    /** Whether the current user can resolve the thread, or unresolve it when it's resolved. */
    canToggleResolved: false,
    /** The diff around the thread's line. Empty when the forge doesn't provide one. */
    diffHunk: '',
    /** Oldest first. */
    comments: [
        pullRequestCommentShape,
    ],
});

/**
 * A conversation attached to a line or file in a pull request's diff.
 *
 * @category Internal
 */
export type ReviewThread = typeof reviewThreadShape.runtimeType;

/**
 * Shape definition for {@link ThreadCounts}.
 *
 * @category Internal
 */
export const threadCountsShape = defineShape({
    resolved: nonNegativeIntegerShape(),
    /**
     * Threads that can be resolved. GitLab leaves out plain conversation comments, which it can't
     * resolve.
     */
    total: nonNegativeIntegerShape(),
});

/**
 * How many of a pull request's review threads are resolved.
 *
 * @category Internal
 */
export type ThreadCounts = typeof threadCountsShape.runtimeType;

/**
 * Counts {@link ThreadCounts} from every review thread on a pull request.
 *
 * @category Util
 */
export function countThreads(threads: ReadonlyArray<Readonly<Pick<ReviewThread, 'isResolved'>>>) {
    return {
        resolved: threads.filter((thread) => thread.isResolved).length,
        total: threads.length,
    };
}
