// The server applies the site's own menu rules. Only this folder is uploaded to Firebase,
// so the shared modules are copied here before every deployment or emulator run.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const assets = path.resolve(here, '../../assets');
const target = path.join(here, 'shared');
const modules = ['customization.js', 'menu-model.js', 'operations-model.js', 'order-request.js', 'i18n.js', 'interface-copy.js'];

fs.mkdirSync(target, { recursive: true });
for (const name of modules) fs.copyFileSync(path.join(assets, name), path.join(target, name));
console.log(`Shared modules copied: ${modules.join(', ')}`);
