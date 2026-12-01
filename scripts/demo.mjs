await import('./seed-local.mjs')
if (!process.exitCode) await import('./serve.mjs')
