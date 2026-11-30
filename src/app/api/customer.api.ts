import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Address, Customer, Identity, Line, Score } from '../domain/models';
import { digits } from '../domain/rules';
import { APP_CONFIG } from '../config';

/** Client : Party et Préventel, via /customers. Une recherche sans résultat répond 204 (null ici). */
@Injectable({ providedIn: 'root' })
export class CustomerApi {
  private readonly http = inject(HttpClient);
  private readonly api = inject(APP_CONFIG).apiUrl;

  findByMsisdn(msisdn: string): Promise<Customer | null> {
    return firstValueFrom(this.http.get<Customer | null>(`${this.api}/customers`, { params: { msisdn: digits(msisdn) } }));
  }

  /** Recherche d'existence sur nom, prénom, date de naissance et pièce. */
  findExisting(identity: Identity): Promise<Customer | null> {
    return firstValueFrom(this.http.post<Customer | null>(`${this.api}/customers/existence-checks`, { identity }));
  }

  /** Contrôle Préventel puis création avec l'adresse saisie ; pas de client créé si le score est rouge. */
  create(identity: Identity, address: Address): Promise<{ score: Score; customer: Customer | null }> {
    return firstValueFrom(this.http.post<{ score: Score; customer: Customer | null }>(`${this.api}/customers`, { identity, address }));
  }

  /** Étape Client : Préventel est relancé côté serveur si le nom, le prénom ou la date de naissance changent. */
  update(id: string, identity: Identity, address: Address): Promise<{ score: Score; rescored: boolean; customer: Customer }> {
    return firstValueFrom(
      this.http.put<{ score: Score; rescored: boolean; customer: Customer }>(`${this.api}/customers/${id}`, { identity, address }),
    );
  }

  /** Lignes mobiles du client : demandées seulement pour un changement de forfait, d'options ou de SIM. */
  lines(id: string): Promise<Line[]> {
    return firstValueFrom(this.http.get<Line[]>(`${this.api}/customers/${id}/lines`));
  }

  /** Détail d'une ligne du client (offre, mensualité, type de SIM, options), demandé quand la ligne est choisie. */
  line(id: string, msisdn: string): Promise<Line> {
    return firstValueFrom(this.http.get<Line>(`${this.api}/customers/${id}/lines/${encodeURIComponent(msisdn)}`));
  }

  /** Lignes du client ayant une commande en cours (api-order). */
  pendingLines(id: string): Promise<string[]> {
    return firstValueFrom(this.http.get<string[]>(`${this.api}/customers/${id}/pending-lines`));
  }

  /** Re-scoring Préventel d'une ligne Card avant un changement de forfait. */
  async rescoreCardLine(id: string, msisdn: string): Promise<Score> {
    const res = await firstValueFrom(this.http.post<{ score: Score }>(`${this.api}/customers/${id}/lines/${msisdn}/rescoring`, null));
    return res.score;
  }
}
