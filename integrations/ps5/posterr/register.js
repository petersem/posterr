'use strict';
const adapter = require('./adapter');

// No enabled flag means no side effects.
function bootstrap(env = process.env, argv = process.argv) {
  if (!/(?:^|[\\/])index\.js$/.test(argv[1] || '') || env.PS5_POSTERR_ENABLED !== '1') return {enabled:false};
  try {
    const config = adapter.configFromEnv(env, argv);
    const root = env.PS5_POSTERR_ROOT || '/usr/src/app';
    adapter.verifyUpstream(root);
    const express = require(require.resolve('express', {paths:[root]}));
    const result = adapter.install({express, config, root});
    console.log('Posterr PS5 display adapter enabled.');
    return result;
  } catch (_) {
    // Fail closed for the optional game display, open for normal Posterr. Never
    // log filesystem contents, bridge data, credentials or exception details.
    console.warn('Posterr PS5 display adapter disabled: configuration or pinned-source check failed.');
    return {enabled:false};
  }
}
module.exports = {bootstrap};
bootstrap();
