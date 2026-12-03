import {defineShape} from 'object-shape-tester';

/**
 * Shape definition for {@link RepoRef}.
 *
 * @category Internal
 */
export const repoRefShape = defineShape({
    /**
     * Includes the port from HTTP(S) remotes, such as `localhost:3000`. SSH ports are dropped since
     * they aren't part of the forge's web or API host.
     */
    host: '',
    /** For GitLab subgroups this has every group joined by `/`, such as `group/subgroup`. */
    owner: '',
    name: '',
});

/**
 * Splits a repo path like `owner/name` at its last slash, so GitLab owners can hold slashes
 * (`group/subgroup/name`). `undefined` when either side would be empty.
 *
 * @category Internal
 */
export function splitRepoPath({path, host}: Readonly<{path: string; host: string}>) {
    const slashIndex = path.lastIndexOf('/');
    if (slashIndex < 1 || slashIndex === path.length - 1) {
        return undefined;
    }
    return {
        host,
        owner: path.slice(0, slashIndex),
        name: path.slice(slashIndex + 1),
    } satisfies RepoRef;
}

/**
 * Identifies a repo on a specific forge host.
 *
 * @category Internal
 */
export type RepoRef = typeof repoRefShape.runtimeType;
