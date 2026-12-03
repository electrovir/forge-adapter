import {fullDateShape} from 'date-vir';
import {defineShape, enumShape, optionalShape} from 'object-shape-tester';
import {forgeUserShape} from './forge-user.js';
import {positiveIntegerShape} from './integer-shapes.js';
import {labelShape} from './label.js';
import {repoRefShape} from './repo-ref.js';

/**
 * The states a pull request can be in.
 *
 * @category Internal
 */
export enum PullRequestState {
    Open = 'open',
    /** Closed without being merged. */
    Closed = 'closed',
    Merged = 'merged',
}

/**
 * Orders for listing pull requests.
 *
 * @category Internal
 */
export enum PullRequestSort {
    CreatedAscending = 'created-ascending',
    CreatedDescending = 'created-descending',
    UpdatedAscending = 'updated-ascending',
    UpdatedDescending = 'updated-descending',
}

/**
 * Shape definition for {@link PullRequest}.
 *
 * @category Internal
 */
export const pullRequestShape = defineShape({
    number: positiveIntegerShape(),
    /** The pull request's web page. */
    url: '',
    /**
     * On GitLab, Gitea, and Forgejo this includes the draft prefix (`Draft: ` or `WIP: `) of a
     * draft pull request. GitHub never includes one.
     */
    title: '',
    /** The raw markdown, including HTML comments. Empty when the pull request has no description. */
    body: '',
    /** `undefined` when the author's account was deleted. */
    author: optionalShape(forgeUserShape, {
        alsoUndefined: true,
    }),
    state: enumShape(PullRequestState),
    assignees: [
        forgeUserShape,
    ],
    labels: [
        labelShape,
    ],
    baseRepo: repoRefShape,
    /**
     * `undefined` when the forge no longer reports it, such as after the fork that held the head
     * branch was deleted.
     */
    headRepo: optionalShape(repoRefShape, {
        alsoUndefined: true,
    }),
    baseBranch: '',
    headBranch: '',
    headSha: '',
    /**
     * The base branch commit that the forge compares the pull request against. Forges refresh it at
     * different times, so it can be behind the base branch's tip. `undefined` from GitLab's
     * `listPullRequests`, whose response doesn't carry it.
     */
    baseSha: optionalShape('', {
        alsoUndefined: true,
    }),
    /**
     * The newest commit that the base and head branches share. `undefined` from GitLab's
     * `listPullRequests`, whose response doesn't carry it. On GitHub it costs an extra request, so
     * only `getPullRequest` and `getPullRequestDetails` fill it. Gitea and Forgejo refresh it when
     * they check for conflicts, so it can lag right after a push.
     */
    mergeBaseSha: optionalShape('', {
        alsoUndefined: true,
    }),
    /**
     * A ref in the base repo that points at the head commit, such as `pull/5/head`. Fetch this to
     * get the head commit even when it lives in a fork.
     */
    headRef: '',
    /** GitLab, Gitea, and Forgejo store this as a title prefix; see `title`. */
    isDraft: false,
    /** `true` when the head branch lives in a fork. Known even when `headRepo` is `undefined`. */
    isCrossRepository: false,
    createdAt: fullDateShape,
    updatedAt: fullDateShape,
    /** When the pull request was closed or merged. `undefined` while it's open. */
    closedAt: optionalShape(fullDateShape, {
        alsoUndefined: true,
    }),
    /** `undefined` unless the pull request is merged. */
    mergedAt: optionalShape(fullDateShape, {
        alsoUndefined: true,
    }),
    /**
     * `undefined` when the pull request isn't merged, the account was deleted, or the forge doesn't
     * know who merged it. On GitLab this is whoever merged it or turned on auto-merge.
     */
    mergedBy: optionalShape(forgeUserShape, {
        alsoUndefined: true,
    }),
});

/**
 * A pull request (a merge request on GitLab).
 *
 * @category Internal
 */
export type PullRequest = typeof pullRequestShape.runtimeType;
