import {defineShape, enumShape, optionalShape} from 'object-shape-tester';

/**
 * How an author relates to the repo they wrote in. Only the most specific role that applies is
 * reported.
 *
 * @category Internal
 */
export enum AuthorRole {
    /** Owns the repo, or is the only member of the user namespace that holds it. */
    Owner = 'owner',
    /** Belongs to the organization or group that owns the repo, without owning it. */
    Member = 'member',
    /** Was given access to the repo directly, without belonging to its organization. */
    Collaborator = 'collaborator',
    /**
     * Has had a commit merged into the repo before, without any access to it. Only GitHub reports
     * this: nothing on GitLab, Gitea, or Forgejo says who has contributed before.
     */
    Contributor = 'contributor',
    /** No relationship to the repo, including users who are about to contribute for the first time. */
    None = 'none',
}

/**
 * Shape definition for the field that `PullRequestInclude.AuthorRoles` and
 * `ItemInclude.AuthorRoles` add.
 *
 * @category Internal
 */
export const authorRoleFieldsShape = defineShape({
    /**
     * `undefined` when the item has no author (the account was deleted), or when the forge can't
     * say. On GitHub that is a mannequin, a placeholder for an account that was imported. On Gitea
     * and Forgejo that is a user whose access the current user isn't allowed to look up.
     */
    authorRole: optionalShape(enumShape(AuthorRole), {
        alsoUndefined: true,
    }),
});

/**
 * The field that the author role includes add.
 *
 * @category Internal
 */
export type AuthorRoleFields = typeof authorRoleFieldsShape.runtimeType;
