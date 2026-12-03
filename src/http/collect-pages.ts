import {type PartialWithUndefined} from '@augment-vir/common';
import {isValidMaxCount} from '../data/integer-shapes.js';

/**
 * One page of results returned from the `fetchPage` callback of {@link CollectPagesParams}.
 *
 * @category Internal
 */
export type CollectPage<Item, Cursor> = {
    items: Item[];
    /** `undefined` when there are no more pages. */
    nextCursor: Cursor | undefined;
};

/**
 * Params for {@link collectPages}.
 *
 * @category Internal
 */
export type CollectPagesParams<Item, Cursor> = {
    /**
     * Called with `undefined` for the first page. `neededCount` is how many more items `maxCount`
     * allows, but at least 1 so that even `maxCount: 0` learns whether the forge has any items. Use
     * it to request a smaller page.
     */
    fetchPage: (
        cursor: Cursor | undefined,
        params: Readonly<{
            neededCount: number;
        }>,
    ) => Promise<CollectPage<Item, Cursor>>;
} & PartialWithUndefined<{
    /**
     * Stop fetching once this many items have been collected. Items past this count are dropped.
     * Must be a non-negative integer or `Infinity`.
     *
     * @default Infinity
     */
    maxCount: number;
}>;

/**
 * Fetches pages sequentially until they run out or `maxCount` is reached. Always fetches the first
 * page, even for `maxCount: 0`.
 *
 * @category Internal
 * @returns `isTruncated` is `true` when `maxCount` cut off results that the forge had.
 * @throws `Error` When `maxCount` is negative or not an integer.
 */
export async function collectPages<Item, Cursor>({
    fetchPage,
    maxCount = Infinity,
}: Readonly<CollectPagesParams<Item, Cursor>>) {
    assertValidMaxCount(maxCount);
    return await collectRemainingPages({
        fetchPage,
        maxCount,
        cursor: undefined,
        collected: [],
    });
}

/** The return type is annotated because recursion prevents inferring it. */
async function collectRemainingPages<Item, Cursor>({
    fetchPage,
    maxCount,
    cursor,
    collected,
}: {
    fetchPage: CollectPagesParams<Item, Cursor>['fetchPage'];
    maxCount: number;
    cursor: Cursor | undefined;
    collected: ReadonlyArray<Item>;
}): Promise<{items: Item[]; isTruncated: boolean}> {
    const page = await fetchPage(cursor, {
        neededCount: Math.max(1, maxCount - collected.length),
    });
    const items = [
        ...collected,
        ...page.items,
    ];

    if (items.length > maxCount || (items.length === maxCount && page.nextCursor != undefined)) {
        return {
            items: items.slice(0, maxCount),
            isTruncated: true,
        };
    } else if (page.nextCursor == undefined) {
        return {
            items,
            isTruncated: false,
        };
    } else {
        return await collectRemainingPages({
            fetchPage,
            maxCount,
            cursor: page.nextCursor,
            collected: items,
        });
    }
}

/**
 * Same check as {@link isValidMaxCount}, but throws.
 *
 * @category Internal
 * @throws `Error` When `maxCount` is negative or not an integer.
 */
export function assertValidMaxCount(maxCount: number) {
    if (!isValidMaxCount(maxCount)) {
        throw new Error(
            `Invalid maxCount ${String(maxCount)}: use a non-negative integer or Infinity.`,
        );
    }
}

/**
 * Applies `maxCount` to items that were all fetched at once, the way {@link collectPages} applies it
 * to paged ones.
 *
 * @category Internal
 * @throws `Error` When `maxCount` is negative or not an integer.
 */
export function truncateItems<Item>(items: ReadonlyArray<Item>, maxCount: number) {
    assertValidMaxCount(maxCount);
    return {
        items: items.slice(0, maxCount),
        isTruncated: items.length > maxCount,
    };
}
