import {classShape, defineShape, optionalShape} from 'object-shape-tester';

/**
 * Shape definition for {@link FileContents}.
 *
 * @category Internal
 */
export const fileContentsShape = defineShape({
    bytes: classShape(Uint8Array<ArrayBuffer>),
    /**
     * `undefined` when `bytes` isn't text: invalid UTF-8, or containing a NUL byte. A leading byte
     * order mark is removed.
     */
    text: optionalShape('', {
        alsoUndefined: true,
    }),
});

/**
 * A file's contents at a ref.
 *
 * @category Internal
 */
export type FileContents = typeof fileContentsShape.runtimeType;

/**
 * Builds {@link FileContents} from raw bytes. Uses `TextDecoder`, so it works in browsers.
 *
 * @category Util
 */
export function decodeFileContents(bytes: Readonly<Uint8Array>): FileContents {
    const copy = new Uint8Array(bytes);

    try {
        return {
            bytes: copy,
            text: copy.includes(0)
                ? undefined
                : new TextDecoder('utf-8', {
                      fatal: true,
                  }).decode(copy),
        };
    } catch {
        return {
            bytes: copy,
            text: undefined,
        };
    }
}
