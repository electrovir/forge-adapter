#!/usr/bin/env node

import {log} from '@augment-vir/common';
import {extractRelevantArgs} from 'cli-vir';
import {forgeAdapterBinName, formatCliResult, runCli} from './cli.js';

/**
 * `process.exit` is avoided because it drops whatever stdout hasn't flushed yet, which cuts off
 * large output written to a pipe.
 */
try {
    const result = await runCli({
        args: extractRelevantArgs({
            rawArgs: process.argv,
            binName: forgeAdapterBinName,
            fileName: import.meta.filename,
        }),
    });
    process.stdout.write(formatCliResult(result));
} catch (error) {
    log.error(error);
    process.exitCode = 1;
}
