import {createUtcFullDate} from 'date-vir';
import {
    defineShape,
    enumShape,
    intersectShape,
    nullableShape,
    optionalShape,
} from 'object-shape-tester';
import {type ForgeTeam} from '../../data/forge-team.js';
import {type ForgeUser} from '../../data/forge-user.js';
import {normalizeLabelColor, type Label} from '../../data/label.js';
import {PullRequestState, type PullRequest} from '../../data/pull-request.js';
import {type RepoRef} from '../../data/repo-ref.js';

/**
 * Gitea's issue and pull request `state` values. Merged pull requests are `closed` with `merged`
 * set.
 *
 * @category Internal
 */
export enum GiteaIssueState {
    Open = 'open',
    Closed = 'closed',
}

/**
 * Maps this package's {@link PullRequestState} to the `state` query param that Gitea filters by.
 *
 * @category Internal
 */
export const giteaIssueStates: Readonly<Record<PullRequestState, GiteaIssueState>> = {
    [PullRequestState.Open]: GiteaIssueState.Open,
    [PullRequestState.Closed]: GiteaIssueState.Closed,
    [PullRequestState.Merged]: GiteaIssueState.Closed,
};

/**
 * Maps a {@link PullRequestState} filter to Gitea's `state` query param, which takes `all` to match
 * every state.
 *
 * @category Internal
 */
export function toGiteaStateFilter(state: PullRequestState | undefined) {
    return state ? giteaIssueStates[state] : 'all';
}

const pullRequestStates: Readonly<Record<GiteaIssueState, PullRequestState>> = {
    [GiteaIssueState.Open]: PullRequestState.Open,
    [GiteaIssueState.Closed]: PullRequestState.Closed,
};

/**
 * Gitea's `User` `type` values that this package acts on.
 *
 * @category Internal
 */
export enum GiteaUserType {
    Bot = 'Bot',
}

/**
 * Shape definition for a Gitea `User`.
 *
 * @category Internal
 */
export const giteaUserShape = defineShape({
    login: '',
    /** `''` when the user hasn't set a name. */
    full_name: '',
    avatar_url: '',
    html_url: '',
    /** `Bot` for bot accounts. Missing on older servers. */
    type: optionalShape('', {
        alsoUndefined: true,
    }),
});

/**
 * Shape definition for the owner and name of a Gitea `Repository`. Its `full_name` is often `''`,
 * so it's left out.
 *
 * @category Internal
 */
export const giteaRepoNameShape = defineShape({
    name: '',
    owner: {
        login: '',
    },
});

/**
 * Shape definition for a Gitea `PullRequest`.
 *
 * @category Internal
 */
export const giteaPullRequestShape = defineShape({
    number: 0,
    html_url: '',
    title: '',
    body: '',
    user: nullableShape(giteaUserShape),
    state: enumShape(GiteaIssueState),
    merged: false,
    /** Every supported server version reports it. */
    draft: optionalShape(false, {
        alsoUndefined: true,
    }),
    head: {
        /** `refs/pull/{number}/head` once the branch is deleted, and for AGit pull requests. */
        ref: '',
        /** The branch name, even after it's deleted. `''` for Gitea AGit pull requests. */
        label: '',
        sha: '',
        repo_id: 0,
        /** `null` once the fork that held the head branch is deleted. */
        repo: nullableShape(giteaRepoNameShape),
    },
    base: {
        ref: '',
        sha: '',
        repo_id: 0,
        repo: giteaRepoNameShape,
    },
    merge_base: '',
    assignees: nullableShape([
        giteaUserShape,
    ]),
    labels: nullableShape([
        {
            name: '',
            color: '',
        },
    ]),
    created_at: '',
    updated_at: '',
    closed_at: nullableShape(''),
    merged_at: nullableShape(''),
    merged_by: nullableShape(giteaUserShape),
});

/**
 * Shape definition for a Gitea `PullRequest` from the pull request list or a single pull request
 * GET, with the fields that only pull request includes and details read.
 *
 * @category Internal
 */
export const giteaPullRequestDetailsShape = intersectShape(giteaPullRequestShape, {
    /**
     * Gitea's pull request list always omits the diff stats, and both forges omit them when they
     * can't compute them, such as for AGit pull requests.
     */
    additions: optionalShape(0, {
        alsoUndefined: true,
    }),
    deletions: optionalShape(0, {
        alsoUndefined: true,
    }),
    changed_files: optionalShape(0, {
        alsoUndefined: true,
    }),
    /** `false` while Gitea is still checking for conflicts, and for drafts. */
    mergeable: false,
    requested_reviewers: nullableShape([
        giteaUserShape,
    ]),
    requested_reviewers_teams: nullableShape([
        {
            id: 0,
            name: '',
        },
    ]),
    base: {
        repo: {
            archived: false,
            /** The current user's permissions. */
            permissions: {
                admin: false,
                push: false,
            },
        },
    },
});

/**
 * Converts a Gitea `User` to a {@link ForgeUser}.
 *
 * @category Internal
 */
export function mapGiteaUser(user: Readonly<typeof giteaUserShape.runtimeType>) {
    return {
        username: user.login,
        displayName: user.type === GiteaUserType.Bot ? '' : user.full_name,
        avatarUrl: user.avatar_url,
        profileUrl: user.html_url,
        isBot: user.type === GiteaUserType.Bot,
    } satisfies ForgeUser;
}

/**
 * Converts a Gitea `Team` to a {@link ForgeTeam}. Gitea teams have no avatar, and `requestReviewers`
 * takes their name as the slug.
 *
 * @category Internal
 */
export function mapGiteaTeam(team: Readonly<{name: string}>) {
    return {
        slug: team.name,
        name: team.name,
        avatarUrl: undefined,
        webUrl: undefined,
    } satisfies ForgeTeam;
}

/**
 * Converts a Gitea `Label` to a {@link Label}.
 *
 * @category Internal
 */
export function mapGiteaLabel(label: Readonly<{name: string; color: string}>) {
    return {
        name: label.name,
        color: normalizeLabelColor(label.color),
    } satisfies Label;
}

function mapGiteaRepoName(repo: Readonly<typeof giteaRepoNameShape.runtimeType>, host: string) {
    return {
        host,
        owner: repo.owner.login,
        name: repo.name,
    } satisfies RepoRef;
}

/**
 * Converts a Gitea `PullRequest` to a {@link PullRequest}. `host` is the forge's host, which Gitea
 * leaves out of its repos.
 *
 * @category Internal
 */
export function mapGiteaPullRequest(
    pullRequest: Readonly<typeof giteaPullRequestShape.runtimeType>,
    host: string,
) {
    return {
        number: pullRequest.number,
        url: pullRequest.html_url,
        title: pullRequest.title,
        body: pullRequest.body,
        author: pullRequest.user ? mapGiteaUser(pullRequest.user) : undefined,
        state: pullRequest.merged ? PullRequestState.Merged : pullRequestStates[pullRequest.state],
        assignees: (pullRequest.assignees || []).map(mapGiteaUser),
        labels: (pullRequest.labels || []).map(mapGiteaLabel),
        baseRepo: mapGiteaRepoName(pullRequest.base.repo, host),
        headRepo: pullRequest.head.repo ? mapGiteaRepoName(pullRequest.head.repo, host) : undefined,
        baseBranch: pullRequest.base.ref,
        headBranch: pullRequest.head.ref.startsWith('refs/pull/')
            ? pullRequest.head.label
            : pullRequest.head.ref,
        headSha: pullRequest.head.sha,
        baseSha: pullRequest.base.sha || undefined,
        mergeBaseSha: pullRequest.merge_base || undefined,
        headRef: `pull/${pullRequest.number}/head`,
        isDraft: !!pullRequest.draft,
        isCrossRepository: pullRequest.head.repo_id !== pullRequest.base.repo_id,
        createdAt: createUtcFullDate(pullRequest.created_at),
        updatedAt: createUtcFullDate(pullRequest.updated_at),
        closedAt: pullRequest.closed_at ? createUtcFullDate(pullRequest.closed_at) : undefined,
        mergedAt: pullRequest.merged_at ? createUtcFullDate(pullRequest.merged_at) : undefined,
        mergedBy: pullRequest.merged_by ? mapGiteaUser(pullRequest.merged_by) : undefined,
    } satisfies PullRequest;
}
