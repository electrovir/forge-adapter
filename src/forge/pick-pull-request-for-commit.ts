import {PullRequestState, type PullRequest} from '../data/pull-request.js';

/**
 * Picks the pull request that `GitForge.findPullRequestForCommit` resolves to from every pull
 * request containing the commit: a merged one, then an open one, then whichever is first.
 *
 * @category Internal
 */
export function pickPullRequestForCommit<const Item extends Readonly<Pick<PullRequest, 'state'>>>(
    pullRequests: ReadonlyArray<Item>,
) {
    return (
        pullRequests.find((pullRequest) => pullRequest.state === PullRequestState.Merged) ||
        pullRequests.find((pullRequest) => pullRequest.state === PullRequestState.Open) ||
        pullRequests[0]
    );
}
