import 'reflect-metadata';
import { createDataSource } from '../src/database/data-source.js';
import { TEST_DATABASE_URL } from './test-env.js';

export default async function setup(): Promise<void> {
  if (!new URL(TEST_DATABASE_URL).pathname.endsWith('_test')) {
    throw new Error('Refusing to run: tests erase the database, its name must end with _test');
  }
  const db = await createDataSource(TEST_DATABASE_URL).initialize();
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.runMigrations({ transaction: 'all' });
  await db.destroy();
}
