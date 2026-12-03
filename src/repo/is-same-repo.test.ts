import {describe, itCases} from '@augment-vir/test';
import {isSameRepo} from './is-same-repo.js';

const repo = {
    host: 'github.com',
    owner: 'Owner',
    name: 'Name',
};

describe(isSameRepo.name, () => {
    itCases(isSameRepo, [
        {
            it: 'ignores case',
            input: {
                first: repo,
                second: {
                    host: 'GitHub.com',
                    owner: 'owner',
                    name: 'NAME',
                },
            },
            expect: true,
        },
        {
            it: 'tells a different host apart',
            input: {
                first: repo,
                second: {
                    ...repo,
                    host: 'gitea.com',
                },
            },
            expect: false,
        },
        {
            it: 'tells a different owner apart',
            input: {
                first: repo,
                second: {
                    ...repo,
                    owner: 'fork',
                },
            },
            expect: false,
        },
        {
            it: 'tells a different name apart',
            input: {
                first: repo,
                second: {
                    ...repo,
                    name: 'other',
                },
            },
            expect: false,
        },
    ]);
});
