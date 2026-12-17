// Prueba de carga PR-300 (Docs/14 §5 y §11.2): 30 dispositivos de una sucursal en hora pico.
//   - meseros (20): abren un para llevar, leen el menú, envían un pedido cada ~10 s y lo cobran
//     en efectivo (el cobro del mesero entra al turno de la caja principal, PR-014i);
//   - cocina (1 + 2 pantallas): la cola del KDS cada 0.5–1 s; una acepta y marca listo;
//   - caja (4): por cobrar, pagadas hoy y el turno cada 3 s;
//   - gerencia (3): el dashboard de hoy cada 15 s.
// Umbrales de Docs/02: RNF-020 (enviar → visible en KDS ≤ 2 s p95), RNF-021 (30 dispositivos sin
// errores) y RNF-023 (API p95 ≤ 300 ms en operaciones de servicio).
//
// Uso (backend de E2E levantado, ver Docs/14 §11.2):
//   docker run --rm -i -v "$PWD/tests/load:/scripts" grafana/k6 run \
//     -e MISE_URL=http://host.docker.internal:3195 /scripts/servicio.js
// Variables: MISE_URL, DURACION (5m), MESEROS (20), CAJAS (4), GERENTES (3), PANTALLAS (2).
import { check, fail, sleep } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Trend } from 'k6/metrics';

const BASE = __ENV.MISE_URL || 'http://127.0.0.1:3195';
const DURATION = __ENV.DURACION || '5m';
const WAITERS = Number(__ENV.MESEROS || 20);
const CASHIERS = Number(__ENV.CAJAS || 4);
const MANAGERS = Number(__ENV.GERENTES || 3);
const SCREENS = Number(__ENV.PANTALLAS || 2);
const PASSWORD = 'demo-1234';

const sendToKds = new Trend('mise_envio_a_kds_ms', true);
const ordersSent = new Counter('mise_pedidos_enviados');
const ordersPaid = new Counter('mise_cuentas_cobradas');

export const options = {
  setupTimeout: '300s',
  scenarios: {
    meseros: { executor: 'constant-vus', exec: 'mesero', vus: WAITERS, duration: DURATION },
    cocina: { executor: 'constant-vus', exec: 'cocina', vus: 1, duration: DURATION },
    pantallas: { executor: 'constant-vus', exec: 'pantalla', vus: SCREENS, duration: DURATION },
    caja: { executor: 'constant-vus', exec: 'caja', vus: CASHIERS, duration: DURATION },
    gerencia: { executor: 'constant-vus', exec: 'gerente', vus: MANAGERS, duration: DURATION },
  },
  thresholds: {
    // RNF-023: abrir, enviar pedido, cobrar y acciones de cocina
    'http_req_duration{tipo:servicio}': ['p(95)<300'],
    // Lecturas frecuentes (menú, KDS, por cobrar): mismas metas que el servicio
    'http_req_duration{tipo:lectura}': ['p(95)<300'],
    // RNF-020 (con sondeo cada 0.5 s: es una cota superior de lo que ve la pantalla)
    mise_envio_a_kds_ms: ['p(95)<2000'],
    // RNF-021: sin errores
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  },
};

// ── ULID (los ID los genera el dispositivo, ADR-006) ─────────────────────────
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function ulid() {
  let time = Date.now();
  let out = '';
  for (let i = 0; i < 10; i++) {
    out = CROCKFORD[time % 32] + out;
    time = Math.floor(time / 32);
  }
  for (let i = 0; i < 16; i++) out += CROCKFORD[Math.floor(Math.random() * 32)];
  return out;
}

const json = (headers) => ({ ...headers, 'content-type': 'application/json' });

function login(username, password = PASSWORD) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = http.post(`${BASE}/api/auth/login`, JSON.stringify({ username, password }), {
      headers: { 'content-type': 'application/json' },
      tags: { tipo: 'login' },
    });
    if (res.status === 200) {
      const body = res.json();
      return { authorization: `Bearer ${body.accessToken}`, 'x-device-id': body.device.deviceId };
    }
    // Límite de 30 entradas por minuto por IP (Docs/08): se espera la ventana siguiente
    if (res.status === 429) sleep(61);
    else fail(`login ${username} → ${res.status} ${res.body}`);
  }
  return fail(`login ${username}: límite de intentos`);
}

/** Inicio: una sesión por dispositivo, el menú y un turno abierto en la caja principal. */
export function setup() {
  const devices = (n, user) => Array.from({ length: n }, () => login(user));
  const sessions = {
    meseros: Array.from({ length: WAITERS }, (_, i) => login(i % 2 ? 'luis' : 'ana')),
    cocina: devices(1 + SCREENS, 'cocina'),
    caja: devices(CASHIERS, 'carlos'),
    gerencia: devices(MANAGERS, 'maria'),
  };
  const cashier = sessions.caja[0];
  const menu = http.get(`${BASE}/api/menu`, { headers: cashier }).json();
  const groups = Object.fromEntries(menu.modifierGroups.map((g) => [g.id, g]));
  const products = menu.products
    .filter((p) => p.status === 'ACTIVE' && !p.isCombo)
    .map((p) => ({
      id: p.id,
      price: p.price,
      // Solo los modificadores obligatorios (el mínimo de cada grupo)
      modifiers: p.modifierGroupIds.flatMap((g) =>
        (groups[g]?.modifiers ?? [])
          .slice(0, groups[g]?.minSelect ?? 0)
          .map((m) => ({ modifierId: m.id, priceDelta: m.priceDelta })),
      ),
    }));
  const methods = http.get(`${BASE}/api/payment-methods`, { headers: cashier }).json();
  const cash = methods.find((m) => m.kind === 'CASH');
  const registers = http.get(`${BASE}/api/cash-registers`, { headers: cashier }).json();
  const register = registers.find((r) => r.isMain) ?? registers[0];
  if (!register.openShift) {
    const opened = http.post(
      `${BASE}/api/shifts`,
      JSON.stringify({ id: ulid(), cashRegisterId: register.id, openingFloat: '500.00' }),
      { headers: json(cashier) },
    );
    // 409: ya había un turno abierto
    check(opened, { 'turno abierto': (r) => r.status === 201 || r.status === 409 });
  }
  return { sessions, products, cashId: cash.id, registerId: register.id };
}

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

/** Índice del VU dentro de su escenario, para repartir las sesiones. */
const slot = (list) => list[(exec.vu.idInTest - 1) % list.length];

export function mesero(data) {
  const headers = slot(data.sessions.meseros);
  const service = { headers: json(headers), tags: { tipo: 'servicio' } };
  const read = { headers, tags: { tipo: 'lectura' } };

  if (exec.vu.iterationInScenario % 5 === 0) {
    check(http.get(`${BASE}/api/menu`, read), { 'menú 200': (r) => r.status === 200 });
    check(http.get(`${BASE}/api/floor`, read), { 'mapa 200': (r) => r.status === 200 });
  }

  const occ = http.post(
    `${BASE}/api/occupancies`,
    JSON.stringify({ id: ulid(), orderTypeCode: 'PARA_LLEVAR', guests: 1 }),
    service,
  );
  if (!check(occ, { 'abrir para llevar 201': (r) => r.status === 201 })) return sleep(5);
  const occupancy = occ.json();
  const billId = occupancy.bills[0].id;

  const lines = Array.from({ length: 1 + Math.floor(Math.random() * 3) }, () => {
    const p = pick(data.products);
    return {
      id: ulid(),
      billId,
      productId: p.id,
      quantity: 1,
      unitPrice: p.price,
      modifiers: p.modifiers,
    };
  });
  const order = http.post(
    `${BASE}/api/orders`,
    JSON.stringify({
      id: ulid(),
      occupancyId: occupancy.id,
      clientSentAt: new Date().toISOString(),
      items: lines,
    }),
    service,
  );
  if (check(order, { 'enviar pedido 201': (r) => r.status === 201 })) ordersSent.add(1);

  // Un pedido cada ~10 s por dispositivo (PR-300)
  sleep(8 + Math.random() * 4);

  const bills = http.get(`${BASE}/api/occupancies/${occupancy.id}/bills`, read);
  if (!check(bills, { 'cuentas 200': (r) => r.status === 200 })) return;
  const bill = bills.json()[0];
  const paid = http.post(
    `${BASE}/api/bills/${bill.id}/pay`,
    JSON.stringify({
      tipAmount: '0.00',
      version: bill.version,
      cashRegisterId: data.registerId,
      payments: [{ id: ulid(), methodId: data.cashId, amount: bill.total, tendered: bill.total }],
    }),
    service,
  );
  if (check(paid, { 'cobrar 200': (r) => r.status === 200 || r.status === 201 })) ordersPaid.add(1);
}

const seen = new Set();
export function cocina(data) {
  const headers = data.sessions.cocina[0];
  const res = http.get(`${BASE}/api/kds/orders`, { headers, tags: { tipo: 'lectura' } });
  if (!check(res, { 'KDS 200': (r) => r.status === 200 })) return sleep(1);
  const now = Date.now();
  const service = { headers: json(headers), tags: { tipo: 'servicio' } };
  for (const order of res.json()) {
    if (order.status === 'ENVIADO' && !seen.has(order.id)) {
      seen.add(order.id);
      sendToKds.add(Math.max(0, now - Date.parse(order.sentAt)));
      const r = http.post(`${BASE}/api/orders/${order.id}/accept`, '{}', service);
      check(r, { 'aceptar 200': (x) => x.status === 200 });
    } else if (order.status === 'EN_PREPARACION' && now - Date.parse(order.sentAt) > 5000) {
      const r = http.post(`${BASE}/api/orders/${order.id}/ready`, '{}', service);
      check(r, { 'listo 200': (x) => x.status === 200 });
    }
  }
  sleep(0.5);
}

export function pantalla(data) {
  const headers = slot(data.sessions.cocina);
  const res = http.get(`${BASE}/api/kds/orders`, { headers, tags: { tipo: 'lectura' } });
  check(res, { 'KDS 200': (r) => r.status === 200 });
  sleep(1);
}

export function caja(data) {
  const headers = slot(data.sessions.caja);
  const read = { headers, tags: { tipo: 'lectura' } };
  check(http.get(`${BASE}/api/occupancies?status=ABIERTA`, read), {
    'por cobrar 200': (r) => r.status === 200,
  });
  check(http.get(`${BASE}/api/bills/today`, read), { 'pagadas hoy 200': (r) => r.status === 200 });
  check(http.get(`${BASE}/api/cash-registers`, read), { 'cajas 200': (r) => r.status === 200 });
  sleep(3);
}

export function gerente(data) {
  const headers = slot(data.sessions.gerencia);
  const res = http.get(`${BASE}/api/dashboard/today`, { headers, tags: { tipo: 'reporte' } });
  check(res, { 'dashboard 200': (r) => r.status === 200 });
  sleep(15);
}
