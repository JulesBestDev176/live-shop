const ORDERS_KEY = 'my-orders';
const DETAILS_KEY = 'my-details';
const KEPT = 10;

export interface MyOrder {
  token: string;
  slug: string;
  name: string;
}

export interface MyDetails {
  name: string;
  phone: string;
  /** Zone id, or "pickup". */
  place: string;
  method: string;
}

// Some in-app browsers refuse storage. Losing these conveniences must not stop a sale.
function read<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Nothing to do.
  }
}

export const myOrders = (slug: string): MyOrder[] =>
  read<MyOrder[]>(ORDERS_KEY, []).filter((order) => order.slug === slug);

export function rememberOrder(order: MyOrder): void {
  const others = read<MyOrder[]>(ORDERS_KEY, []).filter((o) => o.token !== order.token);
  write(ORDERS_KEY, [order, ...others].slice(0, KEPT));
}

export const myDetails = (): MyDetails => ({
  name: '',
  phone: '',
  place: '',
  method: '',
  ...read<Partial<MyDetails>>(DETAILS_KEY, {}),
});
export const rememberDetails = (details: MyDetails): void => write(DETAILS_KEY, details);

const OPENED_KEY = 'payment-opened';
/** The page may be reloaded while the customer is in Wave: she still finds "J'ai payé". */
export const wasPaymentOpened = (token: string): boolean => read(OPENED_KEY, '') === token;
export const rememberPaymentOpened = (token: string): void => write(OPENED_KEY, token);
