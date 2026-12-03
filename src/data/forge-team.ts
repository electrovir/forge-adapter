import {defineShape, optionalShape} from 'object-shape-tester';

/**
 * Shape definition for {@link ForgeTeam}.
 *
 * @category Internal
 */
export const forgeTeamShape = defineShape({
    /** What the forge's API takes to name the team, such as in `requestReviewers`'s `teamSlugs`. */
    slug: '',
    /** The team's display name. `undefined` when the forge doesn't report one apart from `slug`. */
    name: optionalShape('', {
        alsoUndefined: true,
    }),
    /** `undefined` when the forge doesn't give teams avatars, such as Gitea and Forgejo. */
    avatarUrl: optionalShape('', {
        alsoUndefined: true,
    }),
    /** The team's web page. `undefined` when the forge doesn't report one. */
    webUrl: optionalShape('', {
        alsoUndefined: true,
    }),
});

/**
 * A team in an organization. GitLab has no teams, so it never reports one.
 *
 * @category Internal
 */
export type ForgeTeam = typeof forgeTeamShape.runtimeType;
