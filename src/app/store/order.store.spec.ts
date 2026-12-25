import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { OrderStore } from './order.store';

/** Laisse les promesses en attente se résoudre (réponses HTTP simulées). */
const settle = () => new Promise((r) => setTimeout(r));

describe('OrderStore : appels faits une seule fois par commande', () => {
  let store: OrderStore;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    store = TestBed.inject(OrderStore);
    http = TestBed.inject(HttpTestingController);
  });

  it('détail de la ligne choisie : un seul appel par ligne, utilisé à la place du résumé', async () => {
    store.customer.set({ id: 'CL-1' } as never);
    store.lines.set([{ msisdn: '0690550123', offerId: '', offerLabel: 'résumé', monthlyPrice: null, isCard: false, simType: 'physique', options: [] }]);
    store.draft.lineMsisdn = '0690550123';
    expect(store.selectedLine()?.offerLabel).toBe('résumé');

    const first = store.loadLineDetail('0690550123');
    const second = store.loadLineDetail('0690550123');
    http.expectOne('/api/v1/customers/CL-1/lines/0690550123')
      .flush({ msisdn: '0690550123', offerId: 'bl-60', offerLabel: 'Forfait bloqué 60 Go', monthlyPrice: 22.99, isCard: false, simType: 'esim', options: ['multisim'] });
    await Promise.all([first, second]);

    expect(store.selectedLine()?.options).toEqual(['multisim']);
    expect(store.selectedLine()?.offerId).toBe('bl-60');
    await store.loadLineDetail('0690550123');
    http.expectNone((r) => r.url.includes('/lines/'));
  });

  it('modification d’options : options d’eligibleOptions, même pour une offre hors catalogue ; services techniques ignorés', async () => {
    store.chooseFlow('options');
    store.customer.set({ id: 'CL-1' } as never);
    store.lines.set([{ msisdn: '0690400502', offerId: 'pro-50-ancien', offerLabel: 'Ancienne offre', monthlyPrice: 27.99, isCard: false,
      simType: 'physique', options: ['tv-gratuite', 'multisim', 'service-voix'] }]);
    store.draft.lineMsisdn = '0690400502';
    const option = (id: string, price: number) => ({ id, bscsId: null, label: id, price, included: false, incompatibleOptions: [] });
    const load = store.loadEligibleOptions();
    http.expectOne('/api/v1/eligibleOptions/pro-50-ancien?territoire=GUADELOUPE&segmentation=GP').flush([option('tv-gratuite', 0), option('multisim', 4), option('securite', 2)]);
    await load;

    // Aucun appel au catalogue : l'offre n'y est plus.
    http.expectNone((r) => r.url.includes('/catalog/offers'));
    expect(store.optionsOffer()?.options.map((o) => o.id)).toEqual(['tv-gratuite', 'multisim', 'securite']);
    // Le client garde TV Everywhere et ses services techniques, retire Multi-SIM et ajoute Sécurité.
    store.draft.options = ['tv-gratuite', 'service-voix', 'securite'];
    expect(store.optionsChange()).toEqual({ added: ['securite'], removed: ['multisim'], delta: -2 });
  });

  it('remise : la première de l’offre par défaut, sinon celle choisie ; aucune si l’offre n’en a pas', () => {
    const promo = (id: string, monthlyDiscount: number) => ({ id, bscsId: null, label: id, monthlyDiscount, durationMonths: 6 });
    store.offers.set([
      { id: 'o1', price: 20, options: [], promos: [promo('p10', 10), promo('p5', 5)], openMl: { eligible: false } },
      { id: 'o2', price: 20, options: [], promos: [], openMl: { eligible: false } },
    ] as never);
    store.draft.offerId = 'o1';
    expect(store.selectedPromo()?.id).toBe('p10');
    expect(store.breakdown()?.promo?.total).toBe(10);
    store.draft.promoId = 'p5';
    expect(store.selectedPromo()?.id).toBe('p5');
    expect(store.breakdown()?.promo?.total).toBe(15);
    store.draft.offerId = 'o2';
    expect(store.selectedPromo()).toBeNull();
  });

  it('nom du titulaire : raison sociale si renseignée, sinon civilité, prénom et nom (jamais « null »)', () => {
    store.draft.identity = { civilite: 'Mme', prenom: 'Marie', nom: 'Dupont' } as never;
    store.customer.set({ id: 'CL-1', company: { raisonSociale: null, siren: null, siret: null } } as never);
    expect(store.holderName()).toBe('Mme Marie Dupont');
    store.customer.set({ id: 'CL-2', company: { raisonSociale: 'Boulangerie des Îles' } } as never);
    expect(store.holderName()).toBe('Boulangerie des Îles');
    store.customer.set({ id: 'CL-3' } as never);
    store.draft.identity = { civilite: null, prenom: 'Luc', nom: 'Bernard' } as never;
    expect(store.holderName()).toBe('Luc Bernard');
  });

  it('catalogue : segmentation BUSINESS pour une entreprise, GP sinon ; nouvel appel si elle change', async () => {
    store.customer.set({ id: 'CL-201', type: 'PRO', company: { raisonSociale: 'Boulangerie des Îles' } } as never);
    expect(store.segmentation()).toBe('BUSINESS');
    const pro = store.loadCatalog();
    http.expectOne('/api/v1/catalog/offers?territoire=GUADELOUPE&segmentation=BUSINESS').flush([{ id: 'p1' }]);
    await pro;
    store.customer.set({ id: 'CL-101', type: 'GP', company: { raisonSociale: null } } as never);
    expect(store.segmentation()).toBe('GP');
    const gp = store.loadCatalog();
    http.expectOne('/api/v1/catalog/offers?territoire=GUADELOUPE&segmentation=GP').flush([{ id: 'g1' }]);
    await gp;
  });

  it('catalogue et offres compatibles : scoring envoyé (vert → GREEN, orange → ORANGE) ; nouvel appel s’il change', async () => {
    store.customer.set({ id: 'CL-101', type: 'GP', company: { raisonSociale: null } } as never);
    store.score.set('orange');
    expect(store.scoring()).toBe('ORANGE');
    const orange = store.loadCatalog();
    http.expectOne('/api/v1/catalog/offers?territoire=GUADELOUPE&segmentation=GP&scoring=ORANGE').flush([{ id: 'o1' }]);
    await orange;
    store.score.set('vert');
    const vert = store.loadCatalog();
    http.expectOne('/api/v1/catalog/offers?territoire=GUADELOUPE&segmentation=GP&scoring=GREEN').flush([{ id: 'v1' }]);
    await vert;
    store.lines.set([{ msisdn: '0690123456', offerId: 'bl-20', offerLabel: 'Forfait bloqué 20 Go', monthlyPrice: 15.99, isCard: false,
      simType: 'physique', options: [] }]);
    store.draft.lineMsisdn = '0690123456';
    const eligible = store.loadEligibleOffers();
    http.expectOne('/api/v1/eligibleOffers/bl-20?territoire=GUADELOUPE&segmentation=GP&scoring=GREEN').flush([]);
    await eligible;
  });

  it('client du SI avec des champs null : identité et adresse sans null dans la commande', () => {
    store.identify({ id: 'CL-9', type: 'GP', identity: { civilite: 'Mme', nom: 'Dupont', prenom: 'Marie', email: null, mobileContact: null },
      address: { numeroVoie: null, nomVoie: 'DE PLIANE', codePostal: '97190', commune: 'LE GOSIER', territoire: null, complement: null } } as never,
      'connu' as never, 'vert');
    expect(store.draft.identity.email).toBe('');
    expect(store.draft.identity.mobileContact).toBe('');
    expect(store.draft.identity.pieceNumero).toBe('');
    expect(store.draft.address.numeroVoie).toBe('');
    expect(store.draft.address.complement).toBe('');
    expect(store.draft.address.territoire).toBe('GUADELOUPE');
  });

  it('paramètres d’options : à renseigner, et changement de valeur sur la ligne = option modifiée', async () => {
    store.chooseFlow('options');
    store.customer.set({ id: 'CL-1' } as never);
    store.lines.set([{ msisdn: '0690400503', offerId: 'nb-100', offerLabel: 'Forfait 100 Go', monthlyPrice: 24.99, isCard: false,
      simType: 'physique', options: ['multisim'], optionParameters: { multisim: { NB: 'VF_2' } } }]);
    store.draft.lineMsisdn = '0690400503';
    store.draft.options = ['multisim'];
    const multisim = { id: 'multisim', bscsId: '303', label: 'Multi-SIM', price: 3, included: false, incompatibleOptions: [],
      parameters: [{ id: 'NB', description: 'Nombre de cartes', value: 'VF_1', possibleValues: { VF_1: '1 carte', VF_2: '2 cartes' } }] };
    const montre = { id: 'montre', bscsId: '304', label: 'Montre', price: 5, included: false, incompatibleOptions: [],
      parameters: [{ id: 'SERIE', description: 'N° de série', value: null, possibleValues: {} }] };
    const load = store.loadEligibleOptions();
    http.expectOne((r) => r.url.endsWith('/eligibleOptions/nb-100')).flush([multisim, montre]);
    await load;

    // Valeur de la ligne (2 cartes) reprise : pas de modification.
    expect(store.optionValues(multisim)).toEqual({ NB: 'VF_2' });
    expect(store.modifiedOptions()).toEqual([]);
    // Passage à 1 carte : option modifiée.
    store.setOptionParameter('multisim', 'NB', 'VF_1');
    expect(store.modifiedOptions()).toEqual(['multisim']);
    // Montre ajoutée sans son numéro de série : paramètre à renseigner.
    store.draft.options = ['multisim', 'montre'];
    expect(store.optionsWithParameterErrors()).toEqual(['montre']);
    store.setOptionParameter('montre', 'SERIE', 'SN-1');
    expect(store.optionsWithParameterErrors()).toEqual([]);
  });

  it('paramètre en saisie libre : valeur changée = option modifiée ; champ vidé = à renseigner, pas l’ancienne valeur', async () => {
    store.chooseFlow('options');
    store.customer.set({ id: 'CL-1' } as never);
    store.lines.set([{ msisdn: '0690400504', offerId: 'nb-100', offerLabel: 'Forfait 100 Go', monthlyPrice: 24.99, isCard: false,
      simType: 'physique', options: ['montre'], optionParameters: { montre: { SERIE: 'SN-OLD' } } }]);
    store.draft.lineMsisdn = '0690400504';
    store.draft.options = ['montre'];
    const montre = { id: 'montre', bscsId: '304', label: 'Montre', price: 5, included: false, incompatibleOptions: [],
      parameters: [{ id: 'SERIE', description: 'N° de série', value: null, possibleValues: {} }] };
    const load = store.loadEligibleOptions();
    http.expectOne((r) => r.url.endsWith('/eligibleOptions/nb-100')).flush([montre]);
    await load;

    expect(store.optionValues(montre)).toEqual({ SERIE: 'SN-OLD' });
    expect(store.modifiedOptions()).toEqual([]);
    store.setOptionParameter('montre', 'SERIE', 'SN-NEW');
    expect(store.modifiedOptions()).toEqual(['montre']);
    // Champ vidé par le conseiller : il reste vide (à renseigner), il ne reprend pas la valeur de la ligne.
    store.setOptionParameter('montre', 'SERIE', '');
    expect(store.optionValues(montre)).toEqual({ SERIE: '' });
    expect(store.optionsWithParameterErrors()).toEqual(['montre']);
    // Retour à la valeur de la ligne : plus de modification.
    store.setOptionParameter('montre', 'SERIE', 'SN-OLD');
    expect(store.modifiedOptions()).toEqual([]);
  });

  it('catalogue, terminaux et numéros : un seul appel, même au retour sur l’écran', async () => {
    const first = store.loadCatalog();
    http.expectOne('/api/v1/catalog/offers?territoire=GUADELOUPE&segmentation=GP').flush([{ id: 'o1' }]);
    expect(await first).toBe(true);
    expect(await store.loadCatalog()).toBe(false);
    http.expectNone((r) => r.url.endsWith('/catalog/offers'));
    expect(store.offers().map((o) => o.id)).toEqual(['o1']);

    const terminals = store.loadTerminals();
    http.expectOne('/api/v1/hardware/terminals').flush([]);
    await terminals;
    await store.loadTerminals();
    http.expectNone('/api/v1/hardware/terminals');

    const numbers = store.loadNumbers();
    http.expectOne('/api/v1/numbers/available').flush(['0690123480']);
    await numbers;
    await store.loadNumbers();
    http.expectNone('/api/v1/numbers/available');
    expect(store.availableNumbers()).toEqual(['0690123480']);
    http.verify();
  });

  it('catalogue : territoire de l’adresse converti pour le catalogue (GUADELOUPE par défaut), nouvel appel s’il change', async () => {
    Object.assign(store.draft.address, { codePostal: '97200', territoire: 'MARTINIQUE' });
    const first = store.loadCatalog();
    http.expectOne('/api/v1/catalog/offers?territoire=MARTINIQUE&segmentation=GP').flush([{ id: 'm1' }]);
    await first;
    await store.loadCatalog();
    http.expectNone((r) => r.url.endsWith('/catalog/offers'));

    // Adresse modifiée (autre territoire) : le catalogue est redemandé.
    Object.assign(store.draft.address, { codePostal: '97150', territoire: '' });
    const second = store.loadCatalog();
    http.expectOne('/api/v1/catalog/offers?territoire=STMARTIN&segmentation=GP').flush([{ id: 's1' }]);
    expect(await second).toBe(true);
    expect(store.offers().map((o) => o.id)).toEqual(['s1']);
    http.verify();
  });

  it('deux demandes simultanées partagent le même appel', async () => {
    const a = store.loadCatalog();
    const b = store.loadCatalog();
    http.expectOne('/api/v1/catalog/offers?territoire=GUADELOUPE&segmentation=GP').flush([]);
    expect(await Promise.all([a, b])).toEqual([true, false]);
    http.verify();
  });

  it('nouvelle commande (reset) : les données sont oubliées et rappelées', async () => {
    const first = store.loadNumbers();
    http.expectOne('/api/v1/numbers/available').flush(['0690123480']);
    await first;
    store.reset();
    expect(store.availableNumbers()).toEqual([]);
    const again = store.loadNumbers();
    http.expectOne('/api/v1/numbers/available').flush(['0690123481']);
    expect(await again).toBe(true);
    expect(store.availableNumbers()).toEqual(['0690123481']);
    http.verify();
  });

  it('une réponse arrivée après reset est ignorée', async () => {
    const stale = store.loadCatalog();
    store.reset();
    http.expectOne('/api/v1/catalog/offers?territoire=GUADELOUPE&segmentation=GP').flush([{ id: 'ancien' }]);
    await stale;
    expect(store.offers()).toEqual([]);
  });

  it('un appel en échec pourra être relancé', async () => {
    const failed = store.loadTerminals().catch((e) => e);
    http.expectOne('/api/v1/hardware/terminals').flush(null, { status: 503, statusText: 'Unavailable' });
    expect(await failed).toBeTruthy();
    await settle();
    const retry = store.loadTerminals();
    http.expectOne('/api/v1/hardware/terminals').flush([]);
    expect(await retry).toBe(true);
    http.verify();
  });

  describe('lignes du client', () => {
    const customer = (id: string) => ({ id, type: 'GP', identity: {}, address: {}, score: 'vert' }) as never;
    const flushLines = (id: string, lines: unknown[], pending: string[] = []) => {
      http.expectOne(`/api/v1/customers/${id}/lines`).flush(lines);
      http.expectOne(`/api/v1/customers/${id}/pending-lines`).flush(pending);
    };

    it('demandées une seule fois tant que l’on reste sur le même client', async () => {
      store.identify(customer('CL-1'), 'connu', 'vert');
      expect(store.lines()).toBeNull();
      const first = store.loadLines();
      flushLines('CL-1', [{ msisdn: '0690123456' }], ['0690123456']);
      expect((await first).length).toBe(1);
      expect(store.pendingLines()).toEqual(['0690123456']);

      await store.loadLines();
      // Même client, à nouveau identifié (retour à l'identification) : pas de nouvel appel.
      store.identify(customer('CL-1'), 'connu', 'vert');
      await store.loadLines();
      http.expectNone('/api/v1/customers/CL-1/lines');
      expect(store.lines()?.length).toBe(1);
      http.verify();
    });

    it('autre client ou nouvelle commande : les lignes sont oubliées et redemandées', async () => {
      store.identify(customer('CL-1'), 'connu', 'vert');
      const first = store.loadLines();
      flushLines('CL-1', [{ msisdn: '0690123456' }]);
      await first;

      store.identify(customer('CL-2'), 'connu', 'vert');
      expect(store.lines()).toBeNull();
      const second = store.loadLines();
      flushLines('CL-2', []);
      expect(await second).toEqual([]);

      store.reset();
      store.identify(customer('CL-2'), 'connu', 'vert');
      const third = store.loadLines();
      flushLines('CL-2', []);
      await third;
      http.verify();
    });

    it('une réponse pour un client qui n’est plus le client courant est ignorée', async () => {
      store.identify(customer('CL-1'), 'connu', 'vert');
      const stale = store.loadLines();
      store.identify(customer('CL-2'), 'connu', 'vert');
      flushLines('CL-1', [{ msisdn: '0690123456' }]);
      await stale;
      expect(store.lines()).toBeNull();
    });
  });
});
