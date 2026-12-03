import {awaitedBlockingMap, chunkArray} from '@augment-vir/common';

/**
 * Same as `Promise.all(items.map(map))`, but runs at most `maxConcurrent` at a time, so a forge
 * with no bulk endpoint isn't flooded with requests.
 *
 * @category Internal
 */
export async function mapConcurrently<Item, Output>({
    items,
    maxConcurrent,
    map,
}: Readonly<{
    items: ReadonlyArray<Item>;
    maxConcurrent: number;
    map: (item: Item) => Promise<Output>;
}>) {
    return (
        await awaitedBlockingMap(
            chunkArray(items, {
                chunkSize: maxConcurrent,
            }),
            async (chunk) => {
                return await Promise.all(chunk.map(async (item) => await map(item)));
            },
        )
    ).flat();
}
