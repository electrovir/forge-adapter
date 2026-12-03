import {defineShape, optionalShape} from 'object-shape-tester';
import {ChangedFileStatus, type ChangedFile} from '../../data/changed-file.js';

/**
 * Shape definition for a Gitea `ChangedFile`.
 *
 * @category Internal
 */
export const giteaChangedFileShape = defineShape({
    filename: '',
    /** Only set for renames and copies. */
    previous_filename: optionalShape('', {
        alsoUndefined: true,
    }),
    /** `added`, `deleted`, `copied`, `renamed`, `changed`, or `unchanged`. */
    status: '',
    /** Missing for AGit pull requests, which Gitea has no diff stats for. */
    additions: optionalShape(0, {
        alsoUndefined: true,
    }),
    deletions: optionalShape(0, {
        alsoUndefined: true,
    }),
});

/** Gitea's `changed` and `unchanged` both cover an ordinary edit, so they aren't listed. */
const changedFileStatuses: Readonly<Partial<Record<string, ChangedFileStatus>>> = {
    added: ChangedFileStatus.Added,
    deleted: ChangedFileStatus.Removed,
    copied: ChangedFileStatus.Copied,
    renamed: ChangedFileStatus.Renamed,
};

/**
 * Converts a Gitea `ChangedFile` to a {@link ChangedFile}. Gitea doesn't mark binary or oversized
 * files, so a file with no changed lines counts as having no line diff.
 *
 * @category Internal
 */
export function mapGiteaChangedFile(file: Readonly<typeof giteaChangedFileShape.runtimeType>) {
    const status = changedFileStatuses[file.status] || ChangedFileStatus.Modified;
    const isMovedOrCopied =
        status === ChangedFileStatus.Renamed || status === ChangedFileStatus.Copied;

    return {
        path: file.filename,
        previousPath: isMovedOrCopied ? file.previous_filename || undefined : undefined,
        status,
        additions: file.additions,
        deletions: file.deletions,
        hasLineDiff: (file.additions ?? 0) + (file.deletions ?? 0) > 0,
    } satisfies ChangedFile;
}
