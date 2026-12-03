import {assert} from '@augment-vir/assert';
import {awaitedBlockingMap} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {collectPages} from './collect-pages.js';

const pages = [
    [
        1,
        2,
    ],
    [
        3,
        4,
    ],
    [
        5,
    ],
];

async function fetchPage(cursor: number | undefined) {
    const pageIndex = cursor ?? 0;
    return await Promise.resolve({
        items: pages[pageIndex] || [],
        nextCursor: pageIndex + 1 < pages.length ? pageIndex + 1 : undefined,
    });
}

describe(collectPages.name, () => {
    it('collects every page', async () => {
        assert.deepEquals(
            await collectPages({
                fetchPage,
            }),
            {
                items: [
                    1,
                    2,
                    3,
                    4,
                    5,
                ],
                isTruncated: false,
            },
        );
    });
    it('truncates mid-page at maxCount', async () => {
        assert.deepEquals(
            await collectPages({
                fetchPage,
                maxCount: 3,
            }),
            {
                items: [
                    1,
                    2,
                    3,
                ],
                isTruncated: true,
            },
        );
    });
    it('truncates at a page boundary when more pages exist', async () => {
        assert.deepEquals(
            await collectPages({
                fetchPage,
                maxCount: 4,
            }),
            {
                items: [
                    1,
                    2,
                    3,
                    4,
                ],
                isTruncated: true,
            },
        );
    });
    it('is not truncated when maxCount exactly matches the total', async () => {
        assert.deepEquals(
            await collectPages({
                fetchPage,
                maxCount: 5,
            }),
            {
                items: [
                    1,
                    2,
                    3,
                    4,
                    5,
                ],
                isTruncated: false,
            },
        );
    });
    it('asks each page for only the items maxCount still allows', async () => {
        const neededCounts: number[] = [];

        const results = await awaitedBlockingMap(
            [
                3,
                0,
            ],
            async (maxCount) => {
                return await collectPages({
                    async fetchPage(cursor: number | undefined, {neededCount}) {
                        neededCounts.push(neededCount);
                        return await fetchPage(cursor);
                    },
                    maxCount,
                });
            },
        );

        assert.deepEquals(
            {
                results,
                neededCounts,
            },
            {
                results: [
                    {
                        items: [
                            1,
                            2,
                            3,
                        ],
                        isTruncated: true,
                    },
                    {
                        items: [],
                        isTruncated: true,
                    },
                ],
                neededCounts: [
                    3,
                    1,
                    1,
                ],
            },
        );
    });
    it('rejects a maxCount that is negative or not an integer', async () => {
        await Promise.all(
            [
                -1,
                1.5,
                NaN,
            ].map(async (maxCount) => {
                await assert.throws(
                    collectPages({
                        fetchPage,
                        maxCount,
                    }),
                    {
                        matchMessage: `Invalid maxCount ${maxCount}: use a non-negative integer or Infinity.`,
                    },
                );
            }),
        );
    });
});
