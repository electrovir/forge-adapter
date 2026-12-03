import {type PartialWithUndefined} from '@augment-vir/common';
import {fullDateShape} from 'date-vir';
import {defineShape, enumShape, optionalShape} from 'object-shape-tester';
import {CiConclusion, CiStatus, type CiRun} from './ci.js';

/**
 * Where a CI check, or a pull request's checks as a whole, stands.
 *
 * @category Internal
 */
export enum CheckState {
    Success = 'success',
    Failure = 'failure',
    /** Queued or still running. */
    Pending = 'pending',
    /** Finished without passing or failing, such as a skipped job. */
    Neutral = 'neutral',
}

/**
 * Shape definition for {@link Check}.
 *
 * @category Internal
 */
export const checkShape = defineShape({
    name: '',
    /** The CI workflow that ran the check. `undefined` for commit statuses and external checks. */
    workflowName: optionalShape('', {
        alsoUndefined: true,
    }),
    /** `true` when branch protection requires this check before merging. */
    isRequired: false,
    /** Rolled up from `status` and `conclusion`. */
    state: enumShape(CheckState),
    status: enumShape(CiStatus),
    /** `undefined` until the check completes. */
    conclusion: optionalShape(enumShape(CiConclusion), {
        alsoUndefined: true,
    }),
    /** The check's one-line summary, such as a commit status's description. Empty when it has none. */
    description: '',
    /** The check's details page. Empty when the check has none. */
    url: '',
    /** `undefined` until the check starts, and when the forge doesn't report it. */
    startedAt: optionalShape(fullDateShape, {
        alsoUndefined: true,
    }),
    /**
     * The {@link CiRun.id} of the CI run that ran this check. `undefined` for commit statuses and
     * external checks.
     */
    ciRunId: optionalShape('', {
        alsoUndefined: true,
    }),
});

/**
 * One CI check on a pull request's head commit.
 *
 * @category Internal
 */
export type Check = typeof checkShape.runtimeType;

/**
 * Shape definition for {@link CheckCounts}.
 *
 * @category Internal
 */
export const checkCountsShape = defineShape({
    success: 0,
    failure: 0,
    pending: 0,
    neutral: 0,
});

/**
 * How many checks are in each {@link CheckState}.
 *
 * @category Internal
 */
export type CheckCounts = typeof checkCountsShape.runtimeType;

/**
 * Shape definition for {@link CheckSummary}.
 *
 * @category Internal
 */
export const checkSummaryShape = defineShape({
    /**
     * Any failure wins, then anything pending, then any success. `undefined` when the head commit
     * has no checks.
     */
    state: optionalShape(enumShape(CheckState), {
        alsoUndefined: true,
    }),
    counts: checkCountsShape,
    failing: [
        checkShape,
    ],
    pending: [
        checkShape,
    ],
    /**
     * `false` when `counts` are the forge's raw totals, which count every re-run of a check
     * separately. `failing` and `pending` are empty then, and `ignoredCheckNames` isn't applied.
     */
    isDeduped: false,
});

/**
 * The CI checks on a pull request's head commit.
 *
 * @category Internal
 */
export type CheckSummary = typeof checkSummaryShape.runtimeType;

const conclusionCheckStates: Readonly<Record<CiConclusion, CheckState>> = {
    [CiConclusion.Success]: CheckState.Success,
    [CiConclusion.Failure]: CheckState.Failure,
    [CiConclusion.Cancelled]: CheckState.Failure,
    [CiConclusion.TimedOut]: CheckState.Failure,
    [CiConclusion.Skipped]: CheckState.Neutral,
    [CiConclusion.Neutral]: CheckState.Neutral,
    [CiConclusion.ActionRequired]: CheckState.Failure,
};

/**
 * Rolls a check's `status` and `conclusion` up into its {@link CheckState}. Anything not completed
 * is pending, and a completed check without a conclusion is neutral.
 *
 * @category Util
 */
export function rollUpCheckState({
    status,
    conclusion,
}: Readonly<Pick<Check, 'status' | 'conclusion'>>) {
    return status === CiStatus.Completed
        ? conclusion
            ? conclusionCheckStates[conclusion]
            : CheckState.Neutral
        : CheckState.Pending;
}

function pickOverallState(counts: Readonly<CheckCounts>) {
    if (counts.failure) {
        return CheckState.Failure;
    } else if (counts.pending) {
        return CheckState.Pending;
    } else if (counts.success) {
        return CheckState.Success;
    } else if (counts.neutral) {
        return CheckState.Neutral;
    } else {
        return undefined;
    }
}

/**
 * Zero checks in every state.
 *
 * @category Internal
 */
export const emptyCheckCounts: Readonly<CheckCounts> = checkCountsShape.default;

/**
 * Summarizes a list of checks that has one entry per check, with re-runs already removed.
 *
 * @category Util
 */
export function summarizeChecks({
    checks,
    ignoredCheckNames = [],
}: Readonly<
    {
        checks: ReadonlyArray<Readonly<Check>>;
    } & PartialWithUndefined<{
        /** Checks with these names are left out entirely, such as a review gate. */
        ignoredCheckNames: ReadonlyArray<string>;
    }>
>) {
    const keptChecks = checks.filter((check) => !ignoredCheckNames.includes(check.name));
    const counts = keptChecks.reduce<CheckCounts>(
        (total, check) => {
            return {
                ...total,
                [check.state]: total[check.state] + 1,
            };
        },
        {
            ...emptyCheckCounts,
        },
    );

    return {
        state: pickOverallState(counts),
        counts,
        failing: keptChecks.filter((check) => check.state === CheckState.Failure),
        pending: keptChecks.filter((check) => check.state === CheckState.Pending),
        isDeduped: true,
    };
}

/**
 * Summarizes a forge's raw check totals, for when the individual checks weren't fetched.
 *
 * @category Util
 */
export function summarizeCheckCounts(counts: Readonly<CheckCounts>) {
    return {
        state: pickOverallState(counts),
        counts: {
            ...counts,
        },
        failing: [],
        pending: [],
        isDeduped: false,
    };
}
