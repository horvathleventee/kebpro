import { assessOrder, assessmentMessage } from './order-assessment';
import { createApplicationState } from './application-state';
import { createDraftController } from './draft-controller';
import { createPortalLoader } from './loader';
import { createPortalApi } from './api';
import { createOrderActions } from './order-actions';
import { createStaffSettingsActions } from './staff-settings-actions';
import * as orderPricing from './order-pricing';
import * as navigation from './navigation';
import { compressComplaintPhoto } from './photo';
import { createPushController, logoutWithPushCleanup } from './push-controller';
import { createSessionController } from './session-controller';
import { createAuditFormatter } from './audit';
import type { PortalScreens } from '../../react/screens';
import type { DraftStore } from './draft-controller';
declare const KebproDrafts: { create(storage: Storage, id: string): DraftStore };
import type { PortalRole, OrderUnit } from './types';
import type React from 'react';
import type { Dashboard } from '../../react/Dashboard';
import type { Order } from '../../react/Order';
import type { History } from '../../react/History';
import type { Calls } from '../../react/Calls';
import type { Packing } from '../../react/Packing';
import type { Home } from '../../react/Home';
import type { Reports } from '../../react/Reports';
import type { Applications } from '../../react/Applications';
import type { StaffNews } from '../../react/StaffNews';
import type { PartnerSettings } from '../../react/PartnerSettings';
import type { StaffSettings } from '../../react/StaffSettings';
import type { Products } from '../../react/Products';
import type { Notifications } from '../../react/Notifications';
import type { StaffComplaints } from '../../react/StaffComplaints';
type DataOf<T> = T extends (props: infer P) => unknown
  ? P extends { data: infer D }
    ? D
    : never
  : never;
type PortalData = DataOf<typeof Dashboard> &
  DataOf<typeof Order> &
  DataOf<typeof History> &
  DataOf<typeof Calls> &
  DataOf<typeof Packing> &
  DataOf<typeof Home> &
  DataOf<typeof Reports> &
  DataOf<typeof Applications> &
  DataOf<typeof StaffNews> &
  DataOf<typeof PartnerSettings> &
  DataOf<typeof StaffSettings> &
  DataOf<typeof Products> &
  DataOf<typeof Notifications> &
  DataOf<typeof StaffComplaints> & {
    id: string;
    publicKey: string;
    accounts: NonNullable<DataOf<typeof StaffSettings>['accounts']>;
    loginSession: { expiresAt: string; canExtend?: boolean };
    favoriteProductIds: string[];
    currentResponses: ResponseItem[];
    auditLog: {
      id: string;
      at: string;
      actorName: string;
      action: string;
      changes: {
        collection: string;
        id: string;
        before?: Record<string, unknown>;
        after?: Record<string, unknown>;
      }[];
    }[];
  };
type CartItem = {
  productId: string;
  name: string;
  quantity: number;
  unit: OrderUnit;
  spitWeight?: number;
};
type ResponseItem = {
  id: string;
  date: string;
  status: string;
  kind: string;
  items: CartItem[];
  note?: string;
  address?: string;
  revision?: number;
  canEdit?: boolean;
  requestId?: string;
  changeIds?: string[];
  delivery?: { date: string; route: string; cutoffDate: string; cutoff: string; open: boolean };
};
type StoreState = {
  data: PortalData;
  cart: CartItem[];
  note: string;
  deliveryAddress: string;
  requestId: string;
  orderDate: string;
  editing: { id: string; revision: number } | null;
};
export function startPortalController(screens: PortalScreens) {
  'use strict';
  const role: PortalRole = document.body.dataset.role === 'staff' ? 'staff' : 'partner';
  const base = role === 'staff' ? '/partner-admin' : '/partner';
  const csrf = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')!.content;
  const content = document.getElementById('content')!;
  const appState = createApplicationState<StoreState>({
    data: undefined as unknown as PortalData,
    cart: [],
    note: '',
    deliveryAddress: '',
    requestId: crypto.randomUUID(),
    orderDate: '',
    editing: null,
  });
  let newsRequestId = crypto.randomUUID();
  let automaticLoadPending = false;
  let ordersPage = 1,
    historyPage = 1;
  let searchTimer: ReturnType<typeof setTimeout>;
  let productSearch = '',
    partnerSearch = '',
    pricePartner = '';
  let complaintRequests: Record<string, string> = {};
  let orderView = 'new',
    archiveSort = 'createdAt',
    archiveDate = '',
    orderSearch = '',
    loadSequence = 0,
    mutations = 0,
    routeSettingsOpen = false,
    partnerDaysOpen = false;

  let draftError = '';
  let reactDraft;
  function getReactDraft() {
    return (reactDraft ||= createDraftController({
      role,
      getStorage: () => localStorage,
      createStore: KebproDrafts.create,
      getState: () => ({
        data: appState.state.data,
        cart: appState.state.cart,
        note: appState.state.note,
        editing: appState.state.editing,
        requestId: appState.state.requestId,
        deliveryAddress: appState.state.deliveryAddress,
      }),
      setState: (changes) => {
        if ('cart' in changes) appState.state.cart = changes.cart;
        if ('note' in changes) appState.state.note = changes.note;
        if ('orderDate' in changes) appState.state.orderDate = changes.orderDate;
        if ('editing' in changes) appState.state.editing = changes.editing;
        if ('requestId' in changes) appState.state.requestId = changes.requestId;
        if ('deliveryAddress' in changes)
          appState.state.deliveryAddress = changes.deliveryAddress || '';
      },
      setError: (value) => {
        draftError = value;
      },
      chosenDelivery,
      toast,
      showStatus: showDraftStatus,
    }));
  }
  function restoreDraft() {
    getReactDraft().restore();
  }
  function saveDraft() {
    getReactDraft().save();
  }
  function showDraftStatus() {
    const host = document.getElementById('draft-status');
    if (!host) return;
    const exists = Boolean(
      appState.state.cart.length || appState.state.note || appState.state.editing,
    );
    host.hidden = !exists && !draftError;
    const delivery = chosenDelivery();
    screens.renderDraft(host, {
      error: draftError,
      exists,
      date: dateLabel(delivery.date),
      count: appState.state.cart.length,
      open: delivery.open,
      onDiscard: discardDraft,
    });
  }

  let selectedDate = '',
    selectedRoute = '',
    callMode = 'today';
  let deferredInstall: (Event & { prompt(): Promise<unknown> }) | null = null,
    toastTimer: ReturnType<typeof setTimeout>;
  function openComplaintPhoto(id: string, label: string) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('A kép nem található.');
    screens.openPhoto({ id, label, base });
  }

  async function openComplaintExport(id: string) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('A bejelentés nem található.');
    const response = await fetch(
      '/partner-admin/api/complaints/' + encodeURIComponent(id) + '/export',
    );
    if (!response.ok) throw Error('A bejelentést nem sikerült előkészíteni. Próbáld újra.');
    const blob = await response.blob(),
      file = new File([blob], 'kebpro-bejelentes.html', { type: 'text/html' }),
      url = URL.createObjectURL(blob);
    screens.openExport({
      file,
      url,
      onClose: () => setTimeout(() => URL.revokeObjectURL(url), 60000),
    });
  }
  const dateLabel = (value: string) =>
    new Intl.DateTimeFormat('hu-HU', {
      month: 'long',
      day: 'numeric',
      weekday: 'long',
      timeZone: 'Europe/Budapest',
    }).format(new Date(value + 'T12:00:00Z'));
  const quantity = (n: number) =>
    new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 2 }).format(n);
  const statusLabel = {
    received: 'Beérkezett',
    archived: 'Feldolgozva',
    skip: 'Nem kér szállítást',
  };
  function toast(message: string) {
    const element = document.getElementById('toast')!;
    element.textContent = message;
    element.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (element.hidden = true), 6500);
  }
  let reactApi: ReturnType<typeof createPortalApi>;
  async function api<T = unknown>(path: string, body?: unknown, method = 'POST'): Promise<T> {
    reactApi ||= createPortalApi({
      base,
      csrf,
      fetchImpl: window.fetch.bind(window),
      isOnline: () => navigator.onLine,
      saveDraft,
      onMutationStart: () => {
        mutations++;
        loadSequence++;
      },
      onMutationEnd: () => {
        mutations--;
      },
      onUnauthorized: () => {
        location.href = base + '/login';
      },
    });
    return reactApi<T>(path, body, method);
  }

  function discardDraft() {
    confirm('Piszkozat törlése', () => {
      appState.state.cart = [];
      appState.state.note = '';
      appState.state.editing = null;
      appState.state.deliveryAddress = '';
      appState.state.requestId = crypto.randomUUID();
      render();
    });
  }
  function currentTab() {
    return navigation.currentTab(role, location);
  }
  function syncStatus(message: string) {
    document.getElementById('sync-status')!.textContent = message;
  }
  let reactLoader;
  async function load(automatic = false) {
    reactLoader ||= createPortalLoader({
      content,
      document,
      window,
      navigator,
      api,
      restoreDraft,
      render,
      syncStatus,
      offerSessionRenewal,
      offerPushSetup: offerDeviceSetup,
      toast,
      statusLabel,
      getState: () => ({
        role,
        data: appState.state.data,
        automaticLoadPending,
        mutations,
        loadSequence,
        ordersPage,
        historyPage,
        orderView,
        archiveSort,
        archiveDate,
        orderSearch,
        selectedDate,
        selectedRoute,
      }),
      setState: (changes) => {
        if (changes.data) appState.state.data = changes.data as PortalData;
        if (changes.automaticLoadPending !== undefined)
          automaticLoadPending = changes.automaticLoadPending;
        if (changes.loadSequence !== undefined) loadSequence = changes.loadSequence;
        if (changes.ordersPage !== undefined) ordersPage = changes.ordersPage;
        if (changes.historyPage !== undefined) historyPage = changes.historyPage;
        if (changes.selectedDate !== undefined) selectedDate = changes.selectedDate;
      },
    });
    return reactLoader(automatic);
  }

  function chosenDelivery() {
    if (!appState.state.orderDate) appState.state.orderDate = appState.state.data.nextDelivery.date;
    const editing = appState.state.editing;
    const edited =
      editing &&
      [...(appState.state.data.currentResponses || []), ...appState.state.data.history].find(
        (r) => r.id === editing.id,
      );
    if (edited?.delivery && edited.date === appState.state.orderDate) return edited.delivery;
    return (
      appState.state.data.deliveryOptions.find((d) => d.date === appState.state.orderDate) || {
        date: appState.state.orderDate,
        cutoffDate: appState.state.orderDate,
        cutoff: '—',
        open: false,
        route: 'Lejárt időpont',
      }
    );
  }
  function currentResponse() {
    return (appState.state.data.currentResponses || appState.state.data.history).find((r) =>
      appState.state.editing
        ? r.id === appState.state.editing.id
        : r.date === chosenDelivery().date,
    );
  }
  function startEdit(response: ResponseItem) {
    appState.state.deliveryAddress = response.address || '';
    appState.state.editing = { id: response.id, revision: response.revision || 1 };
    appState.state.orderDate = response.date;
    appState.state.cart = response.items.map((i) => ({ ...i }));
    appState.state.note = response.note || '';
    appState.state.requestId = crypto.randomUUID();
    location.hash = 'order';
    render();
  }

  function money(value: number | null | undefined) {
    return value === null || value === undefined
      ? 'Ár egyeztetendő'
      : new Intl.NumberFormat('hu-HU').format(value) + ' Ft';
  }
  function currentPrice(item: CartItem) {
    return orderPricing.getUnitPrice(appState.state.data.products, item);
  }
  function currentLine(item: CartItem) {
    return orderPricing.getLinePrice(appState.state.data.products, item);
  }
  function cartSummary() {
    return orderPricing.summarizeCart(appState.state.data.products, appState.state.cart);
  }

  const expandedAccountLists = new Set<string>();
  function operationTime(value: string) {
    return new Date(value).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest' });
  }
  const { registration, keyBytes, enablePartnerPush, offerPushSetup } = createPushController({
    role,
    appState,
    screens,
    api,
    load,
    toast,
    window,
    document,
    navigator,
    localStorage,
  });
  const deviceMarker = () =>
    'kebpro-push-active:' +
    role +
    ':' +
    (role === 'staff' ? appState.state.data.currentUserId : appState.state.data.id);
  function rememberDevice(active: boolean) {
    try {
      localStorage.setItem(deviceMarker(), active ? 'yes' : 'no');
    } catch {}
  }
  let recoveryShown = false,
    statusChecking = false,
    lastStatusCheck = 0;
  async function deviceStatus() {
    if (
      !('Notification' in window) ||
      !('PushManager' in window) ||
      !('serviceWorker' in navigator)
    )
      return 'unsupported' as const;
    if (Notification.permission === 'denied') return 'denied' as const;
    const reg = await navigator.serviceWorker.getRegistration(base + '/');
    const subscription = await reg?.pushManager.getSubscription();
    if (!subscription || Notification.permission !== 'granted') return 'off' as const;
    const result = await api<{ registered: boolean }>('subscription-status', {
      endpoint: subscription.endpoint,
    });
    if (result.registered) {
      rememberDevice(true);
      return 'on' as const;
    }
    return 'missing' as const;
  }
  async function enableStaffPush() {
    if (
      !('Notification' in window) ||
      !('PushManager' in window) ||
      !('serviceWorker' in navigator)
    )
      throw Error('iPhone-on előbb add a főképernyőhöz és onnan nyisd meg az adminfelületet.');
    if ((await Notification.requestPermission()) !== 'granted')
      throw Error('Az értesítéseket nem engedélyezted.');
    const reg = await registration();
    const sub =
      (await reg.pushManager.getSubscription()) ||
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(appState.state.data.publicKey),
      }));
    const result = await api<{ mode: string }>('subscription', sub.toJSON());
    rememberDevice(true);
    toast(
      result.mode === 'live'
        ? 'Admin értesítések bekapcsolva.'
        : 'Az eszköz feliratkozott; a távoli küldés még nem aktív.',
    );
    await load();
  }
  function offerDeviceSetup() {
    offerPushSetup();
    if (
      statusChecking ||
      recoveryShown ||
      document.hidden ||
      document.querySelector('dialog[open]') ||
      Date.now() - lastStatusCheck < 60000
    )
      return;
    statusChecking = true;
    lastStatusCheck = Date.now();
    void (async () => {
      try {
        const status = await deviceStatus();
        let previousState: string | null = null;
        try {
          previousState = localStorage.getItem(deviceMarker());
        } catch {}
        if (
          ((status === 'missing' && previousState !== 'no') ||
            (previousState === 'yes' && (status === 'off' || status === 'denied'))) &&
          !document.hidden &&
          !document.querySelector('dialog[open]')
        ) {
          recoveryShown = true;
          screens.openPushWelcome({
            supported: true,
            denied: status === 'denied',
            recovery: true,
            onEnable: async () => {
              if (role === 'staff') await enableStaffPush();
              else {
                await enablePartnerPush();
                rememberDevice(true);
              }
            },
            onLater: () => {},
          });
        }
      } catch {
        /* Network failures are not evidence that a subscription expired. */
      } finally {
        statusChecking = false;
      }
    })();
  }
  const { offerSessionRenewal, openSessionRenewal } = createSessionController({
    role,
    appState,
    screens,
    api,
    render,
    toast,
    operationTime,
    document,
    localStorage,
  });
  const openAuditGroups = new Set<string>();
  const { reactAuditEvents } = createAuditFormatter(() => appState.state.data);
  function editHistoryOrder(id: string) {
    const response = [
      ...appState.state.data.history,
      ...(appState.state.data.currentResponses || []),
    ].find((r) => r.id === id);
    if (!response?.canEdit) throw new Error('A határidő lejárt.');
    if (appState.state.cart.length) confirm('Rendelés módosítása', () => startEdit(response));
    else startEdit(response);
  }
  function repeatHistoryOrder(id: string) {
    appState.state.deliveryAddress = '';
    if (currentResponse() || !chosenDelivery().open)
      throw new Error('A következő kiszállításra most nem adhatsz le új rendelést.');
    const old = appState.state.data.history.find((r) => r.id === id);
    appState.state.cart = old!.items
      .filter((i) => appState.state.data.products.some((p) => p.id === i.productId))
      .map((i) => ({ ...i }));
    appState.state.requestId = crypto.randomUUID();
    location.hash = 'order';
    render();
    toast('A korábbi tételeket betöltöttük. Ellenőrizd a mennyiségeket beküldés előtt.');
  }
  function skipDelivery() {
    if (
      currentTab() === 'home' &&
      (appState.state.cart.length || appState.state.note || appState.state.editing)
    ) {
      location.hash = 'order';
      toast('Előbb fejezd be vagy töröld a meglévő piszkozatot.');
      return;
    }
    if (currentTab() === 'home') {
      appState.state.orderDate = appState.state.data.nextDelivery.date;
      appState.state.editing = null;
    }
    confirm('Most nem kérsz szállítást?', async () => {
      await api('responses', {
        kind: 'skip',
        date: chosenDelivery().date,
        requestId: appState.state.requestId,
        responseId: appState.state.editing?.id,
        revision: appState.state.editing?.revision,
      });
      appState.state.editing = null;
      appState.state.cart = [];
      appState.state.deliveryAddress = '';
      appState.state.note = '';
      appState.state.requestId = crypto.randomUUID();
      saveDraft();
      await load();
      location.hash = 'history';
      toast('Válaszod rögzítettük.');
    });
  }
  const orderActions = createOrderActions({
    getState: () => ({
      data: appState.state.data,
      cart: appState.state.cart,
      note: appState.state.note,
      orderDate: appState.state.orderDate,
      editing: appState.state.editing,
      requestId: appState.state.requestId,
      deliveryAddress: appState.state.deliveryAddress,
    }),
    setState: (changes) => {
      if (changes.cart !== undefined) appState.state.cart = changes.cart;
      if (changes.note !== undefined) appState.state.note = changes.note;
      if (changes.orderDate !== undefined) appState.state.orderDate = changes.orderDate;
      if (changes.editing !== undefined) appState.state.editing = changes.editing;
      if (changes.requestId !== undefined) appState.state.requestId = changes.requestId;
      if (changes.deliveryAddress !== undefined)
        appState.state.deliveryAddress = changes.deliveryAddress;
      if (changes.historyPage !== undefined) historyPage = changes.historyPage;
    },
    render,
    saveDraft,
    confirm,
    openProductPicker,
    editHistoryOrder,
    toast,
    api,
    load,
    currentResponse,
    chosenDelivery,
    currentPrice,
    skipDelivery,
    navigate: (tab) => {
      location.hash = tab;
    },
  });
  const staffSettingsActions = createStaffSettingsActions({
    getData: () => appState.state.data,
    expanded: expandedAccountLists,
    api,
    load,
    toast,
    confirm,
    openSessionRenewal,
  });
  function render() {
    const tab = currentTab();
    const complaints = (appState.state.data.allPartners || []).reduce(
      (count, p) => count + (p.complaints || []).filter((c) => c.status === 'open').length,
      0,
    );
    screens.renderNavigation({
      role,
      active: tab,
      complaints,
      applications: appState.state.data.todo?.pending || 0,
      addresses: appState.state.data.todo?.addresses || 0,
      dispatches: appState.state.data.todo?.dispatches || 0,
    });
    if (!document.getElementById('react-app-root')) {
      const root = document.createElement('div');
      root.id = 'react-app-root';
      content.replaceChildren(root);
    }
    if (role === 'staff' && ['tracking', 'delivery-planning', 'delivery-locations'].includes(tab)) {
      screens.renderScreen('Fleet', document.getElementById('react-app-root')!, {
        active: true,
        view: tab,
      });
      return;
    }
    if (role === 'staff' && tab === 'dashboard') {
      screens.renderScreen('Dashboard', document.getElementById('react-app-root')!, {
        data: appState.state.data,
        orderView,
        archiveSort,
        archiveDate,
        orderSearch,
        onCalls: () => {
          callMode = 'today';
          location.hash = 'calls';
          render();
        },
        onView: (view) => {
          orderView = view;
          orderSearch = '';
          ordersPage = 1;
          load().catch((error) =>
            toast(error instanceof Error ? error.message : 'A művelet nem sikerült.'),
          );
        },
        onSort: (value) => {
          archiveSort = value;
          ordersPage = 1;
          load().catch((error) =>
            toast(error instanceof Error ? error.message : 'A művelet nem sikerült.'),
          );
        },
        onDate: (value) => {
          archiveDate = value;
          ordersPage = 1;
          load().catch((error) =>
            toast(error instanceof Error ? error.message : 'A művelet nem sikerült.'),
          );
        },
        onSearch: (value) => {
          orderSearch = value;
          ordersPage = 1;
          loadSequence++;
          clearTimeout(searchTimer);
          searchTimer = setTimeout(
            () =>
              load().catch((error) =>
                toast(error instanceof Error ? error.message : 'A művelet nem sikerült.'),
              ),
            350,
          );
        },
        onPage: (page) => {
          ordersPage = page;
          load()
            .then(() => window.scrollTo(0, 0))
            .catch((error) =>
              toast(error instanceof Error ? error.message : 'A művelet nem sikerült.'),
            );
        },
        onArchive: async (order, archived) => {
          const updateArchive = async () => {
            await api('archive', { id: order.id, archived, revision: order.revision || 1 });
            await load();
            toast(
              archived
                ? 'Rendelés archiválva. Az Archívumból visszaállítható.'
                : 'Rendelés visszaállítva az újak közé.',
            );
          };
          if (archived) {
            confirm('Archiválod ezt a rendelést?', updateArchive);
          } else {
            try {
              await updateArchive();
            } catch (error) {
              toast(error instanceof Error ? error.message : 'A művelet nem sikerült.');
            }
          }
        },
      });
    } else if (role === 'staff' && tab === 'calls') {
      screens.renderScreen('Calls', document.getElementById('react-app-root')!, {
        data: appState.state.data,
        mode: callMode,
        date: selectedDate,
        route: selectedRoute,
        onMode: (mode) => {
          callMode = mode;
          queueMicrotask(() => render());
        },
        onFilter: (date, route) => {
          selectedDate = date;
          selectedRoute = route;
          load().catch((error) =>
            toast(error instanceof Error ? error.message : 'A művelet nem sikerült.'),
          );
        },
      });
    } else if (role === 'staff' && tab === 'settings') {
      screens.renderScreen('StaffSettings', document.getElementById('react-app-root')!, {
        data: appState.state.data,
        expanded: [...expandedAccountLists],
        routeOpen: routeSettingsOpen,
        daysOpen: partnerDaysOpen,
        onRouteOpen: (open) => {
          routeSettingsOpen = open;
        },
        onDaysOpen: (open) => {
          partnerDaysOpen = open;
        },
        actions: staffSettingsActions,
      });
    } else if (role === 'staff' && tab === 'products') {
      screens.renderScreen('Products', document.getElementById('react-app-root')!, {
        data: appState.state.data,
        productSearch,
        partnerSearch,
        pricePartner,
        onProductSearch: (value) => {
          productSearch = value;
        },
        onPartnerSearch: (value) => {
          partnerSearch = value;
        },
        onPartnerSelect: (value) => {
          pricePartner = value;
          render();
        },
        onError: (error) =>
          toast(error instanceof Error ? error.message : 'A művelet nem sikerült.'),
        onPrice: async (values) => {
          await api('prices', values);
          await load();
          toast('Ár elmentve.');
        },
        onPromotion: async (values) => {
          await api('promotions', values);
          await load();
          toast('Akció elmentve.');
        },
        onAvailability: async (id, active) => {
          await api('products', { id, active });
          await load();
          toast('Termék elérhetősége mentve.');
        },
        onRemove: (product, unit) =>
          confirm(
            'Akció levétele',
            async () => {
              await api('promotions', { productId: product.id, unit, kind: 'none', value: null });
              await load();
              toast('Akció megszüntetve.');
            },
            {
              product: product.name,
              unit: unit.startsWith('nyars-') ? unit.slice(6) + ' kg / nyárs' : unit,
            },
          ),
      });
    } else if (role === 'staff' && tab === 'notifications') {
      screens.renderScreen('Notifications', document.getElementById('react-app-root')!, {
        onExtend: openSessionRenewal,
        data: appState.state.data,
        audit: reactAuditEvents(),
        openGroups: [...openAuditGroups],
        onGroup: (group, open) => {
          if (open) openAuditGroups.add(group);
          else openAuditGroups.delete(group);
        },
        onReminder: async () => {
          try {
            const result = await api<{ created: number }>('reminders', {});
            await load();
            toast(result.created + ' új emlékeztető került a naplóba.');
          } catch (error) {
            toast(error instanceof Error ? error.message : 'A művelet nem sikerült.');
          }
        },
        onStatus: async () => {
          const status = await deviceStatus();
          return status === 'missing' ? 'off' : status;
        },
        onEnable: enableStaffPush,
        onDisable: async () => {
          const reg = await registration(),
            subscription = await reg.pushManager.getSubscription();
          if (subscription) {
            await api('subscription', { endpoint: subscription.endpoint }, 'DELETE');
            await subscription.unsubscribe();
          }
          rememberDevice(false);
          toast('Az eszköz leiratkozott.');
          await load();
        },
      });
    } else if (role === 'staff' && tab === 'complaints') {
      screens.renderScreen('StaffComplaints', document.getElementById('react-app-root')!, {
        data: appState.state.data,
        onPhoto: openComplaintPhoto,
        onExport: openComplaintExport,
        onError: (error) =>
          toast(error instanceof Error ? error.message : 'A művelet nem sikerült.'),
        onReply: async (values) => {
          await api('complaints', values);
          await load();
          toast('Válasz és állapot mentve.');
        },
      });
    } else if (role === 'staff' && tab === 'applications') {
      screens.renderScreen('Applications', document.getElementById('react-app-root')!, {
        accessActions: staffSettingsActions,
        onPartnerInvite: async (email) => {
          await api('partner-invitations', { email });
          toast('Partnermeghívó elküldve.');
        },
        data: appState.state.data,
        onError: (error) =>
          toast(error instanceof Error ? error.message : 'A művelet nem sikerült.'),
        onApprove: async (id, routeIds, addressCheck) => {
          const result = await api<{ emailSent: boolean }>('applications', {
            id,
            status: 'approved',
            routeIds,
            ...(addressCheck ? { addressCheck } : {}),
          });
          await load();
          toast(
            result.emailSent
              ? 'Partner jóváhagyva; az értesítést átadtuk a levelezőszervernek.'
              : 'Partner jóváhagyva, de az értesítő e-mail küldése sikertelen. Értesítsd a partnert más módon.',
          );
        },
        onReject: (id) =>
          confirm('Regisztráció elutasítása', async () => {
            await api('applications', { id, status: 'rejected' });
            await load();
            toast('Kérelem elutasítva.');
          }),
      });
    } else if (role === 'staff' && tab === 'packing') {
      screens.renderScreen('Packing', document.getElementById('react-app-root')!, {
        data: appState.state.data,
        date: selectedDate,
        route: selectedRoute,
        onFilter: (date, route) => {
          selectedDate = date;
          selectedRoute = route;
          load().catch((error) =>
            toast(error instanceof Error ? error.message : 'A művelet nem sikerült.'),
          );
        },
      });
    } else if (role === 'staff' && tab === 'news') {
      screens.renderScreen('StaffNews', document.getElementById('react-app-root')!, {
        data: appState.state.data,
        onError: (error) =>
          toast(error instanceof Error ? error.message : 'A művelet nem sikerült.'),
        onPublish: async (values) => {
          await api('news', { ...values, requestId: newsRequestId });
          newsRequestId = crypto.randomUUID();
          toast('A hír megjelent.');
          try {
            await load();
          } catch (error) {
            toast(error instanceof Error ? error.message : 'A művelet nem sikerült.');
          }
        },
      });
    } else if (role === 'partner' && tab === 'settings') {
      screens.renderScreen('PartnerSettings', document.getElementById('react-app-root')!, {
        data: appState.state.data,
        onError: (error) =>
          toast(error instanceof Error ? error.message : 'A művelet nem sikerült.'),
        onExtend: openSessionRenewal,
        onAddress: async (values) => {
          await api('secondary-address', values);
          await load();
          toast('Címek elmentve.');
        },
        onPhone: async (phone) => {
          await api('contact-phone', { phone });
          await load();
        },
        onPreferences: async (values) => {
          await api('preferences', values);
          toast('Beállítások elmentve.');
          await load();
        },
        onEnable: enablePartnerPush,
        onStatus: async () => {
          const status = await deviceStatus();
          return status === 'missing' ? 'off' : status;
        },
        onDisable: async () => {
          const reg = await registration(),
            subscription = await reg.pushManager.getSubscription();
          if (subscription) {
            await api('subscription', { endpoint: subscription.endpoint }, 'DELETE');
            await subscription.unsubscribe();
          }
          rememberDevice(false);
          toast('Ez az eszköz leiratkozott.');
          await load();
        },
      });
    } else if (role === 'partner' && tab === 'order') {
      screens.renderScreen('Order', document.getElementById('react-app-root')!, {
        data: appState.state.data,
        next: chosenDelivery(),
        response: currentResponse() || null,
        cart: appState.state.cart,
        note: appState.state.note,
        editing: appState.state.editing,
        actions: orderActions,
        cartRevision: appState.state.requestId,
        deliveryAddress: appState.state.deliveryAddress,
      });
    } else if (role === 'partner' && tab === 'history') {
      screens.renderScreen('History', document.getElementById('react-app-root')!, {
        data: appState.state.data,
        onError: (error) =>
          toast(error instanceof Error ? error.message : 'A művelet nem sikerült.'),
        onEdit: (id) => {
          try {
            editHistoryOrder(id);
          } catch (error) {
            toast(error instanceof Error ? error.message : 'A művelet nem sikerült.');
          }
        },
        onRepeat: (id) => {
          try {
            repeatHistoryOrder(id);
          } catch (error) {
            toast(error instanceof Error ? error.message : 'A művelet nem sikerült.');
          }
        },
        onPage: async (page) => {
          try {
            historyPage = page;
            await load();
            window.scrollTo(0, 0);
          } catch (error) {
            toast(error instanceof Error ? error.message : 'A művelet nem sikerült.');
          }
        },
        onSend: async (id, values) => {
          complaintRequests[id] ||= crypto.randomUUID();
          const photo = await compressComplaintPhoto(values.get('photo') as File | null),
            labelPhoto = await compressComplaintPhoto(values.get('labelPhoto') as File | null);
          await api('complaints', {
            orderId: id,
            kind: 'complaint',
            message: values.get('message'),
            requestId: complaintRequests[id],
            photo,
            labelPhoto,
          });
          delete complaintRequests[id];
        },
        onRefresh: async () => {
          toast('Bejelentés elküldve.');
          try {
            await load();
          } catch (error) {
            toast(error instanceof Error ? error.message : 'A művelet nem sikerült.');
          }
        },
      });
    } else if (role === 'partner' && tab === 'reports') {
      screens.renderScreen('Reports', document.getElementById('react-app-root')!, {
        data: appState.state.data,
        onPhoto: openComplaintPhoto,
        onError: (error) =>
          toast(error instanceof Error ? error.message : 'A művelet nem sikerült.'),
        onSend: async (values) => {
          complaintRequests.general ||= crypto.randomUUID();
          const photo = await compressComplaintPhoto(values.get('photo') as File | null);
          await api('complaints', {
            kind: 'general',
            message: values.get('message'),
            requestId: complaintRequests.general,
            photo,
            labelPhoto: null,
          });
          delete complaintRequests.general;
        },
        onRefresh: async () => {
          toast('Bejelentés elküldve.');
          try {
            await load();
          } catch (error) {
            toast(error instanceof Error ? error.message : 'A művelet nem sikerült.');
          }
        },
      });
    } else if (role === 'partner' && tab === 'home') {
      screens.renderScreen('Home', document.getElementById('react-app-root')!, {
        data: appState.state.data,
        onSkip: skipDelivery,
        onRepeat: (id) => {
          try {
            repeatHistoryOrder(id);
          } catch (error) {
            toast(error instanceof Error ? error.message : 'A művelet nem sikerült.');
          }
        },
      });
    } else if (role === 'partner' && tab === 'news') {
      screens.renderScreen('News', document.getElementById('react-app-root')!, {
        news: appState.state.data.news,
        onRefresh: () =>
          load().catch((error) =>
            toast(error instanceof Error ? error.message : 'A művelet nem sikerült.'),
          ),
      });
    }
    if (role === 'partner') {
      if (!document.getElementById('draft-status')) {
        const host = document.createElement('section');
        host.id = 'draft-status';
        host.className = 'notice warning';
        host.setAttribute('aria-live', 'polite');
        host.hidden = true;
        content.prepend(host);
      }
      saveDraft();
    }
  }
  function confirmationModel(
    title: string,
    context: {
      email?: string;
      name?: string;
      product?: string;
      unit?: string;
      options?: import('./order-actions').ReviewOptions;
    } = {},
  ): React.ComponentProps<typeof import('../../react/Confirmation').Confirmation>['model'] {
    const staticText: Record<string, string> = {
      'Archiválod ezt a rendelést?': 'A rendelést később visszaállíthatod az archívumból.',
      'Rendelés módosítása': 'A jelenlegi kosár helyére a kiválasztott rendelés kerül.',
      'Másik kiszállítás kiválasztása': 'A kosár nem mentett változtatásai elvesznek. Folytatod?',
      'Kosár cseréje': 'A kosár helyére a mentett lista kerül.',
      'Mentett lista törlése': 'A korábbi rendeléseid megmaradnak.',
      'Meghívó visszavonása': 'A kiküldött linkkel ezután már nem hozható létre céges fiók.',
      'Regisztráció elutasítása': 'A partner nem kap hozzáférést. Biztosan elutasítod a kérelmet?',
      'Piszkozat törlése':
        'A nem beküldött kosár és megjegyzés törlődik ezen az eszközön. A már leadott rendelések megmaradnak.',
    };
    if (title in staticText) return { type: 'text', paragraphs: [staticText[title]] };
    if (title === 'Most nem kérsz szállítást?')
      return {
        type: 'text',
        paragraphs: [
          dateLabel(chosenDelivery().date) +
            ' · ' +
            chosenDelivery().route +
            ' – erre a kiszállításra nem kérsz árut.',
          ...(appState.state.cart.length || appState.state.note
            ? ['Megerősítéskor az erre a napra összeállított kosarad és megjegyzésed törlődik.']
            : []),
        ],
      };
    if (title === 'Szokásos rendelési lista mentése')
      return {
        type: 'template',
        templates: appState.state.data.templates.map(({ id, name }) => ({ id, name })),
      };
    if (title === 'Ellenőrizd a rendelésed')
      return {
        type: 'review',
        options: context.options,
        date:
          dateLabel(chosenDelivery().date) +
          (!context.options && context.name ? ' · ' + context.name : ''),
        lines: appState.state.cart.map(
          (i) =>
            i.name +
            ' · ' +
            quantity(i.quantity) +
            ' ' +
            (i.spitWeight
              ? 'nyárs · ' +
                i.spitWeight +
                ' kg / nyárs · ' +
                i.spitWeight * i.quantity +
                ' kg összesen'
              : i.unit) +
            ' · ' +
            money(currentPrice(i)) +
            ' / ' +
            (i.spitWeight ? 'nyárs' : i.unit) +
            ' · ' +
            money(currentLine(i)),
        ),
        total: cartSummary(),
        warning: assessmentMessage(assessOrder(appState.state.cart)),
        note: appState.state.note,
      };
    if (title === 'Túra törlése')
      return {
        type: 'text',
        paragraphs: [
          'Törlöd ezt a túrát: ' + (context.name || '') + '?',
          'A korábbi rendelések megmaradnak. Partnerhez rendelt, illetve mai vagy jövőbeli rendelést vagy járműbeosztást tartalmazó túra nem törölhető.',
        ],
      };
    if (title === 'Akció levétele')
      return { type: 'promotion', product: context.product || '', unit: context.unit || '' };
    if (title === 'Céges munkatárs meghívása')
      return {
        type: 'invite',
        email:
          context.email ??
          (document.getElementById('staff-email') as HTMLInputElement | null)?.value ??
          '',
      };
    if (title === 'Fiók letiltása' || title === 'Hozzáférés visszaállítása')
      return { type: 'account', name: context.name || '', disabled: title === 'Fiók letiltása' };
    throw Error('Ismeretlen megerősítő ablak.');
  }
  function confirm(
    title: string,
    action: () => void | Promise<void>,
    context: {
      email?: string;
      name?: string;
      product?: string;
      unit?: string;
      options?: import('./order-actions').ReviewOptions;
    } = {},
  ) {
    screens.openConfirmation({ title, model: confirmationModel(title, context), action });
  }
  document.getElementById('logout')!.addEventListener('click', async () => {
    try {
      await logoutWithPushCleanup(
        'serviceWorker' in navigator ? navigator.serviceWorker : undefined,
        base,
        (body) => api('logout', body),
      );
      rememberDevice(false);
      location.href = base + '/login';
    } catch (err) {
      toast(err instanceof Error ? err.message : 'A művelet nem sikerült.');
    }
  });
  window.addEventListener('hashchange', () => {
    openAuditGroups.clear();
    if (appState.state.data) {
      if (role === 'partner' && ['home', 'order'].includes(currentTab()) && historyPage !== 1) {
        historyPage = 1;
        load().catch((e) => toast(e.message));
      } else render();
      window.scrollTo(0, 0);
    }
  });
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstall = event as Event & { prompt(): Promise<unknown> };
    document.getElementById('install-app')!.hidden = false;
  });
  document.getElementById('install-app')!.addEventListener('click', async () => {
    if (deferredInstall) {
      await deferredInstall.prompt();
      deferredInstall = null;
      document.getElementById('install-app')!.hidden = true;
    }
  });
  async function clearPartnerNotifications() {
    if (role !== 'partner' || document.hidden || !('serviceWorker' in navigator)) return;
    try {
      const registration = await navigator.serviceWorker.getRegistration('/partner/');
      const notifications = await registration?.getNotifications();
      notifications?.forEach((notification) => notification.close());
      if ('clearAppBadge' in navigator) await navigator.clearAppBadge();
    } catch {
      // Notification cleanup must not prevent the app from opening.
    }
  }
  if ('serviceWorker' in navigator)
    navigator.serviceWorker
      .register(base + '/sw.js', { scope: base + '/' })
      .then(() => clearPartnerNotifications())
      .catch(() => toast('A telepíthető mód nem indult el; az oldal böngészőből használható.'));
  load().catch((err) => {
    const host = document.createElement('div');
    host.id = 'react-app-root';
    content.replaceChildren(host);
    screens.mountError(host, { message: err.message, onRetry: () => location.reload() });
  });

  function openProductPicker(onSelect: (product: { id: string; name: string }) => void) {
    screens.openProductPicker({
      products: appState.state.data.products,
      favoriteProductIds: appState.state.data.favoriteProductIds || [],
      onFavorite: async (productId, active) => {
        await api('favorites', { productId, favorite: active });
        appState.state.data.favoriteProductIds = (
          appState.state.data.favoriteProductIds || []
        ).filter((id) => id !== productId);
        if (active) appState.state.data.favoriteProductIds.push(productId);
      },
      onSelect: (product) => onSelect(product),
      onClose: () => document.getElementById('quantity')?.focus(),
      onError: (error) => toast(error instanceof Error ? error.message : 'A művelet nem sikerült.'),
    });
  }

  setInterval(() => load(true), 5000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      void clearPartnerNotifications();
      load(true);
    }
  });
  window.addEventListener('online', () => load(true));

  screens.refreshView = render;
}
