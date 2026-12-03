import {omitObjectKeys, type PartialWithUndefined} from '@augment-vir/common';
import {defineShape, exactShape, optionalShape, pickShape} from 'object-shape-tester';
import {type AuthorRoleFields} from './author-role.js';
import {type IssueComment} from './issue-comment.js';
import {type ReactionGroup, type ReactionUsersFields} from './reaction.js';
import {type PullRequestComment, type ReviewThread} from './review-thread.js';
import {type Review, type ReviewComment} from './review.js';

/**
 * Extra fields that the review, comment, and thread methods add to each item when selected in their
 * `include` param. `getPullRequestDetails` takes the same selection and applies it to its pull
 * request, reviews, threads, and comments.
 *
 * Each is free on some forges and costs extra requests on others, so the return type only carries
 * the fields selected. Pull request lists have their own `PullRequestInclude.AuthorRoles`.
 *
 * @category Internal
 */
export enum ItemInclude {
    /**
     * Adds `authorRole` to reviews, issue comments, review comments, and thread comments. On review
     * comments it is the role of the review's author.
     *
     * - GitHub: free.
     * - GitLab: one request per distinct author, cached by the forge across calls.
     * - Gitea and Forgejo: one to three requests per distinct author, cached the same way.
     */
    AuthorRoles = 'author-roles',
    /**
     * Adds `users` to every reaction group on thread comments and conversation comments.
     *
     * - GitHub: one extra connection per reaction group on every comment, which makes it the one
     *   include that can exhaust the point budget on a busy pull request. Request it only when the
     *   names are needed.
     * - GitLab: free, the reactions request already names the users.
     * - Gitea and Forgejo: free, the per-comment reactions request already names the users.
     */
    ReactionUsers = 'reaction-users',
}

/**
 * Shape definition for {@link ItemIncludeSelection}.
 *
 * @category Internal
 */
export const itemIncludeSelectionShape = defineShape({
    [ItemInclude.AuthorRoles]: optionalShape(exactShape(true), {
        alsoUndefined: true,
    }),
    [ItemInclude.ReactionUsers]: optionalShape(exactShape(true), {
        alsoUndefined: true,
    }),
});

/**
 * Shape definition for {@link AuthorRoleSelection}.
 *
 * @category Internal
 */
export const authorRoleSelectionShape = defineShape(
    pickShape(itemIncludeSelectionShape, {
        [ItemInclude.AuthorRoles]: true,
    }),
);

/**
 * The {@link ItemInclude} members that apply to reviews and comments without reactions: just
 * `{[ItemInclude.AuthorRoles]: true}`.
 *
 * @category Internal
 */
export type AuthorRoleSelection = typeof authorRoleSelectionShape.runtimeType;

/**
 * Which {@link ItemInclude} fields to add, such as `{[ItemInclude.ReactionUsers]: true}`.
 *
 * @category Internal
 */
export type ItemIncludeSelection = typeof itemIncludeSelectionShape.runtimeType;

/**
 * `true` when `Selection` sets `Include` to `true`. A member typed `true | undefined` isn't
 * guaranteed, so it counts as not selected.
 *
 * @category Internal
 */
export type IsItemIncluded<
    Selection extends Readonly<ItemIncludeSelection>,
    Include extends ItemInclude,
> = Include extends keyof Selection ? (Selection[Include] extends true ? true : false) : false;

/**
 * `Params` with its `include` narrowed to `Selection`, so a method's output type can follow what
 * the caller selected.
 *
 * @category Internal
 */
export type WithItemIncludeSelection<
    Params extends Readonly<{include?: unknown}>,
    Selection extends Readonly<ItemIncludeSelection>,
> = Readonly<
    Omit<Params, 'include'> &
        PartialWithUndefined<{
            include: Selection;
        }>
>;

/**
 * `Item` with `authorRole` when `Selection` selects {@link ItemInclude.AuthorRoles}.
 *
 * @category Internal
 */
export type WithAuthorRole<Item, Selection extends Readonly<ItemIncludeSelection>> =
    IsItemIncluded<Selection, ItemInclude.AuthorRoles> extends true
        ? Item & AuthorRoleFields
        : Item;

/**
 * A {@link Review} with the fields that `Selection` includes.
 *
 * @category Internal
 */
export type IncludedReview<Selection extends Readonly<ItemIncludeSelection>> = WithAuthorRole<
    Review,
    Selection
>;

/**
 * An {@link IssueComment} with the fields that `Selection` includes.
 *
 * @category Internal
 */
export type IncludedIssueComment<Selection extends Readonly<ItemIncludeSelection>> = WithAuthorRole<
    IssueComment,
    Selection
>;

/**
 * A {@link ReviewComment} with the fields that `Selection` includes.
 *
 * @category Internal
 */
export type IncludedReviewComment<Selection extends Readonly<ItemIncludeSelection>> =
    WithAuthorRole<ReviewComment, Selection>;

/**
 * A {@link ReactionGroup} with `users` when `Selection` selects {@link ItemInclude.ReactionUsers}.
 *
 * @category Internal
 */
export type IncludedReactionGroup<Selection extends Readonly<ItemIncludeSelection>> =
    IsItemIncluded<Selection, ItemInclude.ReactionUsers> extends true
        ? ReactionGroup & ReactionUsersFields
        : ReactionGroup;

/**
 * Whether `Selection` selects any {@link ItemInclude} that changes a thread comment.
 *
 * @category Internal
 */
export type IsAnyItemIncluded<Selection extends Readonly<ItemIncludeSelection>> = [
    | IsItemIncluded<Selection, ItemInclude.AuthorRoles>
    | IsItemIncluded<Selection, ItemInclude.ReactionUsers>,
] extends [false]
    ? false
    : true;

/**
 * A {@link PullRequestComment} with the fields that `Selection` includes.
 *
 * @category Internal
 */
export type IncludedPullRequestComment<Selection extends Readonly<ItemIncludeSelection>> =
    IsAnyItemIncluded<Selection> extends true
        ? WithAuthorRole<
              Omit<PullRequestComment, 'reactions'> & {
                  reactions: IncludedReactionGroup<Selection>[];
              },
              Selection
          >
        : PullRequestComment;

/**
 * A {@link ReviewThread} whose comments have the fields that `Selection` includes.
 *
 * @category Internal
 */
export type IncludedReviewThread<Selection extends Readonly<ItemIncludeSelection>> =
    IsAnyItemIncluded<Selection> extends true
        ? Omit<ReviewThread, 'comments'> & {
              comments: IncludedPullRequestComment<Selection>[];
          }
        : ReviewThread;

/**
 * What a forge's implementation of a review or comment method returns: the item with any
 * {@link ItemInclude} fields. Set every field of each selected include, even when its value is
 * `undefined`. Unselected ones may be set too, such as when the forge gets them for free, and are
 * removed before the caller sees them.
 *
 * @category Internal
 */
export type ItemWithAnyIncludes<Item> = Item & AuthorRoleFields;

/**
 * A {@link PullRequestComment} with any {@link ItemInclude} fields, including `users` on its
 * reactions.
 *
 * @category Internal
 */
export type PullRequestCommentWithAnyIncludes = ItemWithAnyIncludes<
    Omit<PullRequestComment, 'reactions'> & {
        reactions: ReadonlyArray<ReactionGroup & Partial<ReactionUsersFields>>;
    }
>;

/**
 * A {@link ReviewThread} whose comments have any {@link ItemInclude} fields.
 *
 * @category Internal
 */
export type ReviewThreadWithAnyIncludes = Omit<ReviewThread, 'comments'> & {
    comments: ReadonlyArray<PullRequestCommentWithAnyIncludes>;
};

/**
 * Removes `authorRole` from `item` unless `selection` selects it, so an item's runtime fields match
 * {@link WithAuthorRole}. Works for reviews, issue comments, and review comments.
 *
 * @category Internal
 */
export function selectAuthorRole<
    const Item extends Readonly<AuthorRoleFields>,
    const Selection extends Readonly<ItemIncludeSelection>,
>({
    item,
    selection,
}: Readonly<{
    item: Item;
    selection: Selection | undefined;
}>): WithAuthorRole<Omit<Item, 'authorRole'>, Selection> {
    return (selection?.[ItemInclude.AuthorRoles]
        ? item
        : omitObjectKeys(item, [
              'authorRole',
          ])) satisfies Readonly<Partial<AuthorRoleFields>> as WithAuthorRole<
        Omit<Item, 'authorRole'>,
        Selection
    >;
}

/**
 * Removes the {@link ItemInclude} fields that `selection` doesn't select from a thread comment:
 * `authorRole`, and `users` on every reaction.
 *
 * @category Internal
 */
export function selectCommentFields<const Selection extends Readonly<ItemIncludeSelection>>({
    comment,
    selection,
}: Readonly<{
    comment: Readonly<PullRequestCommentWithAnyIncludes>;
    selection: Selection | undefined;
}>): IncludedPullRequestComment<Selection> {
    const withRole = selectAuthorRole({
        item: comment,
        selection,
    });

    return {
        ...withRole,
        reactions: comment.reactions.map((reaction) => {
            return selection?.[ItemInclude.ReactionUsers]
                ? reaction
                : omitObjectKeys(reaction, [
                      'users',
                  ]);
        }),
    } satisfies Readonly<{
        reactions: ReadonlyArray<ReactionGroup>;
    }> as IncludedPullRequestComment<Selection>;
}

/**
 * Applies {@link selectCommentFields} to every comment in a thread.
 *
 * @category Internal
 */
export function selectThreadFields<const Selection extends Readonly<ItemIncludeSelection>>({
    thread,
    selection,
}: Readonly<{
    thread: Readonly<ReviewThreadWithAnyIncludes>;
    selection: Selection | undefined;
}>): IncludedReviewThread<Selection> {
    return {
        ...thread,
        comments: thread.comments.map((comment) => {
            return selectCommentFields({
                comment,
                selection,
            });
        }),
    } satisfies Readonly<{
        comments: ReadonlyArray<unknown>;
    }> as IncludedReviewThread<Selection>;
}
