import { computed, inject, Injectable, signal } from '@angular/core';
import { ApiErrors } from '../api/api-base';
import { CatalogApi } from '../api/catalog.api';
import { CustomerApi } from '../api/customer.api';
import { HardwareApi } from '../api/hardware.api';
import { Address, Customer, FamilyId, Flow, IbanToken, Identity, Line, Offer, OfferOption, OrderResult, Promo, Score, Scoring, Segmentation, Screen, SimType, Terminal, TerminalColor } from '../domain/models';
import { acquisitionCashDue, blockedOptions, monthly, oneOffPrice, MonthlyBreakdown, optionsDiff, OptionsDiff, simChangeFee, stepsFor, territoireFromCodePostal, terminalPrice, hasPriceFor, catalogArea, ProposedOptions, optionParameterValues, optionParameterErrors, scoringOf } from '../domain/rules';

export type CustomerStatus = 'connu' | 'controle' | 'cree';

export const emptyIdentity = (): Identity => ({
  civilite: 'Mme',
  nom: '',
  prenom: '',
  dateNaissance: '',
  departementNaissance: '',
  nationalite: '',
  pieceType: 'CNI',
  pieceNumero: '',
  mobileContact: '',
  email: '',
});

/** Copie de l'objet sans ses champs null ou absents (les valeurs par défaut s'appliquent à leur place). */
function withoutNulls<T extends object>(value: T | null | undefined): Partial<T> {
  return Object.fromEntries(Object.entries(value ?? {}).filter(([, v]) => v !== null && v !== undefined)) as Partial<T>;
}

export const emptyAddress = (): Address => ({ numeroVoie: '', nomVoie: '', codePostal: '', commune: '', territoire: '', complement: '' });

/** Saisies du conseiller, liées aux formulaires (ngModel). */
/**
 * Remise Open ML : N° du sponsor saisi, résultat de la recherche RHOC (valid, nom, prénom, jeton) et acceptation des
 * 3 conditions par le client (ou client titulaire de la ligne du sponsor).
 */
export interface OpenMlDraft {
  enabled: boolean;
  sponsor: string;
  valid: boolean | null;
  lastName: string;
  firstName: string;
  /** N° du sponsor au format national, renvoyé par RHOC. */
  msisdn: string;
  tokenId: string | null;
  conditions: boolean;
}

export function emptyOpenMl(): OpenMlDraft {
  return { enabled: false, sponsor: '', valid: null, lastName: '', firstName: '', msisdn: '', tokenId: null, conditions: false };
}

export interface Draft {
  identity: Identity;
  address: Address;
  /** Identité avant modification, pour savoir si Préventel doit être relancé. */
  identitySnapshot: Identity;
  number: {
    mode: 'nouveau' | 'portabilite';
    msisdn: string;
    rio: string;
    portedMsisdn: string;
    /** Code de l'opérateur donneur (référentiel PNM) et son libellé, pour l'affichage. */
    operator: string;
    operatorLabel: string;
    portingDate: string;
  };
  family: FamilyId;
  offerId: string | null;
  /** Remise choisie parmi celles de l'offre (null : la première). */
  promoId: string | null;
  options: string[];
  /** Valeurs saisies des paramètres des options : identifiant d'option → (paramètre → valeur). */
  optionParameters: Record<string, Record<string, string>>;
  openMl: OpenMlDraft;
  hardware: {
    simType: SimType;
    iccid: string;
    iccidValid: boolean;
    withTerminal: boolean;
    terminalBrand: string;
    /** Modèle choisi. */
    terminalId: string;
    /** Couleur choisie. */
    terminalColorId: string;
    imei: string;
  };
  /** Mandat SEPA : saisie, puis information bancaire tokenisée renvoyée par api IML. */
  sepa: { holder: string; iban: string; ibanToken: IbanToken | null };
  lineMsisdn: string | null;
  simReason: string | null;
  /** Ligne (et raison) pour laquelle les étapes suivantes ont été préparées. */
  preparedFor: string | null;
  confirm: { contractRef: string | null; signed: boolean; cgv: boolean; rgpd: boolean };
}

const emptyDraft = (): Draft => ({
  identity: emptyIdentity(),
  address: emptyAddress(),
  identitySnapshot: emptyIdentity(),
  number: { mode: 'nouveau', msisdn: '', rio: '', portedMsisdn: '', operator: '', operatorLabel: '', portingDate: '' },
  family: 'bloque',
  offerId: null,
  promoId: null,
  options: [],
  optionParameters: {},
  openMl: emptyOpenMl(),
  hardware: {
    simType: 'physique',
    iccid: '',
    iccidValid: false,
    withTerminal: false,
    terminalBrand: '',
    terminalId: '',
    terminalColorId: '',
    imei: '',
  },
  sepa: { holder: '', iban: '', ibanToken: null },
  lineMsisdn: null,
  simReason: null,
  preparedFor: null,
  confirm: { contractRef: null, signed: false, cgv: false, rgpd: false },
});

@Injectable({ providedIn: 'root' })
export class OrderStore {
  private readonly catalogApi = inject(CatalogApi);
  private readonly hardwareApi = inject(HardwareApi);
  private readonly customerApi = inject(CustomerApi);
  private readonly apiErrors = inject(ApiErrors);

  readonly screen = signal<Screen>('identification');
  readonly customer = signal<Customer | null>(null);
  /**
   * Lignes du client, demandées seulement quand le conseiller choisit une demande sur une ligne existante
   * (changement de forfait, d'options ou de SIM) ; null tant qu'elles n'ont pas été demandées.
   */
  readonly lines = signal<Line[] | null>(null);
  /** Appel des lignes du client courant (fait une seule fois par client). */
  private linesLoad: { customerId: string; promise: Promise<Line[]> } | null = null;
  /** Détail des lignes choisies (la liste n'en donne qu'un résumé), par N° de ligne, pour le client courant. */
  readonly lineDetails = signal<Record<string, Line>>({});
  private readonly lineDetailLoads = new Map<string, Promise<Line>>();
  readonly customerStatus = signal<CustomerStatus | null>(null);
  readonly score = signal<Score | null>(null);
  readonly flow = signal<Flow | null>(null);
  readonly pendingLines = signal<string[]>([]);
  readonly result = signal<OrderResult | null>(null);
  /** Numéro saisi à l'identification. */
  readonly searchMsisdn = signal('');
  /** Demande sélectionnée à l'écran Demande, avant validation du choix. */
  readonly flowChoice = signal<Flow | null>(null);

  /** Catalogue des offres, chargé à l'écran Forfait (ou Options). */
  readonly offers = signal<Offer[]>([]);
  /** Changement de forfait : offres compatibles avec l'offre actuelle de la ligne (service eligibleOffers). */
  readonly eligibleOffers = signal<Offer[]>([]);
  /** Offre actuelle et territoire pour lesquels les offres compatibles ont été chargées. */
  private eligibleKey: string | null = null;
  /** Modification d'options : options proposées pour l'offre actuelle de la ligne (service eligibleOptions). */
  readonly eligibleOptions = signal<OfferOption[] | null>(null);
  private eligibleOptionsOfferId: string | null = null;
  /** Terminaux, chargés à l'écran Matériel et paiement. */
  readonly terminals = signal<Terminal[]>([]);
  /** Numéros disponibles (api ressource), chargés à l'écran Forfait d'une nouvelle ligne. */
  readonly availableNumbers = signal<string[]>([]);

  /**
   * Appels déjà lancés pour la commande en cours (catalogue, terminaux, numéros) : ils ne sont pas refaits au retour
   * sur un écran. reset() les oublie pour la commande suivante ; un appel en échec pourra être relancé.
   */
  private readonly loads = new Map<string, Promise<void>>();
  /** Territoire et segmentation pour lesquels le catalogue a été demandé. */
  private offersTerritoire: string | null = null;
  /** Incrémenté à chaque nouvelle commande : la réponse d'un appel lancé avant reset() est ignorée. */
  private generation = 0;

  draft: Draft = emptyDraft();

  readonly steps = computed(() => stepsFor(this.flow()));

  /** Catalogue des offres, appelé une seule fois par commande ; renvoie true s'il vient d'être chargé. */
  loadCatalog(): Promise<boolean> {
    // Le catalogue dépend du territoire de l'adresse du client, converti en valeur attendue par le catalogue
    // (GUADELOUPE, MARTINIQUE, GUYANE, STMARTIN, STBARTHELEMY) : il est rappelé si cette valeur a changé
    // (adresse de facturation modifiée à l'étape Client), sinon il reste en cache pour la commande.
    const area = catalogArea(this.territoire());
    const segmentation = this.segmentation();
    const scoring = this.scoring();
    const key = `${area}|${segmentation}|${scoring}`;
    if (key !== this.offersTerritoire) {
      this.loads.delete('offers');
      this.offersTerritoire = key;
    }
    return this.once('offers', () => this.catalogApi.offers(area, segmentation, scoring), (v) => this.offers.set(v));
  }

  /**
   * Changement de forfait : offres compatibles avec l'offre actuelle de la ligne choisie, rappelées si la ligne
   * (son offre) ou le territoire change, sinon en cache pour la commande.
   */
  loadEligibleOffers(): Promise<boolean> {
    const current = this.selectedLine()?.offerId;
    if (!current) {
      this.eligibleOffers.set([]);
      return Promise.resolve(false);
    }
    const area = catalogArea(this.territoire());
    const segmentation = this.segmentation();
    const scoring = this.scoring();
    const key = `${current}|${area}|${segmentation}|${scoring}`;
    if (key !== this.eligibleKey) {
      this.loads.delete('eligible');
      this.eligibleKey = key;
      this.eligibleOffers.set([]);
    }
    return this.once('eligible', () => this.catalogApi.eligibleOffers(current, area, segmentation, scoring), (v) => this.eligibleOffers.set(v));
  }

  /** Modification d'options : options proposées pour l'offre actuelle de la ligne, rappelées si la ligne change d'offre. */
  loadEligibleOptions(): Promise<boolean> {
    const current = this.selectedLine()?.offerId;
    if (!current) {
      this.eligibleOptions.set(null);
      return Promise.resolve(false);
    }
    // Rappelées si la ligne (son offre), le territoire ou la segmentation change.
    const area = catalogArea(this.territoire());
    const segmentation = this.segmentation();
    const key = `${current}|${area}|${segmentation}`;
    if (key !== this.eligibleOptionsOfferId) {
      this.loads.delete('eligibleOptions');
      this.eligibleOptionsOfferId = key;
      this.eligibleOptions.set(null);
    }
    return this.once('eligibleOptions', () => this.catalogApi.eligibleOptions(current, area, segmentation), (v) => this.eligibleOptions.set(v));
  }

  /** Territoire de l'adresse du client (celui de l'adresse, ou à défaut déduit de son code postal). */
  territoire(): string {
    const a = this.draft.address;
    return a.territoire || territoireFromCodePostal(a.codePostal);
  }

  /** Terminaux (tous, avec leurs prix par gamme), appelés une seule fois par commande. */
  loadTerminals(): Promise<boolean> {
    return this.once('terminals', () => this.hardwareApi.terminals(), (v) => this.terminals.set(v));
  }

  /** Terminaux proposés avec l'offre choisie : ceux qui ont un tarif pour sa gamme. */
  offerTerminals(): Terminal[] {
    const level = this.selectedOffer()?.level;
    return this.terminals().filter((t) => hasPriceFor(t, level));
  }

  /** Retire le terminal choisi s'il n'est pas proposé avec l'offre choisie (offre changée entre-temps). */
  dropUnavailableTerminal(): void {
    const h = this.draft.hardware;
    const available = this.offerTerminals();
    if (h.terminalId && !available.some((t) => t.id === h.terminalId)) {
      h.terminalId = '';
      h.terminalColorId = '';
    }
    if (h.terminalBrand && !available.some((t) => t.brand === h.terminalBrand)) h.terminalBrand = '';
  }

  /** Numéros disponibles, appelés une seule fois par commande. */
  loadNumbers(): Promise<boolean> {
    return this.once('numbers', () => this.catalogApi.availableNumbers(), (v) => this.availableNumbers.set(v));
  }

  /**
   * Lance l'appel s'il n'a pas déjà été fait pour la commande en cours (ou s'il est en cours : on attend le même).
   * Renvoie true si cet appel vient de charger les données, false si elles l'étaient déjà.
   */
  private async once<T>(key: string, fetch: () => Promise<T>, apply: (value: T) => void): Promise<boolean> {
    const pending = this.loads.get(key);
    if (pending) {
      await pending;
      return false;
    }
    const generation = this.generation;
    const load = fetch().then((value) => {
      if (generation === this.generation) apply(value);
    });
    this.loads.set(key, load);
    try {
      await load;
      return true;
    } catch (e) {
      if (this.loads.get(key) === load) this.loads.delete(key);
      throw e;
    }
  }

  /**
   * Lignes du client et lignes avec une commande en cours, appelées une seule fois tant que l'on reste sur le même
   * client (deux demandes simultanées partagent le même appel ; un appel en échec pourra être relancé).
   */
  loadLines(): Promise<Line[]> {
    const id = this.customer()?.id;
    if (!id) return Promise.resolve([]);
    if (this.linesLoad?.customerId === id) return this.linesLoad.promise;
    const promise = Promise.all([this.customerApi.lines(id), this.customerApi.pendingLines(id)]).then(([lines, pending]) => {
      // Réponse pour un client qui n'est plus le client courant : ignorée.
      if (this.customer()?.id === id) {
        this.lines.set(lines);
        this.pendingLines.set(pending);
      }
      return lines;
    });
    this.linesLoad = { customerId: id, promise };
    promise.catch(() => {
      if (this.linesLoad?.promise === promise) this.linesLoad = null;
    });
    return promise;
  }

  /**
   * Détail d'une ligne (offre, options, SIM...), demandé une seule fois par ligne pour le client courant ; deux demandes
   * simultanées partagent le même appel, et un appel en échec pourra être relancé.
   */
  loadLineDetail(msisdn: string): Promise<Line> {
    const id = this.customer()?.id;
    if (!id) return Promise.reject(new Error('Aucun client sélectionné'));
    const key = `${id}|${msisdn}`;
    const pending = this.lineDetailLoads.get(key);
    if (pending) return pending;
    const promise = this.customerApi.line(id, msisdn).then((line) => {
      // Réponse pour un client qui n'est plus le client courant : ignorée.
      if (this.customer()?.id === id) this.lineDetails.update((details) => ({ ...details, [msisdn]: line }));
      return line;
    });
    this.lineDetailLoads.set(key, promise);
    promise.catch(() => this.lineDetailLoads.delete(key));
    return promise;
  }

  private forgetLines(): void {
    this.lineDetails.set({});
    this.lineDetailLoads.clear();
    this.linesLoad = null;
    this.lines.set(null);
    this.pendingLines.set([]);
  }

  go(screen: Screen): void {
    // Toute modification après la vérification invalide le contrat déjà édité et sa signature.
    if (this.screen() === 'confirmation' && screen !== 'succes') {
      this.draft.confirm.contractRef = null;
      this.draft.confirm.signed = false;
    }
    this.apiErrors.clear();
    this.screen.set(screen);
    window.scrollTo?.({ top: 0 });
  }

  identify(customer: Customer, status: CustomerStatus, score: Score): void {
    // Autre client : ses lignes seront demandées à nouveau.
    if (customer.id !== this.customer()?.id) this.forgetLines();
    this.customer.set(customer);
    this.customerStatus.set(status);
    this.score.set(score);
    // Les champs absents du SI (null) deviennent des chaînes vides : les formulaires et les contrôles les attendent.
    this.draft.identity = { ...emptyIdentity(), ...withoutNulls(customer.identity) };
    this.draft.identitySnapshot = structuredClone(this.draft.identity);
    this.draft.address = { ...emptyAddress(), ...withoutNulls(customer.address) };
    // Adresse connue sans territoire : il est déduit du code postal (et transmis à la mise à jour du client).
    if (!this.draft.address.territoire && this.draft.address.codePostal) {
      this.draft.address.territoire = territoireFromCodePostal(this.draft.address.codePostal);
    }
  }

  /** Retour sur une étape déjà franchie, sans perdre les saisies. */
  goToStep(index: number): void {
    const target = this.steps()[index]?.screens[0];
    if (target) this.go(target);
  }

  chooseFlow(flow: Flow): void {
    // Même demande qu'avant un retour à l'identification : on conserve les saisies.
    if (flow === this.flow()) return;
    const keep = { identity: this.draft.identity, address: this.draft.address, snapshot: this.draft.identitySnapshot };
    this.draft = emptyDraft();
    Object.assign(this.draft, { identity: keep.identity, address: keep.address, identitySnapshot: keep.snapshot });
    this.flow.set(flow);
  }

  /** Nombre de commandes abandonnées par le conseiller (« Annuler la commande ») : les écrans affichés repartent de zéro. */
  readonly cancellations = signal(0);

  /** Abandon de la commande par le conseiller : tout est réinitialisé, y compris l'écran affiché. */
  cancel(): void {
    this.reset();
    this.cancellations.update((n) => n + 1);
  }

  reset(): void {
    this.draft = emptyDraft();
    this.forgetLines();
    // Nouvelle commande : catalogue, terminaux et numéros seront rappelés (numéros réservés, catalogue à jour).
    this.generation++;
    this.loads.clear();
    this.offersTerritoire = null;
    this.eligibleKey = null;
    this.eligibleOffers.set([]);
    this.eligibleOptionsOfferId = null;
    this.eligibleOptions.set(null);
    this.offers.set([]);
    this.terminals.set([]);
    this.availableNumbers.set([]);
    this.customer.set(null);
    this.customerStatus.set(null);
    this.score.set(null);
    this.flow.set(null);
    this.flowChoice.set(null);
    this.searchMsisdn.set('');
    this.pendingLines.set([]);
    this.result.set(null);
    this.go('identification');
  }

  // ----- Lecture dérivée de l'état -----

  offer(id: string | null | undefined): Offer | undefined {
    return this.offers().find((o) => o.id === id) ?? this.eligibleOffers().find((o) => o.id === id);
  }

  /**
   * Options proposées : celles de l'offre choisie ou, pour une modification d'options, celles du service eligibleOptions
   * telles quelles (l'offre de la ligne peut ne plus être au catalogue). Les autres options de la ligne (services
   * techniques…) ne sont ni affichées ni retirées.
   */
  optionsOffer(): ProposedOptions | undefined {
    if (this.flow() !== 'options') return this.selectedOffer();
    const eligible = this.eligibleOptions();
    return eligible ? { options: eligible } : undefined;
  }

  option(id: string): OfferOption | undefined {
    return this.optionsOffer()?.options.find((o) => o.id === id);
  }

  /** Options non actives bloquées par une option incompatible, avec le libellé de l'option qui les bloque. */
  blockedOptions(): Map<string, string> {
    return blockedOptions(this.optionsOffer(), this.draft.options);
  }

  selectedOffer(): Offer | undefined {
    return this.offer(this.draft.offerId);
  }

  selectedLine(): Line | undefined {
    const msisdn = this.draft.lineMsisdn;
    if (!msisdn) return undefined;
    // Détail de la ligne s'il a été chargé, sinon son résumé dans la liste.
    return this.lineDetails()[msisdn] ?? this.lines()?.find((l) => l.msisdn === msisdn);
  }

  /** Terminal ajouté à la commande (modèle et couleur), s'il y en a un. */
  selectedTerminal(): { terminal: Terminal; color: TerminalColor | undefined } | null {
    const h = this.draft.hardware;
    if (!h.withTerminal || this.selectedOffer()?.family === 'prepaye') return null;
    const terminal = this.terminals().find((t) => t.id === h.terminalId);
    return terminal ? { terminal, color: terminal.colors.find((c) => c.id === h.terminalColorId) } : null;
  }

  /** Prix du terminal choisi au niveau de l'offre choisie ; 0 sans terminal. */
  terminalPrice(): number {
    const offer = this.selectedOffer();
    const t = this.selectedTerminal();
    return offer && t ? terminalPrice(t.terminal, offer) : 0;
  }

  /** Remise choisie parmi celles de l'offre ; la première par défaut, aucune si l'offre n'en a pas. */
  selectedPromo(): Promo | null {
    const promos = this.selectedOffer()?.promos ?? [];
    return promos.find((p) => p.id === this.draft.promoId) ?? promos[0] ?? null;
  }

  breakdown(): MonthlyBreakdown | null {
    const offer = this.selectedOffer();
    if (!offer) return null;
    return monthly(offer, this.draft.options, this.draft.openMl.enabled && !!this.draft.openMl.valid, this.selectedPromo());
  }

  /** Valeurs retenues des paramètres d'une option (saisie, ligne, catalogue). */
  optionValues(option: OfferOption): Record<string, string> {
    const onLine = this.flow() === 'acquisition' ? null : this.selectedLine()?.optionParameters?.[option.id];
    return optionParameterValues(option, this.draft.optionParameters[option.id], onLine);
  }

  /** Saisie d'un paramètre d'option. */
  setOptionParameter(optionId: string, parameterId: string, value: string): void {
    this.draft.optionParameters = { ...this.draft.optionParameters, [optionId]: { ...this.draft.optionParameters[optionId], [parameterId]: value } };
  }

  /** Options choisies (incluses comprises) dont un paramètre est à renseigner ou à corriger. */
  optionsWithParameterErrors(): string[] {
    const offer = this.optionsOffer();
    if (!offer) return [];
    return offer.options
      .filter((o) => (o.included || this.draft.options.includes(o.id)) && o.parameters?.length)
      .filter((o) => Object.keys(optionParameterErrors(o, this.optionValues(o))).length > 0)
      .map((o) => o.id);
  }

  /** Modification d'options : options gardées dont un paramètre change par rapport à la ligne. */
  modifiedOptions(): string[] {
    const line = this.selectedLine();
    const offer = this.optionsOffer();
    if (!line || !offer) return [];
    return offer.options
      .filter((o) => o.parameters?.length && line.options.includes(o.id) && (o.included || this.draft.options.includes(o.id)))
      .filter((o) => {
        const before = optionParameterValues(o, undefined, line.optionParameters?.[o.id]);
        const after = this.optionValues(o);
        return Object.keys(after).some((k) => after[k] !== before[k]);
      })
      .map((o) => o.id);
  }

  optionsChange(): OptionsDiff {
    return optionsDiff(this.selectedLine()?.options ?? [], this.draft.options, this.optionsOffer());
  }

  cashDue(): number {
    switch (this.flow()) {
      case 'acquisition':
        return acquisitionCashDue(this.selectedOffer(), this.terminalPrice());
      case 'forfait':
        // Passage à une Carte Prépayée : son tarif unique est à régler en caisse.
        return oneOffPrice(this.selectedOffer());
      case 'sim':
        return simChangeFee(this.draft.simReason);
      default:
        return 0;
    }
  }

  /** Numéro de la ligne concernée par la commande. */
  orderMsisdn(): string {
    if (this.flow() !== 'acquisition') return this.draft.lineMsisdn ?? '';
    const n = this.draft.number;
    return n.mode === 'portabilite' ? n.portedMsisdn : n.msisdn;
  }

  /** Segmentation du client pour le catalogue : BUSINESS pour une entreprise, GP sinon. */
  /** Scoring transmis au catalogue : score vert, orange, rouge → GREEN, ORANGE, RED ; null si le client n'est pas scoré. */
  scoring(): Scoring | null {
    return scoringOf(this.score());
  }

  segmentation(): Segmentation {
    const c = this.customer();
    return c?.type === 'PRO' || !!c?.company?.raisonSociale?.trim() ? 'BUSINESS' : 'GP';
  }

  /** Nom du titulaire : raison sociale d'un client entreprise si elle est renseignée, sinon civilité, prénom et nom. */
  holderName(): string {
    const company = this.customer()?.company?.raisonSociale?.trim();
    if (company) return company;
    const i = this.draft.identity ?? this.customer()?.identity;
    return [i?.civilite, i?.prenom, i?.nom].map((v) => v?.trim()).filter(Boolean).join(' ');
  }
}
