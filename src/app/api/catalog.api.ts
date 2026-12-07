import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Country, DonorOperator, Offer, OfferOption, PortabilityEligibility } from '../domain/models';
import { APP_CONFIG } from '../config';

/** Résultat de la recherche du sponsor Open ML (api RHOC). */
export interface SponsorResult {
  valid: boolean;
  /** N° du sponsor au format national. */
  msisdn?: string | null;
  lastName?: string | null;
  firstName?: string | null;
  /** Jeton RHOC de la vérification, à renvoyer avec la commande. */
  tokenId?: string | null;
}

/** Catalogue (Castor et promo advice), numéros disponibles (api ressource), Open ML (api RHOC) et pays. */
@Injectable({ providedIn: 'root' })
export class CatalogApi {
  private readonly http = inject(HttpClient);
  private readonly api = inject(APP_CONFIG).apiUrl;

  /** Offres avec, pour chacune, ses options, ses remises (appliquées automatiquement) et l'éligibilité Open ML. */
  /** Offres vendables sur le territoire de l'adresse du client (toutes si le territoire n'est pas connu). */
  offers(territoire?: string): Promise<Offer[]> {
    const params: Record<string, string> = territoire ? { territoire } : {};
    return firstValueFrom(this.http.get<Offer[]>(`${this.api}/catalog/offers`, { params }));
  }

  /** Offres compatibles avec l'offre actuelle d'une ligne (changement de forfait), vendables sur le territoire. */
  eligibleOffers(currentOfferId: string, territoire?: string): Promise<Offer[]> {
    const params: Record<string, string> = territoire ? { territoire } : {};
    return firstValueFrom(this.http.get<Offer[]>(`${this.api}/eligibleOffers/${encodeURIComponent(currentOfferId)}`, { params }));
  }

  /** Options proposées en modification d'options pour une ligne de cette offre (service eligibleOptions). */
  eligibleOptions(offerId: string): Promise<OfferOption[]> {
    return firstValueFrom(this.http.get<OfferOption[]>(`${this.api}/eligibleOptions/${encodeURIComponent(offerId)}`));
  }

  availableNumbers(): Promise<string[]> {
    return firstValueFrom(this.http.get<string[]>(`${this.api}/numbers/available`));
  }

  private countriesCache?: Promise<Country[]>;

  /** Pays proposés pour la nationalité d'origine (id, libellé), chargés une seule fois. */
  countries(): Promise<Country[]> {
    this.countriesCache ??= firstValueFrom(this.http.get<Country[]>(`${this.api}/catalog/countries`)).catch((e) => {
      this.countriesCache = undefined;
      throw e;
    });
    return this.countriesCache;
  }

  private operatorsCache?: Promise<DonorOperator[]>;

  /** Opérateurs donneurs pour la portabilité (référentiel PNM), chargés une seule fois. */
  donorOperators(): Promise<DonorOperator[]> {
    this.operatorsCache ??= firstValueFrom(this.http.get<DonorOperator[]>(`${this.api}/catalog/donor-operators`)).catch((e) => {
      this.operatorsCache = undefined;
      throw e;
    });
    return this.operatorsCache;
  }

  /** Dates de portage possibles selon PNM (jours ouvrés, au format AAAA-MM-JJ). */
  portingDays(): Promise<string[]> {
    return firstValueFrom(this.http.get<string[]>(`${this.api}/portability/business-days`));
  }

  /** Éligibilité PNM d'un numéro et de son RIO à la portabilité entrante (revérifiée par le serveur à la commande). */
  checkPortability(msisdn: string, rio: string, operator: string, postalCode?: string): Promise<PortabilityEligibility> {
    return firstValueFrom(this.http.post<PortabilityEligibility>(`${this.api}/portability/eligibility-checks`, { msisdn, rio, operator, postalCode }));
  }

  /** Recherche du sponsor Open ML (N° de mobile ou ND) : nom, prénom et jeton RHOC s'il est reconnu. */
  checkSponsor(sponsor: string): Promise<SponsorResult> {
    return firstValueFrom(this.http.post<SponsorResult>(`${this.api}/open-ml/sponsor-checks`, { sponsor }));
  }
}
