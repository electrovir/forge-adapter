/**
 * How a pull request is merged.
 *
 * @category Internal
 */
export enum MergeMethod {
    /** A merge commit. */
    Merge = 'merge',
    Squash = 'squash',
    Rebase = 'rebase',
    /**
     * Moves the base branch to the head with no merge commit, and refuses when the head isn't
     * already ahead of it. Needs `ForgeCapability.FastForwardMerge`. On GitLab this is a project
     * setting, so it only succeeds when the project is configured for fast-forward merges.
     */
    FastForward = 'fast-forward',
}
