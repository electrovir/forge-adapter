import {fullDateShape} from 'date-vir';
import {defineShape, optionalShape} from 'object-shape-tester';
import {forgeUserShape} from './forge-user.js';

/**
 * Shape definition for {@link IssueComment}.
 *
 * @category Internal
 */
export const issueCommentShape = defineShape({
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
});

/**
 * A comment in a pull request's conversation, not attached to any file or review.
 *
 * @category Internal
 */
export type IssueComment = typeof issueCommentShape.runtimeType;
