import {describe, itCases} from '@augment-vir/test';
import {readEnvToken} from './env-token.js';

describe(readEnvToken.name, () => {
    itCases(readEnvToken, [
        {
            it: 'returns the first set and non-empty variable',
            input: {
                variableNames: [
                    'MISSING',
                    'BLANK',
                    'SECOND',
                    'THIRD',
                ],
                environment: {
                    BLANK: '  ',
                    SECOND: ' fake-token\n',
                    THIRD: 'other-token',
                },
            },
            expect: 'fake-token',
        },
        {
            it: 'returns undefined when none are set',
            input: {
                variableNames: [
                    'FORGE_ADAPTER_DEFINITELY_UNSET_VARIABLE',
                ],
            },
            expect: undefined,
        },
    ]);
});
