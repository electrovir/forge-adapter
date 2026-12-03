import {createUtcFullDate} from 'date-vir';
import {defineShape, enumShape, nullableShape} from 'object-shape-tester';
import {type AuthorRoleFields} from '../../data/author-role.js';
import {type IssueComment} from '../../data/issue-comment.js';
import {ReviewState, ReviewVerdict, type Review, type ReviewComment} from '../../data/review.js';
import {
    githubActorFields,
    githubActorShape,
    GithubAuthorAssociation,
    mapGithubActor,
    mapGithubAuthorRole,
} from './github-pull-request.js';

/**
 * GitHub's GraphQL `PullRequestReviewState` values.
 *
 * @category Internal
 */
export enum GithubReviewState {
    Pending = 'PENDING',
    Commented = 'COMMENTED',
    Approved = 'APPROVED',
    ChangesRequested = 'CHANGES_REQUESTED',
    Dismissed = 'DISMISSED',
}

/**
 * Maps GitHub's review states to this package's {@link ReviewState}.
 *
 * @category Internal
 */
export const reviewStatesByGithubState: Readonly<Record<GithubReviewState, ReviewState>> = {
    [GithubReviewState.Pending]: ReviewState.Pending,
    [GithubReviewState.Commented]: ReviewState.Commented,
    [GithubReviewState.Approved]: ReviewState.Approved,
    [GithubReviewState.ChangesRequested]: ReviewState.ChangesRequested,
    [GithubReviewState.Dismissed]: ReviewState.Dismissed,
};

/**
 * GitHub's GraphQL `PullRequestReviewEvent` values.
 *
 * @category Internal
 */
export enum GithubReviewEvent {
    Approve = 'APPROVE',
    RequestChanges = 'REQUEST_CHANGES',
    Comment = 'COMMENT',
}

/**
 * GitHub's GraphQL `DiffSide` values.
 *
 * @category Internal
 */
export enum GithubDiffSide {
    Left = 'LEFT',
    Right = 'RIGHT',
}

/**
 * Maps this package's {@link ReviewVerdict} to GitHub's GraphQL `PullRequestReviewEvent`.
 *
 * @category Internal
 */
export const githubReviewEvents: Readonly<Record<ReviewVerdict, GithubReviewEvent>> = {
    [ReviewVerdict.Approve]: GithubReviewEvent.Approve,
    [ReviewVerdict.RequestChanges]: GithubReviewEvent.RequestChanges,
    [ReviewVerdict.Comment]: GithubReviewEvent.Comment,
};

/**
 * The GraphQL selection for a `PullRequestReview`, matching {@link githubReviewShape}.
 *
 * @category Internal
 */
export const githubReviewFields = `id authorAssociation author { ${githubActorFields} } state commit { oid } body url submittedAt`;

/**
 * Shape definition for a GitHub GraphQL `PullRequestReview`.
 *
 * @category Internal
 */
export const githubReviewShape = defineShape({
    id: '',
    authorAssociation: enumShape(GithubAuthorAssociation),
    author: nullableShape(githubActorShape),
    state: enumShape(GithubReviewState),
    commit: nullableShape({
        oid: '',
    }),
    body: '',
    url: '',
    submittedAt: nullableShape(''),
});

/**
 * GitHub's GraphQL `PullRequestReviewThreadSubjectType` values.
 *
 * @category Internal
 */
export enum GithubReviewSubjectType {
    Line = 'LINE',
    File = 'FILE',
}

const isLineSubject: Readonly<Record<GithubReviewSubjectType, boolean>> = {
    [GithubReviewSubjectType.Line]: true,
    [GithubReviewSubjectType.File]: false,
};

/**
 * The GraphQL selection for a `PullRequestReviewComment`, matching {@link githubReviewCommentShape}.
 *
 * @category Internal
 */
export const githubReviewCommentFields =
    'id authorAssociation path subjectType line originalLine outdated body url';

/**
 * Shape definition for a GitHub GraphQL `PullRequestReviewComment`.
 *
 * @category Internal
 */
export const githubReviewCommentShape = defineShape({
    id: '',
    authorAssociation: enumShape(GithubAuthorAssociation),
    path: '',
    subjectType: enumShape(GithubReviewSubjectType),
    /** `null` for whole-file comments, and for line comments the head commit no longer has. */
    line: nullableShape(0),
    /** The line in the commit the comment was left on. `null` for whole-file comments. */
    originalLine: nullableShape(0),
    outdated: false,
    body: '',
    url: '',
});

/**
 * The GraphQL selection for an `IssueComment`, matching {@link githubIssueCommentShape}.
 *
 * @category Internal
 */
export const githubIssueCommentFields = `id authorAssociation author { ${githubActorFields} } body url createdAt`;

/**
 * Shape definition for a GitHub GraphQL `IssueComment`.
 *
 * @category Internal
 */
export const githubIssueCommentShape = defineShape({
    id: '',
    authorAssociation: enumShape(GithubAuthorAssociation),
    author: nullableShape(githubActorShape),
    body: '',
    url: '',
    createdAt: '',
});

/**
 * Converts a GitHub GraphQL `PullRequestReview` to a {@link Review}.
 *
 * @category Internal
 */
export function mapGithubReview(review: Readonly<typeof githubReviewShape.runtimeType>) {
    return {
        id: review.id,
        authorRole: mapGithubAuthorRole(review.authorAssociation),
        author: review.author ? mapGithubActor(review.author) : undefined,
        state: reviewStatesByGithubState[review.state],
        commitSha: review.commit?.oid,
        body: review.body,
        url: review.url,
        submittedAt: review.submittedAt ? createUtcFullDate(review.submittedAt) : undefined,
    } satisfies Review & AuthorRoleFields;
}

/**
 * Converts a GitHub GraphQL `PullRequestReviewComment` to a {@link ReviewComment}.
 *
 * @category Internal
 */
export function mapGithubReviewComment(
    comment: Readonly<typeof githubReviewCommentShape.runtimeType>,
) {
    return {
        id: comment.id,
        authorRole: mapGithubAuthorRole(comment.authorAssociation),
        path: comment.path,
        line: isLineSubject[comment.subjectType]
            ? ((comment.outdated ? comment.originalLine : comment.line) ?? undefined)
            : undefined,
        isOutdated: comment.outdated,
        body: comment.body,
        url: comment.url,
    } satisfies ReviewComment & AuthorRoleFields;
}

/**
 * Converts a GitHub GraphQL `IssueComment` to an {@link IssueComment}.
 *
 * @category Internal
 */
export function mapGithubIssueComment(
    comment: Readonly<typeof githubIssueCommentShape.runtimeType>,
) {
    return {
        id: comment.id,
        authorRole: mapGithubAuthorRole(comment.authorAssociation),
        author: comment.author ? mapGithubActor(comment.author) : undefined,
        body: comment.body,
        url: comment.url,
        createdAt: createUtcFullDate(comment.createdAt),
    } satisfies IssueComment & AuthorRoleFields;
}
