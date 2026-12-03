import {describe, itCases} from '@augment-vir/test';
import {ForgeType} from '../data/forge-type.js';
import {inferForgeType} from './infer-forge-type.js';

describe(inferForgeType.name, () => {
    itCases(inferForgeType, [
        {
            it: 'recognizes a built-in host case-insensitively',
            input: {
                host: 'GitHub.com',
            },
            expect: ForgeType.Github,
        },
        {
            it: 'recognizes the SSH-only alias of a built-in host',
            input: {
                host: 'ssh.github.com',
            },
            expect: ForgeType.Github,
        },
        {
            it: 'recognizes Codeberg as Forgejo',
            input: {
                host: 'codeberg.org',
            },
            expect: ForgeType.Forgejo,
        },
        {
            it: 'recognizes gitlab.com',
            input: {
                host: 'gitlab.com',
            },
            expect: ForgeType.Gitlab,
        },
        {
            it: 'prefers a known host over the built-ins',
            input: {
                host: 'github.com',
                knownHosts: {
                    'GITHUB.COM': ForgeType.Gitea,
                },
            },
            expect: ForgeType.Gitea,
        },
        {
            it: 'falls back to the built-ins when no known host matches',
            input: {
                host: 'gitea.com',
                knownHosts: {
                    'git.example.com': ForgeType.Forgejo,
                },
            },
            expect: ForgeType.Gitea,
        },
        {
            it: 'matches a host with a port to a key without one',
            input: {
                host: 'git.example.com:3000',
                knownHosts: {
                    'git.example.com': ForgeType.Gitea,
                },
            },
            expect: ForgeType.Gitea,
        },
        {
            it: 'prefers a key with the exact port',
            input: {
                host: 'git.example.com:3000',
                knownHosts: {
                    'git.example.com': ForgeType.Gitea,
                    'git.example.com:3000': ForgeType.Forgejo,
                },
            },
            expect: ForgeType.Forgejo,
        },
        {
            it: 'returns undefined for an unknown host',
            input: {
                host: 'git.example.com',
            },
            expect: undefined,
        },
    ]);
});
