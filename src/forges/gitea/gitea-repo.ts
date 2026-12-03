import {defineShape, intersectShape, optionalShape} from 'object-shape-tester';
import {MergeMethod} from '../../data/merge-method.js';
import {type Repo} from '../../data/repo.js';
import {giteaUserShape, mapGiteaUser} from './gitea-pull-request.js';

/**
 * Gitea's `visibility` values that this package acts on.
 *
 * @category Internal
 */
export enum GiteaVisibility {
    Public = 'public',
}

/**
 * Shape definition for a Gitea `Repository`.
 *
 * @category Internal
 */
export const giteaRepoShape = defineShape({
    default_branch: '',
    /** Gitea still reports the configured `default_branch` for a repo with no branches. */
    empty: false,
    html_url: '',
    archived: false,
    private: false,
    owner: intersectShape(giteaUserShape, {
        /** `public`, `limited` (signed-in users only), or `private` (members only). */
        visibility: '',
    }),
    default_delete_branch_after_merge: optionalShape(false, {
        alsoUndefined: true,
    }),
    allow_merge_commits: false,
    allow_squash_merge: false,
    allow_rebase: false,
    /** Missing on servers older than the fast-forward-only merge style. */
    allow_fast_forward_only_merge: optionalShape(false, {
        alsoUndefined: true,
    }),
});

/**
 * Converts a Gitea `Repository` to a {@link Repo}. A public repo whose owner isn't public counts as
 * private, since the public can't see it. An empty repo has no default branch.
 *
 * @category Internal
 */
export function mapGiteaRepo(repo: Readonly<typeof giteaRepoShape.runtimeType>) {
    return {
        defaultBranch: repo.empty ? undefined : repo.default_branch,
        webUrl: repo.html_url,
        isArchived: repo.archived,
        isPrivate: repo.private || repo.owner.visibility !== GiteaVisibility.Public,
        isBranchDeletedAfterMerge: !!repo.default_delete_branch_after_merge,
        owner: mapGiteaUser(repo.owner),
        allowedMergeMethods: {
            [MergeMethod.Merge]: repo.allow_merge_commits,
            [MergeMethod.Squash]: repo.allow_squash_merge,
            /** `giteaMergeStyles` merges {@link MergeMethod.Rebase} with Gitea's `rebase` style. */
            [MergeMethod.Rebase]: repo.allow_rebase,
            [MergeMethod.FastForward]: !!repo.allow_fast_forward_only_merge,
        },
    } satisfies Repo;
}
