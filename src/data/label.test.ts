import {describe, itCases} from '@augment-vir/test';
import {normalizeLabelColor} from './label.js';

describe(normalizeLabelColor.name, () => {
    itCases(normalizeLabelColor, [
        {
            it: 'adds the missing # and lowercases',
            input: 'D73A4A',
            expect: '#d73a4a',
        },
        {
            it: 'expands the #rgb short form',
            input: '#0AF',
            expect: '#00aaff',
        },
    ]);
});
