import {fullDateShape} from 'date-vir';
import {defineShape, optionalShape} from 'object-shape-tester';
import {nonNegativeIntegerShape} from './integer-shapes.js';

/**
 * Shape definition for {@link RateLimit}.
 *
 * @category Internal
 */
export const rateLimitShape = defineShape({
    /** The budget for each window, in the forge's own unit: requests, or points on GitHub. */
    limit: nonNegativeIntegerShape(),
    remaining: nonNegativeIntegerShape(),
    /** When `remaining` refills. `undefined` when the forge doesn't say. */
    resetAt: optionalShape(fullDateShape, {
        alsoUndefined: true,
    }),
});

/**
 * A forge's API budget.
 *
 * @category Internal
 */
export type RateLimit = typeof rateLimitShape.runtimeType;
