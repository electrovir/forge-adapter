import {type RepoRef} from '../data/repo-ref.js';

/**
 * The REST path to a repo or something in it, such as `{repo, paths: ['pulls', 5]}`.
 *
 * @category Internal
 */
export function repoPaths({
    repo,
    paths,
}: Readonly<{
    repo: Readonly<RepoRef>;
    paths: ReadonlyArray<string | number>;
}>) {
    return [
        'repos',
        repo.owner,
        repo.name,
        ...paths,
    ];
}
