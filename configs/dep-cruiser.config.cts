import {defineConfig} from '@virmator/deps/configs/dep-cruiser.config.base.js';
import {type IConfiguration} from 'dependency-cruiser';

const baseConfig = defineConfig({
    fileExceptions: {
        // enter file exceptions by rule name here
        'no-orphans': {
            from: [
                'src/index\\.ts$',
            ],
        },
    },
    omitRules: [
        // enter rule names here to omit
    ],
});

/** Files that only run in Node.js, so they may statically import Node.js-only code. */
const nodeOnlyFiles = [
    '^src/node/',
    '^src/cli/cli\\.script\\.ts$',
    '\\.test\\.ts$',
];

const depCruiserConfig: IConfiguration = {
    ...baseConfig,
    forbidden: [
        ...(baseConfig.forbidden || []),
        {
            name: 'no-static-node-core-imports',
            comment:
                'Importing this package in the browser must keep working, so Node.js built-ins may only be dynamically imported.',
            severity: 'error',
            from: {
                path: '^src/',
                pathNot: nodeOnlyFiles,
            },
            to: {
                dependencyTypes: [
                    'core',
                ],
                dynamic: false,
            },
        },
        {
            name: 'no-static-node-only-imports',
            comment:
                'Importing this package in the browser must keep working, so src/node and cli-vir (which statically imports Node.js built-ins) may only be dynamically imported.',
            severity: 'error',
            from: {
                path: '^src/',
                pathNot: nodeOnlyFiles,
            },
            to: {
                path: [
                    '^src/node/',
                    '^node_modules/cli-vir/',
                ],
                dynamic: false,
            },
        },
    ],
};

module.exports = depCruiserConfig;
