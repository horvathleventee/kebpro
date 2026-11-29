import React, { useRef, useEffect, useState } from 'react';
interface TestBatch {
  createdAt: string;
  partners: number;
  pending: number;
  sent: number;
  failed: number;
  expired: number;
  cancelled: number;
  noDevices: number;
  providers?: Record<
    string,
    { pending: number; sent: number; failed: number; expired: number; cancelled: number }
  >;
}
interface Props {
  data: {
    retention?: { lastRun?: string; deleted?: number };
    operations?: { lastTick?: string; backupAt?: string; pushMode?: string; lastError?: string };
    staffAccounts: { id: string; username: string; status: string }[];
    allPartners: { id: string; name: string }[];
  };
  onAccount(id: string, status: string): Promise<void>;
  onTestPush(partnerId: string): Promise<{ partners: number }>;
  onTestStatus(): Promise<{ batch: TestBatch | null }>;
}
export function DeveloperOperations({ data, onAccount, onTestPush, onTestStatus }: Props) {
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountMessage, setAccountMessage] = useState('');
  const [testPartner, setTestPartner] = useState('');
  const [testBusy, setTestBusy] = useState(false);
  const [testMessage, setTestMessage] = useState('');
  const [batch, setBatch] = useState<TestBatch | null>(null);
  const testStatusRef = useRef(onTestStatus);
  testStatusRef.current = onTestStatus;
  async function refreshTest() {
    try {
      setBatch((await testStatusRef.current()).batch);
    } catch {
      setTestMessage('A teszt állapotát nem sikerült lekérni.');
    }
  }
  useEffect(() => {
    void refreshTest();
  }, []);
  const retention = data.retention || {},
    operations = data.operations || {},
    operationTime = (value: string) =>
      new Date(value).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest' });
  return (
    <>
      <section className="card section-gap">
        <h2>Adminfiókok hozzáférése</h2>
        {!data.staffAccounts.length && <p>Nincs másik kezelhető adminfiók.</p>}
        {data.staffAccounts.map((u) => (
          <p key={u.id}>
            <strong>{u.username}</strong> · {u.status === 'approved' ? 'Aktív' : 'Letiltva'}{' '}
            <button
              disabled={accountBusy}
              onClick={async () => {
                const disable = u.status === 'approved';
                if (
                  !window.confirm(
                    u.username +
                      ' · ' +
                      (disable ? 'Letiltod ezt az adminfiókot?' : 'Visszaállítod a hozzáférést?'),
                  )
                )
                  return;
                setAccountBusy(true);
                try {
                  await onAccount(u.id, disable ? 'disabled' : 'approved');
                  setAccountMessage('Hozzáférés módosítva.');
                } catch (e) {
                  setAccountMessage(e instanceof Error ? e.message : 'Sikertelen módosítás.');
                } finally {
                  setAccountBusy(false);
                }
              }}
            >
              {u.status === 'approved' ? 'Letiltás' : 'Visszaállítás'}
            </button>
          </p>
        ))}
        <p role="status">{accountMessage}</p>
      </section>
      <section className="card section-gap">
        <h2>Tesztértesítés partnereknek</h2>
        <p>
          A teszt valódi push üzenetet küld az értesítést kérő partnerek regisztrált eszközeire.
        </p>
        <label>
          {' '}
          Címzett
          <select value={testPartner} onChange={(event) => setTestPartner(event.target.value)}>
            <option value="">Válassz címzettet</option>
            <option value="all">Minden jogosult partner</option>
            {data.allPartners.map((p) => (
              <option value={p.id} key={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <div className="settings-actions">
          <button
            className="button primary"
            disabled={!testPartner || testBusy}
            onClick={async () => {
              if (
                !window.confirm(
                  testPartner === 'all'
                    ? 'Tesztértesítés küldése minden jogosult partnernek?'
                    : 'Tesztértesítés küldése a kiválasztott partnernek?',
                )
              )
                return;
              setTestBusy(true);
              setTestMessage('');
              try {
                const result = await onTestPush(testPartner);
                setTestMessage(`${result.partners} partner tesztértesítése vár küldésre.`);
                await refreshTest();
              } catch (e) {
                setTestMessage(e instanceof Error ? e.message : 'A küldés nem sikerült.');
              } finally {
                setTestBusy(false);
              }
            }}
          >
            Tesztértesítés küldése
          </button>
          <button className="button secondary" onClick={() => void refreshTest()}>
            Állapot frissítése
          </button>
        </div>
        {testMessage && <p role="status">{testMessage}</p>}
        {batch && (
          <p>
            Legutóbbi teszt: {operationTime(batch.createdAt)} · Partnerek: {batch.partners} ·
            Várakozik: {batch.pending} · Push szolgáltató elfogadta: {batch.sent} · Sikertelen:{' '}
            {batch.failed} · Lejárt eszköz: {batch.expired} · Megszakítva: {batch.cancelled} · Nincs
            eszköz: {batch.noDevices}
          </p>
        )}
        {batch?.providers &&
          Object.entries(batch.providers).map(([provider, count]) => (
            <p key={provider}>
              {(
                {
                  google: 'Google / Chrome',
                  apple: 'Apple',
                  mozilla: 'Mozilla',
                  other: 'Egyéb vagy ismeretlen',
                } as Record<string, string>
              )[provider] || provider}
              : elfogadta {count.sent} · várakozik {count.pending} · sikertelen {count.failed} ·
              lejárt {count.expired} · megszakítva {count.cancelled}
            </p>
          ))}
        <p className="small muted">
          Az elfogadás nem igazolja, hogy a telefon megjelenítette az értesítést. A háttérfolyamat
          dolgozza fel a sort.
        </p>
      </section>
      <section className="card section-gap">
        <h2>Rendelési előzmények megőrzése</h2>
        <p>
          A legalább 3 hónapja archivált, elmúlt kiszállítású rendelések automatikusan törlődnek. A
          kezeletlen rendelések és a mentett rendelési listák megmaradnak.
        </p>
        <p>
          Törlés naponta, csak friss, sikeres adatmentés után történik. A mentések saját megőrzési
          idejük szerint járnak le.
        </p>
        <p>
          Utolsó ellenőrzés:{' '}
          {retention.lastRun ? operationTime(retention.lastRun) : 'M\xE9g nem futott'} · Legutóbb
          törölve: {retention.deleted || 0}
        </p>
      </section>
      <section className="card section-gap">
        <h2>Háttérfolyamatok</h2>
        <p>
          Utolsó ellenőrzés:{' '}
          {operations.lastTick ? operationTime(operations.lastTick) : 'M\xE9g nem futott'}
        </p>
        <p>
          Utolsó adatmentés:{' '}
          {operations.backupAt
            ? operationTime(operations.backupAt)
            : 'M\xE9g nincs sikeres ment\xE9s'}
        </p>
        <p>
          Push:{' '}
          {operations.pushMode === 'live'
            ? 'T\xE1voli k\xFCld\xE9s bekapcsolva'
            : 'Helyi szimul\xE1ci\xF3'}
        </p>
        {operations.lastError && <p className="notice">{operations.lastError}</p>}
      </section>
    </>
  );
}
