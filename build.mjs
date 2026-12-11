import { mkdir, copyFile } from 'node:fs/promises';

const files = ['index.html', 'styles.css', 'app.js', 'demo.js', 'vault.js', 'federation.js', 'federation-api.js', 'firebase-config.js'];
await mkdir('dist', { recursive: true });
await Promise.all(files.map((file) => copyFile(file, `dist/${file}`)));
