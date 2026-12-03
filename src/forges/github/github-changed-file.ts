import {defineShape, enumShape, optionalShape} from 'object-shape-tester';
import {ChangedFileStatus, type ChangedFile} from '../../data/changed-file.js';

/**
 * GitHub's `status` for a file in a pull request's file list.
 *
 * @category Internal
 */
export enum GithubChangedFileStatus {
    Added = 'added',
    Removed = 'removed',
    Modified = 'modified',
    Renamed = 'renamed',
    Copied = 'copied',
    Changed = 'changed',
    Unchanged = 'unchanged',
}

const changedFileStatusesByGithubStatus: Readonly<
    Record<GithubChangedFileStatus, ChangedFileStatus>
> = {
    [GithubChangedFileStatus.Added]: ChangedFileStatus.Added,
    [GithubChangedFileStatus.Removed]: ChangedFileStatus.Removed,
    [GithubChangedFileStatus.Modified]: ChangedFileStatus.Modified,
    [GithubChangedFileStatus.Renamed]: ChangedFileStatus.Renamed,
    [GithubChangedFileStatus.Copied]: ChangedFileStatus.Copied,
    [GithubChangedFileStatus.Changed]: ChangedFileStatus.Changed,
    [GithubChangedFileStatus.Unchanged]: ChangedFileStatus.Modified,
};

/**
 * Shape definition for one entry of GitHub's `pulls/{number}/files` response.
 *
 * @category Internal
 */
export const githubChangedFileShape = defineShape({
    filename: '',
    status: enumShape(GithubChangedFileStatus),
    additions: 0,
    deletions: 0,
    /** Missing for binary files and for diffs GitHub considers too large. */
    patch: optionalShape('', {
        alsoUndefined: true,
    }),
    previous_filename: optionalShape('', {
        alsoUndefined: true,
    }),
});

/**
 * Maps one entry of GitHub's `pulls/{number}/files` response.
 *
 * @category Internal
 */
export function mapGithubChangedFile({
    filename,
    status,
    additions,
    deletions,
    patch,
    previous_filename: previousFilename,
}: Readonly<typeof githubChangedFileShape.runtimeType>) {
    return {
        path: filename,
        previousPath: previousFilename || undefined,
        status: changedFileStatusesByGithubStatus[status],
        additions,
        deletions,
        hasLineDiff: !!patch,
    } satisfies ChangedFile;
}
