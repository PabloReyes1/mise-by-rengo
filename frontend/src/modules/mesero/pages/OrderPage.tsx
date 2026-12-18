// Tomar el pedido (Docs/05 pasos 3 y 4, RF-040 a RF-046): menú por categoría, borrador guardado
// en el celular y envío a cocina por la outbox. Mobile first a 360 px (RNF-060).
// Guía de UX (Docs/18 §6c): chips de categoría y buscador siempre visible; producto simple = 1
// toque; la ronda en una barra fija abajo que se abre como hoja (panel lateral en ≥ 1024 px) y
// "Enviar a cocina" como única acción primary, sin confirmación: la ronda visible es la revisión.
import type { Product } from '@mise/shared/contracts/catalog';
import { newId } from '@mise/shared/domain/ids';
import {
  ArrowLeft,
  ChevronUp,
  CircleAlert,
  Minus,
  Plus,
  Search,
  Send,
  ShoppingBasket,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useRegional, useTicketPrinter } from '../../../core/config/index.js';
import { formatMoney, type Regional } from '../../../core/format/index.js';
import { connectivity, nextTempFolio } from '../../../core/offline/index.js';
import { useSession } from '../../../core/session/index.js';
import { Button, cx, Modal, Select } from '../../../core/ui/index.js';
import { useAuthorizedAction } from '../api/authorized-action.js';
import { useFloor, useOccupancy } from '../api/floor-api.js';
import { useMenu, useOccupancyBills, useOccupancyOrders, useSendOrder } from '../api/order-api.js';
import { comandaTable, printOrderComanda } from '../components/comanda.js';
import { actionError } from '../components/errors.js';
import { occupancyTitle } from '../components/occupancy-title.js';
import { ProductDialog } from '../components/ProductDialog.js';
import { matchesSearch } from '../components/pos-helpers.js';
import { ChipButton, ScrollRow } from '../components/ScrollRow.js';
import {
  addLine,
  draftCount,
  draftLineTotal,
  draftTotal,
  MAX_QUANTITY,
  setQuantity,
  toLocalOrder,
  toSendOrder,
  type DraftLine,
} from '../hooks/order-draft.js';
import { useOrderDraft } from '../hooks/useOrderDraft.js';

export function OrderPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const regional = useRegional();
  const printComanda = useTicketPrinter('COMANDA');
  const occupancy = useOccupancy(id);
  const floor = useFloor();
  const menu = useMenu();
  const bills = useOccupancyBills(id);
  const orders = useOccupancyOrders(id);
  const session = useSession();
  const { draft, update, clear } = useOrderDraft(id);
  const send = useSendOrder(id);
  const authorized = useAuthorizedAction();

  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [picking, setPicking] = useState<Product | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [billId, setBillId] = useState('');
  const [added, setAdded] = useState('');
  const [query, setQuery] = useState('');

  const tables = floor.data?.zones.flatMap((z) => z.tables) ?? [];
  const title = occupancy.data ? occupancyTitle(occupancy.data, tables) : '';
  const products = (menu.data?.products ?? []).filter((p) => p.status !== 'INACTIVE');
  const categories = (menu.data?.categories ?? []).filter(
    (c) => c.active && products.some((p) => p.categoryId === c.id),
  );
  const category = categories.find((c) => c.id === categoryId) ?? categories[0];
  const searching = query.trim() !== '';
  const visible = searching
    ? products.filter((p) => matchesSearch(p.name, query))
    : products.filter((p) => p.categoryId === category?.id);
  const inDraft = (productId: string) =>
    draft.lines.filter((l) => l.productId === productId).reduce((n, l) => n + l.quantity, 0);
  const pickCategory = (cid: string) => {
    setCategoryId(cid);
    setQuery('');
  };
  const groupsOf = (p: Product) =>
    p.modifierGroupIds.flatMap((gid) => menu.data?.modifierGroups.find((g) => g.id === gid) ?? []);
  // Si la red se cae antes de que lleguen las cuentas, sirven las que trae la mesa (SC-104),
  // igual que en la pantalla de la mesa
  const openBills = (bills.data ?? occupancy.data?.bills ?? []).filter(
    (b) => b.status !== 'PAGADA',
  );
  const targetBill = openBills.find((b) => b.id === billId) ?? openBills[0];
  const count = draftCount(draft);
  const error = actionError(send.error);

  const add = (line: DraftLine) => {
    update((d) => addLine(d, line));
    setPicking(null);
    setAdded(`Agregado: ${line.quantity} × ${line.name}`);
  };

  const choose = (p: Product) => {
    if (p.status !== 'ACTIVE') return;
    // Sin modificadores se agrega directo; con modificadores se eligen primero
    if (groupsOf(p).length === 0 && !p.isCombo) {
      add({
        key: newId(),
        productId: p.id,
        name: p.name,
        unitPrice: p.price,
        quantity: 1,
        modifiers: [],
        note: '',
      });
    } else {
      setPicking(p);
    }
  };

  const submit = async () => {
    if (!targetBill || draft.lines.length === 0) return;
    // Sin conexión la ronda lleva el folio temporal del dispositivo (Docs/09 §5)
    const offline = connectivity.get() === 'offline' || !navigator.onLine;
    const tempFolio = offline ? await nextTempFolio() : null;
    const body = toSendOrder(draft, {
      id: newId(),
      occupancyId: id,
      billId: targetBill.id,
      now: new Date(),
    });
    if (tempFolio) body.tempFolio = tempFolio;
    // Copia local por si queda sin conexión: la mesa la muestra como "Sin enviar"
    const local = toLocalOrder(draft, body, {
      roundNumber: (orders.data?.length ?? 0) + 1,
      userId: session?.user.id ?? '',
    });
    authorized.run(
      send,
      { body, label: `Pedido de ${title}`, local },
      `Enviar el pedido de ${title}`,
      {
        onDone: (outcome) => {
          // Comanda (#14): se abre el diálogo de imprimir. Sin conexión sale con el folio
          // temporal y el QR para la pantalla de cocina (Docs/09 §6.5)
          if (occupancy.data) {
            printOrderComanda(outcome.status === 'applied' ? outcome.data : local, {
              occupancy: occupancy.data,
              table: comandaTable(occupancy.data, floor.data?.zones ?? []),
              regional,
              print: printComanda,
            });
          }
          clear();
          setReviewing(false);
          void navigate(`/mesero/ocupacion/${id}`, {
            state: {
              sent: outcome.status,
              ...(outcome.status === 'queued' ? { qrOrderId: body.id } : {}),
            },
          });
        },
      },
    );
  };

  const panel = (inset: boolean) => (
    <RoundPanel
      inset={inset}
      lines={draft.lines}
      regional={regional}
      onQuantity={(key, q) => update((d) => setQuantity(d, key, q))}
      footer={
        <>
          <p className="flex items-baseline justify-between text-lg font-bold">
            <span>Total de la ronda</span>
            <span className="tabular">{formatMoney(draftTotal(draft), regional)}</span>
          </p>
          {openBills.length > 1 && (
            <Select
              label="Cuenta"
              value={targetBill?.id ?? ''}
              onChange={(e) => setBillId(e.target.value)}
              options={openBills.map((b) => ({ value: b.id, label: b.name }))}
            />
          )}
          {error && (
            <p role="alert" className="flex items-start gap-2 text-base">
              <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-error" />
              <span>{error}</span>
            </p>
          )}
          <Button
            size="lg"
            fullWidth
            icon={<Send />}
            loading={send.isPending}
            disabled={draft.lines.length === 0 || !targetBill}
            onClick={() => void submit()}
          >
            Enviar a cocina
          </Button>
        </>
      }
    />
  );

  return (
    <div className="mx-auto grid w-full max-w-6xl grid-cols-1 gap-4 pb-32 lg:grid-cols-[11rem_minmax(0,1fr)_22rem] lg:items-start lg:gap-6 lg:pb-0">
      <header className="flex flex-col gap-1 lg:col-span-3">
        <Link
          to={`/mesero/ocupacion/${id}`}
          className="flex min-h-12 items-center gap-2 self-start font-semibold"
        >
          <ArrowLeft aria-hidden className="size-5" /> Volver a {title || 'la mesa'}
        </Link>
        <h2 className="text-xl font-bold">Tomar pedido{title ? ` · ${title}` : ''}</h2>
      </header>

      {/* Categorías: columna a la izquierda en tablet (Docs/18 §6c) */}
      {categories.length > 1 && (
        <nav aria-label="Categorías" className="sticky top-4 hidden lg:block">
          <ul className="flex flex-col gap-1">
            {categories.map((c) => {
              const active = !searching && c.id === category?.id;
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    aria-current={active || undefined}
                    onClick={() => pickCategory(c.id)}
                    className={cx(
                      'flex min-h-12 w-full items-center rounded-md px-3 text-left text-base font-semibold',
                      active ? 'bg-primary text-white' : 'text-secondary hover:bg-surface',
                    )}
                  >
                    {c.name}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
      )}

      <div className={cx('flex min-w-0 flex-col gap-4', categories.length <= 1 && 'lg:col-span-2')}>
        {/* Buscador siempre visible, pegado arriba al desplazarse */}
        <div className="sticky top-0 z-10 -mx-4 flex flex-col gap-3 bg-background px-4 pt-1 pb-2 lg:mx-0 lg:px-0">
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-secondary"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Buscar producto"
              placeholder="Buscar producto"
              autoComplete="off"
              enterKeyHint="search"
              className="min-h-12 w-full rounded-md border border-secondary bg-background pr-12 pl-11 text-base text-primary placeholder:text-secondary [&::-webkit-search-cancel-button]:hidden"
            />
            {searching && (
              <button
                type="button"
                aria-label="Borrar la búsqueda"
                onClick={() => setQuery('')}
                className="absolute top-0 right-0 flex size-12 items-center justify-center text-secondary"
              >
                <X aria-hidden className="size-5" />
              </button>
            )}
          </div>
          {categories.length > 1 && (
            <ScrollRow label="Categorías" className="lg:hidden">
              <ul className="flex gap-2">
                {categories.map((c) => (
                  <li key={c.id}>
                    <ChipButton
                      active={!searching && c.id === category?.id}
                      onClick={() => pickCategory(c.id)}
                    >
                      {c.name}
                    </ChipButton>
                  </li>
                ))}
              </ul>
            </ScrollRow>
          )}
        </div>

        {menu.isPending && <p className="text-base text-secondary">Cargando menú…</p>}
        {menu.isError && (
          <p role="alert" className="text-base">
            No se pudo cargar el menú. Revisa la conexión.
          </p>
        )}

        {(searching || category) && (
          <section
            aria-label={searching ? `Resultados para ${query.trim()}` : (category?.name ?? '')}
          >
            {searching && visible.length === 0 ? (
              <p className="text-base text-secondary">
                Ningún producto se llama así. Revisa cómo lo escribiste.
              </p>
            ) : (
              <ul className="grid grid-cols-2 gap-2 min-[600px]:grid-cols-3">
                {visible.map((p) => (
                  <li key={p.id}>
                    <ProductTile
                      product={p}
                      price={formatMoney(p.price, regional)}
                      withOptions={p.isCombo || groupsOf(p).length > 0}
                      count={inDraft(p.id)}
                      onChoose={() => choose(p)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      {/* Tablet y escritorio: la ronda en un panel lateral fijo */}
      <aside
        aria-label="Ronda en curso"
        className="sticky top-4 hidden max-h-[calc(100dvh-7rem)] flex-col rounded-md border border-accent bg-background lg:flex"
      >
        <h3 className="flex items-baseline justify-between gap-2 border-b border-accent px-4 py-3 text-lg font-bold">
          Ronda en curso
          <span className="text-sm font-semibold text-secondary tabular">
            {count} {count === 1 ? 'producto' : 'productos'}
          </span>
        </h3>
        {panel(true)}
      </aside>

      {/* Celular: barra fija abajo con cantidad y total; se abre como hoja */}
      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-accent bg-background px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden">
        <div className="mx-auto flex max-w-3xl flex-col gap-1">
          <p aria-live="polite" className="min-h-5 truncate text-sm text-secondary">
            {added || (count === 0 ? 'Toca un producto para agregarlo a la ronda.' : '')}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={count === 0}
              aria-haspopup="dialog"
              aria-label={`Ver la ronda: ${count} ${count === 1 ? 'producto' : 'productos'}, ${formatMoney(draftTotal(draft), regional)}`}
              onClick={() => setReviewing(true)}
              className={cx(
                'flex min-h-14 shrink-0 items-center gap-2 rounded-md border px-3 text-base font-bold',
                count === 0
                  ? 'cursor-not-allowed border-surface bg-surface text-accent'
                  : 'border-secondary text-primary hover:bg-surface',
              )}
            >
              <span className="relative">
                <ShoppingBasket aria-hidden className="size-6" />
                {count > 0 && (
                  <span className="absolute -top-2 -right-2 flex size-5 items-center justify-center rounded-full bg-primary text-xs text-white tabular">
                    {count}
                  </span>
                )}
              </span>
              <span className="tabular">{formatMoney(draftTotal(draft), regional)}</span>
              <ChevronUp aria-hidden className="size-5" />
            </button>
            <Button
              size="lg"
              icon={<Send />}
              className="min-w-0 flex-1 px-3 text-base! min-[400px]:text-lg!"
              loading={send.isPending}
              disabled={draft.lines.length === 0 || !targetBill}
              onClick={() => void submit()}
            >
              Enviar a cocina
            </Button>
          </div>
        </div>
      </div>

      <ProductDialog
        product={picking}
        groups={picking ? groupsOf(picking) : []}
        menu={menu.data}
        onClose={() => setPicking(null)}
        onAdd={add}
      />

      <Modal
        open={reviewing}
        onClose={() => setReviewing(false)}
        title={`Ronda de ${title}`}
        description="Lo que quites aquí todavía no se ha enviado: no queda registrado."
        className="mb-0! w-full! max-w-full! rounded-b-none! lg:hidden"
      >
        {panel(false)}
      </Modal>
      {authorized.dialog}
    </div>
  );
}

/** Botón de producto: ≥ 64 px en celular, ≥ 80 px en tablet (Docs/18 §6c). */
function ProductTile({
  product: p,
  price,
  withOptions,
  count,
  onChoose,
}: {
  product: Product;
  price: string;
  withOptions: boolean;
  count: number;
  onChoose: () => void;
}) {
  const soldOut = p.status === 'SOLD_OUT';
  return (
    <button
      type="button"
      disabled={soldOut}
      aria-disabled={soldOut || undefined}
      onClick={onChoose}
      aria-label={[
        p.name,
        price,
        soldOut ? 'Agotado' : null,
        withOptions && !soldOut ? (p.isCombo ? 'combo, eliges opciones' : 'eliges opciones') : null,
        count > 0 ? `${count} en la ronda` : null,
      ]
        .filter(Boolean)
        .join(', ')}
      className={cx(
        'relative flex h-full min-h-16 w-full flex-col justify-between gap-2 rounded-md border p-3 text-left lg:min-h-20',
        'transition-transform duration-150 ease-out active:scale-[0.97]',
        soldOut
          ? 'cursor-not-allowed border-surface bg-surface active:scale-100'
          : count > 0
            ? 'border-2 border-primary bg-background hover:bg-surface'
            : 'border-accent bg-background hover:border-secondary hover:bg-surface',
      )}
    >
      <span
        className={cx(
          'line-clamp-2 pr-5 text-base font-semibold leading-snug',
          soldOut && 'line-through decoration-2',
        )}
      >
        {p.name}
      </span>
      <span className="flex w-full flex-wrap items-end justify-between gap-x-2 gap-y-1">
        {soldOut ? (
          <span className="rounded-sm border border-primary px-1.5 text-xs font-bold uppercase">
            Agotado
          </span>
        ) : (
          <span className="text-base font-bold tabular">{price}</span>
        )}
        {withOptions && !soldOut && (
          <span className="flex items-center gap-1 text-xs font-semibold text-secondary">
            <SlidersHorizontal aria-hidden className="size-4" />
            {p.isCombo ? 'Combo' : 'Opciones'}
          </span>
        )}
      </span>
      {count > 0 && (
        <span
          aria-hidden
          className="absolute top-2 right-2 flex min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-sm font-bold text-white tabular"
        >
          {count}
        </span>
      )}
    </button>
  );
}

/** Líneas de la ronda con − y + en el mismo lugar, y el pie (total, cuenta, enviar). */
function RoundPanel({
  inset,
  lines,
  regional,
  onQuantity,
  footer,
}: {
  /** En el panel lateral lleva margen propio; en la hoja ya lo pone el diálogo */
  inset: boolean;
  lines: DraftLine[];
  regional: Regional;
  onQuantity: (key: string, quantity: number) => void;
  footer: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {lines.length === 0 ? (
        <p className={cx('py-6 text-base text-secondary', inset && 'px-4')}>
          La ronda está vacía. Toca un producto para agregarlo.
        </p>
      ) : (
        <ul
          className={cx(
            'flex min-h-0 flex-1 flex-col divide-y divide-surface overflow-y-auto',
            inset && 'px-4',
          )}
        >
          {lines.map((l) => (
            <li key={l.key} className="flex items-start gap-3 py-3">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-base font-semibold">{l.name}</span>
                {l.modifiers.length > 0 && (
                  <span className="text-sm text-secondary">
                    {l.modifiers.map((m) => m.name).join(', ')}
                  </span>
                )}
                {(l.components ?? []).map((c) => (
                  <span key={`${c.comboGroupId}-${c.productId}`} className="text-sm">
                    – {c.name}
                    {c.modifiers.length > 0 && ` (${c.modifiers.map((m) => m.name).join(', ')})`}
                  </span>
                ))}
                {l.note && <span className="text-sm">Nota: {l.note}</span>}
                <span className="pt-1 text-base font-bold tabular">
                  {formatMoney(draftLineTotal(l), regional)}
                </span>
              </div>
              <div
                className="flex shrink-0 items-center gap-1"
                role="group"
                aria-label={`Cantidad de ${l.name}`}
              >
                <button
                  type="button"
                  aria-label={l.quantity === 1 ? `Quitar ${l.name}` : `Uno menos de ${l.name}`}
                  onClick={() => onQuantity(l.key, l.quantity - 1)}
                  className="flex size-12 items-center justify-center rounded-md border border-secondary text-secondary hover:bg-surface"
                >
                  <Minus aria-hidden className="size-5" />
                </button>
                <output className="min-w-8 text-center text-lg font-bold tabular">
                  {l.quantity}
                </output>
                <button
                  type="button"
                  aria-label={`Uno más de ${l.name}`}
                  disabled={l.quantity >= MAX_QUANTITY}
                  onClick={() => onQuantity(l.key, l.quantity + 1)}
                  className="flex size-12 items-center justify-center rounded-md border border-secondary text-secondary hover:bg-surface disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Plus aria-hidden className="size-5" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className={cx('flex flex-col gap-3 border-t border-accent pt-3', inset && 'px-4 pb-4')}>
        {footer}
      </div>
    </div>
  );
}
