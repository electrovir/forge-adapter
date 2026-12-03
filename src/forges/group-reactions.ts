import {getObjectTypedEntries} from '@augment-vir/common';
import {type ForgeUser} from '../data/forge-user.js';
import {type Reaction, type ReactionGroup, type ReactionUsersFields} from '../data/reaction.js';

/**
 * Groups raw reactions by kind, in {@link Reaction} order, skipping kinds nobody used, and lists the
 * users who left each. Forges name each kind differently, so `reactionKeys` maps every
 * {@link Reaction} to the forge's name for it. Reactions with any other name are dropped.
 *
 * @category Internal
 */
export function groupReactions({
    reactions,
    reactionKeys,
    viewerUsername,
}: Readonly<{
    reactions: ReadonlyArray<
        Readonly<{
            key: string;
            /** `undefined` when the forge no longer knows who reacted, such as a deleted user. */
            user: Readonly<ForgeUser> | undefined;
        }>
    >;
    reactionKeys: Readonly<Record<Reaction, string>>;
    viewerUsername: string;
}>) {
    return getObjectTypedEntries(reactionKeys).flatMap(
        ([
            reaction,
            key,
        ]): Array<ReactionGroup & ReactionUsersFields> => {
            const matching = reactions.filter((entry) => entry.key === key);

            return matching.length
                ? [
                      {
                          reaction,
                          count: matching.length,
                          hasViewerReacted: matching.some(
                              (entry) => entry.user?.username === viewerUsername,
                          ),
                          users: matching.flatMap((entry) => (entry.user ? [entry.user] : [])),
                      },
                  ]
                : [];
        },
    );
}
