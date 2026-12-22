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

  it('« Annuler la commande » : absent sur Nouvelle demande, puis réinitialise après confirmation', async () => {
    const { fixture, http } = await start();
    http.expectOne('/actuator/health').flush({ status: 'UP' });
    const el = fixture.nativeElement as HTMLElement;
    const store = TestBed.inject(OrderStore);
    const cancel = () => [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Annuler la commande'));
    expect(cancel()).toBeUndefined();

    store.customer.set({ id: 'CL-1', type: 'GP', identity: {}, lines: [] } as never);
    store.chooseFlow('options');
    store.draft.lineMsisdn = '0690123456';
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
  });
});
