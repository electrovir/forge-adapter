// cspell:words reactable unresolve
import {arrayToObject, getObjectTypedValues} from '@augment-vir/common';
import {createUtcFullDate} from 'date-vir';
import {defineShape, enumShape, intersectShape, nullableShape} from 'object-shape-tester';
import {type AuthorRoleFields} from '../../data/author-role.js';
import {type ForgeUser} from '../../data/forge-user.js';
import {
    type PullRequestCommentWithAnyIncludes,
    type ReviewThreadWithAnyIncludes,
} from '../../data/item-include.js';
import {Reaction, type ReactionGroup} from '../../data/reaction.js';
import {type PullRequestComment, type ReviewThread} from '../../data/review-thread.js';
import {createGithubIncludeFields, GithubIncludeFragment} from './github-pull-request-include.js';
import {
    githubActorFields,
    githubActorShape,
    GithubAuthorAssociation,
    githubConnectionPageFields,
    githubPageInfoShape,
    githubPullRequestFields,
    githubPullRequestShape,
    mapGithubActor,
    mapGithubAuthorRole,
} from './github-pull-request.js';
import {GithubReviewSubjectType} from './github-review.js';
import {
    createGithubCheckContextFields,
    githubCheckContextShape,
    GithubPullRequestArgument,
} from './github-search.js';

/**
 * GitHub's GraphQL `ReactionContent` values.
 *
 * @category Internal
 */
export enum GithubReactionContent {
    ThumbsUp = 'THUMBS_UP',
    ThumbsDown = 'THUMBS_DOWN',
    Laugh = 'LAUGH',
    Hooray = 'HOORAY',
    Confused = 'CONFUSED',
    Heart = 'HEART',
    Rocket = 'ROCKET',
    Eyes = 'EYES',
}

/**
 * Maps this package's {@link Reaction} to GitHub's.
 *
 * @category Internal
 */
export const githubReactionContents: Readonly<Record<Reaction, GithubReactionContent>> = {
    [Reaction.ThumbsUp]: GithubReactionContent.ThumbsUp,
    [Reaction.ThumbsDown]: GithubReactionContent.ThumbsDown,
    [Reaction.Laugh]: GithubReactionContent.Laugh,
    [Reaction.Hooray]: GithubReactionContent.Hooray,
    [Reaction.Confused]: GithubReactionContent.Confused,
    [Reaction.Heart]: GithubReactionContent.Heart,
    [Reaction.Rocket]: GithubReactionContent.Rocket,
    [Reaction.Eyes]: GithubReactionContent.Eyes,
};

const reactionsByGithubContent: Readonly<Record<GithubReactionContent, Reaction>> = {
    [GithubReactionContent.ThumbsUp]: Reaction.ThumbsUp,
    [GithubReactionContent.ThumbsDown]: Reaction.ThumbsDown,
    [GithubReactionContent.Laugh]: Reaction.Laugh,
    [GithubReactionContent.Hooray]: Reaction.Hooray,
    [GithubReactionContent.Confused]: Reaction.Confused,
    [GithubReactionContent.Heart]: Reaction.Heart,
    [GithubReactionContent.Rocket]: Reaction.Rocket,
    [GithubReactionContent.Eyes]: Reaction.Eyes,
};

/**
 * The GraphQL selection for an `IssueComment` or `PullRequestReviewComment` with its reactions,
 * matching {@link githubPullRequestCommentShape}.
 *
 * @category Internal
 */
export const githubPullRequestCommentFields = `id authorAssociation author { ${githubActorFields} } body url createdAt reactionGroups { content viewerHasReacted reactors { totalCount } }`;

/**
 * Shape definition for a GitHub GraphQL `IssueComment` or `PullRequestReviewComment` with its
 * reactions.
 *
 * @category Internal
 */
export const githubPullRequestCommentShape = defineShape({
    id: '',
    authorAssociation: enumShape(GithubAuthorAssociation),
    author: nullableShape(githubActorShape),
    body: '',
    url: '',
    createdAt: '',
    reactionGroups: nullableShape([
        {
            content: enumShape(GithubReactionContent),
            viewerHasReacted: false,
            reactors: {
                totalCount: 0,
            },
        },
    ]),
});

/** How many users each reaction names. GitHub's connection pages at this size. */
const reactorPageSize = 50;

/**
 * The GraphQL selection for the users in each reaction group of a `Reactable` comment, matching
 * {@link githubReactionUsersShape}. It's a separate query so that only comments that have reactions,
 * and only callers that want the users, pay for it.
 *
 * @category Internal
 */
export const githubReactionUsersFields = `id reactionGroups { content reactors(first: ${reactorPageSize}) { nodes { __typename ... on Actor { login avatarUrl url } ... on User { name } } } }`;

/**
 * Shape definition for a comment selected with {@link githubReactionUsersFields}.
 *
 * @category Internal
 */
export const githubReactionUsersShape = defineShape({
    id: '',
    reactionGroups: [
        {
            content: enumShape(GithubReactionContent),
            reactors: {
                nodes: [
                    githubActorShape,
                ],
            },
        },
    ],
});

/**
 * Reaction users from {@link githubReactionUsersShape}, by comment id and then reaction content.
 *
 * @category Internal
 */
export type GithubReactionUsers = Readonly<
    Partial<Record<string, Readonly<Partial<Record<GithubReactionContent, ForgeUser[]>>>>>
>;

/**
 * Indexes comments selected with {@link githubReactionUsersFields} into {@link GithubReactionUsers}.
 *
 * @category Internal
 */
export function mapGithubReactionUsers(
    comments: ReadonlyArray<Readonly<typeof githubReactionUsersShape.runtimeType>>,
): GithubReactionUsers {
    return arrayToObject(comments, (comment) => {
        return {
            key: comment.id,
            value: arrayToObject(comment.reactionGroups, (group) => {
                return {
                    key: group.content,
                    value: group.reactors.nodes.map(mapGithubActor),
                };
            }),
        };
    });
}

/**
 * Adds `users` to each reaction on `comment`. Returns `comment` as is when `reactionUsers` is
 * `undefined`. A reaction whose users weren't fetched gets none.
 *
 * @category Internal
 */
export function withReactionUsers({
    comment,
    reactionUsers,
}: Readonly<{
    comment: Readonly<PullRequestCommentWithAnyIncludes>;
    reactionUsers: GithubReactionUsers | undefined;
}>) {
    return reactionUsers
        ? ({
              ...comment,
              reactions: comment.reactions.map((reaction) => {
                  return {
                      ...reaction,
                      users:
                          reactionUsers[comment.id]?.[githubReactionContents[reaction.reaction]] ??
                          [],
                  };
              }),
          } satisfies PullRequestCommentWithAnyIncludes)
        : comment;
}

/**
 * Applies {@link withReactionUsers} to every comment in `thread`.
 *
 * @category Internal
 */
export function withReactionUsersInThread({
    thread,
    reactionUsers,
}: Readonly<{
    thread: Readonly<ReviewThreadWithAnyIncludes>;
    reactionUsers: GithubReactionUsers | undefined;
}>) {
    return {
        ...thread,
        comments: thread.comments.map((comment) => {
            return withReactionUsers({
                comment,
                reactionUsers,
            });
        }),
    } satisfies ReviewThreadWithAnyIncludes;
}

/**
 * The GraphQL selection for a `PullRequestReviewComment` inside a thread, matching
 * {@link githubThreadCommentShape}.
 *
 * @category Internal
 */
export const githubThreadCommentFields = `${githubPullRequestCommentFields} diffHunk`;

/**
 * Shape definition for a GitHub GraphQL `PullRequestReviewComment` inside a thread.
 *
 * @category Internal
 */
export const githubThreadCommentShape = intersectShape(
    githubPullRequestCommentShape,
    defineShape({
        diffHunk: '',
    }),
);

/**
 * GitHub's largest page size. Every connection fetched with a pull request's details or threads
 * starts with a page this size, and one with more gets the rest in follow-up requests.
 */
const firstPageSize = 100;

/**
 * The GraphQL selection for a `PullRequestReviewThread` with its first page of comments, matching
 * {@link githubReviewThreadShape}.
 *
 * @category Internal
 */
export const githubReviewThreadFields = [
    'id path subjectType line isResolved isOutdated viewerCanResolve viewerCanUnresolve',
    `comments(first: ${firstPageSize}) { ${githubConnectionPageFields} nodes { ${githubThreadCommentFields} } }`,
].join(' ');

/**
 * Shape definition for a GitHub GraphQL `PullRequestReviewThread` with its first page of comments.
 *
 * @category Internal
 */
export const githubReviewThreadShape = defineShape({
    id: '',
    path: '',
    subjectType: enumShape(GithubReviewSubjectType),
    line: nullableShape(0),
    isResolved: false,
    isOutdated: false,
    viewerCanResolve: false,
    viewerCanUnresolve: false,
    comments: {
        pageInfo: githubPageInfoShape,
        nodes: [
            githubThreadCommentShape,
        ],
    },
});

/**
 * A GitHub GraphQL `PullRequestReviewThread` with its first page of comments.
 *
 * @category Internal
 */
export type GithubReviewThread = typeof githubReviewThreadShape.runtimeType;

function createConnectionFields({
    connection,
    nodeFields,
}: Readonly<{connection: string; nodeFields: string}>) {
    return `${connection}(first: ${firstPageSize}) { ${githubConnectionPageFields} nodes { ${nodeFields} } }`;
}

/**
 * The include fragments that `getPullRequestDetails` selects. It lists every check instead of
 * counting them.
 *
 * @category Internal
 */
export const githubDetailsIncludeFragments = getObjectTypedValues(GithubIncludeFragment).filter(
    (fragment) => fragment !== GithubIncludeFragment.CheckCounts,
);

/**
 * The GraphQL selection for the first page of everything in `getPullRequestDetails`, matching
 * {@link githubPullRequestDetailsShape}. Needs a `$pullRequestNumber: Int!` variable.
 *
 * @category Internal
 */
export const githubPullRequestDetailsFields = [
    githubPullRequestFields,
    createGithubIncludeFields(githubDetailsIncludeFragments),
    'commits(last: 1) { nodes { commit { statusCheckRollup {',
    createConnectionFields({
        connection: 'contexts',
        nodeFields: createGithubCheckContextFields(GithubPullRequestArgument.Number),
    }),
    '} } } }',
    createConnectionFields({
        connection: 'reviewThreads',
        nodeFields: githubReviewThreadFields,
    }),
    createConnectionFields({
        connection: 'comments',
        nodeFields: githubPullRequestCommentFields,
    }),
].join(' ');

function createConnectionShape<NodeShape>(nodeShape: NodeShape) {
    return defineShape({
        pageInfo: githubPageInfoShape,
        nodes: [
            nodeShape,
        ],
    });
}

/**
 * Shape definition for a GitHub GraphQL `PullRequest` selected with
 * {@link githubPullRequestDetailsFields}.
 *
 * @category Internal
 */
export const githubPullRequestDetailsShape = intersectShape(
    githubPullRequestShape,
    defineShape({
        commits: {
            nodes: [
                {
                    commit: {
                        statusCheckRollup: nullableShape(
                            defineShape({
                                contexts: createConnectionShape(githubCheckContextShape),
                            }),
                        ),
                    },
                },
            ],
        },
        reviewThreads: createConnectionShape(githubReviewThreadShape),
        comments: createConnectionShape(githubPullRequestCommentShape),
    }),
);

/**
 * Converts a GitHub GraphQL comment with reactions to a {@link PullRequestComment}.
 *
 * @category Internal
 */
export function mapGithubPullRequestComment(
    comment: Readonly<typeof githubPullRequestCommentShape.runtimeType>,
) {
    return {
        id: comment.id,
        authorRole: mapGithubAuthorRole(comment.authorAssociation),
        author: comment.author ? mapGithubActor(comment.author) : undefined,
        body: comment.body,
        url: comment.url,
        createdAt: createUtcFullDate(comment.createdAt),
        reactions: (comment.reactionGroups || [])
            .filter((group) => group.reactors.totalCount)
            .map((group) => {
                return {
                    reaction: reactionsByGithubContent[group.content],
                    count: group.reactors.totalCount,
                    hasViewerReacted: group.viewerHasReacted,
                } satisfies ReactionGroup;
            }),
    } satisfies PullRequestComment & AuthorRoleFields;
}

/**
 * Converts a GitHub GraphQL `PullRequestReviewThread` and all of its comments to a
 * {@link ReviewThread}.
 *
 * @category Internal
 */
export function mapGithubReviewThread({
    thread,
    comments,
}: Readonly<{
    thread: Readonly<GithubReviewThread>;
    comments: ReadonlyArray<Readonly<typeof githubThreadCommentShape.runtimeType>>;
}>) {
    return {
        id: thread.id,
        path: thread.path,
        isFileLevel: thread.subjectType === GithubReviewSubjectType.File,
        /** GitHub reports line 1 for a whole-file thread. */
        line:
            thread.subjectType === GithubReviewSubjectType.File
                ? undefined
                : (thread.line ?? undefined),
        isResolved: thread.isResolved,
        isOutdated: thread.isOutdated,
        canToggleResolved: thread.isResolved ? thread.viewerCanUnresolve : thread.viewerCanResolve,
        diffHunk: comments[0]?.diffHunk || '',
        comments: comments.map(mapGithubPullRequestComment),
    } satisfies ReviewThread;
}
