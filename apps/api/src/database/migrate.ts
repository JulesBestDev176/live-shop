import { loadEnv } from '../config/env.js';
import { createDataSource } from './data-source.js';

const dataSource = await createDataSource(loadEnv().databaseUrl).initialize();
const applied = await dataSource.runMigrations({ transaction: 'all' });
console.log(applied.length ? `Applied: ${applied.map((m) => m.name).join(', ')}` : 'Up to date');
await dataSource.destroy();
