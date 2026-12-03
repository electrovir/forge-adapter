import {defineShape, enumShape} from 'object-shape-tester';
import {forgeUserShape} from './forge-user.js';
import {nonNegativeIntegerShape} from './integer-shapes.js';

/**
 * The emoji reactions every supported forge offers on comments.
 *
 * @category Internal
 */
export enum Reaction {
    ThumbsUp = 'thumbs-up',
    ThumbsDown = 'thumbs-down',
    Laugh = 'laugh',
    Hooray = 'hooray',
    Confused = 'confused',
    Heart = 'heart',
    Rocket = 'rocket',
    Eyes = 'eyes',
}

/**
 * Shape definition for {@link ReactionGroup}.
 *
 * @category Internal
 */
export const reactionGroupShape = defineShape({
    reaction: enumShape(Reaction),
    count: nonNegativeIntegerShape(),
    hasViewerReacted: false,
});

/**
 * Everyone who left one kind of reaction on a comment.
 *
 * @category Internal
 */
export type ReactionGroup = typeof reactionGroupShape.runtimeType;

/**
 * Shape definition for the field that `ItemInclude.ReactionUsers` adds to each
 * {@link ReactionGroup}.
 *
 * @category Internal
 */
export const reactionUsersFieldsShape = defineShape({
    /**
     * The users who left this reaction, oldest first, but only the forge's first page of them, so
     * it can be shorter than `count`. Bots and deleted accounts the forge doesn't list are left
     * out. GitHub only returns it on request because listing reactors costs a connection per
     * reaction on every comment.
     */
    users: [
        forgeUserShape,
    ],
});

/**
 * The field that `ItemInclude.ReactionUsers` adds.
 *
 * @category Internal
 */
export type ReactionUsersFields = typeof reactionUsersFieldsShape.runtimeType;
