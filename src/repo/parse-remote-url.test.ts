import {describe, itCases} from '@augment-vir/test';
import {parseRemoteUrl} from './parse-remote-url.js';

describe(parseRemoteUrl.name, () => {
    itCases(parseRemoteUrl, [
        {
            it: 'parses an scp-style SSH URL',
            input: 'git@github.com:electrovir/forge-adapter.git',
            expect: {
                host: 'github.com',
                owner: 'electrovir',
                name: 'forge-adapter',
            },
        },
        {
            it: 'parses an scp-style URL without a user',
            input: 'github.com:electrovir/forge-adapter',
            expect: {
                host: 'github.com',
                owner: 'electrovir',
                name: 'forge-adapter',
            },
        },
        {
            it: 'drops the port from an ssh:// URL',
            input: 'ssh://git@Gitea.Example.com:2222/team/repo.git',
            expect: {
                host: 'gitea.example.com',
                owner: 'team',
                name: 'repo',
            },
        },
        {
            it: 'maps an SSH-only alias host to its web host',
            input: 'ssh://git@altssh.gitlab.com:443/group/sub/repo.git',
            expect: {
                host: 'gitlab.com',
                owner: 'group/sub',
                name: 'repo',
            },
        },
        {
            it: 'keeps the port from an http URL',
            input: 'http://localhost:3000/team/repo.git/',
            expect: {
                host: 'localhost:3000',
                owner: 'team',
                name: 'repo',
            },
        },
        {
            it: 'drops a default HTTPS port',
            input: 'https://GitHub.com:443/electrovir/forge-adapter.git',
            expect: {
                host: 'github.com',
                owner: 'electrovir',
                name: 'forge-adapter',
            },
        },
        {
            it: 'keeps a non-default HTTPS port',
            input: 'https://git.example.com:8443/team/repo.git',
            expect: {
                host: 'git.example.com:8443',
                owner: 'team',
                name: 'repo',
            },
        },
        {
            it: 'parses an scp-style URL with a bracketed IPv6 host',
            input: 'git@[::1]:team/repo.git',
            expect: {
                host: '[::1]',
                owner: 'team',
                name: 'repo',
            },
        },
        {
            it: 'rejects a relative local path',
            input: '../team/repo',
            expect: undefined,
        },
        {
            it: 'rejects a Windows drive path',
            input: 'C:/Users/example/repo',
            expect: undefined,
        },
        {
            it: 'keeps every subgroup in the owner',
            input: 'https://gitlab.com/group/subgroup/repo\n',
            expect: {
                host: 'gitlab.com',
                owner: 'group/subgroup',
                name: 'repo',
            },
        },
        {
            it: 'rejects a URL without an owner',
            input: 'https://github.com/repo',
            expect: undefined,
        },
        {
            it: 'rejects a URL without a host',
            input: 'file:///team/repo.git',
            expect: undefined,
        },
        {
            it: 'rejects a non-URL',
            input: 'not a url',
            expect: undefined,
        },
    ]);
});
