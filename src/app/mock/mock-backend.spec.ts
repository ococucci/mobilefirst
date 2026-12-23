import { HttpClient, HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';
import { mockBackendInterceptor } from './mock-backend';

describe('bouchons intégrés (mode mock)', () => {
  let http: HttpClient;
  const api = '/api/v1';

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withInterceptors([mockBackendInterceptor]))] });
    http = TestBed.inject(HttpClient);
  });

  it('numéro connu : 200 ; inconnu : 204 (null)', async () => {
    const marie = await firstValueFrom(http.get<{ id: string }>(`${api}/customers`, { params: { msisdn: '0690123456' } }));
    expect(marie.id).toBe('CL-000101');
    expect(await firstValueFrom(http.get(`${api}/customers`, { params: { msisdn: '0690000001' } }))).toBeNull();
  });

  it('offres avec options, option incluse et remises (la première par défaut)', async () => {
    const offers = await firstValueFrom(http.get<{ id: string; promos: { id: string }[]; options: { id: string; included: boolean }[] }[]>(`${api}/catalog/offers`));
    const bl120 = offers.find((o) => o.id === 'bl-120')!;
    expect(bl120.options.find((o) => o.id === 'europe')?.included).toBe(true);
    expect(offers.find((o) => o.id === 'bl-20')?.promos).toEqual([]);
    expect(offers.find((o) => o.id === 'bl-60')?.promos.map((p) => p.id)).toEqual(['promo-10e-6m', 'promo-5e-12m']);
  });

  it('terminal au tarif du niveau de l’offre', async () => {
    type T = { id: string; prices: Record<string, number>; colors: { id: string; label: string }[] };
    const terminals = await firstValueFrom(http.get<T[]>(`${api}/hardware/terminals`));
    expect(terminals.find((t) => t.id === 'ip16-128')?.colors.map((c) => c.label)).toContain('bleu');
    const order = {
      flow: 'acquisition', customerId: 'CL-000101', offer: { id: 'bl-60', bscsId: null, libelle: null }, number: { mode: 'nouveau', msisdn: '0690123480' },
      terminal: { id: 'ip16-128', colorId: 'ip16-128-bleu', imei: '490154203237518' },
    };
    const { documentId } = await firstValueFrom(http.post<{ documentId: string }>(`${api}/contracts`, order));
    const created = await firstValueFrom(
      http.post<{ cashDue: number }>(`${api}/orders`, { ...order, contractRef: documentId, contractSigned: true, cgvAccepted: true, privacyAccepted: true }),
    );
    expect(created.cashDue).toBe(829); // bl-60 est une offre Silver
  });

  it('sponsor Open ML : nom, prénom et jeton RHOC, N° national ou international', async () => {
    type Sponsor = { valid: boolean; msisdn?: string; lastName?: string; firstName?: string; tokenId?: string };
    const found = await firstValueFrom(http.post<Sponsor>(`${api}/open-ml/sponsor-checks`, { sponsor: '590690654321' }));
    expect(found).toMatchObject({ valid: true, msisdn: '0690654321', lastName: 'MARTIN', firstName: 'JULIEN' });
    expect(found.tokenId).toMatch(/^RHOC-/);
    const again = await firstValueFrom(http.post<Sponsor>(`${api}/open-ml/sponsor-checks`, { sponsor: '0690654321' }));
    expect(again.tokenId).not.toBe(found.tokenId);
    expect(await firstValueFrom(http.post<Sponsor>(`${api}/open-ml/sponsor-checks`, { sponsor: '0690000000' }))).toEqual({ valid: false });
  });

  it('portabilité (PNM) : opérateurs, éligibilité du RIO puis jours de portage', async () => {
    const operators = await firstValueFrom(http.get<{ id: string; label: string }[]>(`${api}/catalog/donor-operators`));
    expect(operators).toContainEqual({ id: '03', label: 'Free Caraïbe' });
    type Eligibility = { eligible: boolean; reasons: { code: string }[]; portingDays: string[] };
    const check = (msisdn: string, rio: string, operator: string) =>
      firstValueFrom(http.post<Eligibility>(`${api}/portability/eligibility-checks`, { msisdn, rio, operator }));
    const ok = await check('0690112233', '03P123456ABC', '03');
    expect(ok).toMatchObject({ eligible: true, reasons: [] });
    // Dates de portage seulement pour un numéro portable : jours ouvrés.
    expect(ok.portingDays.length).toBeGreaterThan(30);
    expect(ok.portingDays.every((d) => ![0, 6].includes(new Date(`${d}T12:00:00`).getDay()))).toBe(true);
    const refused = await check('0690000666', '02P123456ABC', '03');
    expect(refused.eligible).toBe(false);
    expect(refused.portingDays).toEqual([]);
    expect(refused.reasons.map((r) => r.code)).toEqual(['RIO_OPD', 'MSISDN_INCONNU']);
  });

  it('eligibleOptions pour une ancienne offre hors catalogue, sans services techniques', async () => {
    const options = await firstValueFrom(http.get<{ id: string; price: number }[]>(`${api}/eligibleOptions/pro-50-ancien`));
    expect(options.map((o) => o.id)).toEqual(['europe', 'tv-gratuite', 'multisim', 'securite']);
    const line = await firstValueFrom(http.get<{ options: string[] }>(`${api}/customers/CL-000201/lines/0690400502`));
    expect(line.options).toContain('service-voix');
  });

  it('mandat SEPA : jeton, banque, agence, BIC et état', async () => {
    const t = await firstValueFrom(http.post<Record<string, string>>(`${api}/sepa-mandates`, { holder: 'Marie Dupont', iban: 'FR76 3000 6000 0112 3456 7890 189' }));
    expect(t).toMatchObject({ codeIban: 'FR76', bankIdentifier: '30006', bankName: 'CREDIT AGRICOLE S A', bankBranchName: 'FRANCE', codeBic: 'AGRIFRPPXXX', status: 'TOKENIZED' });
  });

  it('pays pour la nationalité : id et libellé, triés par libellé', async () => {
    const countries = await firstValueFrom(http.get<{ id: string; label: string }[]>(`${api}/catalog/countries`));
    expect(countries.find((c) => c.id === 'FR')?.label).toBe('France');
    expect(countries[0].label).toBe('Algérie');
  });

  it('mandat SEPA : information bancaire tokenisée', async () => {
    const m = await firstValueFrom(
      http.post<Record<string, string>>(`${api}/sepa-mandates`, { holder: 'Marie Dupont', iban: 'FR76 3000 6000 0112 3456 7890 189' }),
    );
    expect(m['reference']).toBeUndefined();
    expect(m).toMatchObject({ codeIban: 'FR76', bankIdentifier: '30006', bankBranchIdentifier: '00001', ribCheckDigits: '89' });
    expect(m['accountNumber']).toMatch(/^[A-Z]{7}8901$/);
  });

  it('terminaux : tous, avec un prix absent pour les gammes où ils ne sont pas proposés', async () => {
    const terminals = await firstValueFrom(http.get<{ id: string; prices: Record<string, number> }[]>(`${api}/hardware/terminals`));
    const pro = terminals.find((t) => t.id === 'ip15pro-128')!;
    expect(pro.prices['gold']).toBe(869);
    expect(pro.prices['silver']).toBeUndefined();
  });

  it('détail d’une ligne par son N° ; 404 si elle n’appartient pas au client', async () => {
    const line = await firstValueFrom(http.get<{ msisdn: string; options: string[] }>(`${api}/customers/CL-000101/lines/0690550123`));
    expect(line.msisdn).toBe('0690550123');
    expect(Array.isArray(line.options)).toBe(true);
    const error = await firstValueFrom(http.get(`${api}/customers/CL-000101/lines/0690000000`)).catch((e) => e);
    expect(error.status).toBe(404);
  });

  it('offres compatibles avec l’offre actuelle (changement de forfait)', async () => {
    const ids = async (id: string) => (await firstValueFrom(http.get<{ id: string }[]>(`${api}/eligibleOffers/${id}`))).map((o) => o.id);
    const fromBl60 = await ids('bl-60');
    expect(fromBl60).toContain('bl-120');
    expect(fromBl60).not.toContain('bl-60');
    expect(fromBl60).not.toContain('ie-4g');
    expect(await ids('ie-4g')).toContain('home-5g');
  });

  it('options proposées en modification d’options (eligibleOptions)', async () => {
    const ids = (await firstValueFrom(http.get<{ id: string }[]>(`${api}/eligibleOptions/bl-60`))).map((o) => o.id);
    expect(ids).toContain('multisim');
    expect(ids).not.toContain('montre');
  });

  it('complétion d’adresse', async () => {
    const res = await firstValueFrom(http.get<unknown[]>(`${api}/addresses`, { params: { q: 'Flamboyants' } }));
    expect(res.length).toBe(1);
  });

  it('erreur au format ProblemDetail', async () => {
    const error = await firstValueFrom(http.post(`${api}/sepa-mandates`, { holder: '', iban: 'FR00' })).catch((e) => e);
    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect(error.status).toBe(400);
    expect(error.error.errors.map((e: { field: string }) => e.field)).toEqual(['holder', 'iban']);
  });

  it('changement de SIM perdue : frais de 10 € et SIM sortie du stock', async () => {
    const order = { flow: 'sim', customerId: 'CL-000101', lineMsisdn: '0690550123', simReason: 'perte-vol', sim: { type: 'esim', iccid: '8933010000000000035' } };
    const { documentId } = await firstValueFrom(http.post<{ documentId: string }>(`${api}/contracts`, order));
    const created = await firstValueFrom(
      http.post<{ orderNumber: string; cashDue: number }>(`${api}/orders`, { ...order, contractRef: documentId, contractSigned: true, cgvAccepted: true, privacyAccepted: true }),
    );
    expect(created.cashDue).toBe(10);
    const check = await firstValueFrom(http.post<{ result: string }>(`${api}/hardware/iccid-checks`, { iccid: '8933010000000000035' }));
    expect(check.result).toBe('inconnu');
    const pdf = await firstValueFrom(http.get(`${api}/contracts/${documentId}`, { responseType: 'blob' }));
    expect(pdf.type).toBe('application/pdf');
  });
});
