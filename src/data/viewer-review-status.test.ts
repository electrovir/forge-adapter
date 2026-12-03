import {assert} from '@augment-vir/assert';
import {describe, it, itCases} from '@augment-vir/test';
import {createUtcFullDate} from 'date-vir';
import {ReviewState} from './review.js';
import {createViewerReviewStatus, ViewerReviewAction} from './viewer-review-status.js';

const baseParams: Parameters<typeof createViewerReviewStatus>[0] = {
    isAuthor: false,
    request: undefined,
    latestReview: undefined,
    hasPendingDraft: false,
};

const request = {
    team: undefined,
    isCodeOwner: false,
    requestedAt: createUtcFullDate('2026-10-29T12:00:00Z'),
};

function createLatestReview(state: ReviewState, isOnHead = true) {
    return {
        state,
        submittedAt: createUtcFullDate('2026-10-28T12:00:00Z'),
        commitSha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
        isOnHead,
    };
}

describe(createViewerReviewStatus.name, () => {
    itCases(
        (params: Partial<typeof baseParams>) => {
            return createViewerReviewStatus({
                ...baseParams,
                ...params,
            }).action;
        },
        [
            {
                it: 'puts authorship first',
                input: {
                    isAuthor: true,
                    request,
                    hasPendingDraft: true,
                },
                expect: ViewerReviewAction.Author,
            },
            {
                it: 'puts a pending draft before a request',
                input: {
                    request,
                    hasPendingDraft: true,
                },
                expect: ViewerReviewAction.DraftInProgress,
            },
            {
                it: 'reports a first request',
                input: {
                    request,
                },
                expect: ViewerReviewAction.ReviewRequested,
            },
            {
                it: 'reports a request made after the latest review as a re-request',
                input: {
                    request,
                    latestReview: createLatestReview(ReviewState.Approved),
                },
                expect: ViewerReviewAction.ReReviewRequested,
            },
            {
                it: 'treats a request without a time as a re-request when a review exists',
                input: {
                    request: {
                        ...request,
                        requestedAt: undefined,
                    },
                    latestReview: createLatestReview(ReviewState.Approved),
                },
                expect: ViewerReviewAction.ReReviewRequested,
            },
            {
                it: 'does not count a request older than the latest review as a re-request',
                input: {
                    request: {
                        ...request,
                        requestedAt: createUtcFullDate('2026-10-27T12:00:00Z'),
                    },
                    latestReview: createLatestReview(ReviewState.Commented),
                },
                expect: ViewerReviewAction.ReviewRequested,
            },
            {
                it: 'reports an approval on the head commit',
                input: {
                    latestReview: createLatestReview(ReviewState.Approved),
                },
                expect: ViewerReviewAction.Approved,
            },
            {
                it: 'reports an approval on an older commit as outdated',
                input: {
                    latestReview: createLatestReview(ReviewState.Approved, false),
                },
                expect: ViewerReviewAction.ApprovedOutdated,
            },
            {
                it: 'reports requested changes',
                input: {
                    latestReview: createLatestReview(ReviewState.ChangesRequested),
                },
                expect: ViewerReviewAction.ChangesRequested,
            },
            {
                it: 'reports a comment',
                input: {
                    latestReview: createLatestReview(ReviewState.Commented),
                },
                expect: ViewerReviewAction.Commented,
            },
            {
                it: 'reports a dismissal',
                input: {
                    latestReview: createLatestReview(ReviewState.Dismissed),
                },
                expect: ViewerReviewAction.Dismissed,
            },
            {
                it: 'treats a pending latest review as a draft',
                input: {
                    latestReview: createLatestReview(ReviewState.Pending),
                },
                expect: ViewerReviewAction.DraftInProgress,
            },
            {
                it: 'does not count a request as a re-request when the latest review is pending',
                input: {
                    request,
                    latestReview: {
                        ...createLatestReview(ReviewState.Pending),
                        submittedAt: undefined,
                    },
                },
                expect: ViewerReviewAction.ReviewRequested,
            },
            {
                it: 'reports no involvement',
                input: {},
                expect: ViewerReviewAction.NotInvolved,
            },
        ],
    );
    it('adds isReRequest to the request', () => {
        assert.deepEquals(
            createViewerReviewStatus({
                ...baseParams,
                request,
            }).request,
            {
                ...request,
                isReRequest: false,
            },
        );
    });
});
