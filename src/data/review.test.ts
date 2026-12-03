import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {forgeUserShape} from './forge-user.js';
import {pickLatestVerdicts, ReviewState} from './review.js';

function createReview(username: string | undefined, state: ReviewState) {
    return {
        author: username
            ? {
                  ...forgeUserShape.default,
                  username,
              }
            : undefined,
        state,
    };
}

describe(pickLatestVerdicts.name, () => {
    it("keeps each reviewer's latest verdict in review order", () => {
        const firstApproval = createReview('reviewer-a', ReviewState.Approved);
        const changeRequest = createReview('reviewer-b', ReviewState.ChangesRequested);
        const laterApproval = createReview('reviewer-a', ReviewState.Approved);

        assert.deepEquals(
            pickLatestVerdicts([
                firstApproval,
                changeRequest,
                createReview('reviewer-b', ReviewState.Commented),
                laterApproval,
                createReview('reviewer-c', ReviewState.Pending),
                createReview(undefined, ReviewState.Approved),
            ]),
            [
                changeRequest,
                laterApproval,
            ],
        );
    });
    it('gives a reviewer no verdict when their latest review was dismissed', () => {
        const approval = createReview('reviewer-a', ReviewState.Approved);
        const otherApproval = createReview('reviewer-b', ReviewState.Approved);

        assert.deepEquals(
            pickLatestVerdicts([
                approval,
                createReview('reviewer-a', ReviewState.Dismissed),
                otherApproval,
                createReview('reviewer-b', ReviewState.Dismissed),
                createReview('reviewer-b', ReviewState.Commented),
            ]),
            [],
        );
    });
});
