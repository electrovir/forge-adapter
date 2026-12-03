import {defineShape, enumShape, optionalShape, recordShape} from 'object-shape-tester';
import {forgeUserShape} from './forge-user.js';
import {MergeMethod} from './merge-method.js';

/**
 * Shape definition for {@link Repo}.
 *
 * @category Internal
 */
export const repoShape = defineShape({
    /** `undefined` when the repo has no default branch, as an empty repo doesn't. */
    defaultBranch: optionalShape('', {
        alsoUndefined: true,
    }),
    /** The repo's web page. */
    webUrl: '',
    isArchived: false,
    /** `true` for any repo the public can't see, including GitLab's `internal` visibility. */
    isPrivate: false,
    /**
     * The user or organization that owns the repo. On GitLab this is the repo's group or user
     * namespace, whose `username` is its full path, such as `group/subgroup`.
     */
    owner: forgeUserShape,
    /**
     * Whether the forge deletes a pull request's head branch itself when it merges, as the repo's
     * settings say.
     */
    isBranchDeletedAfterMerge: false,
    /**
     * Which {@link MergeMethod} values the repo's settings let `mergePullRequest` use, including
     * `FastForward`, which is always `false` on GitHub.
     */
    allowedMergeMethods: recordShape({
        keys: enumShape(MergeMethod),
        values: false,
    }),
});

/**
 * A repo's settings and metadata, from `GitForge.getRepo`.
 *
 * @category Internal
 */
export type Repo = typeof repoShape.runtimeType;
