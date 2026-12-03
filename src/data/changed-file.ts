import {defineShape, enumShape, optionalShape} from 'object-shape-tester';
import {nonNegativeIntegerShape} from './integer-shapes.js';

/**
 * How a pull request changes one file.
 *
 * @category Internal
 */
export enum ChangedFileStatus {
    Added = 'added',
    Modified = 'modified',
    Removed = 'removed',
    Renamed = 'renamed',
    Copied = 'copied',
    /**
     * Only the file's mode or type changed, such as a file becoming executable or a symlink. Forges
     * that don't distinguish this from {@link ChangedFileStatus.Modified}, such as Gitea, report
     * `Modified`. GitHub reports `changed` for a mode-only change, which maps to this.
     */
    Changed = 'changed',
}

/**
 * Shape definition for {@link ChangedFile}.
 *
 * @category Internal
 */
export const changedFileShape = defineShape({
    /** Relative to the repo root. The new path for a rename or copy. */
    path: '',
    /** Only set for {@link ChangedFileStatus.Renamed} and {@link ChangedFileStatus.Copied}. */
    previousPath: optionalShape('', {
        alsoUndefined: true,
    }),
    status: enumShape(ChangedFileStatus),
    /**
     * `undefined` when the forge doesn't count lines for this file, which always goes with
     * `hasLineDiff` being `false`. GitLab only has line counts for files in its diff stats, and
     * Gitea and Forgejo report none for AGit pull requests.
     */
    additions: optionalShape(nonNegativeIntegerShape(), {
        alsoUndefined: true,
    }),
    /** `undefined` in the same cases as `additions`. */
    deletions: optionalShape(nonNegativeIntegerShape(), {
        alsoUndefined: true,
    }),
    /**
     * `false` when the forge has no line diff to show for this file: it's binary, too large, a
     * collapsed diff, a mode-only change, or an empty file. Line comments can't go on such a file.
     */
    hasLineDiff: false,
});

/**
 * One file that a pull request changes.
 *
 * @category Internal
 */
export type ChangedFile = typeof changedFileShape.runtimeType;
