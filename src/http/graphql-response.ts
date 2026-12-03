import {defineShape, optionalShape, unknownShape, type Shape} from 'object-shape-tester';

/**
 * Creates the shape of a GraphQL response envelope, whose `errors` entries differ by forge. `data`
 * stays unknown, since it's validated separately against each query's own shape.
 *
 * @category Internal
 */
export function createGraphqlResponseShape<const ErrorEntryShape extends Shape>(
    errorEntryShape: ErrorEntryShape,
) {
    return defineShape({
        data: optionalShape(unknownShape(), {
            alsoUndefined: true,
        }),
        errors: optionalShape(
            [
                errorEntryShape,
            ],
            {
                alsoUndefined: true,
            },
        ),
    });
}
