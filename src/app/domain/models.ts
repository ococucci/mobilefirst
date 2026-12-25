/** Modèle métier de la prise de commande mobile (Orange Order First). */

export type Score = 'vert' | 'orange' | 'rouge';

export type Flow = 'acquisition' | 'forfait' | 'options' | 'sim';

export type Screen =
  | 'identification'
  | 'demande'
  | 'client'
  | 'forfait'
  | 'materiel'
  | 'ligne'
  | 'options'
  | 'sim'
  | 'confirmation'
  | 'succes';

export type FamilyId = 'bloque' | 'non-bloque' | 'internet' | 'prepaye';

export type SimType = 'physique' | 'esim';

export type PieceType = 'CNI' | 'PASSEPORT';

/** Sponsor Open ML trouvé par api RHOC, envoyé tel quel dans la commande. */
/** Référence d'un produit (offre ou option) dans une commande : le serveur complète bscsId et libellé depuis le catalogue. */
export interface ProductRef {
  id: string;
  bscsId: string | null;
  libelle: string | null;
  /** Valeurs des paramètres d'une option. */
  parameters?: ParameterValue[] | null;
}

/** Option d'une modification d'options : identifiant catalogue, identifiant BSCS et libellé. */
export type ChangeServiceOption = ProductRef;

/** Modification d'options : options ajoutées, retirées et modifiées (aucun cas de modification aujourd'hui). */
export interface ChangeServiceDto {
  add: ChangeServiceOption[];
  remove: ChangeServiceOption[];
  modify: ChangeServiceOption[];
}

export interface Sponsor {
  /** N° de mobile ou ND du sponsor, au format national. */
  msisdn: string;
  lastName: string;
  firstName: string;
  /** Jeton RHOC de la recherche. */
  tokenId: string;
}

/** Information bancaire tokenisée renvoyée par api IML à l'enregistrement du mandat SEPA. */
export interface IbanToken {
  /** Identifiant unique de l'information bancaire tokenisée. */
  uid: string;
  /** Les 4 premiers caractères du jeton (ex. FR79). */
  codeIban: string;
  /** Code banque du jeton. */
  bankIdentifier: string;
  /** Code guichet du jeton. */
  bankBranchIdentifier: string;
  /** Numéro de compte du jeton. */
  accountNumber: string;
  /** Clé RIB du jeton. */
  ribCheckDigits: string;
  /** Nom de la banque du compte. */
  bankName?: string | null;
  /** Nom de l'agence. */
  bankBranchName?: string | null;
  /** Code BIC de la banque. */
  codeBic?: string | null;
  /** État dans IML (TOKENIZED une fois le mandat enregistré). */
  status?: string | null;
}


/** Pays de la liste de référence : la nationalité du client contient son id. */
export interface Country {
  id: string;
  label: string;
}

export interface Identity {
  civilite: 'M.' | 'Mme';
  nom: string;
  prenom: string;
  /** Format ISO yyyy-mm-dd. */
  dateNaissance: string;
  departementNaissance: string;
  /** Nationalité d'origine : id du pays (liste GET /catalog/countries) ; vide si non renseignée. */
  nationalite: string;
  pieceType: PieceType;
  pieceNumero: string;
  mobileContact: string;
  email: string;
}

/**
 * Adresse fiabilisée par Api-ORAS : numéro et nom de la voie, code postal et commune viennent de l'adresse choisie
 * dans la recherche ; le complément est saisi librement.
 */
export interface Address {
  /** Numéro dans la voie (ex. « 12 », « 3 bis ») ; vide pour une voie ou un lieu-dit sans numéro. */
  numeroVoie: string;
  /** Type et nom de la voie (ex. « rue des Flamboyants »). */
  nomVoie: string;
  codePostal: string;
  commune: string;
  /** Territoire déduit du code postal (GUADELOUPE, MARTINIQUE, GUYANE FRANCAISE, ST-MARTIN, ST-BARTHELEMY, FRANCE). */
  territoire: string;
  complement: string;
}

export interface Company {
  raisonSociale: string;
  siren: string;
  siret: string;
}

export interface Line {
  msisdn: string;
  offerId: string;
  offerLabel: string;
  /** null pour une ligne Card prépayée (sans mensualité). */
  monthlyPrice: number | null;
  isCard: boolean;
  simType: SimType;
  options: string[];
  /** Identifiant BSCS du contrat de la ligne (CO_ID). */
  contractId?: string | null;
  /** Numéro (ICCID) de la carte SIM actuelle. */
  iccid?: string | null;
  /** Valeurs actuelles des paramètres des options : identifiant d'option → (paramètre → valeur). */
  optionParameters?: Record<string, Record<string, string>> | null;
}

/** Segmentation du client pour le catalogue : particulier (GP) ou entreprise (BUSINESS). */
export type Segmentation = 'GP' | 'BUSINESS';

/** Scoring du client transmis au catalogue (le score vert, orange, rouge de l'application donne GREEN, ORANGE, RED). */
export type Scoring = 'WHITE' | 'GREEN' | 'ORANGE' | 'RED' | 'BLACK';

export interface Customer {
  id: string;
  type: 'GP' | 'PRO';
  identity: Identity;
  company?: Company;
  address: Address;
  score: Score;
}

export interface Family {
  id: FamilyId;
  label: string;
}

/** Niveau de l'offre : détermine le tarif (niveau de subvention) des terminaux. */
export type OfferLevel = 'nonsub' | 'card' | 'silver' | 'gold' | 'elite' | 'platine';

export interface Offer {
  id: string;
  /** Identifiant de l'offre dans BSCS. */
  bscsId: string;
  family: FamilyId;
  /** Niveau de l'offre : le terminal est vendu au tarif de ce niveau. */
  level: OfferLevel;
  label: string;
  detail: string;
  /** Prix en euros : mensualité, ou tarif unique réglé en caisse pour la Carte Prépayée. */
  price: number;
  /** Remise Open ML : −5 €/mois pour une offre d'entrée de gamme, −10 € sinon ; non éligible pour la Carte Prépayée. */
  openMl: OpenMl;
  /** Options proposées avec cette offre, à un prix propre à l'offre. */
  options: OfferOption[];
  /**
   * Remises api-promo advice proposées avec l'offre, dans l'ordre du service. Une seule est appliquée (elles ne se
   * cumulent pas) : celle choisie par le conseiller, la première par défaut.
   */
  promos: Promo[];
}

/**
 * Paramètre d'une option : liste déroulante si des valeurs sont proposées (identifiant envoyé → libellé affiché),
 * saisie libre sinon. Une valeur par défaut peut être gardée telle quelle.
 */
export interface OptionParameter {
  id: string;
  description: string;
  value?: string | null;
  possibleValues?: Record<string, string> | null;
}

/** Valeur d'un paramètre d'option dans la commande (l'identifiant pour une liste). */
export interface ParameterValue {
  id: string;
  value: string;
}

export interface OfferOption {
  id: string;
  /** Identifiant de l'option dans BSCS. */
  bscsId: string;
  label: string;
  price: number;
  /** Option incluse dans l'offre : gratuite et toujours active. */
  included: boolean;
  /**
   * Options (identifiants) incompatibles avec celle-ci : tant qu'elle est active, elles ne peuvent pas être choisies.
   * L'incompatibilité vaut dans les deux sens, même si elle n'est déclarée que sur l'une des deux options.
   */
  incompatibleOptions: string[];
  /** Paramètres à renseigner quand l'option est choisie. */
  parameters?: OptionParameter[];
}

/** Remise Open ML d'une offre, décrite comme une promo : code et libellé affichés sur la vignette de l'offre. */
export interface OpenMl {
  eligible: boolean;
  /** Code de la remise (ex. « OPENML_10E ») ; absent si l'offre n'est pas éligible. */
  id?: string | null;
  /** Libellé affiché sur l'offre (ex. « Open ML −10 €/mois ») ; absent si l'offre n'est pas éligible. */
  label?: string | null;
  monthlyDiscount?: number | null;
  /** Identifiant de la remise Open ML dans BSCS. */
  bscsId?: string | null;
}

export interface Promo {
  id: string;
  /** Identifiant de la remise dans BSCS. */
  bscsId: string;
  label: string;
  monthlyDiscount: number;
  durationMonths: number;
}

/** Couleur proposée pour un modèle de terminal. */
export interface TerminalColor {
  id: string;
  label: string;
}

/** Modèle de terminal : prix selon le niveau de l'offre et couleurs proposées. */
export interface Terminal {
  id: string;
  brand: string;
  model: string;
  /** Prix du terminal (en euros) par niveau d'offre ; sans prix pour un niveau, il n'est pas proposé avec cette gamme. */
  prices: Partial<Record<OfferLevel, number>>;
  colors: TerminalColor[];
}

export interface SimReason {
  id: string;
  label: string;
  /** Frais de 10 € à régler en caisse (perte et vol uniquement). */
  fee: boolean;
}

export interface OrderResult {
  orderNumber: string;
  createdAt: Date;
  cashDue: number;
  paymentRef?: string;
}

export const FAMILIES: Family[] = [
  { id: 'bloque', label: 'Forfait bloqué' },
  { id: 'non-bloque', label: 'Forfait non bloqué' },
  { id: 'internet', label: 'Forfait Internet Everywhere et 4G/5G Home' },
  { id: 'prepaye', label: 'Carte Prépayée' },
];

export const OFFER_LEVELS: { id: OfferLevel; label: string }[] = [
  { id: 'nonsub', label: 'Non subventionné' },
  { id: 'card', label: 'Card' },
  { id: 'silver', label: 'Silver' },
  { id: 'gold', label: 'Gold' },
  { id: 'elite', label: 'Elite' },
  { id: 'platine', label: 'Platine' },
];

export const SIM_REASONS: SimReason[] = [
  { id: 'mobile', label: 'Changement de mobile', fee: false },
  { id: 'technique', label: 'Problème technique', fee: false },
  { id: 'obsolete', label: 'SIM obsolète', fee: false },
  { id: 'perte-vol', label: 'SIM perdue ou volée', fee: true },
  { id: 'endommagee', label: 'SIM endommagée', fee: false },
  { id: 'esim', label: "Passage à l'eSIM", fee: false },
  { id: 'autre', label: 'Autre', fee: false },
];

/** Opérateur donneur pour la portabilité (référentiel PNM) : code sur 2 chiffres et libellé. */
export interface DonorOperator {
  id: string;
  label: string;
}

/**
 * Éligibilité d'un numéro et de son RIO à la portabilité entrante (API PNM), avec les raisons d'un refus et, si le
 * numéro est portable, les dates de portage proposées (AAAA-MM-JJ).
 */
export interface PortabilityEligibility {
  eligible: boolean;
  reasons: { code: string; label: string }[];
  portingDays: string[];
}

export const SIM_LOSS_FEE = 10;

export const FLOW_LABELS: Record<Flow, string> = {
  acquisition: 'Nouvelle ligne',
  forfait: 'Changement de forfait',
  options: "Changement d'option",
  sim: 'Changement de SIM',
};
