import * as esbuild from 'esbuild';

// Serves docs/, bundling it from source on every page load: node docs/serve.mjs [port]
const context = await esbuild.context({
  entryPoints: ['docs/src/main.ts'],
  bundle: true,
  outdir: 'docs',
  sourcemap: 'inline',
  write: false,
  // Class names become the CSS classes on each container.
  keepNames: true,
});

const { port } = await context.serve({ servedir: 'docs', port: Number(process.argv[2]) || 5173 });
console.log(`Hercules docs: http://localhost:${port}`);
