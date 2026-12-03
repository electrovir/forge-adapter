import {type PartialWithUndefined} from '@augment-vir/common';
import {type ForgeUser} from '../data/forge-user.js';
import {type PullRequest} from '../data/pull-request.js';
import {type RepoRef} from '../data/repo-ref.js';
import {isSameRepo} from '../repo/is-same-repo.js';

/**
 * The search filters that can be checked from a {@link PullRequest} alone, named as in
 * `SearchPullRequestsParams`.
 *
 * @category Internal
 */
export type PullRequestFilters = PartialWithUndefined<{
    isAuthored: boolean;
    isAssigned: boolean;
    isDraft: boolean;
    hasAssignees: boolean;
    repos: ReadonlyArray<Readonly<RepoRef>>;
    excludedRepos: ReadonlyArray<Readonly<RepoRef>>;
    not: PartialWithUndefined<{
        isAuthored: boolean;
        isAssigned: boolean;
    }>;
}>;

function isInRepos(repos: ReadonlyArray<Readonly<RepoRef>>, pullRequest: Readonly<PullRequest>) {
    return repos.some((repo) => {
        return isSameRepo({
            first: repo,
            second: pullRequest.baseRepo,
        });
    });
}

function isSameUser(first: Readonly<ForgeUser> | undefined, viewer: Readonly<ForgeUser>) {
    return first?.username.toLowerCase() === viewer.username.toLowerCase();
}

/**
 * Applies search filters client-side, for forges whose search query can't express them. A forge
 * should pass only the filters its query didn't already apply, since each one here only removes
 * pull requests from the page it was given.
 *
 * @category Internal
 */
export function filterPullRequests<const PullRequestType extends Readonly<PullRequest>>({
    pullRequests,
    filters,
    viewer,
}: Readonly<{
    pullRequests: ReadonlyArray<PullRequestType>;
    filters: Readonly<PullRequestFilters>;
    viewer: Readonly<ForgeUser>;
}>) {
    return pullRequests.filter((pullRequest) => {
        const isAuthored = isSameUser(pullRequest.author, viewer);
        const isAssigned = pullRequest.assignees.some((assignee) => isSameUser(assignee, viewer));
        return (
            (!filters.isAuthored || isAuthored) &&
            (!filters.isAssigned || isAssigned) &&
            (!filters.not?.isAuthored || !isAuthored) &&
            (!filters.not?.isAssigned || !isAssigned) &&
            (filters.isDraft == undefined || pullRequest.isDraft === filters.isDraft) &&
            (filters.hasAssignees == undefined ||
                !!pullRequest.assignees.length === filters.hasAssignees) &&
            (!filters.repos || isInRepos(filters.repos, pullRequest)) &&
            (!filters.excludedRepos || !isInRepos(filters.excludedRepos, pullRequest))
        );
    });
}
