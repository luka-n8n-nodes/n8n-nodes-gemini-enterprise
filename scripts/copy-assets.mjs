import { copyFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

function copyAssets(srcDir, destDir) {
	for (const entry of readdirSync(srcDir)) {
		const srcPath = join(srcDir, entry);
		const destPath = join(destDir, entry);
		if (statSync(srcPath).isDirectory()) {
			copyAssets(srcPath, destPath);
		} else if (entry.endsWith('.svg') || entry.endsWith('.png') || entry.endsWith('.node.json')) {
			mkdirSync(dirname(destPath), { recursive: true });
			copyFileSync(srcPath, destPath);
		}
	}
}

copyAssets('credentials', 'dist/credentials');
copyAssets('nodes', 'dist/nodes');
