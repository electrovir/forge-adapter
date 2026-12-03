import {getEnumValues} from '@augment-vir/common';
import {defineShape, enumShape, optionalShape} from 'object-shape-tester';
import {CheckState} from './check-summary.js';

/**
 * Why a pull request can't merge yet.
 *
 * @category Internal
 */
export enum MergeBlocker {
    /** A required check failed. */
    Checks = 'checks',
    /** A required check hasn't finished. */
    ChecksPending = 'checks-pending',
    /** Required approvals are missing, or a reviewer requested changes. */
    Reviews = 'reviews',
    UnresolvedThreads = 'unresolved-threads',
    /** The head conflicts with the base branch. */
    Conflicts = 'conflicts',
    /** The base branch has commits the head lacks, and the forge requires them first. */
    BehindBase = 'behind-base',
    Draft = 'draft',
    /** The pull request is closed or merged, or its source branch is gone. */
    NotOpen = 'not-open',
    /**
     * Another repo rule, such as a merge freeze, a required title pattern, locked files, or a
     * dependency on another pull request.
     */
    Policy = 'policy',
    /** The forge says the pull request can't merge but not why. */
    Unknown = 'unknown',
}

/**
 * Shape definition for {@link MergeStatus}.
 *
 * @category Internal
 */
export const mergeStatusShape = defineShape({
    /**
     * Whether the forge's rules let the pull request merge right now, regardless of whether the
     * current user may press merge. `undefined` when the forge can't tell yet:
     *
     * - GitHub and GitLab compute mergeability in the background, so a pull request that just changed
     *   reads `undefined` until they finish. Ask again later.
     * - Gitea and Forgejo show some branch protection rules only to repo admins, such as whether a
     *   change request or an outdated branch blocks merging. `undefined` when one of those rules
     *   could apply and the current user can't read it.
     */
    canMerge: optionalShape(false, {
        alsoUndefined: true,
    }),
    /**
     * Every reason the forge reports, in {@link MergeBlocker} order. Empty when `canMerge` is
     * `true`. When `canMerge` is `false`, holds at least one entry ({@link MergeBlocker.Unknown}
     * when the forge gives no reason). May be incomplete on Gitea and Forgejo, which hide some
     * rules from non-admins, so `blockers` only covers rules the current user can read.
     */
    blockers: [
        enumShape(MergeBlocker),
    ],
});

/**
 * Whether a pull request can merge, and if not, why.
 *
 * @category Internal
 */
export type MergeStatus = typeof mergeStatusShape.runtimeType;

/**
 * The {@link MergeBlocker} for a required check's state, for forges that only report that checks
 * block merging without saying whether they failed or are still running.
 *
 * @category Util
 */
export const checkStateMergeBlockers: Readonly<Record<CheckState, MergeBlocker | undefined>> = {
    [CheckState.Failure]: MergeBlocker.Checks,
    [CheckState.Pending]: MergeBlocker.ChecksPending,
    [CheckState.Success]: undefined,
    [CheckState.Neutral]: undefined,
};

const mergeBlockerOrder = getEnumValues(MergeBlocker);

/**
 * Builds a {@link MergeStatus} that keeps its invariants: any blocker makes `canMerge` `false`, a
 * `false` with no known reason gets {@link MergeBlocker.Unknown}, and blockers are deduplicated and
 * sorted.
 *
 * @category Util
 * @example
 *
 * ```ts
 * createMergeStatus({canMerge: undefined, blockers: [MergeBlocker.Draft]});
 * // {canMerge: false, blockers: [MergeBlocker.Draft]}
 * createMergeStatus({canMerge: false, blockers: []});
 * // {canMerge: false, blockers: [MergeBlocker.Unknown]}
 * ```
 */
export function createMergeStatus({
    canMerge,
    blockers,
}: Readonly<{
    /** What the forge says, before `blockers` are taken into account. */
    canMerge: boolean | undefined;
    /** Every blocker found, in any order, with or without duplicates. */
    blockers: ReadonlyArray<MergeBlocker>;
}>) {
    const sortedBlockers = mergeBlockerOrder.filter((blocker) => blockers.includes(blocker));

    return {
        canMerge: sortedBlockers.length ? false : canMerge,
        blockers:
            canMerge === false && !sortedBlockers.length
                ? [
                      MergeBlocker.Unknown,
                  ]
                : sortedBlockers,
    };
}
