import {ForgeType} from '../data/forge-type.js';
import {ForgejoForge} from '../forges/forgejo/forgejo-forge.js';
import {GiteaForge} from '../forges/gitea/gitea-forge.js';
import {GithubForge} from '../forges/github/github-forge.js';
import {GitlabForge} from '../forges/gitlab/gitlab-forge.js';
import {
    type ForgeLocation,
    type GitForge,
    type GitForgeParams,
    type HostForgeLocation,
    type HostGitForge,
    type RepoForgeLocation,
    type RepoGitForge,
} from './git-forge.js';

/**
 * Params for {@link createForge}.
 *
 * @category Internal
 */
export type CreateForgeParams<Location extends ForgeLocation = ForgeLocation> =
    GitForgeParams<Location> & {
        forgeType: ForgeType;
    };

const forgeCreators: Readonly<Record<ForgeType, (params: Readonly<GitForgeParams>) => GitForge>> = {
    [ForgeType.Github](params) {
        return new GithubForge(params);
    },
    [ForgeType.Gitea](params) {
        return new GiteaForge(params);
    },
    [ForgeType.Forgejo](params) {
        return new ForgejoForge(params);
    },
    [ForgeType.Gitlab](params) {
        return new GitlabForge(params);
    },
};

/**
 * Creates the {@link GitForge} subclass for `forgeType`. Use this when the forge type is only known
 * at runtime, such as from `detectRepo`. Never touches the network or shell.
 *
 * Without a `repo`, the forge only has the members that work across its host, such as
 * `searchPullRequests`. Call `forRepo` on it for the rest.
 *
 * @category Main
 */
export function createForge(params: Readonly<CreateForgeParams<RepoForgeLocation>>): RepoGitForge;
export function createForge(params: Readonly<CreateForgeParams<HostForgeLocation>>): HostGitForge;
export function createForge(params: Readonly<CreateForgeParams>): RepoGitForge | HostGitForge;
export function createForge({forgeType, ...params}: Readonly<CreateForgeParams>) {
    /** `GitForgeParams` only allows a `repo` or a host without one, which these overloads mirror. */
    return forgeCreators[forgeType](params) satisfies GitForge as RepoGitForge | HostGitForge;
}
