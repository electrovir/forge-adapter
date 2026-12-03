// cspell:words unreviewed

import {assertWrap, check} from '@augment-vir/assert';
import {createUtcFullDate, toTimestamp} from 'date-vir';
import {defineShape, intersectShape, nullableShape} from 'object-shape-tester';
import {type ForgeUser} from '../../data/forge-user.js';
import {type ReviewRequest} from '../../data/review-request.js';
import {
    ReviewState,
    ReviewVerdict,
    type NewReviewComment,
    type Review,
    type ReviewComment,
} from '../../data/review.js';
import {createViewerReviewStatus} from '../../data/viewer-review-status.js';
import {gitlabUserShape, mapGitlabUser} from './gitlab-merge-request.js';
import {GitlabPositionType} from './gitlab-review-thread.js';

/**
 * The id of the current user's pending review. GitLab keeps one set of draft notes per user per
 * merge request, so there's never more than one.
 *
 * @category Internal
 */
export const gitlabPendingReviewId = 'pending';

/**
 * A reviewer's `state` on a GitLab merge request.
 *
 * @category Internal
 */
export enum GitlabReviewerState {
    Unreviewed = 'unreviewed',
    ReviewStarted = 'review_started',
    Reviewed = 'reviewed',
    RequestedChanges = 'requested_changes',
    Approved = 'approved',
    /** Set when GitLab removes an approval, such as after a push. */
    Unapproved = 'unapproved',
}

/** Approvals come from the approvals endpoint instead, which says when they were given. */
const reviewerReviewStates: Readonly<Record<GitlabReviewerState, ReviewState | undefined>> = {
    [GitlabReviewerState.Unreviewed]: undefined,
    [GitlabReviewerState.ReviewStarted]: undefined,
    [GitlabReviewerState.Reviewed]: ReviewState.Commented,
    [GitlabReviewerState.RequestedChanges]: ReviewState.ChangesRequested,
    [GitlabReviewerState.Approved]: undefined,
    [GitlabReviewerState.Unapproved]: ReviewState.Dismissed,
};

const requestedReviewerStates: ReadonlyArray<GitlabReviewerState> = [
    GitlabReviewerState.Unreviewed,
    GitlabReviewerState.ReviewStarted,
];

/**
 * The reviewer states that mean the reviewer submitted a review, including an approval that GitLab
 * later removed. Starting a review doesn't count until it's submitted.
 */
const submittedReviewerStates: ReadonlyArray<GitlabReviewerState> = [
    GitlabReviewerState.Reviewed,
    GitlabReviewerState.RequestedChanges,
    GitlabReviewerState.Approved,
    GitlabReviewerState.Unapproved,
];

function hasReviewerState(states: ReadonlyArray<GitlabReviewerState>, state: string | undefined) {
    return check.isEnumValue(state, GitlabReviewerState) && states.includes(state);
}

/**
 * What submitting a review with a {@link ReviewVerdict} does on GitLab: approving is its own
 * request, and the other verdicts set the `reviewer_state` that publishing draft notes takes.
 *
 * @category Internal
 */
export const gitlabReviewerStates: Readonly<
    Record<
        ReviewVerdict,
        {
            isApproval: boolean;
            reviewerState: GitlabReviewerState | undefined;
        }
    >
> = {
    [ReviewVerdict.Approve]: {
        isApproval: true,
        /** Approving sets the reviewer's state itself. */
        reviewerState: undefined,
    },
    [ReviewVerdict.RequestChanges]: {
        isApproval: false,
        reviewerState: GitlabReviewerState.RequestedChanges,
    },
    [ReviewVerdict.Comment]: {
        isApproval: false,
        reviewerState: GitlabReviewerState.Reviewed,
    },
};

/**
 * The system note that GitLab posts when a reviewer moves to each state, as written in
 * `gitlab-org/gitlab` `app/services/system_notes/merge_requests_service.rb`.
 */
const reviewerStateNoteBodies: Readonly<Record<GitlabReviewerState, string | undefined>> = {
    [GitlabReviewerState.Unreviewed]: undefined,
    [GitlabReviewerState.ReviewStarted]: undefined,
    [GitlabReviewerState.Reviewed]: 'left review comments',
    [GitlabReviewerState.RequestedChanges]: 'requested changes',
    [GitlabReviewerState.Approved]: undefined,
    [GitlabReviewerState.Unapproved]: 'unapproved this merge request',
};

/**
 * The state of the review that a {@link ReviewVerdict} creates.
 *
 * @category Internal
 */
export const gitlabVerdictReviewStates: Readonly<Record<ReviewVerdict, ReviewState>> = {
    [ReviewVerdict.Approve]: ReviewState.Approved,
    [ReviewVerdict.RequestChanges]: ReviewState.ChangesRequested,
    [ReviewVerdict.Comment]: ReviewState.Commented,
};

/**
 * Shape definition for an entry from GitLab's merge request reviewers list.
 *
 * @category Internal
 */
export const gitlabReviewerShape = defineShape({
    user: gitlabUserShape,
    state: '',
    /** When the reviewer was added, not when they reviewed. */
    created_at: '',
});

/**
 * Shape definition for GitLab's merge request approvals.
 *
 * @category Internal
 */
export const gitlabApprovalsShape = defineShape({
    approved_by: [
        {
            user: gitlabUserShape,
            approved_at: '',
        },
    ],
    /** Missing on GitLab Community Edition, which has no approval rules. */
    approvals_required: nullableShape(0),
    approvals_left: nullableShape(0),
});

/**
 * Shape definition for a GitLab draft note.
 *
 * @category Internal
 */
export const gitlabDraftNoteShape = defineShape({
    id: 0,
    note: '',
    /** Set on a draft reply to an existing discussion. */
    discussion_id: nullableShape(''),
    position: nullableShape({
        head_sha: nullableShape(''),
        new_path: nullableShape(''),
        new_line: nullableShape(0),
    }),
});

/**
 * Shape definition for an entry from GitLab's merge request diff versions list. Each push makes a
 * new version.
 *
 * @category Internal
 */
export const gitlabDiffVersionShape = defineShape({
    id: 0,
    head_commit_sha: '',
    base_commit_sha: '',
    start_commit_sha: '',
});

/**
 * Shape definition for one file in a GitLab merge request diff version.
 *
 * @category Internal
 */
export const gitlabDiffFileShape = defineShape({
    old_path: '',
    new_path: '',
    /** Empty when the diff is too large for GitLab to show. */
    diff: '',
});

/**
 * A reviewer's or approver's review, built from GitLab's reviewer states and approvals.
 *
 * @category Internal
 */
export function createGitlabReviewId(state: ReviewState, username: string) {
    return [
        state === ReviewState.Approved ? 'approval' : 'reviewer',
        username,
    ].join('/');
}

/**
 * Finds the line on the old side of the diff that a new-side line matches, which GitLab needs to
 * place a comment on an unchanged line. Resolves to `undefined` for added lines.
 *
 * @category Internal
 */
export function findGitlabOldLine(diff: string, newLine: number) {
    const hunkHeaderPattern = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

    const walked = diff.split('\n').reduce<{
        oldLine: number;
        newLine: number;
        match: {oldLine: number | undefined} | undefined;
    }>(
        (state, line) => {
            if (state.match || !line || line.startsWith('\\')) {
                return state;
            }
            const header = hunkHeaderPattern.exec(line);
            if (header) {
                const oldStart = Number(header[1]);
                const newStart = Number(header[2]);
                /** Lines between hunks are unchanged, so they're shifted by the same amount. */
                return newLine < newStart
                    ? {
                          ...state,
                          match: {
                              oldLine: newLine + state.oldLine - state.newLine,
                          },
                      }
                    : {
                          oldLine: oldStart,
                          newLine: newStart,
                          match: undefined,
                      };
            } else if (line.startsWith('+')) {
                return state.newLine === newLine
                    ? {
                          ...state,
                          match: {
                              oldLine: undefined,
                          },
                      }
                    : {
                          ...state,
                          newLine: state.newLine + 1,
                      };
            } else if (line.startsWith('-')) {
                return {
                    ...state,
                    oldLine: state.oldLine + 1,
                };
            } else {
                return state.newLine === newLine
                    ? {
                          ...state,
                          match: {
                              oldLine: state.oldLine,
                          },
                      }
                    : {
                          oldLine: state.oldLine + 1,
                          newLine: state.newLine + 1,
                          match: undefined,
                      };
            }
        },
        {
            oldLine: 1,
            newLine: 1,
            match: undefined,
        },
    );

    return walked.match ? walked.match.oldLine : newLine + walked.oldLine - walked.newLine;
}

/**
 * Builds the body for creating a draft note on a line of a diff version.
 *
 * @category Internal
 */
export function createGitlabDraftNoteInput({
    comment,
    version,
    diffFiles,
}: Readonly<{
    comment: Readonly<NewReviewComment>;
    version: Readonly<typeof gitlabDiffVersionShape.runtimeType>;
    diffFiles: ReadonlyArray<Readonly<typeof gitlabDiffFileShape.runtimeType>>;
}>) {
    const diffFile = diffFiles.find((file) => file.new_path === comment.path);
    const shaPosition = {
        base_sha: version.base_commit_sha,
        start_sha: version.start_commit_sha,
        head_sha: version.head_commit_sha,
        old_path: diffFile?.old_path || comment.path,
        new_path: comment.path,
    };

    return {
        note: comment.body,
        position:
            comment.line == undefined
                ? {
                      position_type: GitlabPositionType.File,
                      ...shaPosition,
                  }
                : {
                      position_type: GitlabPositionType.Text,
                      ...shaPosition,
                      new_line: comment.line,
                      old_line: diffFile
                          ? findGitlabOldLine(diffFile.diff, comment.line)
                          : comment.line,
                  },
    };
}

/**
 * Converts a GitLab draft note on a file to a {@link ReviewComment}.
 *
 * @category Internal
 */
export function mapGitlabDraftNote({
    draftNote,
    mergeRequestUrl,
}: Readonly<{
    draftNote: Readonly<typeof gitlabDraftNoteShape.runtimeType>;
    mergeRequestUrl: string;
}>) {
    return {
        id: String(draftNote.id),
        path: draftNote.position?.new_path || '',
        line: draftNote.position?.new_line ?? undefined,
        isOutdated: false,
        body: draftNote.note,
        /** Drafts aren't on the page until they're published. */
        url: mergeRequestUrl,
    } satisfies ReviewComment;
}

/**
 * Whether a draft note is on a file, rather than a general comment.
 *
 * @category Internal
 */
export function isGitlabFileDraftNote(
    draftNote: Readonly<typeof gitlabDraftNoteShape.runtimeType>,
) {
    return !!draftNote.position?.new_path;
}

/**
 * Whether {@link mapGitlabReviews} needs the merge request's system notes to date any of these
 * reviewers' reviews.
 *
 * @category Internal
 */
export function needsGitlabActivityNotes(
    reviewers: ReadonlyArray<Readonly<typeof gitlabReviewerShape.runtimeType>>,
) {
    return reviewers.some((reviewer) => !!findReviewerStateNoteBody(reviewer.state));
}

function findReviewerStateNoteBody(state: string) {
    return check.isEnumValue(state, GitlabReviewerState)
        ? reviewerStateNoteBodies[state]
        : undefined;
}

function compareNoteCreation({
    first,
    second,
}: Readonly<{first: Readonly<{created_at: string}>; second: Readonly<{created_at: string}>}>) {
    return (
        toTimestamp(createUtcFullDate(first.created_at)) -
        toTimestamp(createUtcFullDate(second.created_at))
    );
}

function compareReviewSubmission({
    first,
    second,
}: Readonly<{
    first: Readonly<Pick<Review, 'submittedAt'>>;
    second: Readonly<Pick<Review, 'submittedAt'>>;
}>) {
    return (
        toTimestamp(assertWrap.isDefined(first.submittedAt)) -
        toTimestamp(assertWrap.isDefined(second.submittedAt))
    );
}

/**
 * When the reviewer last reached their current state: their latest system note for it, or when they
 * were added if there's none.
 */
function findReviewerSubmittedAt({
    reviewer,
    activityNotes,
}: Readonly<{
    reviewer: Readonly<typeof gitlabReviewerShape.runtimeType>;
    activityNotes: ReadonlyArray<Readonly<typeof gitlabSystemNoteShape.runtimeType>>;
}>) {
    const noteBody = findReviewerStateNoteBody(reviewer.state);
    const latestNote = activityNotes
        .filter((note) => {
            return (
                note.system &&
                note.body === noteBody &&
                note.author.username === reviewer.user.username
            );
        })
        .toSorted((first, second) => {
            return compareNoteCreation({
                first,
                second,
            });
        })
        .at(-1);

    return createUtcFullDate(latestNote?.created_at || reviewer.created_at);
}

/**
 * Builds the reviews GitLab implies: one per approval, one per reviewer whose state is a verdict,
 * and the current user's draft notes as a pending review. Submitted reviews come first, oldest
 * first.
 *
 * @category Internal
 */
export function mapGitlabReviews({
    approvals,
    reviewers,
    draftNotes,
    activityNotes,
    viewer,
    mergeRequestUrl,
}: Readonly<{
    approvals: Readonly<typeof gitlabApprovalsShape.runtimeType>;
    reviewers: ReadonlyArray<Readonly<typeof gitlabReviewerShape.runtimeType>>;
    draftNotes: ReadonlyArray<Readonly<typeof gitlabDraftNoteShape.runtimeType>>;
    /**
     * The merge request's system notes, which date reviewers' reviews. Only needed when
     * {@link needsGitlabActivityNotes} is `true`. Other notes are ignored.
     */
    activityNotes: ReadonlyArray<Readonly<typeof gitlabSystemNoteShape.runtimeType>>;
    viewer: Readonly<ForgeUser>;
    mergeRequestUrl: string;
}>) {
    const approvalReviews = approvals.approved_by.map((approval): Review => {
        return {
            id: createGitlabReviewId(ReviewState.Approved, approval.user.username),
            author: mapGitlabUser(approval.user),
            state: ReviewState.Approved,
            commitSha: undefined,
            body: '',
            url: mergeRequestUrl,
            submittedAt: createUtcFullDate(approval.approved_at),
        };
    });
    const reviewerReviews = reviewers.flatMap((reviewer): Review[] => {
        const state = check.isEnumValue(reviewer.state, GitlabReviewerState)
            ? reviewerReviewStates[reviewer.state]
            : undefined;

        return state
            ? [
                  {
                      id: createGitlabReviewId(state, reviewer.user.username),
                      author: mapGitlabUser(reviewer.user),
                      state,
                      commitSha: undefined,
                      body: '',
                      url: mergeRequestUrl,
                      submittedAt: findReviewerSubmittedAt({
                          reviewer,
                          activityNotes,
                      }),
                  },
              ]
            : [];
    });
    const pendingReviews: Review[] = draftNotes.length
        ? [
              {
                  id: gitlabPendingReviewId,
                  author: viewer,
                  state: ReviewState.Pending,
                  commitSha:
                      draftNotes.find((draftNote) => draftNote.position?.head_sha)?.position
                          ?.head_sha || undefined,
                  body: draftNotes
                      .filter((draftNote) => {
                          return !isGitlabFileDraftNote(draftNote) && !draftNote.discussion_id;
                      })
                      .map((draftNote) => draftNote.note)
                      .join('\n\n'),
                  url: mergeRequestUrl,
                  submittedAt: undefined,
              },
          ]
        : [];

    return [
        ...[
            ...approvalReviews,
            ...reviewerReviews,
        ].toSorted((first, second) => {
            return compareReviewSubmission({
                first,
                second,
            });
        }),
        ...pendingReviews,
    ];
}

/**
 * The reviewers who haven't given their review yet.
 *
 * @category Internal
 */
export function mapGitlabReviewRequests(
    reviewers: ReadonlyArray<Readonly<typeof gitlabReviewerShape.runtimeType>>,
) {
    return reviewers
        .filter((reviewer) => hasReviewerState(requestedReviewerStates, reviewer.state))
        .map((reviewer): ReviewRequest => {
            return {
                user: mapGitlabUser(reviewer.user),
                team: undefined,
                requestedBy: undefined,
                requestedAt: undefined,
            };
        });
}

/**
 * Shape definition for a GitLab note, as {@link mapGitlabReviews} and
 * {@link addGitlabReviewRequestDetails} read system notes.
 *
 * @category Internal
 */
export const gitlabSystemNoteShape = defineShape({
    body: '',
    author: gitlabUserShape,
    created_at: '',
    system: false,
});

/** GitLab writes a request as "requested review from @first, @second, and @third". */
const reviewRequestNotePrefix = 'requested review from ';

function findRequestedUsernames(note: Readonly<typeof gitlabSystemNoteShape.runtimeType>) {
    return note.system && note.body.startsWith(reviewRequestNotePrefix)
        ? (note.body.slice(reviewRequestNotePrefix.length).match(/@[\w.-]*[\w-]/g) || []).map(
              (mention) => mention.slice(1),
          )
        : [];
}

/**
 * Whether `note` is GitLab's system note that a review was requested from `username`.
 *
 * @category Internal
 */
export function isGitlabReviewRequestNote(
    note: Readonly<typeof gitlabSystemNoteShape.runtimeType>,
    username: string,
) {
    return findRequestedUsernames(note).includes(username);
}

/**
 * Sets `requestedBy` and `requestedAt` on each request from the newest "requested review from" note
 * that names its user, which GitLab writes as the requester at the time of the request. Requests
 * with no such note, such as one made when the merge request was created, keep both `undefined`.
 *
 * @category Internal
 */
export function addGitlabReviewRequestDetails({
    requests,
    notes,
}: Readonly<{
    requests: ReadonlyArray<Readonly<ReviewRequest>>;
    notes: ReadonlyArray<Readonly<typeof gitlabSystemNoteShape.runtimeType>>;
}>) {
    return requests.map((request): ReviewRequest => {
        const note = notes
            .filter((candidate) => {
                return (
                    !!request.user && isGitlabReviewRequestNote(candidate, request.user.username)
                );
            })
            .toSorted((first, second) => {
                return compareNoteCreation({
                    first,
                    second,
                });
            })
            .at(-1);

        return {
            ...request,
            requestedBy: note && mapGitlabUser(note.author),
            requestedAt: note && createUtcFullDate(note.created_at),
        };
    });
}

/**
 * Builds the current user's review status from the reviews {@link mapGitlabReviews} or
 * {@link mapGitlabGraphqlReviews} built. GitLab doesn't record which commit a review was on, so
 * `isOnHead` is always `true`.
 *
 * @category Internal
 */
export function mapGitlabViewerReviewStatus({
    isAuthor,
    reviews,
    reviewRequests,
    viewerUsername,
}: Readonly<{
    isAuthor: boolean;
    reviews: ReadonlyArray<Readonly<Review>>;
    reviewRequests: ReadonlyArray<Readonly<ReviewRequest>>;
    viewerUsername: string;
}>) {
    const viewerReviews = reviews.filter((review) => review.author?.username === viewerUsername);
    /** The pending review comes after every submitted one. */
    const latestReview = viewerReviews.at(-1);

    const viewerRequest = reviewRequests.find((request) => {
        return request.user?.username === viewerUsername;
    });

    return createViewerReviewStatus({
        isAuthor,
        request: viewerRequest && {
            team: undefined,
            isCodeOwner: false,
            requestedAt: viewerRequest.requestedAt,
        },
        latestReview: latestReview && {
            state: latestReview.state,
            submittedAt: latestReview.submittedAt,
            commitSha: undefined,
            isOnHead: true,
        },
        hasPendingDraft: viewerReviews.some((review) => review.state === ReviewState.Pending),
    });
}

/**
 * Shape definition for a GitLab user in a GraphQL response.
 *
 * @category Internal
 */
export const gitlabGraphqlUserShape = defineShape({
    username: '',
    name: '',
    /** Relative to the host for uploaded avatars. */
    avatarUrl: nullableShape(''),
    webUrl: '',
    bot: false,
});

/**
 * Shape definition for a merge request reviewer in a GraphQL response.
 *
 * @category Internal
 */
export const gitlabGraphqlReviewerShape = intersectShape(gitlabGraphqlUserShape, {
    mergeRequestInteraction: nullableShape({
        /** A {@link GitlabReviewerState} in uppercase. */
        reviewState: nullableShape(''),
        approvedAt: nullableShape(''),
        /**
         * When the reviewer's state last changed. `null` when it hasn't changed since GitLab 19.2,
         * which started recording it.
         */
        updatedAt: nullableShape(''),
    }),
});

/**
 * Converts a GitLab GraphQL user to a {@link ForgeUser}.
 *
 * @category Internal
 */
export function mapGitlabGraphqlUser({
    user,
    origin,
}: Readonly<{
    user: Readonly<typeof gitlabGraphqlUserShape.runtimeType>;
    origin: string;
}>) {
    return {
        username: user.username,
        displayName: user.bot ? '' : user.name,
        avatarUrl: user.avatarUrl ? new URL(user.avatarUrl, origin).href : '',
        profileUrl: user.webUrl,
        isBot: user.bot,
    } satisfies ForgeUser;
}

function findGraphqlReviewerState(
    reviewer: Readonly<typeof gitlabGraphqlReviewerShape.runtimeType>,
) {
    const state = reviewer.mergeRequestInteraction?.reviewState?.toLowerCase();
    return check.isEnumValue(state, GitlabReviewerState) ? state : undefined;
}

/**
 * The GraphQL reviewers who haven't given their review yet.
 *
 * @category Internal
 */
export function mapGitlabGraphqlReviewRequests({
    reviewers,
    origin,
}: Readonly<{
    reviewers: ReadonlyArray<Readonly<typeof gitlabGraphqlReviewerShape.runtimeType>>;
    origin: string;
}>) {
    return reviewers
        .filter((reviewer) => {
            return hasReviewerState(requestedReviewerStates, findGraphqlReviewerState(reviewer));
        })
        .map((reviewer): ReviewRequest => {
            return {
                user: mapGitlabGraphqlUser({
                    user: reviewer,
                    origin,
                }),
                team: undefined,
                requestedBy: undefined,
                requestedAt: undefined,
            };
        });
}

/**
 * Whether the GraphQL reviewer with this username has submitted a review. An approval from someone
 * who isn't a reviewer isn't a reviewer state, so it isn't found here.
 *
 * @category Internal
 */
export function hasGraphqlReviewerReviewed({
    reviewers,
    username,
}: Readonly<{
    reviewers: ReadonlyArray<Readonly<typeof gitlabGraphqlReviewerShape.runtimeType>>;
    username: string;
}>) {
    return reviewers.some((reviewer) => {
        return (
            reviewer.username === username &&
            hasReviewerState(submittedReviewerStates, findGraphqlReviewerState(reviewer))
        );
    });
}

/**
 * Same as {@link mapGitlabReviews} but from one GraphQL query instead of several REST requests.
 * Resolves to `undefined` when GraphQL doesn't date every review, such as an approver who isn't a
 * reviewer or a reviewer whose state hasn't changed since GitLab 19.2, so the caller can fall back
 * to {@link mapGitlabReviews}. GraphQL doesn't show draft notes, so the current user's pending
 * review is guessed from their reviewer state: GitLab marks a reviewer's review as started when
 * they write their first draft note. A pending review from a user who isn't a reviewer is missed,
 * and its body is always empty.
 *
 * @category Internal
 */
export function mapGitlabGraphqlReviews({
    approvers,
    reviewers,
    viewer,
    mergeRequestUrl,
    origin,
}: Readonly<{
    approvers: ReadonlyArray<Readonly<typeof gitlabGraphqlUserShape.runtimeType>>;
    reviewers: ReadonlyArray<Readonly<typeof gitlabGraphqlReviewerShape.runtimeType>>;
    viewer: Readonly<ForgeUser>;
    mergeRequestUrl: string;
    origin: string;
}>) {
    const approvalReviews = approvers.map((approver) => {
        const approvedAt = reviewers.find((reviewer) => reviewer.username === approver.username)
            ?.mergeRequestInteraction?.approvedAt;

        return {
            user: approver,
            state: ReviewState.Approved,
            submittedAt: approvedAt || undefined,
        };
    });
    const reviewerReviews = reviewers.flatMap((reviewer) => {
        const reviewerState = findGraphqlReviewerState(reviewer);
        const state = reviewerState && reviewerReviewStates[reviewerState];

        return state
            ? [
                  {
                      user: reviewer,
                      state,
                      submittedAt: reviewer.mergeRequestInteraction?.updatedAt || undefined,
                  },
              ]
            : [];
    });
    const submittedReviews = [
        ...approvalReviews,
        ...reviewerReviews,
    ];

    if (submittedReviews.some((review) => !review.submittedAt)) {
        return undefined;
    }

    const isViewerReviewStarted = reviewers.some((reviewer) => {
        return (
            reviewer.username === viewer.username &&
            findGraphqlReviewerState(reviewer) === GitlabReviewerState.ReviewStarted
        );
    });
    const pendingReviews: Review[] = isViewerReviewStarted
        ? [
              {
                  id: gitlabPendingReviewId,
                  author: viewer,
                  state: ReviewState.Pending,
                  commitSha: undefined,
                  body: '',
                  url: mergeRequestUrl,
                  submittedAt: undefined,
              },
          ]
        : [];

    return [
        ...submittedReviews
            .map((review): Review => {
                return {
                    id: createGitlabReviewId(review.state, review.user.username),
                    author: mapGitlabGraphqlUser({
                        user: review.user,
                        origin,
                    }),
                    state: review.state,
                    commitSha: undefined,
                    body: '',
                    url: mergeRequestUrl,
                    submittedAt: createUtcFullDate(assertWrap.isDefined(review.submittedAt)),
                };
            })
            .toSorted((first, second) => {
                return compareReviewSubmission({
                    first,
                    second,
                });
            }),
        ...pendingReviews,
    ];
}
