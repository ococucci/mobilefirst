import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ApiErrors, apiErrorInterceptor } from './api/api-base';
import { App } from './app';
import { APP_CONFIG, normalize } from './config';
import { OrderStore } from './store/order.store';

describe('App', () => {
  const start = async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideHttpClient(withInterceptors([apiErrorInterceptor])),
        provideHttpClientTesting(),
        { provide: APP_CONFIG, useValue: normalize({ backend: 'api', apiUrl: '/api/v1' }) },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    return { fixture, http: TestBed.inject(HttpTestingController), errors: TestBed.inject(ApiErrors) };
  };

  it('affiche l’écran d’identification et vérifie le backend (Actuator), sans charger le catalogue', async () => {
    const { fixture, http, errors } = await start();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.brand')?.textContent).toContain('Orange Order First');
    expect(el.querySelector('h1')?.textContent).toContain('Nouvelle demande');
    http.expectOne('/actuator/health').flush({ status: 'UP' });
    http.expectNone('/api/v1/catalog/offers');
    http.verify();
    await fixture.whenStable();
    expect(errors.message()).toBeNull();
  });

  it('backend injoignable ou DOWN : bandeau d’erreur', async () => {
    const { fixture, http, errors } = await start();
    http.expectOne('/actuator/health').flush({ status: 'DOWN' }, { status: 503, statusText: 'Service Unavailable' });
    await fixture.whenStable();
    expect(errors.message()).toContain('injoignable');
  });

  it('« Annuler la commande » : sur Nouvelle demande seulement une fois la demande choisie, puis réinitialise', async () => {
    const { fixture, http } = await start();
    http.expectOne('/actuator/health').flush({ status: 'UP' });
    const el = fixture.nativeElement as HTMLElement;
    const store = TestBed.inject(OrderStore);
    const cancel = () => [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Annuler la commande'));
    expect(cancel()).toBeUndefined();

    // Client trouvé par la recherche, sans demande choisie : pas de commande à annuler.
    store.customer.set({ id: 'CL-1', type: 'GP', identity: {}, lines: [] } as never);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(cancel()).toBeUndefined();
    store.chooseFlow('options');
    store.draft.lineMsisdn = '0690123456';
    // Retour sur Nouvelle demande avec une commande en cours : le bouton est proposé.
    await fixture.whenStable();
    fixture.detectChanges();
    expect(store.screen()).toBe('identification');
    expect(cancel()).toBeDefined();
    store.go('demande');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(cancel()).toBeDefined();

    const button = (text: string) => [...el.querySelectorAll('.modal button')].find((x) => x.textContent?.includes(text)) as HTMLButtonElement;
    cancel()!.click();
    fixture.detectChanges();
    expect(el.querySelector('.modal h2')?.textContent).toContain('Annuler la commande ?');
    button('Reprendre la commande').click();
    fixture.detectChanges();
    expect(el.querySelector('.modal')).toBeNull();
    expect(store.screen()).toBe('demande');
    expect(store.draft.lineMsisdn).toBe('0690123456');

    cancel()!.click();
    fixture.detectChanges();
    button('Annuler la commande').click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(store.screen()).toBe('identification');
    expect(store.customer()).toBeNull();
    expect(store.draft.lineMsisdn).toBeNull();
    expect(el.querySelector('h1')?.textContent).toContain('Nouvelle demande');
    expect(cancel()).toBeUndefined();
  });

  it('annuler depuis Nouvelle demande : le client affiché disparaît, Continuer n’est plus possible', async () => {
    const { fixture, http } = await start();
    http.expectOne('/actuator/health').flush({ status: 'UP' });
    const el = fixture.nativeElement as HTMLElement;
    const store = TestBed.inject(OrderStore);
    const input = el.querySelector('#msisdn') as HTMLInputElement;
    input.value = '0690123456';
    input.dispatchEvent(new Event('input'));
    [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Rechercher le client'))!.click();
    http.expectOne((r) => r.url.endsWith('/customers')).flush({
      id: 'CL-1', type: 'GP', score: 'vert', lines: [],
      identity: { civilite: 'Mme', nom: 'Test', prenom: 'Anne', dateNaissance: '1980-01-01', pieceType: 'CNI', pieceNumero: '12AB34567' },
      address: { numeroVoie: '1', nomVoie: 'rue A', codePostal: '97100', commune: 'Basse-Terre', territoire: 'GUADELOUPE', complement: '' },
    });
    await fixture.whenStable();
    // Commande commencée puis retour sur Nouvelle demande.
    store.chooseFlow('forfait');
    store.go('demande');
    await fixture.whenStable();
    store.go('identification');
    await fixture.whenStable();
    fixture.detectChanges();
    const continuer = () => [...el.querySelectorAll('app-page button')].find((b) => b.textContent?.trim().startsWith('Continuer')) as HTMLButtonElement;
    expect(continuer().disabled).toBe(false);

    [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Annuler la commande'))!.click();
    fixture.detectChanges();
    [...el.querySelectorAll('.modal button')].find((b) => b.textContent?.includes('Annuler la commande'))!.dispatchEvent(new Event('click'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(store.customer()).toBeNull();
    expect(el.textContent).not.toContain('Client connu');
    expect((el.querySelector('#msisdn') as HTMLInputElement).value).toBe('');
    expect(continuer().disabled).toBe(true);
  });

  it('nouvelle recherche sur un autre client : la commande en cours est réinitialisée ; même client : elle est gardée', async () => {
    const { fixture, http } = await start();
    http.expectOne('/actuator/health').flush({ status: 'UP' });
    const el = fixture.nativeElement as HTMLElement;
    const store = TestBed.inject(OrderStore);
    const client = (id: string) => ({
      id, type: 'GP', score: 'vert',
      identity: { civilite: 'Mme', nom: id, prenom: 'Test', dateNaissance: '1980-01-01', pieceType: 'CNI', pieceNumero: '12AB34567' },
      address: { numeroVoie: '1', nomVoie: 'rue A', codePostal: '97100', commune: 'Basse-Terre', territoire: 'GUADELOUPE', complement: '' },
    });
    const search = async (msisdn: string, id: string) => {
      const input = el.querySelector('#msisdn') as HTMLInputElement;
      input.value = msisdn;
      input.dispatchEvent(new Event('input'));
      [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Rechercher le client'))!.click();
      http.expectOne((r) => r.url.endsWith('/customers') && r.params.get('msisdn') === msisdn).flush(client(id));
      await fixture.whenStable();
    };

    // Commande en cours pour CL-1 : changement de forfait, offre choisie.
    await search('0690123456', 'CL-1');
    store.chooseFlow('forfait');
    store.draft.offerId = 'bl-60';

    // Même client : rien n'est perdu.
    await search('0690123456', 'CL-1');
    expect(store.flow()).toBe('forfait');
    expect(store.draft.offerId).toBe('bl-60');

    // Autre client : la commande repart de zéro.
    await search('0690400500', 'CL-2');
    expect(store.customer()?.id).toBe('CL-2');
    expect(store.flow()).toBeNull();
    expect(store.draft.offerId).toBeNull();
  });
});
