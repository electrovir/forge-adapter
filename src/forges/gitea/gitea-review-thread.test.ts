import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {createGiteaReviewComment} from './gitea-responses.mock.js';
import {mapGiteaReviewThreads} from './gitea-review-thread.js';

describe(mapGiteaReviewThreads.name, () => {
    it('orders comments posted in the same second by id', () => {
        const threads = mapGiteaReviewThreads({
            comments: [
                {
                    comment: createGiteaReviewComment({
                        id: 31,
                    }),
                    reactions: [],
                },
                {
                    comment: createGiteaReviewComment({
                        id: 30,
                    }),
                    reactions: [],
                },
            ],
            canToggleResolved: false,
            isThreadPerReview: false,
        });

        assert.deepEquals(
            threads.map((thread) => {
                return {
                    id: thread.id,
                    commentIds: thread.comments.map((comment) => comment.id),
                };
            }),
            [
                {
                    id: '20/30',
                    commentIds: [
                        '30',
                        '31',
                    ],
                },
            ],
        );
    });
});
