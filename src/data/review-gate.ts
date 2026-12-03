import {defineShape, enumShape, optionalShape} from 'object-shape-tester';
import {nonNegativeIntegerShape} from './integer-shapes.js';

/**
 * Where a pull request stands against its base branch's required reviews.
 *
 * @category Internal
 */
export enum ReviewGateState {
    /** Enough approvals, and no change request that blocks merging. */
    Approved = 'approved',
    /** A reviewer requested changes, and the forge blocks merging until that's cleared. */
    ChangesRequested = 'changes-requested',
    /** More approvals are needed. */
    ReviewRequired = 'review-required',
    /** The base branch requires no reviews. */
    NotRequired = 'not-required',
}

/**
 * Shape definition for {@link ReviewGate}.
 *
 * @category Internal
 */
export const reviewGateShape = defineShape({
    /**
     * `undefined` when the forge can't tell:
     *
     * - Gitea and Forgejo show only the required approval count to non-admins. Whether a change
     *   request blocks merging and whether approvals on older commits still count are admin-only,
     *   so this is `undefined` whenever one of those decides the answer.
     * - GitLab Free has no approval rules, so it always reads {@link ReviewGateState.NotRequired}.
     * - GitHub is `undefined` when it reports no decision but approvals are required, or when the
     *   required count can't be read.
     */
    state: optionalShape(enumShape(ReviewGateState), {
        alsoUndefined: true,
    }),
    /**
     * How many approvals the base branch requires. `0` when it requires none. `undefined` when the
     * forge doesn't report the count to the current user.
     */
    approvalsRequired: optionalShape(nonNegativeIntegerShape(), {
        alsoUndefined: true,
    }),
    /**
     * How many more approvals are needed. `undefined` when `approvalsRequired` is, or when the
     * forge can't tell which approvals count, such as stale approvals on Gitea and Forgejo. GitHub
     * reports no counts of its own, so there this is known only when `state` is
     * {@link ReviewGateState.Approved} or {@link ReviewGateState.NotRequired}.
     */
    approvalsLeft: optionalShape(nonNegativeIntegerShape(), {
        alsoUndefined: true,
    }),
});

/**
 * A pull request's required-review gate.
 *
 * @category Internal
 */
export type ReviewGate = typeof reviewGateShape.runtimeType;

function pickReviewGateState({
    approvalsRequired,
    approvalsLeft,
    isBlockedByChangeRequest,
}: Readonly<{
    approvalsRequired: number | undefined;
    approvalsLeft: number | undefined;
    isBlockedByChangeRequest: boolean | undefined;
}>) {
    if (isBlockedByChangeRequest) {
        return ReviewGateState.ChangesRequested;
    } else if (isBlockedByChangeRequest == undefined) {
        return undefined;
    } else if (approvalsRequired === 0) {
        return ReviewGateState.NotRequired;
    } else if (approvalsLeft == undefined) {
        return undefined;
    } else if (approvalsLeft) {
        return ReviewGateState.ReviewRequired;
    } else {
        return ReviewGateState.Approved;
    }
}

/**
 * Builds a {@link ReviewGate} for forges that report the required approval count but no overall
 * decision, such as Gitea, Forgejo, and GitLab. Gives `state: undefined` instead of guessing when
 * an input it needs is `undefined`.
 *
 * @category Util
 * @example
 *
 * ```ts
 * createReviewGate({approvalsRequired: 2, approvalCount: 1, isBlockedByChangeRequest: false});
 * // {state: ReviewGateState.ReviewRequired, approvalsRequired: 2, approvalsLeft: 1}
 * ```
 */
export function createReviewGate({
    approvalsRequired,
    approvalCount,
    isBlockedByChangeRequest,
}: Readonly<{
    /** `0` when the base branch requires no approvals. `undefined` when the forge hides it. */
    approvalsRequired: number | undefined;
    /** Approvals that count toward `approvalsRequired`. `undefined` when the forge can't tell. */
    approvalCount: number | undefined;
    /**
     * `true` when an open change request blocks merging, `false` when there's none or it doesn't
     * block, and `undefined` when there is one but whether it blocks is hidden.
     */
    isBlockedByChangeRequest: boolean | undefined;
}>) {
    const approvalsLeft =
        approvalsRequired === 0
            ? 0
            : approvalsRequired == undefined || approvalCount == undefined
              ? undefined
              : Math.max(0, approvalsRequired - approvalCount);

    return {
        state: pickReviewGateState({
            approvalsRequired,
            approvalsLeft,
            isBlockedByChangeRequest,
        }),
        approvalsRequired,
        approvalsLeft,
    };
}
