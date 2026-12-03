import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {AuthorRole, type AuthorRoleFields} from './author-role.js';
import {
    ItemInclude,
    selectAuthorRole,
    selectCommentFields,
    selectThreadFields,
    type IncludedPullRequestComment,
    type IncludedReactionGroup,
    type IncludedReview,
    type IncludedReviewThread,
    type PullRequestCommentWithAnyIncludes,
    type ReviewThreadWithAnyIncludes,
} from './item-include.js';
import {Reaction, type ReactionGroup, type ReactionUsersFields} from './reaction.js';
import {pullRequestCommentShape, reviewThreadShape, type ReviewThread} from './review-thread.js';
import {reviewShape, type Review} from './review.js';

const user = {
    username: 'example-user',
    displayName: 'Example User',
    avatarUrl: '',
    profileUrl: '',
    isBot: false,
};

const reaction: ReactionGroup & ReactionUsersFields = {
    reaction: Reaction.ThumbsUp,
    count: 1,
    hasViewerReacted: false,
    users: [
        user,
    ],
};

const comment: PullRequestCommentWithAnyIncludes = {
    ...pullRequestCommentShape.default,
    authorRole: AuthorRole.Member,
    reactions: [
        reaction,
    ],
};

describe('item include types', () => {
    it('adds only the selected fields', () => {
        assert.tsType<IncludedReview<Record<ItemInclude, undefined>>>().equals<Review>();
        assert
            .tsType<
                IncludedReview<{
                    [ItemInclude.AuthorRoles]: true;
                }>
            >()
            .equals<Review & AuthorRoleFields>();
        assert
            .tsType<
                IncludedReview<{
                    [ItemInclude.AuthorRoles]?: true | undefined;
                }>
            >()
            .equals<Review>();
        assert
            .tsType<
                IncludedReactionGroup<{
                    [ItemInclude.ReactionUsers]: true;
                }>
            >()
            .equals<ReactionGroup & ReactionUsersFields>();
        assert
            .tsType<IncludedReactionGroup<Record<ItemInclude, undefined>>>()
            .equals<ReactionGroup>();
    });
    it('collapses threads to the base type with nothing selected', () => {
        assert
            .tsType<IncludedReviewThread<Record<ItemInclude, undefined>>>()
            .equals<ReviewThread>();
        assert
            .tsType<
                IncludedReviewThread<{
                    [ItemInclude.ReactionUsers]: true;
                }>['comments'][number]['reactions'][number]
            >()
            .equals<ReactionGroup & ReactionUsersFields>();
        assert
            .tsType<
                IncludedPullRequestComment<{
                    [ItemInclude.AuthorRoles]: true;
                }>
            >()
            .matches<AuthorRoleFields>();
    });
});

describe(selectAuthorRole.name, () => {
    const review = {
        ...reviewShape.default,
        authorRole: AuthorRole.Owner,
    };

    it('keeps authorRole when selected', () => {
        assert.deepEquals(
            selectAuthorRole({
                item: review,
                selection: {
                    [ItemInclude.AuthorRoles]: true,
                },
            }),
            review,
        );
    });
    it('removes authorRole otherwise', () => {
        assert.deepEquals(
            selectAuthorRole({
                item: review,
                selection: undefined,
            }),
            reviewShape.default,
        );
    });
});

describe(selectCommentFields.name, () => {
    it('keeps both when selected', () => {
        const selected = selectCommentFields({
            comment,
            selection: {
                [ItemInclude.AuthorRoles]: true,
                [ItemInclude.ReactionUsers]: true,
            },
        });

        assert.strictEquals(selected.authorRole, AuthorRole.Member);
        assert.deepEquals(selected.reactions, [reaction]);
    });
    it('removes both otherwise', () => {
        assert.deepEquals(
            selectCommentFields({
                comment,
                selection: undefined,
            }),
            {
                ...pullRequestCommentShape.default,
                reactions: [
                    {
                        reaction: Reaction.ThumbsUp,
                        count: 1,
                        hasViewerReacted: false,
                    },
                ],
            },
        );
    });
    it('removes only reaction users when only roles are selected', () => {
        assert.deepEquals(
            selectCommentFields({
                comment,
                selection: {
                    [ItemInclude.AuthorRoles]: true,
                },
            }).reactions,
            [
                {
                    reaction: Reaction.ThumbsUp,
                    count: 1,
                    hasViewerReacted: false,
                },
            ],
        );
    });
});

describe(selectThreadFields.name, () => {
    it('applies the selection to every comment', () => {
        const thread: ReviewThreadWithAnyIncludes = {
            ...reviewThreadShape.default,
            comments: [
                comment,
                comment,
            ],
        };

        assert.deepEquals(
            selectThreadFields({
                thread,
                selection: undefined,
            }).comments.map((threadComment) => 'authorRole' in threadComment),
            [
                false,
                false,
            ],
        );
    });
});
