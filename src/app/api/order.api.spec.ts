import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../config';
import { OrderApi } from './order.api';

describe('OrderApi.downloadContract', () => {
  let api: OrderApi;
  let http: HttpTestingController;
  const url = '/api/v1/contracts/DOC-1';
  const pdf = new Blob(['%PDF'], { type: 'application/pdf' });

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(),
        { provide: APP_CONFIG, useValue: { backend: 'api', apiUrl: '/api/v1', contractDownloadDelaysMs: [500, 1000] } }],
    });
    api = TestBed.inject(OrderApi);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => vi.useRealTimers());

  it('attend avant le premier appel, puis réessaie tant que le document est absent', async () => {
    const result = api.downloadContract('DOC-1');
    await vi.advanceTimersByTimeAsync(499);
    http.expectNone(url);
    await vi.advanceTimersByTimeAsync(1);
    http.expectOne(url).flush(new Blob(['nf']), { status: 404, statusText: 'Not Found' });
    await vi.advanceTimersByTimeAsync(1000);
    http.expectOne(url).flush(pdf);
    expect((await result).size).toBe(4);
  });

  it('abandonne après la dernière tentative ; une erreur 403 est renvoyée sans nouvel essai', async () => {
    const missing = api.downloadContract('DOC-1');
    const failure = expect(missing).rejects.toMatchObject({ status: 503 });
    await vi.advanceTimersByTimeAsync(500);
    http.expectOne(url).flush(new Blob(['x']), { status: 503, statusText: 'Unavailable' });
    await vi.advanceTimersByTimeAsync(1000);
    http.expectOne(url).flush(new Blob(['x']), { status: 503, statusText: 'Unavailable' });
    await failure;

    const forbidden = api.downloadContract('DOC-1');
    const refused = expect(forbidden).rejects.toMatchObject({ status: 403 });
    await vi.advanceTimersByTimeAsync(500);
    http.expectOne(url).flush(new Blob(['x']), { status: 403, statusText: 'Forbidden' });
    await refused;
    await vi.advanceTimersByTimeAsync(2000);
    http.verify();
  });
});
