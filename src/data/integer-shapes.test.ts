import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {checkValidShape} from 'object-shape-tester';
import {nonNegativeIntegerShape, positiveIntegerShape} from './integer-shapes.js';

describe('integer shapes', () => {
    it('accepts zero only as a non-negative integer', () => {
        assert.isTrue(checkValidShape(0, nonNegativeIntegerShape()));
        assert.isFalse(checkValidShape(0, positiveIntegerShape()));
    });
    it('rejects fractions, negatives, and non-numbers', () => {
        assert.isFalse(checkValidShape(1.5, nonNegativeIntegerShape()));
        assert.isFalse(checkValidShape(-1, nonNegativeIntegerShape()));
        assert.isFalse(checkValidShape('1', nonNegativeIntegerShape()));
        assert.isTrue(checkValidShape(3, positiveIntegerShape()));
    });
});
