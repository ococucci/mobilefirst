import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CatalogApi } from '../api/catalog.api';
import { formatEuro, formatMsisdn } from '../domain/format';
import { DonorOperator, FAMILIES, FamilyId, Offer } from '../domain/models';
import { allowedFamilies, compact, compatibleOptions, digits, isOpenMlAvailable, levelLabel, openMlDiscount } from '../domain/rules';
import { NumberChoice, numberErrors, sponsorConditionsError, sponsorError } from '../domain/validation';
import { OrderStore, emptyOpenMl } from '../store/order.store';
import { CustomerBanner } from '../ui/customer-banner';
import { CORRECT_FIELDS, FieldError, focusFirstError } from '../ui/field-error';
import { OptionParameters } from '../ui/option-parameters';
import { Page } from '../ui/page';
import { run } from '../ui/run';

/** Écrans 3, 3b et 3c : numéro d'appel, famille, forfaits, Open ML et options. */
@Component({
  selector: 'app-forfait',
  imports: [OptionParameters, FormsModule, Page, CustomerBanner, FieldError],
  template: `
    @let d = store.draft;
    @let n = d.number;
    <app-page [title]="isChange ? 'Changement de forfait' : 'Forfait'" [busy]="busy() || checkingPortability()" (primary)="next()" [hint]="hint()">
      @if (isChange) {
        @if (store.selectedLine(); as line) {
          <app-customer-banner badge="Changement de forfait" [title]="'Ligne ' + fmt(line.msisdn)"
            [subtitle]="store.holderName() + ' · Offre actuelle : ' + line.offerLabel" />
        }
      } @else {
        <h2>Choix du numéro d'appel</h2>
        <div class="choices" role="radiogroup" aria-label="Numéro d'appel">
          <div class="choice top" [class.on]="n.mode === 'portabilite'" (click)="n.mode = 'portabilite'">
            <span class="radio" role="radio" [attr.aria-checked]="n.mode === 'portabilite'" tabindex="0" (keyup.enter)="n.mode = 'portabilite'"></span>
            <div class="body">
              <span class="title" style="font-weight: normal">Le client souhaite conserver son numéro de téléphone mobile détenu chez un autre opérateur</span>
              @if (n.mode === 'portabilite') {
                <div class="grid2" style="margin-top: 1rem">
                  <div class="field">
                    <label for="pmsisdn">Numéro à conserver</label>
                    <input id="pmsisdn" type="tel" inputmode="tel" [(ngModel)]="n.portedMsisdn" (ngModelChange)="portabilityChanged()"
                      [class.ko]="nerr('portedMsisdn')" [attr.aria-invalid]="!!nerr('portedMsisdn')" aria-describedby="pmsisdn-error" />
                    <app-field-error for="pmsisdn" [message]="nerr('portedMsisdn')" />
                  </div>
                  <div class="field">
                    <label for="rio">Code RIO</label>
                    <input id="rio" autocomplete="off" placeholder="01P123456ABC" [(ngModel)]="n.rio" (ngModelChange)="portabilityChanged()"
                      [class.ko]="nerr('rio')" [attr.aria-invalid]="!!nerr('rio')" aria-describedby="rio-error" />
                    <app-field-error for="rio" [message]="nerr('rio')" />
                  </div>
                  <div class="field">
                    <label for="op">Opérateur donneur</label>
                    <select id="op" [ngModel]="n.operator" (ngModelChange)="selectOperator($event)" [disabled]="!operators().length"
                      [class.ko]="nerr('operator')" [attr.aria-invalid]="!!nerr('operator')" aria-describedby="op-error">
                      <option value="" disabled>{{ operators().length ? 'Choisir' : operatorsError() ? 'Liste indisponible' : 'Chargement…' }}</option>
                      @for (o of operators(); track o.id) { <option [value]="o.id">{{ o.label }}</option> }
                    </select>
                    <app-field-error for="op" [message]="nerr('operator')" />
                  </div>
                  <div class="field">
                    <label for="pdate">Date d'exécution du portage</label>
                    <select id="pdate" [(ngModel)]="n.portingDate" [disabled]="!portingDays().length"
                      [class.ko]="nerr('portingDate')" [attr.aria-invalid]="!!nerr('portingDate')" aria-describedby="pdate-error">
                      <option value="" disabled>{{ portingDatePlaceholder() }}</option>
                      @for (d of portingDays(); track d) { <option [value]="d">{{ dayLabel(d) }}</option> }
                    </select>
                    <app-field-error for="pdate" [message]="nerr('portingDate')" />
                    @if (checkingPortability()) {
                      <span class="msg loading"><span class="spinner"></span> Vérification de la portabilité…</span>
                    } @else if (portingDays().length && !nerr('portingDate')) {
                      <span class="msg ok">Numéro portable</span>
                    }
                  </div>
                </div>
                @if (operatorsError()) { <span class="msg ko">{{ operatorsError() }}</span> }
                <span class="small muted">Saisissez le numéro, le RIO puis l'opérateur : ils sont vérifiés, puis les dates de portage sont proposées.</span>
              }
            </div>
          </div>
          <div class="choice top" [class.on]="n.mode === 'nouveau'" (click)="n.mode = 'nouveau'">
            <span class="radio" role="radio" [attr.aria-checked]="n.mode === 'nouveau'" tabindex="0" (keyup.enter)="n.mode = 'nouveau'"></span>
            <div class="body">
              <span class="title">Le client souhaite un nouveau numéro de téléphone mobile</span>
              @if (n.mode === 'nouveau') {
                <div class="field" style="margin: 1rem 0 0">
                  <label for="newmsisdn">Nouveau numéro MSISDN</label>
                  <select id="newmsisdn" [(ngModel)]="n.msisdn" [disabled]="loadingNumbers()" [attr.aria-busy]="loadingNumbers()"
                    [class.ko]="nerr('msisdn')" [attr.aria-invalid]="!!nerr('msisdn')" aria-describedby="newmsisdn-error">
                    <option value="" disabled>{{ loadingNumbers() ? 'Chargement…' : 'Choisir un numéro disponible' }}</option>
                    @for (num of store.availableNumbers(); track num) { <option [value]="num">{{ fmt(num) }}</option> }
                  </select>
                  @if (loadingNumbers()) {
                    <span class="msg loading" role="status"><span class="spinner"></span> Chargement des numéros disponibles…</span>
                  } @else if (nerr('msisdn')) {
                    <app-field-error for="newmsisdn" [message]="nerr('msisdn')" />
                  } @else if (!store.availableNumbers().length) {
                    <span class="msg ko">Aucun numéro disponible pour le moment.</span>
                  }
                </div>
              }
            </div>
          </div>
        </div>
      }

      <h2 class="section-title">Famille de forfait</h2>
      @if (allowed().length < families.length) {
        <div class="notice orange">
          @if (isChange && store.selectedLine()?.isCard) { Ligne Card re-scorée. }
          <strong>Score orange :</strong> seule l'offre Carte Prépayée est vendable. La remise Open ML est indisponible.
        </div>
      }
      <div class="choices four" role="radiogroup" aria-label="Famille de forfait">
        @for (f of families; track f.id) {
          <button type="button" class="choice family" role="radio" [attr.aria-checked]="d.family === f.id"
            [class.on]="d.family === f.id" [disabled]="!allowed().includes(f.id)" (click)="selectFamily(f.id)">
            <span [style.font-weight]="d.family === f.id ? 700 : 400">{{ f.label }}</span>
          </button>
        }
      </div>

      <h2 class="section-title">Forfaits</h2>
      <div class="card">
        <button type="button" class="tree-head" (click)="expanded.set(!expanded())" [attr.aria-expanded]="expanded()" [disabled]="loadingOffers()">
          <span>
            <strong>{{ familyLabel() }}</strong><br />
            @if (loadingOffers()) {
              <span class="msg loading" role="status"><span class="spinner"></span> Chargement des forfaits (catalogue)…</span>
            } @else {
              <span class="small muted">{{ familyOffers().length }} forfait(s) disponible(s)</span>
            }
          </span>
          <span aria-hidden="true">{{ expanded() ? '▾' : '▸' }}</span>
        </button>
        @if (expanded() && !loadingOffers()) {
          <div class="tree choices" role="radiogroup" aria-label="Forfaits" [class.ko]="offerError()" aria-describedby="offer-error">
            @for (o of familyOffers(); track o.id) {
              @let current = isChange && o.id === store.selectedLine()?.offerId;
              <button type="button" class="choice" role="radio" [attr.aria-checked]="d.offerId === o.id"
                [class.on]="d.offerId === o.id" [disabled]="current" (click)="selectOffer(o)">
                <span class="radio"></span>
                <span class="body">
                  <span class="title" style="display: block">{{ o.label }}</span>
                  <span class="sub" style="display: block">{{ o.detail }}</span>
                  <span class="badge level" [attr.data-level]="o.level">{{ levelLabel(o.level) }}</span>
                  @if (current) { <span class="badge gray">Offre actuelle</span> }
                  @else { @for (p of o.promos; track p.id) { <span class="badge orange">{{ p.label }}</span> } }
                  @if (!current && openMlBadge(o); as label) { <span class="badge openml" title="Remise Open ML (avec un N° sponsor)">{{ label }}</span> }
                </span>
                @if (o.family === 'prepaye') {
                  <span class="end">{{ euro(o.price) }}<br /><span class="small muted" style="font-weight: normal">tarif unique</span></span>
                } @else {
                  <span class="end">{{ euro(o.price) }}/mois</span>
                }
              </button>
            }
          </div>
        }
        @if (offerError()) { <span class="msg ko group-error" id="offer-error">{{ offerError() }}</span> }
      </div>

      @if (store.selectedOffer()?.promos?.length) {
        <div class="card promos">
          <h2>Remise</h2>
          <div class="choices" role="radiogroup" aria-label="Remise">
            @for (p of store.selectedOffer()!.promos; track p.id) {
              <button type="button" class="choice" role="radio" [attr.aria-checked]="store.selectedPromo()?.id === p.id"
                [class.on]="store.selectedPromo()?.id === p.id" (click)="d.promoId = p.id">
                <span class="radio"></span>
                <span class="body">
                  <span class="title" style="display: block">{{ p.label }}</span>
                  <span class="sub" style="display: block">−{{ euro(p.monthlyDiscount) }}/mois pendant {{ p.durationMonths }} mois</span>
                </span>
              </button>
            }
          </div>
          <span class="small muted">Une seule remise est appliquée : les remises ne se cumulent pas.</span>
        </div>
      }

      <div class="card openml">
        <h2>Remise croisée</h2>
        <label class="check" [class.disabled]="!openMlAvailable()">
          <span class="body">
            <strong>Remise Open ML</strong>@if (openMlAvailable()) { <strong> (−{{ euro(openMlAmount()) }}/mois)</strong> }<br />
            <span class="small muted">À vie, avec un sponsor. Indisponible pour la Carte Prépayée et pour une ligne Card.</span>
          </span>
          <input type="checkbox" [disabled]="!openMlAvailable()" [checked]="d.openMl.enabled && openMlAvailable()"
            (change)="d.openMl.enabled = $any($event.target).checked" />
        </label>
        @if (d.openMl.enabled && openMlAvailable()) {
          <div class="openml-body">
            <div class="field">
              <label for="sponsor">Numéro de mobile du sponsor ou ND</label>
              <div class="inline">
                <input id="sponsor" class="grow" type="tel" inputmode="tel" autocomplete="off" [ngModel]="d.openMl.sponsor"
                  (ngModelChange)="sponsorChanged($event)" (keydown.enter)="$event.preventDefault(); checkSponsor()"
                  [class.ok]="d.openMl.valid === true" [class.ko]="sponsorErr()" [attr.aria-invalid]="!!sponsorErr()"
                  aria-describedby="sponsor-error" />
                <button type="button" class="btn small icon" (click)="checkSponsor()" [disabled]="checkingSponsor()"
                  aria-label="Rechercher le sponsor" title="Rechercher le sponsor">
                  @if (checkingSponsor()) { <span class="spinner"></span> } @else {
                    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="10" cy="10" r="6.5" fill="none" stroke="currentColor" stroke-width="2.4" /><path d="M15 15l6 6" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" /></svg>
                  }
                </button>
              </div>
              @if (sponsorErr()) {
                <app-field-error for="sponsor" [message]="sponsorErr()" />
              } @else if (d.openMl.valid !== true) {
                <span class="msg">Saisissez le N° puis lancez la recherche.</span>
              }
            </div>

            @if (d.openMl.valid === true) {
              <p class="msg ok sponsor-ok" role="status">Le client peut souscrire à un forfait mobile avec remise.</p>
              <div class="sponsor-name">
                <span class="k">Nom et prénom du sponsor</span>
                <span class="v">{{ d.openMl.lastName }} {{ d.openMl.firstName }}</span>
              </div>
              <div class="notice blue conditions">
                <strong>3 conditions à lire au client s'il n'est pas titulaire de la ligne :</strong>
                <ul>
                  <li>Vous devez avoir l'accord du titulaire pour bénéficier de la remise.</li>
                  <li>Vous devez accepter de communiquer au titulaire de la ligne votre nom, prénom et numéro de téléphone.</li>
                  <li>Vous bénéficierez de la remise tant que le titulaire de la ligne conserve son contrat et ne supprime pas votre remise.</li>
                </ul>
              </div>
              <label class="check" [class.ko]="conditionsErr()">
                <input id="openml-conditions" type="checkbox" [checked]="d.openMl.conditions"
                  (change)="d.openMl.conditions = $any($event.target).checked"
                  [attr.aria-invalid]="!!conditionsErr()" aria-describedby="openml-conditions-error" />
                <span class="body">Le client accepte ces 3 conditions (ou est titulaire de la ligne)</span>
              </label>
              @if (conditionsErr()) { <app-field-error for="openml-conditions" [message]="conditionsErr()" /> }
            }
          </div>
        }
      </div>

      <div class="card">
        <h2>Options mobile</h2>
        @if (store.selectedOffer(); as offer) {
          @let blocked = store.blockedOptions();
          @for (o of offer.options; track o.id) {
            @let blocker = blocked.get(o.id);
            <label class="check" [class.disabled]="o.included || blocker">
              <span class="body">
                {{ o.label }}
                @if (blocker) { <span class="incompatible">Incompatible avec {{ blocker }}</span> }
              </span>
              @if (o.included) {
                <span class="badge green">Incluse</span>
              } @else {
                <span class="price">+{{ euro(o.price) }}/mois</span>
              }
              <input type="checkbox" [disabled]="o.included || !!blocker" [checked]="o.included || d.options.includes(o.id)"
                (change)="setOption(o.id, $any($event.target).checked)" />
            </label>
            @if ((o.included || d.options.includes(o.id)) && o.parameters?.length) {
              <app-option-parameters [option]="o" [showErrors]="submitted()" />
            }
          } @empty {
            <p class="muted">Aucune option n'est proposée avec cette offre.</p>
          }
        } @else {
          <p class="muted">Choisissez un forfait pour voir ses options.</p>
        }
      </div>
    </app-page>
  `,
})
export class ForfaitScreen {
  protected readonly store = inject(OrderStore);
  private readonly catalog = inject(CatalogApi);

  protected readonly isChange = this.store.flow() === 'forfait';
  protected readonly families = FAMILIES;
  /** Opérateurs donneurs (API PNM), chargés à l'ouverture de l'écran pour une acquisition. */
  protected readonly operators = signal<DonorOperator[]>([]);
  protected readonly operatorsError = signal<string | null>(null);
  /**
   * Appels PNM séquencés : numéro, RIO et opérateur saisis, puis contrôle d'éligibilité, qui renvoie les dates de
   * portage si le numéro est portable. portabilityChecked : saisie (numéro|RIO|opérateur) du dernier contrôle.
   */
  protected readonly portingDays = signal<string[]>([]);
  protected readonly portabilityRefusal = signal<string | null>(null);
  protected readonly checkingPortability = signal(false);
  private portabilityChecked: string | null = null;
  private portabilitySeq = 0;
  protected readonly today = new Date().toISOString().slice(0, 10);
  /** Catalogue des offres en cours de chargement (au premier passage sur l'écran). */
  protected readonly loadingOffers = signal(false);
  /** Liste des numéros en cours de chargement : le choix n'est possible qu'une fois l'appel terminé. */
  protected readonly loadingNumbers = signal(false);
  protected readonly expanded = signal(true);
  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly checkingSponsor = signal(false);
  protected readonly familyId = signal<FamilyId>(this.store.draft.family);

  protected readonly fmt = formatMsisdn;
  protected readonly euro = formatEuro;
  protected readonly levelLabel = levelLabel;

  /** Offres proposées : tout le catalogue, ou pour un changement de forfait les offres compatibles avec l'offre actuelle. */
  protected readonly proposedOffers = computed(() => (this.isChange ? this.store.eligibleOffers() : this.store.offers()));
  /** Familles autorisées par le score ; en changement de forfait, seulement celles qui ont une offre compatible. */
  protected readonly allowed = computed(() => {
    const byScore = allowedFamilies(this.store.score() ?? 'vert');
    // Tant que les offres compatibles ne sont pas chargées, on ne restreint pas (sinon la famille choisie serait perdue).
    if (!this.isChange || !this.proposedOffers().length) return byScore;
    const families = new Set(this.proposedOffers().map((o) => o.family));
    return byScore.filter((f) => families.has(f));
  });
  protected readonly familyOffers = computed(() => this.proposedOffers().filter((o) => o.family === this.familyId()));
  protected readonly familyLabel = computed(() => FAMILIES.find((f) => f.id === this.familyId())?.label ?? '');

  constructor() {
    if (!this.allowed().includes(this.store.draft.family)) this.selectFamily(this.allowed()[0] ?? 'prepaye');
    // Numéros et catalogue ne sont appelés qu'une fois par commande : au retour sur l'écran, ils sont déjà là.
    if (!this.isChange) void run(this.loadingNumbers, async () => void (await this.store.loadNumbers()));
    if (!this.isChange) void this.loadOperators();
    void run(this.loadingOffers, async () => {
      // Catalogue (offre actuelle de la ligne) et, pour un changement de forfait, offres compatibles (eligibleOffers).
      await Promise.all([this.store.loadCatalog(), this.isChange ? this.store.loadEligibleOffers() : Promise.resolve(false)]);
      this.openOnCurrentFamily();
    });
  }

  /** Changement de forfait : une fois le catalogue chargé, on ouvre sur la famille de l'offre actuelle de la ligne. */
  private openOnCurrentFamily(): void {
    if (!this.isChange) return;
    const allowed = this.allowed();
    // Offre déjà choisie mais plus proposée (ligne ou territoire changé) : choix à refaire.
    const d = this.store.draft;
    if (d.offerId && !this.proposedOffers().some((o) => o.id === d.offerId)) d.offerId = null;
    if (d.offerId) return;
    const family = this.store.offer(this.store.selectedLine()?.offerId)?.family;
    // Une ligne Card change d'offre pour un forfait : on ouvre sur une famille avec mensualité.
    if (family && family !== 'prepaye' && allowed.includes(family)) this.selectFamily(family);
    else if (!allowed.includes(this.familyId()) && allowed.length) this.selectFamily(allowed[0]);
  }

  /** Libellé de la remise Open ML à afficher sur la vignette de l'offre, si elle est possible pour cette commande. */
  protected openMlBadge(offer: Offer): string | null {
    return isOpenMlAvailable(offer, this.isChange ? this.store.selectedLine() : null) ? (offer.openMl.label ?? null) : null;
  }

  protected openMlAvailable(): boolean {
    return isOpenMlAvailable(this.store.selectedOffer(), this.isChange ? this.store.selectedLine() : null);
  }

  protected openMlAmount(): number {
    const offer = this.store.selectedOffer();
    return offer ? openMlDiscount(offer) : 0;
  }

  private async loadOperators(): Promise<void> {
    try {
      this.operators.set(await this.catalog.donorOperators());
      this.operatorsError.set(null);
      // Retour sur l'écran avec une portabilité déjà saisie : contrôle refait pour retrouver les dates de portage.
      if (this.portabilityReady()) await this.checkPortability();
    } catch {
      this.operatorsError.set('Opérateurs donneurs indisponibles : la portabilité ne peut pas être saisie pour le moment.');
    }
  }

  protected portingDatePlaceholder(): string {
    if (this.portingDays().length) return 'Choisir';
    if (this.checkingPortability()) return 'Vérification de la portabilité…';
    if (this.portabilityRefusal()) return 'Portabilité refusée';
    return "Saisir d'abord numéro, RIO et opérateur";
  }

  protected dayLabel(iso: string): string {
    return new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }

  protected selectOperator(id: string): void {
    const n = this.store.draft.number;
    n.operator = id;
    n.operatorLabel = this.operators().find((o) => o.id === id)?.label ?? '';
    this.portabilityChanged();
  }

  /** Saisie contrôlée par PNM : numéro|RIO|opérateur. */
  private portabilityKey(): string {
    const n = this.store.draft.number;
    return `${digits(n.portedMsisdn)}|${compact(n.rio)}|${n.operator}`;
  }

  /** Numéro, RIO et opérateur saisis au bon format : le contrôle PNM peut être lancé. */
  private portabilityReady(): boolean {
    const e = numberErrors(this.store.draft.number, this.today);
    return this.store.draft.number.mode === 'portabilite' && !e.portedMsisdn && !e.rio && !e.operator;
  }

  /** Numéro, RIO ou opérateur modifié : résultat et dates précédents effacés, contrôle relancé dès que les trois sont saisis. */
  protected portabilityChanged(): void {
    if (this.portabilityKey() === this.portabilityChecked) return;
    this.portabilityChecked = null;
    this.portabilitySeq++;
    this.portabilityRefusal.set(null);
    this.portingDays.set([]);
    this.store.draft.number.portingDate = '';
    if (this.portabilityReady()) void this.checkPortability();
  }

  private numberErrors() {
    return numberErrors(this.store.draft.number, this.today, this.portingDays());
  }

  /**
   * Erreur d'un champ du choix du numéro, affichée après une tentative de validation. Le refus PNM s'affiche tout de
   * suite, sur le RIO ; la date ne peut être choisie qu'une fois le numéro reconnu portable.
   */
  protected nerr(field: keyof NumberChoice): string | null {
    if (this.isChange) return null;
    if (field === 'rio' && this.portabilityRefusal()) return this.numberErrors().rio ?? this.portabilityRefusal();
    if (!this.submitted()) return null;
    const error = this.numberErrors()[field] ?? null;
    if (field === 'portingDate' && error && !this.portingDays().length && !this.portabilityRefusal()) {
      return 'Saisissez le numéro, le RIO et l\'opérateur : les dates de portage sont proposées ensuite.';
    }
    return error;
  }

  /** Contrôle PNM du numéro et du RIO, puis dates de portage si le numéro est portable (une réponse dépassée est ignorée). */
  private async checkPortability(): Promise<void> {
    const n = this.store.draft.number;
    const key = this.portabilityKey();
    const seq = ++this.portabilitySeq;
    await run(this.checkingPortability, async () => {
      const r = await this.catalog.checkPortability(n.portedMsisdn, n.rio, n.operator, this.store.draft.address.codePostal || undefined);
      if (seq !== this.portabilitySeq) return;
      const reasons = r.reasons.map((x) => x.label).join(' ');
      this.portabilityChecked = key;
      this.portabilityRefusal.set(r.eligible ? null : `Portabilité refusée${reasons ? ' : ' + reasons : '.'}`);
      this.portingDays.set(r.eligible ? r.portingDays : []);
      if (!this.portingDays().includes(n.portingDate)) n.portingDate = '';
    });
  }

  protected offerError(): string | null {
    return this.submitted() && !this.store.draft.offerId ? 'Choisissez un forfait.' : null;
  }

  /** Conditions Open ML non acceptées (affiché après une tentative de validation). */
  protected conditionsErr(): string | null {
    const o = this.store.draft.openMl;
    if (!this.openMlAvailable() || !this.submitted()) return null;
    return sponsorConditionsError(o.enabled, o.valid, o.conditions);
  }

  /** Un sponsor refusé s'affiche tout de suite ; les autres erreurs après une tentative de validation. */
  protected sponsorErr(): string | null {
    const o = this.store.draft.openMl;
    if (!this.openMlAvailable() || (!this.submitted() && o.valid !== false)) return null;
    return sponsorError(o.enabled, o.sponsor, o.valid);
  }

  protected selectFamily(id: FamilyId): void {
    this.store.draft.family = id;
    this.familyId.set(id);
    this.expanded.set(true);
    if (this.store.selectedOffer()?.family !== id) this.store.draft.offerId = null;
  }

  protected selectOffer(offer: Offer): void {
    const d = this.store.draft;
    d.offerId = offer.id;
    // Nouvelle offre : la première de ses remises est sélectionnée par défaut.
    d.promoId = offer.promos[0]?.id ?? null;
    // On garde les options choisies que la nouvelle offre propose, sauf les options incluses (toujours actives)
    // et celles devenues incompatibles avec une option incluse de la nouvelle offre.
    d.options = compatibleOptions(offer, d.options);
    if (!this.openMlAvailable()) d.openMl = emptyOpenMl();
  }

  protected setOption(id: string, checked: boolean): void {
    const d = this.store.draft;
    d.options = checked ? [...new Set([...d.options, id])] : d.options.filter((o) => o !== id);
  }

  /** Un nouveau N° annule la recherche précédente : sponsor, jeton et conditions sont à refaire. */
  protected sponsorChanged(value: string): void {
    this.store.draft.openMl = { ...emptyOpenMl(), enabled: true, sponsor: value };
  }

  protected async checkSponsor(): Promise<void> {
    const o = this.store.draft.openMl;
    if (!o.sponsor.trim()) {
      o.valid = null;
      this.submitted.set(true);
      return;
    }
    await run(this.checkingSponsor, async () => {
      const r = await this.catalog.checkSponsor(o.sponsor);
      this.store.draft.openMl = {
        ...o,
        valid: r.valid,
        lastName: r.valid ? (r.lastName ?? '') : '',
        firstName: r.valid ? (r.firstName ?? '') : '',
        msisdn: r.valid ? (r.msisdn ?? '') : '',
        tokenId: r.valid ? (r.tokenId ?? null) : null,
        conditions: false,
      };
    });
  }

  private invalid(): boolean {
    const numberInvalid = !this.isChange && (Object.keys(this.numberErrors()).length > 0 || !!this.portabilityRefusal());
    return numberInvalid || !!this.offerError() || !!this.sponsorErr() || !!this.conditionsErr()
      || this.store.optionsWithParameterErrors().length > 0;
  }

  /** Rappel près du bouton, tant qu'il reste des champs en erreur. */
  protected hint(): string | null {
    return this.submitted() && this.invalid() ? CORRECT_FIELDS : null;
  }

  async next(): Promise<void> {
    this.submitted.set(true);
    const d = this.store.draft;
    // Sponsor saisi mais pas encore vérifié : on le contrôle avant d'afficher une erreur.
    if (d.openMl.enabled && this.openMlAvailable() && d.openMl.valid === null && d.openMl.sponsor.trim()) {
      await this.checkSponsor();
    }
    // Portabilité saisie mais pas encore contrôlée (contrôle en échec ou en cours) : contrôle PNM avant d'afficher les erreurs.
    if (!this.isChange && this.portabilityReady() && this.portabilityKey() !== this.portabilityChecked) await this.checkPortability();
    if (!d.offerId) this.expanded.set(true);
    if (this.invalid()) return focusFirstError();
    if (!this.openMlAvailable()) d.openMl.enabled = false;
    this.store.go(this.isChange ? 'confirmation' : 'materiel');
  }
}
