import { describe, expect, it } from 'vitest';
import { Identity, Line, Offer, OfferOption, Terminal } from './models';
import {
  acquisitionCashDue,
  allowedFamilies,
  blockedOptions,
  compatibleOptions,
  customerDataChanged,
  territoireFromCodePostal,
  identityChangeRequiresRescore,
  isOpenMlAvailable,
  nationalNumber,
  catalogArea,
  hasPriceFor,
  isValidIban,
  isValidIccid,
  isValidImei,
  isValidMsisdn,
  changeService,
  optionParameterValues,
  optionParameterErrors,
  optionLabel,
  isValidContactMobile,
  isValidRio,
  monthly,
  oneOffPrice,
  openMlDiscount,
  optionsDiff,
  selectedOptions,
  requiresContract,
  simChangeFee,
  stepsFor,
  terminalBrands,
  terminalPrice,
} from './rules';

const opt = (id: string, price: number, over: Partial<OfferOption> = {}): OfferOption => ({
  id, bscsId: '0', label: id.toUpperCase(), price, included: false, incompatibleOptions: [], ...over,
});

const offer = (over: Partial<Offer> = {}): Offer => ({
  id: 'o', bscsId: '1', family: 'bloque', level: 'silver', label: 'Offre', detail: '', price: 20,
  openMl: { eligible: true, monthlyDiscount: 10 },
  options: [opt('a', 5), opt('b', 3), opt('inc', 0, { label: 'Incluse', included: true })],
  promos: [],
  ...over,
});

const identity: Identity = {
  civilite: 'Mme', nom: 'Dupont', prenom: 'Marie', dateNaissance: '1988-03-14', departementNaissance: '971',
  nationalite: '', pieceType: 'CNI', pieceNumero: '12AB34567', mobileContact: '0690123456', email: 'a@b.fr',
};

describe('score Préventel', () => {
  it('vert : parcours complet', () => expect(allowedFamilies('vert')).toHaveLength(4));
  it('orange : Carte Prépayée uniquement', () => expect(allowedFamilies('orange')).toEqual(['prepaye']));
  it('rouge : aucune vente', () => expect(allowedFamilies('rouge')).toEqual([]));
});

describe('relance de Préventel', () => {
  it('nom, prénom ou date de naissance la relancent', () => {
    expect(identityChangeRequiresRescore(identity, { ...identity, nom: 'Durand' })).toBe(true);
    expect(identityChangeRequiresRescore(identity, { ...identity, prenom: 'Anne' })).toBe(true);
    expect(identityChangeRequiresRescore(identity, { ...identity, dateNaissance: '1990-01-01' })).toBe(true);
  });
  it('les autres champs ne la relancent pas', () => {
    expect(identityChangeRequiresRescore(identity, { ...identity, email: 'x@y.fr', pieceNumero: 'ZZ', nom: ' dupont ' })).toBe(false);
  });
});

describe('étape Client : mise à jour seulement en cas de modification', () => {
  const address = { numeroVoie: '12', nomVoie: 'rue des Flamboyants', codePostal: '97100', commune: 'Basse-Terre', territoire: 'GUADELOUPE', complement: '' };
  const customer = { identity, address };

  it('rien de modifié : pas de mise à jour', () => {
    expect(customerDataChanged(customer, structuredClone(identity), structuredClone(address))).toBe(false);
  });
  it('espaces en début et fin, champ absent ou vide : pas une modification', () => {
    expect(customerDataChanged(customer, { ...identity, email: ' a@b.fr ' }, { ...address, complement: undefined as never })).toBe(false);
  });
  it('identité ou adresse modifiée : mise à jour', () => {
    expect(customerDataChanged(customer, { ...identity, email: 'autre@b.fr' }, address)).toBe(true);
    expect(customerDataChanged(customer, identity, { ...address, complement: 'Bât. B' })).toBe(true);
    expect(customerDataChanged(customer, identity, { ...address, numeroVoie: '3', nomVoie: 'rue Frébault' })).toBe(true);
    expect(customerDataChanged(customer, { ...identity, nom: 'DUPONT' }, address)).toBe(true);
  });
});

describe('territoire déduit du code postal', () => {
  it('Saint-Martin et Saint-Barthélemy avant le reste de la Guadeloupe', () => {
    expect(territoireFromCodePostal('97150')).toBe('ST-MARTIN');
    expect(territoireFromCodePostal('97133')).toBe('ST-BARTHELEMY');
    expect(territoireFromCodePostal('97100')).toBe('GUADELOUPE');
  });
  it('Martinique, Guyane, puis France par défaut', () => {
    expect(territoireFromCodePostal('97200')).toBe('MARTINIQUE');
    expect(territoireFromCodePostal('97300')).toBe('GUYANE FRANCAISE');
    expect(territoireFromCodePostal('75001')).toBe('FRANCE');
    expect(territoireFromCodePostal('97400')).toBe('FRANCE');
  });
  it('sans code postal : vide', () => {
    expect(territoireFromCodePostal('')).toBe('');
    expect(territoireFromCodePostal(undefined)).toBe('');
  });
});

describe('remise Open ML', () => {
  it('N° du sponsor au format national', () => {
    expect(nationalNumber('590690654321')).toBe('0690654321');
    expect(nationalNumber('+590 590 24 02 54')).toBe('0590240254');
    expect(nationalNumber('33612345678')).toBe('0612345678');
    expect(nationalNumber('06 90 65 43 21')).toBe('0690654321');
  });
  it('montant porté par l’offre (5 € en entrée de gamme, 10 € sinon)', () => {
    expect(openMlDiscount(offer({ openMl: { eligible: true, monthlyDiscount: 5 } }))).toBe(5);
    expect(openMlDiscount(offer())).toBe(10);
  });
  it('indisponible pour une offre non éligible et pour une ligne Card', () => {
    expect(isOpenMlAvailable(offer({ family: 'prepaye', openMl: { eligible: false } }))).toBe(false);
    expect(isOpenMlAvailable(offer(), { isCard: true } as Line)).toBe(false);
    expect(isOpenMlAvailable(offer(), { isCard: false } as Line)).toBe(true);
  });
});

describe('paramètres des options', () => {
  const multisim = opt('multisim', 3, { label: 'Multi-SIM', parameters: [{ id: 'NB', description: 'Nombre de cartes', value: 'VF_1', possibleValues: { VF_1: '1 carte', VF_2: '2 cartes' } }] });
  const montre = opt('montre', 5, { label: 'Montre', parameters: [{ id: 'SERIE', description: 'N° de série', value: null, possibleValues: {} }] });
  it('valeur saisie, sinon celle de la ligne, sinon celle du catalogue', () => {
    expect(optionParameterValues(multisim, undefined, undefined)).toEqual({ NB: 'VF_1' });
    expect(optionParameterValues(multisim, undefined, { NB: 'VF_2' })).toEqual({ NB: 'VF_2' });
    expect(optionParameterValues(multisim, { NB: 'VF_1' }, { NB: 'VF_2' })).toEqual({ NB: 'VF_1' });
    expect(optionParameterValues(montre, { SERIE: '  SN-1 ' }, undefined)).toEqual({ SERIE: 'SN-1' });
  });
  it('valeur vide ou hors liste signalée ; valeur par défaut acceptée', () => {
    expect(optionParameterErrors(montre, { SERIE: '' })).toEqual({ SERIE: 'Renseignez « N° de série ».' });
    expect(optionParameterErrors(multisim, { NB: 'VF_9' })).toEqual({ NB: 'Choisissez « Nombre de cartes » dans la liste.' });
    expect(optionParameterErrors(multisim, { NB: 'VF_1' })).toEqual({});
  });
  it('libellé avec la valeur choisie et ChangeServiceDto avec modify', () => {
    expect(optionLabel(multisim, { NB: 'VF_2' })).toBe('Multi-SIM (Nombre de cartes : 2 cartes)');
    const dto = changeService({ added: ['montre'], removed: [], delta: 5 }, { options: [multisim, montre] },
      (id) => (id === 'montre' ? [{ id: 'SERIE', value: 'SN-1' }] : [{ id: 'NB', value: 'VF_2' }]), ['multisim']);
    expect(dto.add[0].parameters).toEqual([{ id: 'SERIE', value: 'SN-1' }]);
    expect(dto.modify).toEqual([{ id: 'multisim', bscsId: '0', libelle: 'Multi-SIM', parameters: [{ id: 'NB', value: 'VF_2' }] }]);
  });
});

describe('ChangeServiceDto', () => {
  it('ajouts et retraits avec identifiant BSCS et libellé ; modify vide', () => {
    const proposed = { options: [opt('a', 5, { bscsId: '301', label: 'A' }), opt('b', 3, { bscsId: '303', label: 'B' })] };
    expect(changeService({ added: ['a'], removed: ['b'], delta: 2 }, proposed)).toEqual({
      add: [{ id: 'a', bscsId: '301', libelle: 'A' }],
      remove: [{ id: 'b', bscsId: '303', libelle: 'B' }],
      modify: [],
    });
    expect(changeService({ added: [], removed: [], delta: 0 }, proposed)).toEqual({ add: [], remove: [], modify: [] });
  });
});

describe('mensualité', () => {
  it('additionne les options payantes, déduit Open ML et applique la remise choisie', () => {
    const promo = { id: 'p', bscsId: '2', label: '−10 € / 6 mois', monthlyDiscount: 10, durationMonths: 6 };
    const b = monthly(offer({ price: 22.99, promos: [promo] }), ['a', 'inc'], true, promo);
    expect(b.total).toBe(17.99);
    expect(b.promo).toEqual({ amount: 10, months: 6, total: 7.99 });
    expect(monthly(offer({ price: 22.99 }), ['a'], true).promo).toBeUndefined();
    expect(monthly(offer({ price: 22.99, promos: [promo] }), ['a'], true, null).promo).toBeUndefined();
  });
  it('la remise ne fait jamais passer la mensualité sous zéro', () => {
    const promo = { id: 'p', bscsId: '2', label: '', monthlyDiscount: 10, durationMonths: 12 };
    expect(monthly(offer({ price: 8, promos: [promo] }), [], false, promo).promo).toEqual({ amount: 10, months: 12, total: 0 });
  });
  it('option incluse toujours active et gratuite, option non proposée ignorée', () => {
    expect(selectedOptions(offer(), ['a', 'x']).map((o) => o.id)).toEqual(['a', 'inc']);
    expect(monthly(offer(), ['x'], false).total).toBe(20);
  });
  it('ne descend jamais sous zéro', () => {
    expect(monthly(offer({ price: 5, openMl: { eligible: true, monthlyDiscount: 5 } }), [], true).total).toBe(0);
  });
});

describe('options incompatibles', () => {
  // c est incompatible avec a (déclaré sur c seulement) ; d est incompatible avec l'option incluse.
  const withRules = offer({
    options: [opt('a', 5), opt('b', 3), opt('c', 9, { incompatibleOptions: ['a'] }), opt('d', 2), opt('inc', 0, { included: true, incompatibleOptions: ['d'] })],
  });

  it('une option active bloque les options incompatibles, dans les deux sens', () => {
    expect([...blockedOptions(withRules, ['a'])]).toEqual([['c', 'A'], ['d', 'INC']]);
    expect([...blockedOptions(withRules, ['c'])]).toEqual([['a', 'C'], ['d', 'INC']]);
  });
  it('une option incluse bloque toujours ses incompatibles', () => {
    expect([...blockedOptions(withRules, [])]).toEqual([['d', 'INC']]);
  });
  it('sans offre, rien n’est bloqué', () => expect(blockedOptions(undefined, ['a']).size).toBe(0));
  it('changement d’offre : on retire les options incompatibles, incluses ou non proposées', () => {
    expect(compatibleOptions(withRules, ['a', 'c', 'b'])).toEqual(['a', 'b']);
    expect(compatibleOptions(withRules, ['d', 'inc', 'x'])).toEqual([]);
  });
});

describe('terminaux', () => {
  const t: Terminal = {
    id: 'ip16', brand: 'APPLE', model: 'iPhone 16', prices: { nonsub: 969, card: 969, silver: 829, gold: 689, elite: 619, platine: 549 },
    colors: [{ id: 'ip16-bleu', label: 'bleu' }, { id: 'ip16-noir', label: 'noir' }],
  };
  it('prix selon le niveau de l’offre', () => {
    expect(terminalPrice(t, offer({ level: 'silver' }))).toBe(829);
    expect(terminalPrice(t, offer({ level: 'gold' }))).toBe(689);
    expect(terminalPrice(t, offer({ level: 'nonsub' }))).toBe(969);
    expect(terminalPrice(t, offer({ level: 'platine' }))).toBe(549);
  });
  it('marques distinctes et triées', () => {
    expect(terminalBrands([{ ...t, brand: 'SAMSUNG' }, t, { ...t, brand: 'ALCATEL' }])).toEqual(['ALCATEL', 'APPLE', 'SAMSUNG']);
  });
});

describe('montants en caisse', () => {
  it('changement de SIM : 10 € pour perte ou vol uniquement', () => {
    expect(simChangeFee('perte-vol')).toBe(10);
    expect(simChangeFee('mobile')).toBe(0);
    expect(simChangeFee(null)).toBe(0);
  });
  it('Carte Prépayée : tarif unique réglé en caisse, hors mensualité', () => {
    const card = offer({ family: 'prepaye', price: 15, options: [] });
    expect(acquisitionCashDue(card, 0)).toBe(15);
    expect(oneOffPrice(card)).toBe(15);
    expect(monthly(card, [], false).total).toBe(0);
    expect(oneOffPrice(offer())).toBe(0);
  });
  it('acquisition : terminal', () => {
    expect(acquisitionCashDue(offer(), 149)).toBe(149);
  });
});

describe('contrat et parcours', () => {
  it('pas de contrat pour une modification d’options', () => {
    expect(requiresContract('options')).toBe(false);
    expect(requiresContract('acquisition')).toBe(true);
    expect(requiresContract('forfait')).toBe(true);
    expect(requiresContract('sim')).toBe(true);
  });
  it('seule l’acquisition a une étape Matériel et paiement', () => {
    expect(stepsFor('acquisition').map((s) => s.label)).toContain('Matériel et paiement');
    for (const flow of ['forfait', 'options', 'sim'] as const) {
      expect(stepsFor(flow).map((s) => s.label)).not.toContain('Matériel et paiement');
    }
  });
  it('différence d’options, sans compter les options incluses', () => {
    expect(optionsDiff(['a'], ['b'], offer())).toEqual({ added: ['b'], removed: ['a'], delta: -2 });
    expect(optionsDiff(['a'], ['a', 'inc'], offer())).toEqual({ added: [], removed: [], delta: 0 });
  });
});

describe('contrôles de saisie', () => {
  it('MSISDN', () => {
    expect(isValidMsisdn('06 90 12 34 56')).toBe(true);
    expect(isValidMsisdn('0590123456')).toBe(false);
    expect(isValidMsisdn('06901234AB')).toBe(false);
  });
  it('mobile de contact : national ou international', () => {
    for (const ok of ['0690585163', '06 90 58 51 63', '590690585163', '+590 690 58 51 63', '00590690585163', '596696123456', '590590882164', '594594123456', '33612345678', '+33 7 12 34 56 78']) {
      expect(isValidContactMobile(ok)).toBe(true);
    }
    for (const ko of ['0590123456', '5906905851', '5906905851634', '59069058516A', '44612345678', '+590-690585163x', '610690585163']) {
      expect(isValidContactMobile(ko)).toBe(false);
    }
  });
  it('RIO', () => {
    expect(isValidRio('01P123456ABC')).toBe(true);
    expect(isValidRio('01X123456ABC')).toBe(false);
    expect(isValidRio('02E123456PU+')).toBe(true);
  });
  it('IBAN (modulo 97)', () => {
    expect(isValidIban('FR76 3000 6000 0112 3456 7890 189')).toBe(true);
    expect(isValidIban('FR76 3000 6000 0112 3456 7890 188')).toBe(false);
  });
  it('ICCID', () => {
    expect(isValidIccid('8933 0100 0000 0000 001')).toBe(true);
    expect(isValidIccid('1234')).toBe(false);
  });
  it('IMEI (Luhn)', () => {
    expect(isValidImei('490154203237518')).toBe(true);
    expect(isValidImei('490154203237519')).toBe(false);
  });
});

describe('terminaux proposés selon la gamme de l’offre', () => {
  const t: Terminal = { id: 'ip', brand: 'APPLE', model: 'iPhone', prices: { gold: 869, platine: 739 }, colors: [] };
  it('seulement si le terminal a un tarif pour la gamme', () => {
    expect(hasPriceFor(t, 'gold')).toBe(true);
    expect(hasPriceFor(t, 'nonsub')).toBe(false);
    expect(hasPriceFor(t, undefined)).toBe(false);
  });
});

describe('territoire attendu par le catalogue', () => {
  it('à partir du territoire de l’adresse', () => {
    expect(catalogArea('GUYANE FRANCAISE')).toBe('GUYANE');
    expect(catalogArea('Martinique')).toBe('MARTINIQUE');
    expect(catalogArea('ST-BARTHELEMY')).toBe('STBARTHELEMY');
    expect(catalogArea('Saint-Barthélemy')).toBe('STBARTHELEMY');
    expect(catalogArea('ST-MARTIN')).toBe('STMARTIN');
    expect(catalogArea('GUADELOUPE')).toBe('GUADELOUPE');
    expect(catalogArea('')).toBe('GUADELOUPE');
    expect(catalogArea(undefined)).toBe('GUADELOUPE');
  });
});
