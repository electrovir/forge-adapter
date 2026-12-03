import {assert} from '@augment-vir/assert';
import {describe, it, itCases} from '@augment-vir/test';
import {checkValidShape} from 'object-shape-tester';
import {decodeFileContents, fileContentsShape} from './file-contents.js';

describe(decodeFileContents.name, () => {
    itCases(
        (bytes: ReadonlyArray<number>) => decodeFileContents(Uint8Array.from(bytes)).text,
        [
            {
                it: 'decodes UTF-8 text',
                input: [
                    104,
                    195,
                    169,
                ],
                expect: 'hé',
            },
            {
                it: 'strips a byte order mark',
                input: [
                    239,
                    187,
                    191,
                    104,
                    105,
                ],
                expect: 'hi',
            },
            {
                it: 'returns empty text for no bytes',
                input: [],
                expect: '',
            },
            {
                it: 'returns undefined for invalid UTF-8',
                input: [
                    255,
                    254,
                    253,
                ],
                expect: undefined,
            },
            {
                it: 'returns undefined for a NUL byte',
                input: [
                    104,
                    0,
                    105,
                ],
                expect: undefined,
            },
        ],
    );
    it('requires a byte array in the shape', () => {
        assert.deepEquals(
            [
                checkValidShape(
                    {
                        bytes: {},
                    },
                    fileContentsShape,
                ),
                checkValidShape(fileContentsShape.default, fileContentsShape),
            ],
            [
                false,
                true,
            ],
        );
    });
    it('keeps the original bytes', () => {
        assert.deepEquals(
            decodeFileContents(
                Uint8Array.from([
                    255,
                    1,
                ]),
            ).bytes,
            Uint8Array.from([
                255,
                1,
            ]),
        );
    });
});
