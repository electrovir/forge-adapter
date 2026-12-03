import {describe, itCases} from '@augment-vir/test';
import {stripMarkdownComments} from './strip-markdown-comments.js';

describe(stripMarkdownComments.name, () => {
    itCases(stripMarkdownComments, [
        {
            it: 'leaves text without comments alone',
            input: 'one\n\ntwo',
            expect: 'one\n\ntwo',
        },
        {
            it: 'removes an inline comment',
            input: 'Fix <!-- internal --> bug',
            expect: 'Fix  bug',
        },
        {
            it: 'removes several comments on one line',
            input: 'a<!-- x -->b<!-- y -->c',
            expect: 'abc',
        },
        {
            it: 'removes a multi-line comment and the lines it empties',
            input: 'top\n<!--\nhidden\n-->\nbottom',
            expect: 'top\nbottom',
        },
        {
            it: 'keeps blank lines that were already blank',
            input: 'top\n\n<!-- x -->\n\nbottom',
            expect: 'top\n\n\nbottom',
        },
        {
            it: 'removes everything after an unclosed comment',
            input: 'shown <!-- never closed\nhidden\nalso hidden',
            expect: 'shown ',
        },
        {
            it: 'keeps a comment inside a fenced code block',
            input: '```html\n<!-- code -->\n```\n<!-- gone -->\nafter',
            expect: '```html\n<!-- code -->\n```\nafter',
        },
        {
            it: 'treats an unclosed fence as code to the end',
            input: '```\n<!-- code -->\nmore',
            expect: '```\n<!-- code -->\nmore',
        },
        {
            it: 'does not close a fence with a shorter fence',
            input: '````\n```\n<!-- code -->\n````\n<!-- gone -->',
            expect: '````\n```\n<!-- code -->\n````',
        },
        {
            it: 'ignores a fence inside a comment',
            input: '<!--\n```\n-->\n<!-- gone -->\nafter',
            expect: 'after',
        },
        {
            it: 'handles an empty string',
            input: '',
            expect: '',
        },
    ]);
});
