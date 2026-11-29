import { assessOrder, assessmentMessage, isSpit, spitSizes } from '../client/ts/order-assessment';
import React from 'react';
import { getUnitPrice, getLinePrice, summarizeCart } from '../client/ts/order-pricing';
import {
  Heading,
  dateLabel,
  dateShort,
  timeLabel,
  Badge,
  OrderProgress,
  NewsCard,
  money,
  quantity,
  ComplaintPhotos,
  PartnerComplaints,
  Pager,
  SessionSettings,
} from './shared';
import type { PricedProduct, PricedOrderItem } from '../client/ts/types';
import type { createOrderActions } from '../client/ts/order-actions';
type Product = PricedProduct & { name: string };
type Item = PricedOrderItem & { name: string };
interface Delivery {
  date: string;
  route: string;
  cutoffDate: string;
  cutoff: string;
  open: boolean;
}
interface OrderProps {
  data: {
    address: string;
    addressName?: string;
    secondaryName?: string;
    secondaryAddress?: string;
    secondaryVerified?: boolean;
    products: Product[];
    deliveryOptions: Delivery[];
    templates: { id: string; name: string; items: Item[] }[];
  };
  next: Delivery;
  response: {
    status: string;
    id: string;
    canEdit?: boolean;
    address?: string;
    addressName?: string;
  } | null;
  cart: Item[];
  note: string;
  editing: { id: string; revision: number } | null;
  actions: ReturnType<typeof createOrderActions>;
  cartRevision: string;
  deliveryAddress?: string;
}
function Order({
  data,
  next,
  response,
  cart,
  note,
  editing,
  actions,
  cartRevision,
  deliveryAddress,
}: OrderProps) {
  const savedAddress = editing && response?.address;
  const secondAvailable = data.secondaryVerified || savedAddress === data.secondaryAddress;
  const destination = deliveryAddress || savedAddress || data.address;
  const second = destination === data.secondaryAddress;
  const historical = destination !== data.address && !second;
  const canUseDestination =
    destination === data.address || destination === savedAddress || (second && secondAvailable);
  const destinationLabel =
    (historical
      ? response?.addressName || 'Korábbi cím'
      : second
        ? data.secondaryName
        : data.addressName || 'Alapértelmezett cím') +
    ' · ' +
    destination;
  const addresses = [
    {
      key: 'primary',
      name: data.addressName || 'Alapértelmezett cím',
      address: data.address,
      disabled: false,
    },
    ...(data.secondaryAddress
      ? [
          {
            key: 'secondary',
            name: data.secondaryName || 'Második cím',
            address: data.secondaryAddress,
            disabled: !secondAvailable,
          },
        ]
      : []),
    ...(historical
      ? [
          {
            key: 'saved',
            name: response?.addressName || 'Korábbi cím',
            address: destination,
            disabled: !canUseDestination,
          },
        ]
      : []),
  ];
  const [noteValue, setNoteValue] = React.useState(note);
  const [, setCartVersion] = React.useState(0);
  const [selectedProduct, setSelectedProduct] = React.useState<Product | null>(null);
  React.useEffect(() => setNoteValue(note), [note, next.date]);
  const spitSelected = !!selectedProduct && isSpit(selectedProduct.id);
  const fixedUnit = selectedProduct?.orderUnit || (spitSelected ? 'db' : undefined);
  const [composeDate, setComposeDate] = React.useState('');
  const composing = composeDate === next.date;
  const [receipt, setReceipt] = React.useState('');
  const bar = React.useRef<HTMLDivElement>(null);
  const hasReviewBar = composing && !!cart.length && next.open && (!response || !!editing);
  React.useEffect(() => {
    setReceipt('');
  }, [composeDate, next.date, editing?.id]);
  React.useLayoutEffect(() => {
    const nav = document.querySelector('.partner-nav');
    if (!hasReviewBar || !nav || !bar.current) return;
    const position = () =>
      bar.current?.style.setProperty(
        '--order-nav-height',
        nav.getBoundingClientRect().height + 'px',
      );
    position();
    const observer = new ResizeObserver(position);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [hasReviewBar]);
  React.useEffect(() => setComposeDate(''), [next.date, editing?.id]);
  const mobileReview = () =>
    actions.review(destination, destinationLabel, {
      addresses,
      selected:
        canUseDestination &&
        (deliveryAddress || savedAddress || addresses.filter((a) => !a.disabled).length === 1)
          ? destination
          : '',
      onAddress: actions.address,
      onNote: (value) => {
        setNoteValue(value);
        actions.note(value);
      },
    });
  const unavailable = cart.filter((i) => !data.products.some((p) => p.id === i.productId));
  const price = (item: Item) => getUnitPrice(data.products, item);
  const line = (item: Item) => getLinePrice(data.products, item);
  const summary = summarizeCart(data.products, cart);
  const warning = cart.length ? assessmentMessage(assessOrder(cart)) : '';
  return (
    <>
      <section className="card delivery-picker" aria-labelledby="delivery-picker-title">
        <div className="order-wide">
          <h2>Szállítási cím</h2>
          <div className="delivery-address-choices" role="group" aria-label="Szállítási cím">
            {addresses.map((choice) => (
              <button
                type="button"
                key={choice.key}
                data-address-key={choice.key}
                className="delivery-address-choice"
                aria-pressed={destination === choice.address}
                disabled={choice.disabled}
                onClick={() => actions.address(choice.address)}
              >
                <strong>{choice.name}</strong>
                <small>{choice.address}</small>
                {choice.key === 'secondary' && choice.disabled && <small>Jóváhagyásra vár</small>}
              </button>
            ))}
          </div>
          {!canUseDestination && (
            <p role="alert" className="notice warning">
              A piszkozat szállítási címe megváltozott vagy jóváhagyásra vár. Válassz használható
              címet.
            </p>
          )}
        </div>
        <h2 id="delivery-picker-title">Kiszállítás időpontja</h2>
        <div className="delivery-selected">
          <div>
            <span>Kiválasztott időpont</span>
            <strong>{dateLabel(next.date)}</strong>
            <span>
              {next.route}
              {next.open ? '' : ' · Lezárt / nem elérhető'}
            </span>
          </div>
          <span className="delivery-selected-check" aria-hidden="true">
            ✓
          </span>
        </div>
        {data.deliveryOptions.some((delivery) => delivery.date !== next.date) && (
          <details className="delivery-choices">
            <summary>Másik időpont választása</summary>
            <div className="delivery-choice-list" aria-label="Választható kiszállítások">
              {data.deliveryOptions
                .filter((delivery) => delivery.date !== next.date)
                .map((delivery) => (
                  <button
                    key={delivery.date}
                    type="button"
                    className="delivery-choice"
                    onClick={(event) => {
                      event.stopPropagation();
                      actions.selectDelivery(delivery.date);
                    }}
                  >
                    <strong>{dateLabel(delivery.date)}</strong>
                    <span>
                      {delivery.route}
                      {delivery.open ? '' : ' · Lezárt'}
                    </span>
                  </button>
                ))}
            </div>
          </details>
        )}
      </section>
      <Heading
        eyebrow="RENDELÉS"
        title="Mit készítsünk össze?"
        description={
          'Kisz\xE1ll\xEDt\xE1s: ' +
          dateLabel(next.date) +
          ' · ' +
          next.route +
          ' \xB7 Hat\xE1rid\u0151: ' +
          dateShort(next.cutoffDate) +
          ' ' +
          next.cutoff +
          ' \xB7 Az \xE1rak nett\xF3 \xE9rt\xE9kek'
        }
      />
      {response && !editing ? (
        <section className="success-panel">
          <h2>Erre a kiszállításra már válaszoltál.</h2>
          <p>
            <Badge status={response.status} />
          </p>
          <p>Azonosító: {response.id.slice(0, 8).toUpperCase()}</p>
          {response.canEdit && (
            <button
              className="button primary"
              data-action="edit-order"
              data-id={response.id}
              onClick={(event) => {
                event.stopPropagation();
                actions.edit(response.id);
              }}
            >
              Válasz / rendelés módosítása
            </button>
          )}
          <a className="button secondary" href="#history">
            Rendeléseim megtekintése
          </a>
        </section>
      ) : !next.open ? (
        <div className="notice warning">
          A rendelési határidő lejárt. Módosítás vagy új rendelés miatt keresd a Halasi Kebpro
          munkatársait.
        </div>
      ) : (
        <>
          {editing && (
            <p className="notice">
              Meglévő válasz módosítása. Csak a véglegesítéssel mentődik.
              <button
                className="button text-button"
                data-action="cancel-edit"
                onClick={(event) => {
                  event.stopPropagation();
                  actions.cancelEdit();
                }}
              >
                Mégsem
              </button>
            </p>
          )}

          <div className="order-mobile order-steps">
            <button
              className="button primary"
              onClick={() => setComposeDate(composing ? '' : next.date)}
            >
              {composing
                ? 'Vissza a választáshoz'
                : cart.length || noteValue || editing
                  ? 'Rendelés folytatása'
                  : 'Rendelést állítok össze'}
            </button>
            {!composing && (
              <button className="button secondary" onClick={() => actions.skip()}>
                Most nem kérek szállítást
              </button>
            )}
          </div>
          <div className={'card ' + (composing ? '' : 'order-wide')}>
            <h2 className="order-mobile">Rendelés összeállítása</h2>
            <form
              id="add-product"
              className="product-add"
              onSubmit={(event) => {
                event.preventDefault();
                event.stopPropagation();
                const values = new FormData(event.currentTarget);
                if (actions.add(values) && selectedProduct) {
                  const amount = Number(values.get('quantity'));
                  const weight = Number(values.get('spitWeight'));
                  setSelectedProduct(null);
                  setReceipt(
                    isSpit(selectedProduct.id)
                      ? selectedProduct.name +
                          ' · ' +
                          quantity(amount) +
                          ' db × ' +
                          weight +
                          ' kg · ' +
                          quantity(amount * weight) +
                          ' kg összesen'
                      : selectedProduct.name + ' · ' + quantity(amount) + ' ' + values.get('unit'),
                  );
                } else setReceipt('');
              }}
              key={JSON.stringify(cart)}
            >
              <div className="field">
                <label htmlFor="product">Termék</label>
                <input
                  type="hidden"
                  id="product"
                  name="productId"
                  value={selectedProduct?.id || ''}
                />
                <button
                  className="button secondary product-trigger"
                  type="button"
                  data-action="choose-product"
                  onClick={(event) => {
                    event.stopPropagation();
                    setReceipt('');
                    actions.chooseProduct(setSelectedProduct);
                  }}
                  id="product-label"
                >
                  {selectedProduct ? selectedProduct.name : 'Válassz terméket… ▾'}
                </button>
              </div>
              <div className="field">
                <label htmlFor="quantity">
                  {selectedProduct && isSpit(selectedProduct.id) ? 'nyárs darabszáma' : 'Mennyiség'}
                </label>
                <div className="order-quantity-value">
                  <input
                    id="quantity"
                    name="quantity"
                    type="number"
                    min="0.01"
                    max="10000"
                    step="0.01"
                    defaultValue="1"
                    aria-describedby={fixedUnit ? 'quantity-unit' : undefined}
                    required
                  />
                  {fixedUnit && (
                    <span id="quantity-unit">{spitSelected ? 'nyárs' : fixedUnit}</span>
                  )}
                </div>
              </div>
              {selectedProduct && isSpit(selectedProduct.id) && (
                <div className="field">
                  <label htmlFor="spitWeight">nyárs mérete</label>
                  <select id="spitWeight" name="spitWeight" defaultValue="">
                    <option value="" disabled>
                      Válassz méretet
                    </option>
                    {spitSizes.map((size) => (
                      <option key={size} value={size}>
                        {size} kg / nyárs
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {fixedUnit ? (
                <input type="hidden" name="unit" value={fixedUnit} />
              ) : (
                selectedProduct && (
                  <div className="field">
                    <label htmlFor="unit">Egység</label>
                    <select id="unit" name="unit" key={selectedProduct.id}>
                      {['kg', 'db', 'karton', 'zacskó', 'csomag'].map((unit) => (
                        <option key={unit} value={unit}>
                          {unit}
                        </option>
                      ))}
                    </select>
                  </div>
                )
              )}
              <button className="button primary" type="submit">
                Hozzáadom
              </button>
            </form>
            <div role="status" className="order-mobile">
              {receipt && cart.length > 0 && (
                <p className="order-receipt">
                  <strong>✓ Kosárba került</strong>
                  <br />
                  {receipt}
                </p>
              )}
            </div>
            <details className="saved-orders section-gap">
              <summary>★ Mentett rendelési listáim ({data.templates.length})</summary>
              <p className="muted">A betöltés csak a kosarat tölti ki, rendelést nem küld be.</p>
              {data.templates.map((t) => (
                <div className="saved-list" key={t.id}>
                  <strong>{t.name}</strong>
                  <span>{t.items.length} tétel</span>
                  <button
                    className="button secondary"
                    data-action="load-template"
                    data-id={t.id}
                    onClick={(event) => {
                      event.stopPropagation();
                      actions.loadTemplate(t.id);
                    }}
                  >
                    Betöltés
                  </button>
                  <button
                    className="button text-button"
                    data-action="delete-template"
                    data-id={t.id}
                    onClick={(event) => {
                      event.stopPropagation();
                      actions.deleteTemplate(t.id);
                    }}
                  >
                    Törlés
                  </button>
                </div>
              ))}
              {!data.templates.length && (
                <p>Ments el egy összeállított kosarat szokásos rendelésként.</p>
              )}
            </details>
            {unavailable.length > 0 && (
              <p className="notice warning" role="alert">
                <strong>Most nem rendelhető:</strong> {unavailable.map((i) => i.name).join(', ')}.
                Távolítsd el ezeket a kosárból a beküldés előtt. A többi tétel megmarad.
              </p>
            )}
            <div className="cart-items">
              {cart.length ? (
                cart.map((item, index) => (
                  <div
                    className="cart-line"
                    key={
                      item.productId + ':' + item.unit + ':' + item.spitWeight + ':' + cartRevision
                    }
                  >
                    <strong>
                      {item.name}
                      {item.spitWeight
                        ? ` · ${item.spitWeight} kg / nyárs · ${item.spitWeight * item.quantity} kg összesen`
                        : ''}
                    </strong>
                    <label>
                      Mennyiség
                      <input
                        type="number"
                        min="0.01"
                        max="10000"
                        step="0.01"
                        data-cart-quantity={index}
                        onInput={(event) => {
                          event.stopPropagation();
                          actions.quantity(index, event.currentTarget.value);
                          setCartVersion((v) => v + 1);
                        }}
                        defaultValue={item.quantity}
                        aria-label={item.name + ' mennyis\xE9ge'}
                      />
                    </label>
                    <span>{item.spitWeight ? 'nyárs' : item.unit}</span>
                    <span data-line-price={index}>
                      {item.spitWeight && price(item) != null && (
                        <>{money(price(item)! / item.spitWeight)} / kg · </>
                      )}
                      {money(price(item))} / {item.spitWeight ? 'nyárs' : item.unit} ·{' '}
                      {money(line(item))}
                    </span>
                    <button
                      data-action="remove-item"
                      data-index={index}
                      onClick={(event) => {
                        event.stopPropagation();
                        actions.remove(index);
                      }}
                      aria-label={item.name + ' elt\xE1vol\xEDt\xE1sa'}
                    >
                      ×
                    </button>
                  </div>
                ))
              ) : (
                <div className="empty">
                  Még üres a rendelésed. Válassz terméket a fenti listából.
                </div>
              )}
            </div>
            <div className="order-wide">
              <label htmlFor="order-note">Megjegyzés a rendeléshez</label>
              <textarea
                id="order-note"
                maxLength={1000}
                rows={3}
                placeholder="Van valami, amire figyeljünk?"
                value={noteValue}
                onChange={(event) => {
                  event.stopPropagation();
                  setNoteValue(event.target.value);
                  actions.note(event.target.value);
                }}
              />
            </div>
            <button
              type="button"
              className="button secondary section-gap"
              data-action="save-template"
              onClick={(event) => {
                event.stopPropagation();
                actions.saveTemplate();
              }}
              disabled={!cart.length}
            >
              ★ Kosár mentése listaként
            </button>
            {warning && (
              <p className="notice warning" role="status">
                {warning}
              </p>
            )}
            <div className="cart-footer">
              <p>
                {cart.length} különböző termék · <strong id="cart-total">{summary}</strong>
              </p>
              <button
                className="button primary order-wide"
                data-action="review"
                onClick={(event) => {
                  event.stopPropagation();
                  actions.review(destination, destinationLabel);
                }}
                disabled={!cart.length || !canUseDestination}
              >
                Rendelés áttekintése →
              </button>
              {hasReviewBar && (
                <div ref={bar} className="order-mobile mobile-cart-bar">
                  <button className="button primary" onClick={mobileReview}>
                    {cart.length} tétel · Tovább az összesítéshez
                  </button>
                </div>
              )}
            </div>
          </div>
          <div className="section-gap order-wide">
            <button
              className="button skip-delivery"
              data-action="skip"
              onClick={(event) => {
                event.stopPropagation();
                actions.skip();
              }}
            >
              <span aria-hidden="true">✓</span> Most nem kérek szállítást
            </button>
          </div>
        </>
      )}
    </>
  );
}
export { Order };
