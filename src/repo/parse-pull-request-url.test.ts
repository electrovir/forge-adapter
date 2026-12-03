import {describe, itCases} from '@augment-vir/test';
import {ForgeType} from '../data/forge-type.js';
import {parsePullRequestUrl} from './parse-pull-request-url.js';

describe(parsePullRequestUrl.name, () => {
    itCases(
        (url: string) => {
            return parsePullRequestUrl({
                url,
                knownHosts: {
                    'git.example.com': ForgeType.Forgejo,
                },
            });
        },
        [
            {
                it: 'parses a GitHub URL with trailing segments, query, and hash',
                input: 'https://GitHub.com/example-owner/repo/pull/12/files?w=1#diff',
                expect: {
                    forgeType: ForgeType.Github,
                    repo: {
                        host: 'github.com',
                        owner: 'example-owner',
                        name: 'repo',
                    },
                    pullRequestNumber: 12,
                },
            },
            {
                it: 'parses a GitLab URL with nested groups',
                input: 'https://gitlab.com/group/sub/deep/repo/-/merge_requests/7',
                expect: {
                    forgeType: ForgeType.Gitlab,
                    repo: {
                        host: 'gitlab.com',
                        owner: 'group/sub/deep',
                        name: 'repo',
                    },
                    pullRequestNumber: 7,
                },
            },
            {
                it: 'parses a legacy GitLab URL without the dash',
                input: 'https://gitlab.example.org/group/repo/merge_requests/3',
                expect: {
                    forgeType: ForgeType.Gitlab,
                    repo: {
                        host: 'gitlab.example.org',
                        owner: 'group',
                        name: 'repo',
                    },
                    pullRequestNumber: 3,
                },
            },
            {
                it: 'infers Forgejo for a known self-hosted host',
                input: 'https://git.example.com/me/repo/pulls/5',
                expect: {
                    forgeType: ForgeType.Forgejo,
                    repo: {
                        host: 'git.example.com',
                        owner: 'me',
                        name: 'repo',
                    },
                    pullRequestNumber: 5,
                },
            },
            {
                it: 'leaves the forge unknown for an unlisted /pulls/ host and keeps the port',
                input: 'http://localhost:3000/me/repo/pulls/5',
                expect: {
                    forgeType: undefined,
                    repo: {
                        host: 'localhost:3000',
                        owner: 'me',
                        name: 'repo',
                    },
                    pullRequestNumber: 5,
                },
            },
            {
                it: 'ignores a Gitea sub-path install',
                input: 'https://example.com/git/me/repo/pulls/5',
                expect: {
                    forgeType: undefined,
                    repo: {
                        host: 'example.com',
                        owner: 'me',
                        name: 'repo',
                    },
                    pullRequestNumber: 5,
                },
            },
            {
                it: 'rejects a repo page',
                input: 'https://github.com/example-owner/repo',
                expect: undefined,
            },
            {
                it: 'rejects a non-numeric number',
                input: 'https://github.com/example-owner/repo/pull/new',
                expect: undefined,
            },
            {
                it: 'rejects a zero number',
                input: 'https://github.com/example-owner/repo/pull/0',
                expect: undefined,
            },
            {
                it: 'rejects a non-URL',
                input: 'not a url',
                expect: undefined,
            },
            {
                it: 'rejects a non-http URL',
                input: 'ssh://github.com/example-owner/repo/pull/1',
                expect: undefined,
            },
        ],
    );
});
