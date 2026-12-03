import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {AuthType} from '../auth/auth.js';
import {ForgeType} from '../data/forge-type.js';
import {ForgejoForge} from '../forges/forgejo/forgejo-forge.js';
import {GiteaForge} from '../forges/gitea/gitea-forge.js';
import {GithubForge} from '../forges/github/github-forge.js';
import {GitlabForge} from '../forges/gitlab/gitlab-forge.js';
import {createForge, type CreateForgeParams} from './create-forge.js';
import {type RepoForgeLocation} from './git-forge.js';

const baseParams: Omit<CreateForgeParams<RepoForgeLocation>, 'forgeType'> = {
    repo: {
        host: 'github.com',
        owner: 'example-owner',
        name: 'example-repo',
    },
    auth: {
        type: AuthType.Token,
        token: 'fake-token',
    },
};

describe(createForge.name, () => {
    it('creates a GitHub forge', () => {
        assert.instanceOf(
            createForge({
                ...baseParams,
                forgeType: ForgeType.Github,
            }),
            GithubForge,
        );
    });
    it('creates a Gitea forge', () => {
        assert.instanceOf(
            createForge({
                ...baseParams,
                forgeType: ForgeType.Gitea,
            }),
            GiteaForge,
        );
    });
    it('creates a Forgejo forge that defaults to Codeberg', () => {
        const forge = createForge({
            ...baseParams,
            repo: {
                owner: 'example-owner',
                name: 'example-repo',
            },
            forgeType: ForgeType.Forgejo,
        });

        assert.instanceOf(forge, ForgejoForge);
        assert.deepEquals(
            {
                forgeType: forge.forgeType,
                host: forge.host,
            },
            {
                forgeType: ForgeType.Forgejo,
                host: 'codeberg.org',
            },
        );
    });
    it('creates a GitLab forge that defaults to gitlab.com', () => {
        const forge = createForge({
            ...baseParams,
            repo: {
                owner: 'example-group/example-subgroup',
                name: 'example-repo',
            },
            forgeType: ForgeType.Gitlab,
        });

        assert.instanceOf(forge, GitlabForge);
        assert.deepEquals(
            {
                forgeType: forge.forgeType,
                host: forge.host,
            },
            {
                forgeType: ForgeType.Gitlab,
                host: 'gitlab.com',
            },
        );
    });
    it('creates a host-level forge that makes repo forges for its host', () => {
        const hostForge = createForge({
            forgeType: ForgeType.Gitlab,
            host: 'gitlab.example.com',
            auth: baseParams.auth,
        });
        const repoForge = hostForge.forRepo({
            host: 'gitlab.example.com',
            owner: 'example-group',
            name: 'example-repo',
        });

        assert.instanceOf(repoForge, GitlabForge);
        assert.deepEquals(
            {
                hostRepo: hostForge.repo,
                repo: repoForge.repo,
                pullRequestTerm: repoForge.terms.pullRequest,
                pullRequestLink: repoForge.links.pullRequest(5),
                compareLink: repoForge.links.compare({
                    baseRef: 'main',
                    headRef: 'feature/new thing',
                }),
                releaseLink: repoForge.links.releaseForTag('v1.0.0'),
            },
            {
                hostRepo: undefined,
                repo: {
                    host: 'gitlab.example.com',
                    owner: 'example-group',
                    name: 'example-repo',
                },
                pullRequestTerm: 'merge request',
                pullRequestLink:
                    'https://gitlab.example.com/example-group/example-repo/-/merge_requests/5',
                compareLink:
                    'https://gitlab.example.com/example-group/example-repo/-/compare/main...feature/new%20thing',
                releaseLink:
                    'https://gitlab.example.com/example-group/example-repo/-/releases/v1.0.0',
            },
        );
    });
    it('lowercases hosts, including the repo host given to forRepo', () => {
        const hostForge = createForge({
            forgeType: ForgeType.Gitlab,
            host: 'GitLab.Example.com',
            auth: baseParams.auth,
        });

        assert.deepEquals(
            [
                hostForge.host,
                hostForge.forRepo({
                    host: 'GITLAB.example.com',
                    owner: 'example-group',
                    name: 'example-repo',
                }).repo.host,
            ],
            [
                'gitlab.example.com',
                'gitlab.example.com',
            ],
        );
    });
    it('rejects a repo on another host', () => {
        assert.throws(
            () => {
                return createForge({
                    forgeType: ForgeType.Gitlab,
                    auth: baseParams.auth,
                }).forRepo({
                    host: 'gitlab.example.com',
                    owner: 'example-owner',
                    name: 'example-repo',
                });
            },
            {
                matchMessage: "with a repo on 'gitlab.example.com'",
            },
        );
    });
    it('leaves repo-scoped members off a host-level forge', () => {
        const hostForge = createForge({
            forgeType: ForgeType.Gitlab,
            auth: baseParams.auth,
        });

        // @ts-expect-error: listing pull requests needs a repo
        assert.isFunction(hostForge.listPullRequests);
    });
});
