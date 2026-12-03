import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {createGithubReviewCommentNode} from './github-responses.mock.js';
import {mapGithubReviewComment} from './github-review.js';

describe(mapGithubReviewComment.name, () => {
    it("leaves out a line comment's line when GitHub doesn't report one", () => {
        assert.isUndefined(
            mapGithubReviewComment(
                createGithubReviewCommentNode({
                    line: null,
                }),
            ).line,
        );
    });
});
