import {createUtcFullDate} from 'date-vir';
import {defineShape, enumShape, nullableShape} from 'object-shape-tester';
import {AuthorRole} from '../../data/author-role.js';
import {type ForgeUser} from '../../data/forge-user.js';
import {normalizeLabelColor, type Label} from '../../data/label.js';
import {PullRequestState, type PullRequest} from '../../data/pull-request.js';

/**
 * GitHub's GraphQL `PullRequestState` values.
 *
 * @category Internal
 */
export enum GithubPullRequestState {
    Open = 'OPEN',
    Closed = 'CLOSED',
    Merged = 'MERGED',
}

/**
 * Maps this package's {@link PullRequestState} to GitHub's.
 *
 * @category Internal
 */
export const githubPullRequestStates: Readonly<Record<PullRequestState, GithubPullRequestState>> = {
    [PullRequestState.Open]: GithubPullRequestState.Open,
    [PullRequestState.Closed]: GithubPullRequestState.Closed,
    [PullRequestState.Merged]: GithubPullRequestState.Merged,
};

const pullRequestStates: Readonly<Record<GithubPullRequestState, PullRequestState>> = {
    [GithubPullRequestState.Open]: PullRequestState.Open,
    [GithubPullRequestState.Closed]: PullRequestState.Closed,
    [GithubPullRequestState.Merged]: PullRequestState.Merged,
};

/**
 * GitHub's GraphQL `CommentAuthorAssociation` values.
 *
 * @category Internal
 */
export enum GithubAuthorAssociation {
    Owner = 'OWNER',
    Member = 'MEMBER',
    Collaborator = 'COLLABORATOR',
    Contributor = 'CONTRIBUTOR',
    FirstTimeContributor = 'FIRST_TIME_CONTRIBUTOR',
    FirstTimer = 'FIRST_TIMER',
    /** A placeholder for an account that was imported, so there is no real author to describe. */
    Mannequin = 'MANNEQUIN',
    None = 'NONE',
}

const authorRolesByGithubAssociation: Readonly<
    Record<GithubAuthorAssociation, AuthorRole | undefined>
> = {
    [GithubAuthorAssociation.Owner]: AuthorRole.Owner,
    [GithubAuthorAssociation.Member]: AuthorRole.Member,
    [GithubAuthorAssociation.Collaborator]: AuthorRole.Collaborator,
    [GithubAuthorAssociation.Contributor]: AuthorRole.Contributor,
    [GithubAuthorAssociation.FirstTimeContributor]: AuthorRole.None,
    [GithubAuthorAssociation.FirstTimer]: AuthorRole.None,
    [GithubAuthorAssociation.Mannequin]: undefined,
    [GithubAuthorAssociation.None]: AuthorRole.None,
};

/**
 * Converts a GitHub GraphQL `CommentAuthorAssociation` to an {@link AuthorRole}.
 *
 * @category Internal
 */
export function mapGithubAuthorRole(association: GithubAuthorAssociation) {
    return authorRolesByGithubAssociation[association];
}

/**
 * The GraphQL selection for an `Actor`, matching {@link githubActorShape}.
 *
 * @category Internal
 */
export const githubActorFields = '__typename login avatarUrl url ... on User { name }';

/**
 * Shape definition for a GitHub GraphQL `Actor`.
 *
 * @category Internal
 */
export const githubActorShape = defineShape({
    /** `Bot` for bots and apps. */
    __typename: '',
    login: '',
    avatarUrl: '',
    url: '',
    /** Only users have one, and it's `null` until they set it. */
    name: nullableShape(''),
});

/**
 * The GraphQL selection for a `Repository`'s owner and name, matching {@link githubRepoRefShape}.
 *
 * @category Internal
 */
export const githubRepoRefFields = 'owner { login } name';

/**
 * Shape definition for a GitHub GraphQL `Repository` selected with {@link githubRepoRefFields}.
 *
 * @category Internal
 */
export const githubRepoRefShape = defineShape({
    owner: {
        login: '',
    },
    name: '',
});

/**
 * Shape definition for a GitHub GraphQL `PageInfo`.
 *
 * @category Internal
 */
export const githubPageInfoShape = defineShape({
    hasNextPage: false,
    endCursor: nullableShape(''),
});

/**
 * The GraphQL selection that matches {@link githubPageInfoShape}.
 *
 * @category Internal
 */
export const githubConnectionPageFields = 'pageInfo { hasNextPage endCursor }';

/**
 * Shape definition for a GitHub GraphQL `Label`.
 *
 * @category Internal
 */
export const githubLabelShape = defineShape({
    name: '',
    /** Hex without the `#`. */
    color: '',
});

/** GitHub's largest page size. Only `getPullRequestDetails` fetches labels past the first page. */
const labelPageSize = 100;

/**
 * The GraphQL selection for a `PullRequest`, matching {@link githubPullRequestShape}.
 *
 * @category Internal
 */
export const githubPullRequestFields = [
    'id number url title body authorAssociation',
    `author { ${githubActorFields} }`,
    'state baseRefName baseRefOid headRefName headRefOid isDraft isCrossRepository',
    'createdAt updatedAt closedAt mergedAt',
    `mergedBy { ${githubActorFields} }`,
    `repository { ${githubRepoRefFields} } headRepository { ${githubRepoRefFields} }`,
    /** GitHub's assignee limit, so this never truncates. */
    `assignees(first: 10) { nodes { ${githubActorFields} } }`,
    `labels(first: ${labelPageSize}) { ${githubConnectionPageFields} nodes { name color } }`,
].join(' ');

/**
 * Shape definition for a GitHub GraphQL `PullRequest`.
 *
 * @category Internal
 */
export const githubPullRequestShape = defineShape({
    /** The node id, which GraphQL mutations and `nodes(ids:)` take. */
    id: '',
    number: 0,
    url: '',
    title: '',
    body: '',
    authorAssociation: enumShape(GithubAuthorAssociation),
    author: nullableShape(githubActorShape),
    state: enumShape(GithubPullRequestState),
    baseRefName: '',
    baseRefOid: '',
    headRefName: '',
    headRefOid: '',
    isDraft: false,
    isCrossRepository: false,
    createdAt: '',
    updatedAt: '',
    closedAt: nullableShape(''),
    mergedAt: nullableShape(''),
    mergedBy: nullableShape(githubActorShape),
    /** The base repo. */
    repository: githubRepoRefShape,
    /** `null` when the fork that held the head branch was deleted. */
    headRepository: nullableShape(githubRepoRefShape),
    assignees: {
        nodes: [
            githubActorShape,
        ],
    },
    labels: {
        pageInfo: githubPageInfoShape,
        nodes: [
            githubLabelShape,
        ],
    },
});

/**
 * Converts a GitHub GraphQL `Actor` to a {@link ForgeUser}.
 *
 * @category Internal
 */
export function mapGithubActor(actor: Readonly<typeof githubActorShape.runtimeType>) {
    return {
        username: actor.login,
        displayName: actor.name || '',
        avatarUrl: actor.avatarUrl,
        profileUrl: actor.url,
        isBot: actor.__typename === 'Bot',
    } satisfies ForgeUser;
}

/**
 * Converts a GitHub GraphQL `Label` to a {@link Label}.
 *
 * @category Internal
 */
export function mapGithubLabel(label: Readonly<typeof githubLabelShape.runtimeType>) {
    return {
        name: label.name,
        color: normalizeLabelColor(label.color),
    } satisfies Label;
}

/**
 * Converts a GitHub GraphQL `PullRequest` to a {@link PullRequest}. `mergeBaseSha` is always
 * `undefined`, since GitHub only reports it through a separate compare request.
 *
 * @category Internal
 */
export function mapGithubPullRequest({
    pullRequest,
    host,
}: Readonly<{
    pullRequest: Readonly<typeof githubPullRequestShape.runtimeType>;
    /** The forge's host, which every repo in the pull request is on. */
    host: string;
}>) {
    return {
        number: pullRequest.number,
        url: pullRequest.url,
        title: pullRequest.title,
        body: pullRequest.body,
        author: pullRequest.author ? mapGithubActor(pullRequest.author) : undefined,
        state: pullRequestStates[pullRequest.state],
        assignees: pullRequest.assignees.nodes.map(mapGithubActor),
        labels: pullRequest.labels.nodes.map(mapGithubLabel),
        baseRepo: {
            host,
            owner: pullRequest.repository.owner.login,
            name: pullRequest.repository.name,
        },
        headRepo: pullRequest.headRepository
            ? {
                  host,
                  owner: pullRequest.headRepository.owner.login,
                  name: pullRequest.headRepository.name,
              }
            : undefined,
        baseBranch: pullRequest.baseRefName,
        headBranch: pullRequest.headRefName,
        headSha: pullRequest.headRefOid,
        baseSha: pullRequest.baseRefOid,
        mergeBaseSha: undefined,
        headRef: `pull/${pullRequest.number}/head`,
        isDraft: pullRequest.isDraft,
        isCrossRepository: pullRequest.isCrossRepository,
        createdAt: createUtcFullDate(pullRequest.createdAt),
        updatedAt: createUtcFullDate(pullRequest.updatedAt),
        closedAt: pullRequest.closedAt ? createUtcFullDate(pullRequest.closedAt) : undefined,
        mergedAt: pullRequest.mergedAt ? createUtcFullDate(pullRequest.mergedAt) : undefined,
        mergedBy: pullRequest.mergedBy ? mapGithubActor(pullRequest.mergedBy) : undefined,
    } satisfies PullRequest;
}
