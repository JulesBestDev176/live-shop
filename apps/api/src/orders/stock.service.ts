import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { type Order, Product, Variant } from '../database/entities.js';

/**
 * The only place that changes stock for a sale. Each move is one conditional UPDATE, so
 * PostgreSQL decides who gets the last unit, however many people ask at the same moment.
 */
@Injectable()
export class StockService {
  /** Takes units out of the stock. False when there are not enough left. */
  async takeStock(manager: EntityManager, variantId: string, quantity: number): Promise<boolean> {
    const result = await manager
      .createQueryBuilder()
      .update(Variant)
      .set({ stock: () => 'stock - :quantity' })
      .where('id = :variantId AND active AND stock >= :quantity')
      .setParameters({ variantId, quantity })
      .execute();
    return result.affected === 1;
  }

  /** Takes units from the preorder quota of the product. False when preorders are off or full. */
  async takePreorder(
    manager: EntityManager,
    productId: string,
    quantity: number,
  ): Promise<boolean> {
    const result = await manager
      .createQueryBuilder()
      .update(Product)
      .set({ preorderCount: () => 'preorder_count + :quantity' })
      .where(
        `id = :productId AND archived_at IS NULL AND preorder_enabled
         AND preorder_count + :quantity <= preorder_max`,
      )
      .setParameters({ productId, quantity })
      .execute();
    return result.affected === 1;
  }

  /** Gives back what an order held. The caller has locked the order and clears `holdsStock`. */
  async release(manager: EntityManager, order: Order): Promise<void> {
    if (!order.holdsStock) return;
    if (order.isPreorder) {
      await manager
        .createQueryBuilder()
        .update(Product)
        .set({ preorderCount: () => 'greatest(0, preorder_count - :quantity)' })
        .where('id = :id')
        .setParameters({ id: order.productId, quantity: order.quantity })
        .execute();
    } else {
      await manager.increment(Variant, { id: order.variantId }, 'stock', order.quantity);
    }
  }
}
