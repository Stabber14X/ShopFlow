const { execSync } = require('child_process');

const apps = ['gateway', 'auth', 'orders', 'inventory', 'payment', 'notification'];

for (const app of apps) {
  console.log(`\n[Build] Building ${app}...`);
  execSync(`npx nest build ${app}`, { stdio: 'inherit' });
}

console.log('\n[Build] All 6 ShopFlow applications built successfully.');
