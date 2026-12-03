// cspell:words unreviewed

import {assert} from '@augment-vir/assert';
import {describe, it, itCases} from '@augment-vir/test';
import {createUtcFullDate} from 'date-vir';
import {ReviewState} from '../../data/review.js';
import {ViewerReviewAction} from '../../data/viewer-review-status.js';
import {mapGitlabUser} from './gitlab-merge-request.js';
import {
    createGitlabDiffVersion,
    createGitlabDraftNote,
    createGitlabGraphqlReviewer,
    createGitlabGraphqlUser,
    createGitlabReviewer,
    createGitlabUser,
} from './gitlab-responses.mock.js';
import {GitlabPositionType} from './gitlab-review-thread.js';
import {
    addGitlabReviewRequestDetails,
    createGitlabDraftNoteInput,
    findGitlabOldLine,
    GitlabReviewerState,
    hasGraphqlReviewerReviewed,
    isGitlabReviewRequestNote,
    mapGitlabDraftNote,
    mapGitlabGraphqlReviewRequests,
    mapGitlabGraphqlReviews,
    mapGitlabReviewRequests,
    mapGitlabReviews,
    mapGitlabViewerReviewStatus,
    needsGitlabActivityNotes,
    type gitlabSystemNoteShape,
} from './gitlab-review.js';

describe(findGitlabOldLine.name, () => {
    const addedLineDiff = '@@ -1,3 +1,4 @@\n one\n+two\n three\n four\n';

    itCases(findGitlabOldLine, [
        {
            it: 'matches an unchanged line',
            inputs: [
                addedLineDiff,
                3,
            ],
            expect: 2,
        },
        {
            it: 'has no old line for an added line',
            inputs: [
                addedLineDiff,
                2,
            ],
            expect: undefined,
        },
        {
            it: 'shifts a line after the last hunk',
            inputs: [
                addedLineDiff,
                10,
            ],
            expect: 9,
        },
        {
            it: 'skips removed lines',
            inputs: [
                '@@ -1,3 +1,2 @@\n one\n-two\n three\n\\ No newline at end of file',
                2,
            ],
            expect: 3,
        },
        {
            it: 'shifts a line between hunks',
            inputs: [
                '@@ -1,2 +1,3 @@\n a\n+b\n c\n@@ -10,2 +11,2 @@\n x\n y',
                5,
            ],
            expect: 4,
        },
        {
            it: 'matches a line in a later hunk',
            inputs: [
                '@@ -1,2 +1,3 @@\n a\n+b\n c\n@@ -10,2 +11,2 @@\n x\n y',
                12,
            ],
            expect: 11,
        },
        {
            it: 'keeps a line before the first hunk',
            inputs: [
                '@@ -5,1 +5,2 @@\n e\n+f',
                1,
            ],
            expect: 1,
        },
        {
            it: 'keeps the line for an empty diff',
            inputs: [
                '',
                7,
            ],
            expect: 7,
        },
    ]);
});

describe(mapGitlabViewerReviewStatus.name, () => {
    const viewerReviewer = createGitlabReviewer({
        user: createGitlabUser({
            username: 'viewer-user',
        }),
    });
    const approval = {
        id: 'approval/viewer-user',
        author: mapGitlabUser(
            createGitlabUser({
                username: 'viewer-user',
            }),
        ),
        state: ReviewState.Approved,
        commitSha: undefined,
        body: '',
        url: 'https://gitlab.example.com/example-owner/example-repo/-/merge_requests/5',
        submittedAt: createUtcFullDate('2026-10-29T10:00:00.000Z'),
    };

    it('reports a re-request after an approval', () => {
        assert.strictEquals(
            mapGitlabViewerReviewStatus({
                isAuthor: false,
                reviews: [
                    approval,
                ],
                reviewRequests: mapGitlabReviewRequests([
                    viewerReviewer,
                ]),
                viewerUsername: 'viewer-user',
            }).action,
            ViewerReviewAction.ReReviewRequested,
        );
    });
    it('reports a draft in progress over an approval', () => {
        assert.strictEquals(
            mapGitlabViewerReviewStatus({
                isAuthor: false,
                reviews: [
                    approval,
                    {
                        ...approval,
                        id: 'pending',
                        state: ReviewState.Pending,
                        submittedAt: undefined,
                    },
                ],
                reviewRequests: [],
                viewerUsername: 'viewer-user',
            }).action,
            ViewerReviewAction.DraftInProgress,
        );
    });
});

describe(mapGitlabReviewRequests.name, () => {
    it('only includes reviewers who have not reviewed', () => {
        assert.deepEquals(
            mapGitlabReviewRequests([
                createGitlabReviewer(),
                createGitlabReviewer({
                    state: GitlabReviewerState.ReviewStarted,
                }),
                createGitlabReviewer({
                    state: GitlabReviewerState.Reviewed,
                }),
            ]).map((request) => request.user?.username),
            [
                'reviewer-user',
                'reviewer-user',
            ],
        );
    });
});

describe(needsGitlabActivityNotes.name, () => {
    itCases(needsGitlabActivityNotes, [
        {
            it: "is true when a reviewer's state is dated by a system note",
            input: [
                createGitlabReviewer(),
                createGitlabReviewer({
                    state: GitlabReviewerState.Reviewed,
                }),
            ],
            expect: true,
        },
        {
            it: 'is false for states without a system note, including unknown ones',
            input: [
                createGitlabReviewer(),
                createGitlabReviewer({
                    state: 'some-future-state',
                }),
            ],
            expect: false,
        },
    ]);
});

describe(mapGitlabReviews.name, () => {
    it("leaves draft replies out of the pending review's body", () => {
        assert.deepEquals(
            mapGitlabReviews({
                approvals: {
                    approved_by: [],
                },
                reviewers: [],
                draftNotes: [
                    createGitlabDraftNote({
                        note: 'General draft.',
                        position: null,
                    }),
                    createGitlabDraftNote({
                        id: 302,
                        note: 'Draft reply.',
                        discussion_id: 'abc123',
                        position: null,
                    }),
                ],
                activityNotes: [],
                viewer: mapGitlabUser(createGitlabUser()),
                mergeRequestUrl:
                    'https://gitlab.example.com/example-owner/example-repo/-/merge_requests/5',
            }).map((review) => review.body),
            [
                'General draft.',
            ],
        );
    });
    it('builds a pending review from general draft notes alone', () => {
        const generalDraft = createGitlabDraftNote({
            note: 'General draft.',
            position: null,
        });

        assert.deepEquals(
            {
                reviews: mapGitlabReviews({
                    approvals: {
                        approved_by: [],
                    },
                    reviewers: [],
                    draftNotes: [
                        generalDraft,
                    ],
                    activityNotes: [],
                    viewer: mapGitlabUser(createGitlabUser()),
                    mergeRequestUrl:
                        'https://gitlab.example.com/example-owner/example-repo/-/merge_requests/5',
                }).map((review) => {
                    return {
                        state: review.state,
                        commitSha: review.commitSha,
                        body: review.body,
                    };
                }),
                comment: mapGitlabDraftNote({
                    draftNote: generalDraft,
                    mergeRequestUrl:
                        'https://gitlab.example.com/example-owner/example-repo/-/merge_requests/5',
                }),
            },
            {
                reviews: [
                    {
                        state: ReviewState.Pending,
                        commitSha: undefined,
                        body: 'General draft.',
                    },
                ],
                comment: {
                    id: '301',
                    path: '',
                    line: undefined,
                    isOutdated: false,
                    body: 'General draft.',
                    url: 'https://gitlab.example.com/example-owner/example-repo/-/merge_requests/5',
                },
            },
        );
    });

    it("dates a reviewer's review by their latest matching system note", () => {
        function createActivityNote(
            overrides: Partial<typeof gitlabSystemNoteShape.runtimeType>,
        ): typeof gitlabSystemNoteShape.runtimeType {
            return {
                body: 'requested changes',
                author: createGitlabUser({
                    username: 'reviewer-user',
                }),
                created_at: '2026-10-30T10:00:00.000Z',
                system: true,
                ...overrides,
            };
        }

        assert.deepEquals(
            mapGitlabReviews({
                approvals: {
                    approved_by: [],
                },
                reviewers: [
                    createGitlabReviewer({
                        state: GitlabReviewerState.RequestedChanges,
                    }),
                    createGitlabReviewer({
                        user: createGitlabUser({
                            id: 203,
                            username: 'other-reviewer',
                        }),
                        state: GitlabReviewerState.Reviewed,
                    }),
                ],
                draftNotes: [],
                activityNotes: [
                    createActivityNote({}),
                    createActivityNote({
                        created_at: '2026-10-31T10:00:00.000Z',
                    }),
                    createActivityNote({
                        body: 'left review comments',
                        created_at: '2026-11-01T10:00:00.000Z',
                    }),
                    createActivityNote({
                        system: false,
                        created_at: '2026-11-02T10:00:00.000Z',
                    }),
                ],
                viewer: mapGitlabUser(createGitlabUser()),
                mergeRequestUrl:
                    'https://gitlab.example.com/example-owner/example-repo/-/merge_requests/5',
            }).map((review) => {
                return {
                    username: review.author?.username,
                    submittedAt: review.submittedAt,
                };
            }),
            [
                {
                    username: 'other-reviewer',
                    /** No note of theirs matches, so it falls back to when they were added. */
                    submittedAt: createUtcFullDate('2026-10-29T09:00:00.000Z'),
                },
                {
                    username: 'reviewer-user',
                    submittedAt: createUtcFullDate('2026-10-31T10:00:00.000Z'),
                },
            ],
        );
    });
});

describe(hasGraphqlReviewerReviewed.name, () => {
    function createReviewer(username: string, reviewState: string | null) {
        return createGitlabGraphqlReviewer({
            username,
            mergeRequestInteraction: reviewState
                ? {
                      reviewState,
                      approvedAt: null,
                      updatedAt: null,
                  }
                : null,
        });
    }

    itCases(hasGraphqlReviewerReviewed, [
        ...[
            'REVIEWED',
            'REQUESTED_CHANGES',
            'APPROVED',
            'UNAPPROVED',
        ].map((reviewState) => {
            return {
                it: `matches ${reviewState}`,
                input: {
                    reviewers: [
                        createReviewer('viewer-user', reviewState),
                    ],
                    username: 'viewer-user',
                },
                expect: true,
            };
        }),
        ...[
            'UNREVIEWED',
            'REVIEW_STARTED',
            'SOME_FUTURE_STATE',
        ].map((reviewState) => {
            return {
                it: `ignores ${reviewState}`,
                input: {
                    reviewers: [
                        createReviewer('viewer-user', reviewState),
                    ],
                    username: 'viewer-user',
                },
                expect: false,
            };
        }),
        {
            it: 'ignores a reviewer without a state and other reviewers',
            input: {
                reviewers: [
                    createReviewer('viewer-user', null),
                    createReviewer('other-user', 'APPROVED'),
                ],
                username: 'viewer-user',
            },
            expect: false,
        },
    ]);
});

describe(mapGitlabGraphqlReviewRequests.name, () => {
    it('only includes reviewers who have not reviewed', () => {
        assert.deepEquals(
            mapGitlabGraphqlReviewRequests({
                reviewers: [
                    createGitlabGraphqlReviewer(),
                    createGitlabGraphqlReviewer({
                        username: 'approver-user',
                        mergeRequestInteraction: {
                            reviewState: 'APPROVED',
                            approvedAt: null,
                            updatedAt: null,
                        },
                    }),
                    createGitlabGraphqlReviewer({
                        username: 'unknown-user',
                        mergeRequestInteraction: null,
                    }),
                ],
                origin: 'https://gitlab.example.com',
            }),
            [
                {
                    user: {
                        username: 'reviewer-user',
                        displayName: 'Reviewer User',
                        avatarUrl:
                            'https://gitlab.example.com/uploads/-/system/user/avatar/202/avatar.png',
                        profileUrl: 'https://gitlab.example.com/reviewer-user',
                        isBot: false,
                    },
                    team: undefined,
                    requestedBy: undefined,
                    requestedAt: undefined,
                },
            ],
        );
    });
});

describe(mapGitlabGraphqlReviews.name, () => {
    const viewer = {
        username: 'viewer-user',
        displayName: 'Viewer User',
        avatarUrl: '',
        profileUrl: 'https://gitlab.example.com/viewer-user',
        isBot: false,
    };
    const mergeRequestUrl =
        'https://gitlab.example.com/example-owner/example-repo/-/merge_requests/5';

    it('dates approvals and reviews from reviewer interactions, oldest first', () => {
        assert.deepEquals(
            mapGitlabGraphqlReviews({
                approvers: [
                    createGitlabGraphqlUser({
                        username: 'approver-user',
                        avatarUrl: null,
                        bot: true,
                    }),
                ],
                reviewers: [
                    createGitlabGraphqlReviewer({
                        username: 'approver-user',
                        mergeRequestInteraction: {
                            reviewState: 'APPROVED',
                            approvedAt: '2026-11-02T10:00:00Z',
                            updatedAt: '2026-11-02T10:00:00Z',
                        },
                    }),
                    createGitlabGraphqlReviewer({
                        mergeRequestInteraction: {
                            reviewState: 'REQUESTED_CHANGES',
                            approvedAt: null,
                            updatedAt: '2026-11-01T10:00:00Z',
                        },
                    }),
                    createGitlabGraphqlReviewer({
                        username: 'viewer-user',
                        mergeRequestInteraction: {
                            reviewState: 'REVIEW_STARTED',
                            approvedAt: null,
                            updatedAt: null,
                        },
                    }),
                ],
                viewer,
                mergeRequestUrl,
                origin: 'https://gitlab.example.com',
            })?.map((review) => {
                return {
                    id: review.id,
                    username: review.author?.username,
                    displayName: review.author?.displayName,
                    state: review.state,
                    submittedAt: review.submittedAt,
                };
            }),
            [
                {
                    id: 'reviewer/reviewer-user',
                    username: 'reviewer-user',
                    displayName: 'Reviewer User',
                    state: ReviewState.ChangesRequested,
                    submittedAt: createUtcFullDate('2026-11-01T10:00:00.000Z'),
                },
                {
                    id: 'approval/approver-user',
                    username: 'approver-user',
                    displayName: '',
                    state: ReviewState.Approved,
                    submittedAt: createUtcFullDate('2026-11-02T10:00:00.000Z'),
                },
                {
                    id: 'pending',
                    username: 'viewer-user',
                    displayName: 'Viewer User',
                    state: ReviewState.Pending,
                    submittedAt: undefined,
                },
            ],
        );
    });
    it('gives up on an approval from someone who is not a reviewer', () => {
        assert.isUndefined(
            mapGitlabGraphqlReviews({
                approvers: [
                    createGitlabGraphqlUser({
                        username: 'approver-user',
                    }),
                ],
                reviewers: [],
                viewer,
                mergeRequestUrl,
                origin: 'https://gitlab.example.com',
            }),
        );
    });
    it('gives up on a review with no date', () => {
        assert.isUndefined(
            mapGitlabGraphqlReviews({
                approvers: [],
                reviewers: [
                    createGitlabGraphqlReviewer({
                        mergeRequestInteraction: {
                            reviewState: 'REVIEWED',
                            approvedAt: null,
                            updatedAt: null,
                        },
                    }),
                ],
                viewer,
                mergeRequestUrl,
                origin: 'https://gitlab.example.com',
            }),
        );
    });
});

describe(createGitlabDraftNoteInput.name, () => {
    const version = createGitlabDiffVersion();
    const diffFiles = [
        {
            old_path: 'src/old.ts',
            new_path: 'src/new.ts',
            diff: '@@ -1,3 +1,4 @@\n one\n+two\n three\n four\n',
        },
    ];

    it('builds a whole-file position when the comment has no line', () => {
        assert.deepEquals(
            createGitlabDraftNoteInput({
                comment: {
                    path: 'src/new.ts',
                    body: 'File comment.',
                },
                version,
                diffFiles,
            }),
            {
                note: 'File comment.',
                position: {
                    position_type: GitlabPositionType.File,
                    base_sha: version.base_commit_sha,
                    start_sha: version.start_commit_sha,
                    head_sha: version.head_commit_sha,
                    old_path: 'src/old.ts',
                    new_path: 'src/new.ts',
                },
            },
        );
    });
    it('builds a line position, with the path as the old path for an unknown file', () => {
        assert.deepEquals(
            createGitlabDraftNoteInput({
                comment: {
                    path: 'src/other.ts',
                    body: 'Line comment.',
                    line: 4,
                },
                version,
                diffFiles,
            }),
            {
                note: 'Line comment.',
                position: {
                    position_type: GitlabPositionType.Text,
                    base_sha: version.base_commit_sha,
                    start_sha: version.start_commit_sha,
                    head_sha: version.head_commit_sha,
                    old_path: 'src/other.ts',
                    new_path: 'src/other.ts',
                    new_line: 4,
                    old_line: 4,
                },
            },
        );
    });
});

describe('review request notes', () => {
    function createRequestNote(
        body: string,
        overrides: Partial<Parameters<typeof isGitlabReviewRequestNote>[0]> = {},
    ) {
        return {
            body,
            author: createGitlabUser({
                username: 'requester',
            }),
            created_at: '2026-10-30T10:00:00.000Z',
            system: true,
            ...overrides,
        };
    }

    it('recognizes system notes that name the user', () => {
        const note = createRequestNote(
            'requested review from @first-user, @second.user, and @third_user',
        );

        assert.deepEquals(
            [
                'first-user',
                'second.user',
                'third_user',
                'other-user',
            ].map((username) => isGitlabReviewRequestNote(note, username)),
            [
                true,
                true,
                true,
                false,
            ],
        );
    });
    it('ignores notes that are not system request notes', () => {
        assert.isFalse(
            isGitlabReviewRequestNote(
                createRequestNote('requested review from @first-user', {
                    system: false,
                }),
                'first-user',
            ),
        );
        assert.isFalse(
            isGitlabReviewRequestNote(createRequestNote('mentioned @first-user'), 'first-user'),
        );
        assert.isFalse(
            isGitlabReviewRequestNote(
                createRequestNote('requested review from nobody'),
                'first-user',
            ),
        );
    });
    it('sets requestedBy and requestedAt from the newest matching note', () => {
        const requests = addGitlabReviewRequestDetails({
            requests: [
                {
                    user: mapGitlabUser(
                        createGitlabUser({
                            username: 'first-user',
                        }),
                    ),
                    team: undefined,
                    requestedBy: undefined,
                    requestedAt: undefined,
                },
                {
                    user: mapGitlabUser(
                        createGitlabUser({
                            username: 'idle-user',
                        }),
                    ),
                    team: undefined,
                    requestedBy: undefined,
                    requestedAt: undefined,
                },
                {
                    user: undefined,
                    team: undefined,
                    requestedBy: undefined,
                    requestedAt: undefined,
                },
            ],
            notes: [
                createRequestNote('requested review from @first-user'),
                createRequestNote('requested review from @first-user', {
                    created_at: '2026-10-31T10:00:00.000Z',
                    author: createGitlabUser({
                        username: 'later-requester',
                    }),
                }),
            ],
        });

        assert.deepEquals(
            requests.map((request) => {
                return {
                    requestedBy: request.requestedBy?.username,
                    requestedAt: request.requestedAt,
                };
            }),
            [
                {
                    requestedBy: 'later-requester',
                    requestedAt: createUtcFullDate('2026-10-31T10:00:00.000Z'),
                },
                {
                    requestedBy: undefined,
                    requestedAt: undefined,
                },
                {
                    requestedBy: undefined,
                    requestedAt: undefined,
                },
            ],
        );
    });
});
