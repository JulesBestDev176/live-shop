import { DataSource, type DataSourceOptions } from 'typeorm';
import { ENTITIES } from './entities.js';
import { Init1766880000000 } from './migrations/1766880000000-init.js';
import { DropMaxQuantity1798418600000 } from './migrations/1798418600000-drop-max-quantity.js';
import { GuardMoneyAndStock1798561800000 } from './migrations/1798561800000-guard-money-and-stock.js';
import { SnakeNamingStrategy } from './naming.strategy.js';

export const dataSourceOptions = (url: string): DataSourceOptions => ({
  type: 'postgres',
  url,
  entities: ENTITIES,
  migrations: [Init1766880000000, DropMaxQuantity1798418600000, GuardMoneyAndStock1798561800000],
  namingStrategy: new SnakeNamingStrategy(),
  synchronize: false,
  extra: { max: 20 },
});

export const createDataSource = (url: string) => new DataSource(dataSourceOptions(url));
