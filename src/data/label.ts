// cspell:words rrggbb

import {defineShape} from 'object-shape-tester';

/**
 * Shape definition for {@link Label}.
 *
 * @category Internal
 */
export const labelShape = defineShape({
    name: '',
    /** Lowercase `#rrggbb`, such as `#d73a4a`, whatever form the forge stores it in. */
    color: '',
});

/**
 * A label on a pull request.
 *
 * @category Internal
 */
export type Label = typeof labelShape.runtimeType;

/**
 * Converts a forge's label color to {@link Label}'s lowercase `#rrggbb`. Accepts the color with or
 * without its leading `#`, in any case, and expands the `#rgb` short form.
 *
 * @category Util
 * @example
 *
 * ```ts
 * normalizeLabelColor('D73A4A'); // '#d73a4a'
 * normalizeLabelColor('#0af'); // '#00aaff'
 * ```
 */
export function normalizeLabelColor(color: string) {
    const hex = color.replace(/^#/, '').toLowerCase();

    return `#${
        hex.length === 3
            ? hex
                  .split('')
                  .map((digit) => digit + digit)
                  .join('')
            : hex
    }`;
}
