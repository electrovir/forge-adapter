import {defineShape, optionalShape} from 'object-shape-tester';
import {ChangedFileStatus, type ChangedFile} from '../../data/changed-file.js';

/**
 * Shape definition for one entry of a GitLab merge request's `diffs` list.
 *
 * @category Internal
 */
export const gitlabChangedFileShape = defineShape({
    old_path: '',
    new_path: '',
    a_mode: '',
    b_mode: '',
    /** Empty for binary files and for diffs GitLab left out. */
    diff: '',
    new_file: false,
    renamed_file: false,
    deleted_file: false,
    /** Set when GitLab left the diff out because it's collapsed. */
    collapsed: optionalShape(false, {
        alsoUndefined: true,
    }),
    /** Set when GitLab left the diff out because it's too large. */
    too_large: optionalShape(false, {
        alsoUndefined: true,
    }),
});

function findStatus(diff: Readonly<typeof gitlabChangedFileShape.runtimeType>) {
    return diff.new_file
        ? ChangedFileStatus.Added
        : diff.deleted_file
          ? ChangedFileStatus.Removed
          : diff.renamed_file
            ? ChangedFileStatus.Renamed
            : diff.a_mode === diff.b_mode || diff.diff
              ? ChangedFileStatus.Modified
              : ChangedFileStatus.Changed;
}

/**
 * Converts one GitLab merge request diff to a {@link ChangedFile}. `lineCount` is the file's entry
 * from the merge request's diff stats, which counts lines.
 *
 * @category Internal
 */
export function mapGitlabChangedFile({
    diff,
    lineCount,
}: Readonly<{
    diff: Readonly<typeof gitlabChangedFileShape.runtimeType>;
    lineCount: Readonly<{additions: number; deletions: number}> | undefined;
}>) {
    const status = findStatus(diff);

    return {
        path: diff.new_path,
        previousPath: status === ChangedFileStatus.Renamed ? diff.old_path : undefined,
        status,
        additions: lineCount?.additions,
        deletions: lineCount?.deletions,
        hasLineDiff: !!diff.diff && !diff.too_large && !diff.collapsed,
    } satisfies ChangedFile;
}
