import { HttpErrorResponse, HttpInterceptorFn, HttpRequest, HttpResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { defer, delay, of, throwError } from 'rxjs';
import type { OrderRequest } from '../api/order.api';
import { APP_CONFIG } from '../config';
import { Address, Customer, FLOW_LABELS, Identity, Line, Score, Terminal } from '../domain/models';
import {
  acquisitionCashDue,
  hasOneOffPrice,
  oneOffPrice,
  compact,
  digits,
  nationalNumber,
  identityChangeRequiresRescore,
  isValidIban,
  isValidIccid,
  requiresContract,
  round,
  simChangeFee,
  territoireFromCodePostal,
  terminalPrice,
} from '../domain/rules';
import {
  ADDRESSES,
  AVAILABLE_NUMBERS,
  COUNTRIES,
  CUSTOMERS,
  DONOR_OPERATORS,
  MockCustomer,
  ICCID_STOCK,
  LEGACY_OPTIONS,
  NOT_PORTABLE,
  OFFERS,
  PENDING_ORDER_LINES,
  RESCORE,
  SPONSORS,
  TERMINALS,
} from './mock-data';
import { buildPdf } from './pdf';

/** Latence simulée des bouchons. */
const LATENCY_MS = 250;

/** Réponse d'un bouchon : statut HTTP et corps (objet JSON, Blob, ou null pour 204). */
interface MockResponse {
  status: number;
  body: unknown;
}

/** Erreur au format ProblemDetail, comme l'API. */
class Problem extends Error {
  constructor(
    readonly status: number,
    readonly title: string,
    detail: string,
    readonly errors?: { field: string; message: string }[],
  ) {
    super(detail);
  }
}

const ok = (body: unknown): MockResponse => ({ status: 200, body });
/** Le client tel que l'API le renvoie : sans ses lignes, demandées à part (GET /customers/{id}/lines). */
const publicCustomer = ({ lines: _lines, ...customer }: MockCustomer): Customer => structuredClone(customer);
const created = (body: unknown): MockResponse => ({ status: 201, body });
/** Recherche sans résultat : 204, corps vide (comme l'API). */
const noContent = (): MockResponse => ({ status: 204, body: null });
const invalid = (errors: Record<string, string>) =>
  new Problem(400, 'Saisie invalide', 'Corrigez les champs en rouge pour continuer.',
    Object.entries(errors).map(([field, message]) => ({ field, message })));
const refused = (detail: string) => new Problem(422, 'Opération impossible', detail);
const notFound = (detail: string) => new Problem(404, 'Introuvable', detail);

/**
 * Bouchon de l'API mobilefirst-api, intégré au front pour le faire tourner seul (backend « mock »).
 * Il respecte le même contrat (routes, 204, ProblemDetail) et le même jeu de démonstration que les bouchons
 * de l'API. Il ne revérifie pas toutes les règles de gestion : le front les contrôle déjà avant chaque appel.
 */
@Injectable({ providedIn: 'root' })
export class MockBackend {
  private readonly customers: MockCustomer[] = structuredClone(CUSTOMERS);
  private readonly pending = new Set(PENDING_ORDER_LINES);
  private readonly reserved = new Set<string>();
  private readonly stock = new Set(ICCID_STOCK);
  private readonly terminals: Terminal[] = TERMINALS;
  private readonly mandates = new Set<string>();
  private readonly contracts = new Map<string, Blob>();
  private readonly cashDue = new Map<string, number>();
  private orderSequence = 98417;
  private sequence = 1;

  private readonly routes: [string, RegExp, (m: RegExpMatchArray, req: HttpRequest<unknown>) => MockResponse][] = [
    ['GET', /^\/customers$/, (_, req) => this.byMsisdn(req.params.get('msisdn') ?? '')],
    ['POST', /^\/customers\/existence-checks$/, (_, req) => this.existence(this.body<{ identity: Identity }>(req).identity)],
    ['POST', /^\/customers$/, (_, req) => this.createCustomer(this.body<{ identity: Identity; address?: Address }>(req))],
    ['GET', /^\/customers\/([^/]+)$/, (m) => this.customerById(m[1])],
    ['PUT', /^\/customers\/([^/]+)$/, (m, req) => this.updateCustomer(m[1], this.body(req))],
    ['GET', /^\/customers\/([^/]+)\/lines$/, (m) => ok(this.customer(m[1]).lines)],
    ['GET', /^\/customers\/([^/]+)\/lines\/([^/]+)$/, (m) => ok(this.lineDetail(m[1], decodeURIComponent(m[2])))],
    ['GET', /^\/customers\/([^/]+)\/pending-lines$/, (m) => ok(this.customer(m[1]).lines.map((l) => l.msisdn).filter((n) => this.pending.has(n)))],
    ['POST', /^\/customers\/([^/]+)\/lines\/([^/]+)\/rescoring$/, (m) => this.rescore(m[1], m[2])],
    ['GET', /^\/catalog\/offers$/, () => ok(OFFERS)],
    ['GET', /^\/catalog\/countries$/, () => ok(COUNTRIES)],
    ['GET', /^\/catalog\/donor-operators$/, () => ok(DONOR_OPERATORS)],
    ['POST', /^\/portability\/eligibility-checks$/, (_, req) => ok(portability(this.body<{ msisdn: string; rio: string; operator: string }>(req)))],
    ['GET', /^\/eligibleOffers\/([^/]+)$/, (m) => ok(this.eligibleOffers(decodeURIComponent(m[1])))],
    ['GET', /^\/eligibleOptions\/([^/]+)$/, (m) => ok(this.eligibleOptions(decodeURIComponent(m[1])))],
    ['GET', /^\/numbers\/available$/, () => ok(AVAILABLE_NUMBERS.filter((n) => !this.reserved.has(n)))],
    ['POST', /^\/open-ml\/sponsor-checks$/, (_, req) => ok(this.sponsor(this.body<{ sponsor: string }>(req).sponsor ?? ''))],
    ['GET', /^\/hardware\/terminals$/, () => ok(this.terminals)],
    ['POST', /^\/hardware\/iccid-checks$/, (_, req) => ok({ result: this.checkIccid(this.body<{ iccid: string }>(req).iccid ?? '') })],
    ['POST', /^\/hardware\/sim-scans$/, () => ok({ iccid: [...this.stock][Math.floor(Math.random() * this.stock.size)] ?? '' })],
    ['GET', /^\/addresses$/, (_, req) => this.addresses(req.params.get('q') ?? '')],
    ['POST', /^\/sepa-mandates$/, (_, req) => this.mandate(this.body(req))],
    ['POST', /^\/contracts$/, (_, req) => this.contract(this.body<OrderRequest>(req))],
    ['GET', /^\/contracts\/([^/]+)$/, (m) => (this.contracts.has(m[1]) ? ok(this.contracts.get(m[1])) : noContent())],
    ['POST', /^\/orders$/, (_, req) => this.order(this.body<OrderRequest>(req))],
    ['POST', /^\/orders\/([^/]+)\/cash-payments$/, (m, req) => this.payment(m[1], this.body<{ amount: number }>(req).amount)],
  ];

  /** Traite une requête dont le chemin est relatif à l'URL de base de l'API. */
  handle(path: string, req: HttpRequest<unknown>): MockResponse {
    for (const [method, pattern, handler] of this.routes) {
      const match = path.match(pattern);
      if (match && method === req.method) return handler(match, req);
    }
    throw notFound(`Route inconnue des bouchons : ${req.method} ${path}`);
  }

  private body<T>(req: HttpRequest<unknown>): T {
    return (req.body ?? {}) as T;
  }

  /** Service eligibleOffers bouchonné : depuis une offre mobile, les autres offres mobiles ; depuis Internet, les autres offres Internet. */
  private eligibleOffers(currentOfferId: string) {
    const current = OFFERS.find((o) => o.id === currentOfferId);
    if (!current) return [];
    const internet = current.family === 'internet';
    return OFFERS.filter((o) => o.id !== currentOfferId && (o.family === 'internet') === internet);
  }

  /** Service eligibleOptions bouchonné : toutes les options de l'offre, sauf la montre (vendue seulement avec la montre). */
  /** Service eligibleOptions bouchonné : options de l'offre (sauf la montre), ou celles d'une ancienne offre hors catalogue. */
  private eligibleOptions(offerId: string) {
    return OFFERS.find((o) => o.id === offerId)?.options.filter((o) => o.id !== 'montre') ?? LEGACY_OPTIONS[offerId] ?? [];
  }

  /** api RHOC bouchonnée : un nouveau jeton à chaque recherche. */
  private sponsor(value: string) {
    const msisdn = nationalNumber(value);
    const found = SPONSORS[msisdn];
    const tokenId = 'RHOC-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    return found ? { valid: true, msisdn, ...found, tokenId } : { valid: false };
  }

  // ----- Client

  /** Détail d'une ligne du client ; 404 si elle ne lui appartient pas. */
  private lineDetail(id: string, msisdn: string): Line {
    const n = digits(msisdn);
    const line = this.customer(id).lines.find((l) => l.msisdn === n);
    if (!line) throw notFound(`La ligne ${n} n'appartient pas au client ${id}.`);
    return line;
  }

  private customer(id: string): MockCustomer {
    const customer = this.customers.find((c) => c.id === id);
    if (!customer) throw notFound(`Client ${id} introuvable.`);
    return customer;
  }

  private byMsisdn(msisdn: string): MockResponse {
    const n = digits(msisdn);
    const customer = this.customers.find((c) => c.lines.some((l) => l.msisdn === n));
    return customer ? ok(publicCustomer(customer)) : noContent();
  }

  private customerById(id: string): MockResponse {
    const customer = this.customers.find((c) => c.id === id);
    return customer ? ok(publicCustomer(customer)) : noContent();
  }

  private existence(identity: Identity): MockResponse {
    const norm = (s: string) => s.trim().toLowerCase();
    const found = this.customers.find(
      (c) =>
        norm(c.identity.nom) === norm(identity.nom) &&
        norm(c.identity.prenom) === norm(identity.prenom) &&
        c.identity.dateNaissance === identity.dateNaissance &&
        compact(c.identity.pieceNumero) === compact(identity.pieceNumero),
    );
    return found ? ok(publicCustomer(found)) : noContent();
  }

  /** Préventel bouchonné : un nom contenant « rouge » ou « orange » renvoie ce score, sinon vert. */
  private preventel(identity: Identity): Score {
    const nom = identity.nom.toLowerCase();
    return nom.includes('rouge') ? 'rouge' : nom.includes('orange') ? 'orange' : 'vert';
  }

  private createCustomer({ identity, address }: { identity: Identity; address?: Address }): MockResponse {
    const score = this.preventel(identity);
    if (score === 'rouge') return created({ score, customer: null });
    const customer: MockCustomer = {
      id: `CL-${String(900000 + this.customers.length).padStart(6, '0')}`,
      type: 'GP',
      identity: structuredClone(identity),
      address: address
        ? { ...structuredClone(address), territoire: address.territoire || territoireFromCodePostal(address.codePostal) }
        : { numeroVoie: '', nomVoie: '', codePostal: '', commune: '', territoire: '', complement: '' },
      score,
      lines: [],
    };
    this.customers.push(customer);
    return created({ score, customer: publicCustomer(customer) });
  }

  private updateCustomer(id: string, body: { identity: Identity; address: Address }): MockResponse {
    const customer = this.customer(id);
    const rescored = identityChangeRequiresRescore(customer.identity, body.identity);
    const score = rescored ? this.preventel(body.identity) : customer.score;
    if (score !== 'rouge') Object.assign(customer, { identity: structuredClone(body.identity), address: structuredClone(body.address), score });
    return ok({ score, rescored, customer: publicCustomer(customer) });
  }

  private rescore(id: string, msisdn: string): MockResponse {
    const customer = this.customer(id);
    const line = customer.lines.find((l) => l.msisdn === digits(msisdn));
    if (!line) throw notFound(`La ligne ${msisdn} n'appartient pas au client ${id}.`);
    if (!line.isCard) throw refused('Seule une ligne Card prépayée est re-scorée avant un changement de forfait.');
    return ok({ score: RESCORE[id] ?? this.preventel(customer.identity) });
  }

  // ----- Matériel, adresse, paiement

  private checkIccid(iccid: string): 'ok' | 'format' | 'inconnu' {
    if (!isValidIccid(iccid)) return 'format';
    return this.stock.has(compact(iccid)) ? 'ok' : 'inconnu';
  }

  private addresses(query: string): MockResponse {
    const words = query.toLowerCase().split(/[\s,]+/).filter((w) => w.length > 1);
    if (!words.length) return ok([]);
    const matches = ADDRESSES.filter((a) => words.every((w) => `${a.numeroVoie} ${a.nomVoie} ${a.codePostal} ${a.commune}`.toLowerCase().includes(w)));
    return ok(matches.slice(0, 5));
  }

  private mandate(body: { holder?: string; iban?: string }): MockResponse {
    const errors: Record<string, string> = {};
    if (!body.holder?.trim()) errors['holder'] = 'Le titulaire du compte est obligatoire.';
    if (!body.iban?.trim()) errors['iban'] = "L'IBAN est obligatoire.";
    else if (!isValidIban(body.iban)) errors['iban'] = 'IBAN invalide : vérifiez sa saisie.';
    if (Object.keys(errors).length) throw invalid(errors);
    const iban = compact(body.iban ?? '');
    const token = tokenize(String(this.sequence++), iban);
    this.mandates.add(token.uid);
    return created(token);
  }

  // ----- Contrat et commande

  private contract(request: OrderRequest): MockResponse {
    if (!requiresContract(request.flow)) throw refused("Aucun contrat n'est généré pour une modification d'options.");
    const customer = this.customer(request.customerId);
    const offer = OFFERS.find((o) => o.id === request.offer?.id);
    // Remise choisie, ou la première de l'offre par défaut.
    const promo = offer?.promos.find((p) => p.id === request.promo?.id) ?? offer?.promos[0];
    const terminal = this.terminals.find((t) => t.id === request.terminal?.id);
    const color = terminal?.colors.find((c) => c.id === request.terminal?.colorId);
    const lines = [
      `Objet : ${FLOW_LABELS[request.flow]}`,
      `Client : ${customer.id} - ${customer.identity.civilite} ${customer.identity.prenom} ${customer.identity.nom}`,
      `Ligne : ${this.msisdn(request)}`,
      ...(offer ? [`Offre : ${offer.label} - ${offer.price.toFixed(2)} EUR${hasOneOffPrice(offer) ? ' (tarif unique, à régler en caisse)' : '/mois'}`] : []),
      ...(promo ? [`Remise : ${promo.label}`] : []),
      ...(terminal && offer
        ? [`Terminal : ${terminal.brand} ${terminal.model} ${color?.label ?? ''} - ${terminalPrice(terminal, offer).toFixed(2)} EUR (tarif ${offer.level}) - IMEI ${request.terminal?.imei}`]
        : []),
      ...(request.sim ? [`SIM : ${request.sim.type === 'esim' ? 'eSIM' : 'SIM physique'} - ICCID ${request.sim.iccid}`] : []),
      '',
      `Édité le ${new Date().toLocaleString('fr-FR')} par Orange Order First (mode démonstration).`,
      '',
      'Signature du client :',
    ];
    const documentId = `DOC-${customer.id}-${this.sequence++}`;
    this.contracts.set(documentId, buildPdf(`Contrat - ${FLOW_LABELS[request.flow]}`, lines));
    return created({ documentId, downloadUrl: `/api/v1/contracts/${documentId}` });
  }

  private msisdn(r: OrderRequest): string {
    if (r.flow !== 'acquisition') return digits(r.lineMsisdn ?? '');
    return digits(r.number?.mode === 'portabilite' ? r.number.portedMsisdn : (r.number?.msisdn ?? ''));
  }

  private order(r: OrderRequest): MockResponse {
    const customer = this.customer(r.customerId);
    if (customer.score === 'rouge') throw refused('Score Préventel rouge : aucune vente possible.');
    const errors: Record<string, string> = {};
    if (requiresContract(r.flow)) {
      if (!r.contractRef || !this.contracts.has(r.contractRef)) errors['contractRef'] = 'Le contrat doit être généré avant la validation.';
      if (!r.contractSigned) errors['contractSigned'] = 'Cochez « Le client a signé le contrat » pour valider.';
    }
    if (!r.cgvAccepted) errors['cgvAccepted'] = 'Les conditions générales de vente doivent être acceptées.';
    if (!r.privacyAccepted) errors['privacyAccepted'] = 'La politique de données personnelles doit être acceptée.';
    if (Object.keys(errors).length) throw invalid(errors);
    const msisdn = this.msisdn(r);
    if (r.flow !== 'acquisition' && this.pending.has(msisdn)) {
      throw refused(`La ligne ${msisdn} a une commande en cours : elle ne peut pas être modifiée.`);
    }

    const offer = OFFERS.find((o) => o.id === r.offer?.id);
    const terminal = r.terminal ? this.terminals.find((t) => t.id === r.terminal?.id) : undefined;
    const color = terminal?.colors.find((c) => c.id === r.terminal?.colorId);
    if (r.terminal && (!terminal || !color)) throw invalid({ terminal: 'Terminal inconnu.' });
    const price = terminal && offer ? terminalPrice(terminal, offer) : 0;
    const cashDue =
      r.flow === 'acquisition' ? acquisitionCashDue(offer, price)
      : r.flow === 'forfait' ? oneOffPrice(offer)
      : r.flow === 'sim' ? simChangeFee(r.simReason ?? null)
      : 0;
    const orderNumber = `CMD-${new Date().getFullYear()}-${String(this.orderSequence++).padStart(7, '0')}`;
    const createdAt = new Date().toISOString();

    this.pending.add(msisdn);
    if (r.number?.mode === 'nouveau') this.reserved.add(digits(r.number.msisdn));
    if (r.sim) this.stock.delete(compact(r.sim.iccid));
    this.cashDue.set(orderNumber, round(cashDue));
    console.info('[PubSub bouchonné] orange-order-first.mobile.order-validated', { orderNumber, createdAt, msisdn, cashDue, order: r });
    return created({ orderNumber, createdAt, cashDue: round(cashDue) });
  }

  private payment(orderNumber: string, amount: number): MockResponse {
    const due = this.cashDue.get(orderNumber);
    if (due === undefined) throw notFound(`Commande ${orderNumber} introuvable.`);
    if (due === 0) throw refused("Aucun montant n'est à régler en caisse pour cette commande.");
    if (Math.abs(due - amount) > 0.001) {
      throw invalid({ amount: `Le montant encaissé doit être de ${due.toFixed(2).replace('.', ',')} €.` });
    }
    return created({ reference: `PAY-${orderNumber.slice(4)}-${this.sequence++}` });
  }
}

/** Intercepte les appels à l'API et y répond avec les bouchons, après une courte latence. */
export const mockBackendInterceptor: HttpInterceptorFn = (req, next) => {
  const base = inject(APP_CONFIG).apiUrl;
  const backend = inject(MockBackend);
  if (!req.url.startsWith(base)) return next(req);
  const path = req.url.slice(base.length).split('?')[0];
  return defer(() => {
    try {
      const { status, body } = backend.handle(path, req);
      return of(new HttpResponse({ status, body, url: req.url }));
    } catch (e) {
      if (!(e instanceof Problem)) throw e;
      const error = { title: e.title, status: e.status, detail: e.message, instance: path, ...(e.errors ? { errors: e.errors } : {}) };
      return throwError(() => new HttpErrorResponse({ status: e.status, error, url: req.url }));
    }
  }).pipe(delay(LATENCY_MS));
};

/**
 * Jeton bouchonné (comme le backend) : 4 premiers caractères de l'IBAN, code banque, code guichet, numéro de compte
 * dont les 7 premiers caractères sont remplacés par des lettres, et clé RIB.
 */
function tokenize(uid: string, iban: string) {
  const bban = (iban.slice(4) + '0'.repeat(23)).slice(0, 23);
  let seed = [...iban].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const letters = Array.from({ length: 7 }, () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return String.fromCharCode(65 + (seed % 26));
  }).join('');
  return {
    uid,
    codeIban: iban.slice(0, 4),
    bankIdentifier: bban.slice(0, 5),
    bankBranchIdentifier: bban.slice(5, 10),
    accountNumber: letters + bban.slice(17, 21),
    ribCheckDigits: bban.slice(21, 23),
    ...(BANKS[bban.slice(0, 5)] ?? { bankName: `BANQUE ${bban.slice(0, 5)}`, bankBranchName: null, codeBic: null }),
    status: 'TOKENIZED',
  };
}

/** Banque, agence et BIC d'après le code banque (comme le bouchon IML du backend). */
const BANKS: Record<string, { bankName: string; bankBranchName: string | null; codeBic: string | null }> = {
  '30006': { bankName: 'CREDIT AGRICOLE S A', bankBranchName: 'FRANCE', codeBic: 'AGRIFRPPXXX' },
  '30004': { bankName: 'BNP PARIBAS', bankBranchName: 'FRANCE', codeBic: 'BNPAFRPPXXX' },
  '20041': { bankName: 'LA BANQUE POSTALE', bankBranchName: 'FRANCE', codeBic: 'PSSTFRPPXXX' },
  '10107': { bankName: 'BRED BANQUE POPULAIRE', bankBranchName: 'ANTILLES GUYANE', codeBic: 'BREDFRPPXXX' },
};

/** Bouchon PNM : jours ouvrés à partir du 2e jour ouvré suivant, sur 60 jours. */
export function portingDays(now: Date): string[] {
  const days: string[] = [];
  let skipped = 0;
  for (let i = 1; i <= 60; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    if (skipped++ >= 1) days.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  }
  return days;
}

/**
 * Bouchon PNM : le RIO commence par le code de l'opérateur donneur ; certains numéros ne sont pas portables. Les dates
 * de portage ne sont renvoyées que pour un numéro portable.
 */
function portability(r: { msisdn: string; rio: string; operator: string }) {
  const rio = compact(r.rio ?? '');
  const reasons: { code: string; label: string }[] = [];
  if (rio.slice(0, 2) !== r.operator) reasons.push({ code: 'RIO_OPD', label: "Le RIO ne correspond pas à l'opérateur donneur." });
  if (rio[2] !== 'P') reasons.push({ code: 'RIO_TYPE_CLIENT', label: "Le RIO est celui d'une ligne entreprise." });
  if (NOT_PORTABLE.includes(digits(r.msisdn ?? ''))) reasons.push({ code: 'MSISDN_INCONNU', label: "Le numéro est inconnu chez l'opérateur donneur." });
  const eligible = reasons.length === 0;
  return { eligible, reasons, portingDays: eligible ? portingDays(new Date()) : [] };
}
