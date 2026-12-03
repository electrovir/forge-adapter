import {fullDateShape} from 'date-vir';
import {defineShape, optionalShape} from 'object-shape-tester';
import {forgeTeamShape} from './forge-team.js';
import {forgeUserShape} from './forge-user.js';

/**
 * Shape definition for {@link ReviewRequest}.
 *
 * @category Internal
 */
export const reviewRequestShape = defineShape({
    /** `undefined` when the request is for a team. */
    user: optionalShape(forgeUserShape, {
        alsoUndefined: true,
    }),
    /** `undefined` when the request is for a user. Always `undefined` on GitLab, which has no teams. */
    team: optionalShape(forgeTeamShape, {
        alsoUndefined: true,
    }),
    /**
     * Who asked for the review. `undefined` when the account was deleted, the request came from a
     * CODEOWNERS rule or an automatic assignment that no user made, or the forge no longer has the
     * history of the request: GitHub only keeps its recent timeline events, and GitLab and Gitea
     * read it from activity notes and timeline entries that can be missing.
     */
    requestedBy: optionalShape(forgeUserShape, {
        alsoUndefined: true,
    }),
    /** When the request was made. `undefined` in the same cases as `requestedBy`. */
    requestedAt: optionalShape(fullDateShape, {
        alsoUndefined: true,
    }),
});

/**
 * A review that's been requested and not yet given. A user request sets `user` and a team request
 * sets `team`; the shape doesn't enforce that only one is set.
 *
 * @category Internal
 */
export type ReviewRequest = typeof reviewRequestShape.runtimeType;
