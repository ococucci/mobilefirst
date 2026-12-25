import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Address, ChangeServiceDto, OpenMl, Flow, IbanToken, Identity, ProductRef, SimType, Sponsor } from '../domain/models';
import { APP_CONFIG } from '../config';

/** Corps commun à POST /contracts et POST /orders ; les champs utiles dépendent de la demande. */
export interface OrderRequest {
  flow: Flow;
  customerId: string;
  lineMsisdn?: string | null;
  /** Numéro saisi pour rechercher le client (chiffres seuls), sur tous les parcours ; peut différer de lineMsisdn. */
  searchMsisdn?: string | null;
  holder?: Identity;
  billingAddress?: Address;
  number?:
    | { mode: 'nouveau'; msisdn: string }
    | { mode: 'portabilite'; rio: string; portedMsisdn: string; operator: string; portingDate: string };
  offer?: ProductRef | null;
  /** Remise api-promo advice choisie parmi celles de l'offre (pas Open ML) ; la première par défaut. */
  promo?: ProductRef | null;
  /** Remise Open ML de l'offre, si un sponsor est activé (le serveur la fixe d'après le catalogue). */
  openMl?: OpenMl | null;
  /** Liste complète souhaitée (pour une modification d'options, le serveur calcule ajouts et retraits). */
  options?: ProductRef[];
  /** Modification d'options : ajouts et retraits (recalculés par le serveur). */
  changeService?: ChangeServiceDto | null;
  /** Sponsor Open ML renvoyé par la recherche RHOC (N°, nom, prénom, jeton). */
  openMlSponsor?: Sponsor | null;
  /** Le client accepte les 3 conditions Open ML (ou est titulaire de la ligne du sponsor). */
  openMlConditionsAccepted?: boolean | null;
  sim?: { type: SimType; iccid: string };
  /** Modèle et couleur choisis ; le serveur applique le prix du niveau de l'offre. */
  terminal?: { id: string; colorId: string; imei: string } | null;
  /** Information bancaire tokenisée du mandat (renvoyée par POST /sepa-mandates). */
  ibanToken?: IbanToken | null;
  /** Titulaire du compte bancaire saisi avec l'IBAN (obligatoire avec le mandat SEPA ; peut différer de holder). */
  ibanHolder?: string | null;
  simReason?: string | null;
  contractRef?: string | null;
  contractSigned?: boolean;
  cgvAccepted?: boolean;
  privacyAccepted?: boolean;
}

export interface CreatedOrder {
  orderNumber: string;
  createdAt: string;
  /** Montant à régler en caisse, recalculé par le serveur. */
  cashDue: number;
}

/** Commande : mandat SEPA (api IML), contrat (api EPC, Api-document), commande (api-order) et encaissement (managePayment). */
@Injectable({ providedIn: 'root' })
export class OrderApi {
  private readonly http = inject(HttpClient);
  private readonly api = inject(APP_CONFIG).apiUrl;

  /** Enregistre le mandat SEPA (api IML) et renvoie l'information bancaire tokenisée. */
  storeMandate(holder: string, iban: string): Promise<IbanToken> {
    return firstValueFrom(this.http.post<IbanToken>(`${this.api}/sepa-mandates`, { holder, iban }));
  }

  /** Génère et stocke le contrat ; renvoie son identifiant (contractRef). */
  async generateContract(request: OrderRequest): Promise<string> {
    const res = await firstValueFrom(this.http.post<{ documentId: string }>(`${this.api}/contracts`, request));
    return res.documentId;
  }

  downloadContract(documentId: string): Promise<Blob> {
    return firstValueFrom(this.http.get(`${this.api}/contracts/${documentId}`, { responseType: 'blob' }));
  }

  create(request: OrderRequest): Promise<CreatedOrder> {
    return firstValueFrom(this.http.post<CreatedOrder>(`${this.api}/orders`, request));
  }

  async recordCashPayment(orderNumber: string, amount: number): Promise<string> {
    const res = await firstValueFrom(
      this.http.post<{ reference: string }>(`${this.api}/orders/${orderNumber}/cash-payments`, { amount }),
    );
    return res.reference;
  }
}
