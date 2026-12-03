import {type RepoRef} from '../data/repo-ref.js';

/**
 * Whether both refs name the same repo. Forges treat host, owner, and name case-insensitively.
 *
 * @category Internal
 */
export function isSameRepo({
    first,
    second,
}: Readonly<{first: Readonly<RepoRef>; second: Readonly<RepoRef>}>) {
    return (
        first.host.toLowerCase() === second.host.toLowerCase() &&
        first.owner.toLowerCase() === second.owner.toLowerCase() &&
        first.name.toLowerCase() === second.name.toLowerCase()
    );
}
