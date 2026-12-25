import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Country, DonorOperator, Offer, OfferOption, PortabilityEligibility, Scoring, Segmentation } from '../domain/models';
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

/** Paramètres du catalogue : territoire, segmentation et scoring, s'ils sont connus. */
function catalogParams(territoire?: string, segmentation?: Segmentation, scoring?: Scoring | null): Record<string, string> {
  const params: Record<string, string> = {};
  if (territoire) params['territoire'] = territoire;
  if (segmentation) params['segmentation'] = segmentation;
  if (scoring) params['scoring'] = scoring;
  return params;
}

/** Catalogue (Castor et promo advice), numéros disponibles (api ressource), Open ML (api RHOC) et pays. */
@Injectable({ providedIn: 'root' })
export class CatalogApi {
  private readonly http = inject(HttpClient);
  private readonly api = inject(APP_CONFIG).apiUrl;

  /**
   * Offres vendables sur le territoire de l'adresse du client (toutes si le territoire n'est pas connu) et pour sa
   * segmentation (GP ou BUSINESS) et son scoring, avec leurs options, leurs remises et l'éligibilité Open ML.
   */
  offers(territoire?: string, segmentation?: Segmentation, scoring?: Scoring | null): Promise<Offer[]> {
    const params = catalogParams(territoire, segmentation, scoring);
    return firstValueFrom(this.http.get<Offer[]>(`${this.api}/catalog/offers`, { params }));
  }

  /** Offres compatibles avec l'offre actuelle d'une ligne (changement de forfait), pour le territoire et la segmentation. */
  eligibleOffers(currentOfferId: string, territoire?: string, segmentation?: Segmentation, scoring?: Scoring | null): Promise<Offer[]> {
    const params = catalogParams(territoire, segmentation, scoring);
    return firstValueFrom(this.http.get<Offer[]>(`${this.api}/eligibleOffers/${encodeURIComponent(currentOfferId)}`, { params }));
  }

  /** Options proposées en modification d'options pour une ligne de cette offre (service eligibleOptions). */
  eligibleOptions(offerId: string, territoire?: string, segmentation?: Segmentation): Promise<OfferOption[]> {
    const params = catalogParams(territoire, segmentation);
    return firstValueFrom(this.http.get<OfferOption[]>(`${this.api}/eligibleOptions/${encodeURIComponent(offerId)}`, { params }));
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

  /**
   * Éligibilité PNM d'un numéro et de son RIO à la portabilité entrante puis, s'il est portable, dates de portage
   * proposées (revérifié par le serveur à la commande).
   */
  checkPortability(msisdn: string, rio: string, operator: string, postalCode?: string): Promise<PortabilityEligibility> {
    return firstValueFrom(this.http.post<PortabilityEligibility>(`${this.api}/portability/eligibility-checks`, { msisdn, rio, operator, postalCode }));
  }

  /** Recherche du sponsor Open ML (N° de mobile ou ND) : nom, prénom et jeton RHOC s'il est reconnu. */
  checkSponsor(sponsor: string): Promise<SponsorResult> {
    return firstValueFrom(this.http.post<SponsorResult>(`${this.api}/open-ml/sponsor-checks`, { sponsor }));
  }
}
