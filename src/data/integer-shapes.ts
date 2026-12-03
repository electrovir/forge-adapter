import {check} from '@augment-vir/assert';
import {createCustomShape} from 'object-shape-tester';

/**
 * Checks that `value` is a valid `maxCount`: a non-negative integer, or `Infinity` for no limit.
 *
 * @category Internal
 */
export function isValidMaxCount(value: unknown): value is number {
    return (
        check.isNumber(value) && (value === Infinity || (Number.isSafeInteger(value) && value >= 0))
    );
}

/**
 * Shape for a `maxCount` param. See {@link isValidMaxCount}.
 *
 * @category Internal
 */
export const maxCountShape = createCustomShape({
    name: 'MaxCount',
    default: Infinity,
    checkValue: isValidMaxCount,
});

/**
 * Shape for a 1-based number, such as a pull request number or a line number.
 *
 * @category Internal
 */
export const positiveIntegerShape = createCustomShape({
    name: 'PositiveInteger',
    default: 1,
    checkValue(value): value is number {
        return check.isNumber(value) && Number.isSafeInteger(value) && value > 0;
    },
});

/**
 * Shape for a count: an integer that's `0` or more.
 *
 * @category Internal
 */
export const nonNegativeIntegerShape = createCustomShape({
    name: 'NonNegativeInteger',
    default: 0,
    checkValue(value): value is number {
        return check.isNumber(value) && Number.isSafeInteger(value) && value >= 0;
    },
});
