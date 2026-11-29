import React, { useLayoutEffect, useRef, useState } from 'react';
type ConfirmationModel =
  | { type: 'template'; templates: { id: string; name: string }[] }
  | {
      type: 'review';
      options?: import('../client/ts/order-actions').ReviewOptions;
      date: string;
      lines: string[];
      total: string;
      note: string;
      warning: string;
    }
  | { type: 'promotion'; product: string; unit: string }
  | { type: 'invite'; email: string }
  | { type: 'account'; name: string; disabled: boolean }
  | { type: 'text'; paragraphs: string[] };
function ConfirmationBody({
  model,
  selected,
  select,
}: {
  model: ConfirmationModel;
  selected: string;
  select(value: string): void;
}) {
  if (model.type === 'template')
    return (
      <>
        <label>
          Lista neve
          <input id="template-name" maxLength={80} defaultValue="Szokásos rendelésem" />
        </label>
        <label>
          Mentés ide
          <select id="template-target">
            <option value="">Új lista</option>
            {model.templates.map((t) => (
              <option value={t.id} key={t.id}>
                {t.name} felülírása
              </option>
            ))}
          </select>
        </label>
      </>
    );
  if (model.type === 'review')
    return (
      <>
        <p className="muted">Kiszállítás: {model.date}</p>
        {model.options && (
          <section>
            <h3>Hová szállítsuk?</h3>
            {model.options.addresses.length === 1 ? (
              <p>
                {model.options.addresses[0].name} · {selected}
              </p>
            ) : (
              <div className="delivery-address-choices" role="group" aria-label="Szállítási cím">
                {model.options.addresses.map((choice) => (
                  <button
                    type="button"
                    key={choice.key}
                    className="delivery-address-choice"
                    disabled={choice.disabled}
                    aria-pressed={selected === choice.address}
                    onClick={() => {
                      model.options!.onAddress(choice.address);
                      select(choice.address);
                    }}
                  >
                    <strong>{choice.name}</strong>
                    <small>{choice.address}</small>
                    {choice.disabled && <small>Jóváhagyásra vár</small>}
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
        <ul className="history-items">
          {model.lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
        <p>
          <strong>{model.total}</strong>
        </p>
        {model.warning && <p className="notice warning">{model.warning}</p>}
        {model.options ? (
          <label>
            Megjegyzés a rendeléshez
            <textarea
              maxLength={1000}
              defaultValue={model.note}
              onChange={(e) => model.options!.onNote(e.target.value)}
            />
          </label>
        ) : (
          model.note && <p className="section-gap">{model.note}</p>
        )}
      </>
    );
  if (model.type === 'promotion')
    return (
      <>
        <p>
          Biztosan megszünteted a(z) <strong>{model.product}</strong> {model.unit} egységre szóló
          akcióját?
        </p>
        <p>Az egyedi vagy alapár lesz újra érvényes. A korábbi rendelések ára nem változik.</p>
      </>
    );
  if (model.type === 'invite')
    return (
      <>
        <p>
          A meghívót erre a címre küldjük: <strong>{model.email}</strong>.
        </p>
        <p>A meghívott teljes céges hozzáférést kap. A link 24 óráig érvényes.</p>
      </>
    );
  if (model.type === 'account')
    return (
      <>
        <p>{model.name}</p>
        <p>
          {model.disabled
            ? 'A felhasználó kijelentkezik, és nem léphet be.'
            : 'A felhasználó ismét beléphet. Az értesítéseket újra engedélyeznie kell.'}
        </p>
      </>
    );
  return (
    <>
      {model.paragraphs.map((paragraph, index) => (
        <p key={index}>{paragraph}</p>
      ))}
    </>
  );
}
export function Confirmation({
  title,
  model,
  action,
  dialog,
}: {
  title: string;
  model: ConfirmationModel;
  action: () => void | Promise<void>;
  dialog: HTMLDialogElement;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    inFlight = useRef(false);
  const [selected, select] = useState(model.type === 'review' ? model.options?.selected || '' : '');
  const titleRef = useRef<HTMLHeadingElement>(null);
  const isReview = model.type === 'review';
  useLayoutEffect(() => {
    // Let the native dialog choose the heading before it can focus an input.
    titleRef.current?.toggleAttribute('autofocus', isReview);
    if (!dialog.open) dialog.showModal();
  }, [dialog, isReview]);
  async function submit() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      dialog.close();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'A művelet nem sikerült.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <h2 ref={titleRef} tabIndex={isReview ? -1 : undefined} id="confirm-title">
        {title}
      </h2>
      <div id="confirm-content">
        <ConfirmationBody model={model} selected={selected} select={select} />
      </div>
      <div className="dialog-actions">
        <button
          className="button secondary"
          id="cancel-confirm"
          disabled={busy}
          onClick={() => dialog.close()}
        >
          {title === 'Archiválod ezt a rendelést?' ? 'Mégsem' : 'Vissza'}
        </button>
        <button
          className="button primary"
          id="submit-confirm"
          disabled={busy || (model.type === 'review' && !!model.options && !selected)}
          onClick={submit}
        >
          {title === 'Archiválod ezt a rendelést?'
            ? 'Archiválás'
            : model.type === 'review'
              ? 'Rendelés leadása'
              : title === 'Most nem kérsz szállítást?'
                ? 'Igen, most nem kérek'
                : 'Véglegesítés'}
        </button>
      </div>
      <p id="confirm-error" role="alert">
        {error}
      </p>
    </>
  );
}
