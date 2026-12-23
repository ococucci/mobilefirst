import { formatBank, formatTokenAccount } from './format';
import { describe, expect, it } from 'vitest';
import { Identity } from './models';
import { identityErrors, isValidPieceNumber, numberErrors, sepaErrors, sponsorConditionsError, sponsorError, terminalErrors } from './validation';

const today = '2026-10-29';
const id: Identity = {
  civilite: 'Mme', nom: 'Dupont', prenom: 'Marie', dateNaissance: '1988-03-14', departementNaissance: '971 · Guadeloupe',
  nationalite: '', pieceType: 'CNI', pieceNumero: '12AB34567', mobileContact: '0690123456', email: 'a@b.fr',
};

describe('identité', () => {
  it('aucune erreur pour une identité complète', () => expect(identityErrors(id, true, today)).toEqual({}));
  it('département de naissance facultatif, en saisie libre', () => {
    expect(identityErrors({ ...id, departementNaissance: '' }, true, today)).toEqual({});
    expect(identityErrors({ ...id, departementNaissance: '971' }, true, today)).toEqual({});
  });
  it('champs obligatoires', () => {
    const e = identityErrors({ ...id, nom: ' ', prenom: '', dateNaissance: '', pieceNumero: '' }, false, today);
    expect(Object.keys(e).sort()).toEqual(['dateNaissance', 'nom', 'pieceNumero', 'prenom']);
  });
  it('date de naissance dans le futur', () => expect(identityErrors({ ...id, dateNaissance: '2030-01-01' }, false, today).dateNaissance).toBeTruthy());
  it('les champs complets ne sont contrôlés qu’en mode complet', () => {
    const partial = { ...id, mobileContact: '', email: 'x' };
    expect(identityErrors(partial, false, today)).toEqual({});
    expect(Object.keys(identityErrors(partial, true, today)).sort()).toEqual(['email', 'mobileContact']);
  });
  it('n° de pièce : 9 ou 12 caractères', () => {
    expect(isValidPieceNumber('12AB34567')).toBe(true);
    expect(isValidPieceNumber('880692310285')).toBe(true);
    expect(isValidPieceNumber('X1')).toBe(false);
  });
});

describe('numéro d’appel', () => {
  const n = { mode: 'portabilite' as const, msisdn: '', rio: '01P123456ABC', portedMsisdn: '0690112233', operator: '03', portingDate: today };
  it('portabilité complète', () => expect(numberErrors(n, today)).toEqual({}));
  it('portabilité : quatre champs obligatoires', () => {
    expect(Object.keys(numberErrors({ ...n, rio: '', portedMsisdn: '', operator: '', portingDate: '' }, today))).toHaveLength(4);
  });
  it('date de portage passée', () => expect(numberErrors({ ...n, portingDate: '2026-10-28' }, today).portingDate).toBeTruthy());
  it('date de portage hors des jours proposés par PNM', () => {
    expect(numberErrors(n, today, [n.portingDate])).toEqual({});
    expect(numberErrors(n, today, ['2026-12-31']).portingDate).toContain('choisissez un jour proposé');
  });
  it('nouveau numéro à choisir', () => expect(numberErrors({ ...n, mode: 'nouveau' }, today).msisdn).toBeTruthy());
});

describe('Open ML, terminal et SEPA', () => {
  it('sponsor', () => {
    expect(sponsorError(false, '', null)).toBeNull();
    expect(sponsorError(true, '', null)).toContain('Saisissez');
    expect(sponsorError(true, '0690654321', null)).toContain('loupe');
    expect(sponsorError(true, '0690654321', false)).toContain('non reconnu');
    expect(sponsorError(true, '0690654321', true)).toBeNull();
  });
  it('3 conditions Open ML à accepter une fois le sponsor trouvé', () => {
    expect(sponsorConditionsError(true, true, false)).toContain('3 conditions');
    expect(sponsorConditionsError(true, true, true)).toBeNull();
    expect(sponsorConditionsError(true, null, false)).toBeNull();
    expect(sponsorConditionsError(false, true, false)).toBeNull();
  });
  it('terminal', () => {
    const t = { withTerminal: true, terminalBrand: 'APPLE', terminalId: 'ip16-128', terminalColorId: 'ip16-128-bleu', imei: '490154203237518' };
    expect(terminalErrors({ ...t, withTerminal: false, terminalBrand: '', imei: '' })).toEqual({});
    expect(terminalErrors(t)).toEqual({});
    expect(Object.keys(terminalErrors({ ...t, terminalBrand: '', imei: '123' }))).toEqual(['terminalBrand', 'imei']);
    expect(Object.keys(terminalErrors({ ...t, terminalId: '' }))).toEqual(['terminalId']);
    expect(Object.keys(terminalErrors({ ...t, terminalColorId: '' }))).toEqual(['terminalColorId']);
  });
  it('SEPA', () => {
    expect(sepaErrors('Marie Dupont', 'FR76 3000 6000 0112 3456 7890 189')).toEqual({});
    expect(Object.keys(sepaErrors('', 'FR00'))).toEqual(['holder', 'iban']);
  });
});

describe('affichage du compte tokenisé', () => {
  it('compte masqué et banque', () => {
    const t = { codeIban: 'FR79', bankIdentifier: '30006', bankBranchIdentifier: '00148', accountNumber: 'YZPWWLX8901' };
    expect(formatTokenAccount(t)).toBe('FR79 30006 00148 ••••8901');
    expect(formatBank({ bankName: 'CREDIT AGRICOLE S A', bankBranchName: 'FRANCE', codeBic: 'AGRIFRPPXXX' })).toBe('CREDIT AGRICOLE S A · agence FRANCE · BIC AGRIFRPPXXX');
    expect(formatBank({ bankName: 'BANQUE 12345', bankBranchName: null, codeBic: null })).toBe('BANQUE 12345');
  });
});

describe('identité renvoyée par le SI avec des champs null', () => {
  it('les champs absents sont signalés au lieu de faire planter le contrôle', () => {
    const fromSi = { civilite: 'Mme', nom: 'Dupont', prenom: null, dateNaissance: '1988-03-14', departementNaissance: null, nationalite: null,
      pieceType: 'CNI', pieceNumero: '12AB34567', mobileContact: null, email: null } as never;
    const e = identityErrors(fromSi, true, '2026-12-23');
    expect(Object.keys(e).sort()).toEqual(['email', 'mobileContact', 'prenom']);
  });
});
