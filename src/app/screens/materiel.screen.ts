import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { OrderApi } from '../api/order.api';
import { formatEuro, formatBank, formatTokenAccount } from '../domain/format';
import { Terminal } from '../domain/models';
import { levelLabel, oneOffPrice, terminalBrands } from '../domain/rules';
import { sepaErrors, TerminalField, terminalErrors } from '../domain/validation';
import { OrderStore } from '../store/order.store';
import { Page } from '../ui/page';
import { SimBlock } from '../ui/sim-block';
import { run } from '../ui/run';
import { CORRECT_FIELDS, FieldError, focusFirstError } from '../ui/field-error';

/** Écrans 4 et 4b : SIM, terminal (si-financier) et prélèvement SEPA (api IML). */
@Component({
  selector: 'app-materiel',
  imports: [FormsModule, Page, SimBlock, FieldError],
  template: `
    @let h = store.draft.hardware;
    @let sepa = store.draft.sepa;
    <app-page title="Matériel et paiement" [busy]="busy()" (primary)="next()" [hint]="hint()">
      <app-sim-block [showErrors]="submitted()" />

      @if (isCard()) {
        <div class="notice orange">
          <strong>Carte Prépayée :</strong> son tarif de {{ euro(cardPrice()) }} est à régler en caisse.
          Aucun mode de paiement n'est saisi dans l'outil.
        </div>
      } @else {
        <div class="card">
          <h2>Terminal</h2>
          <div class="choices" role="radiogroup" aria-label="Terminal">
            <button type="button" class="choice" role="radio" [attr.aria-checked]="!h.withTerminal" [class.on]="!h.withTerminal" (click)="h.withTerminal = false">
              <span class="radio"></span><span class="body title">SIM seule</span>
            </button>
            <button type="button" class="choice" role="radio" [attr.aria-checked]="h.withTerminal" [class.on]="h.withTerminal" (click)="h.withTerminal = true">
              <span class="radio"></span><span class="body title">Ajouter un terminal</span>
            </button>
          </div>
          @if (h.withTerminal) {
            @if (loadingTerminals()) {
              <p class="msg loading" role="status" style="margin: 1rem 0 0"><span class="spinner"></span> Chargement des terminaux…</p>
            }
            <div class="terminal-grid" style="margin-top: 1rem" [attr.aria-busy]="loadingTerminals()">
              <div class="field">
                <label for="brand">Marque</label>
                <select id="brand" [ngModel]="h.terminalBrand" (ngModelChange)="selectBrand($event)" [disabled]="loadingTerminals()"
                  [class.ko]="terr('terminalBrand')" [attr.aria-invalid]="!!terr('terminalBrand')" aria-describedby="brand-error">
                  <option value="">{{ loadingTerminals() ? 'Chargement…' : 'Marque…' }}</option>
                  @for (b of brands(); track b) { <option [value]="b">{{ b }}</option> }
                </select>
                <app-field-error for="brand" [message]="terr('terminalBrand')" />
              </div>
              <div class="field">
                <label for="model">Modèle</label>
                <select id="model" [ngModel]="h.terminalId" (ngModelChange)="selectModel($event)" [disabled]="loadingTerminals() || !h.terminalBrand"
                  [class.ko]="terr('terminalId')" [attr.aria-invalid]="!!terr('terminalId')" aria-describedby="model-error">
                  <option value="">Modèle…</option>
                  @for (t of models(); track t.id) { <option [value]="t.id">{{ t.model }}</option> }
                </select>
                <app-field-error for="model" [message]="terr('terminalId')" />
              </div>
              <div class="field">
                <label for="color">Couleur</label>
                <select id="color" [ngModel]="h.terminalColorId" (ngModelChange)="h.terminalColorId = $event" [disabled]="loadingTerminals() || !selected()"
                  [class.ko]="terr('terminalColorId')" [attr.aria-invalid]="!!terr('terminalColorId')" aria-describedby="color-error">
                  <option value="">Couleur…</option>
                  @for (c of selected()?.terminal?.colors ?? []; track c.id) { <option [value]="c.id">{{ c.label }}</option> }
                </select>
                <app-field-error for="color" [message]="terr('terminalColorId')" />
              </div>
            </div>
            <div class="grid2">
              <div class="field">
                <label for="imei">IMEI</label>
                <input id="imei" inputmode="numeric" autocomplete="off" [(ngModel)]="h.imei"
                  [class.ko]="terr('imei')" [attr.aria-invalid]="!!terr('imei')" aria-describedby="imei-error" />
                <app-field-error for="imei" [message]="terr('imei')" />
              </div>
              @if (selected(); as t) {
                <div class="field">
                  <span class="label">Prix du terminal</span>
                  <span class="terminal-price">{{ euro(store.terminalPrice()) }}</span>
                  <span class="msg">Tarif {{ level() }} (niveau de l'offre {{ store.selectedOffer()?.label }})</span>
                </div>
              }
            </div>
            <p class="small muted">Le terminal est réglé en caisse. Son prix dépend du niveau de l'offre choisie.</p>
          }
        </div>

        <div class="card">
          <h2>Paiement</h2>
          <div class="seg" style="margin-bottom: 1rem"><button type="button" class="on">Prélèvement SEPA</button></div>
          <div class="field">
            <label for="holder">Titulaire du compte</label>
            <input id="holder" [(ngModel)]="sepa.holder" (ngModelChange)="sepa.ibanToken = null"
              [class.ko]="serr('holder')" [attr.aria-invalid]="!!serr('holder')" aria-describedby="holder-error" />
            <app-field-error for="holder" [message]="serr('holder')" />
          </div>
          <div class="field">
            <label for="iban">IBAN</label>
            <input id="iban" autocomplete="off" placeholder="FR76 …" [(ngModel)]="sepa.iban" (ngModelChange)="sepa.ibanToken = null"
              [class.ok]="!!sepa.ibanToken" [class.ko]="serr('iban')" [attr.aria-invalid]="!!serr('iban')" aria-describedby="iban-error" />
            @if (sepa.ibanToken; as t) {
              <span class="msg ok">Mandat contrôlé et enregistré · {{ bank(t) || 'banque inconnue' }} · compte {{ account(t) }}</span>
            }
            @else { <app-field-error for="iban" [message]="serr('iban')" /> }
          </div>
          <p class="small muted">Le mandat SEPA est signé hors de l'outil. Aucun paiement par carte bancaire dans l'outil.</p>
        </div>
      }
    </app-page>
  `,
})
export class MaterielScreen {
  protected readonly store = inject(OrderStore);
  protected readonly bank = formatBank;
  protected readonly account = formatTokenAccount;
  private readonly orders = inject(OrderApi);
  private readonly simBlock = viewChild.required(SimBlock);

  /** Catalogue des terminaux en cours de chargement : marque, modèle et couleur ne sont pas encore sélectionnables. */
  protected readonly loadingTerminals = signal(false);
  /** Marques et modèles : seulement les terminaux tarifés pour la gamme de l'offre choisie. */
  protected readonly brands = computed(() => terminalBrands(this.offerTerminals()));
  /** Marque choisie, pour recalculer la liste des modèles. */
  private readonly brand = signal(this.store.draft.hardware.terminalBrand);
  protected readonly models = computed(() =>
    this.offerTerminals()
      .filter((t) => t.brand === this.brand())
      .sort((a, b) => a.model.localeCompare(b.model, 'fr', { numeric: true })),
  );
  protected readonly busy = signal(false);
  protected readonly submitted = signal(false);
  protected readonly euro = formatEuro;

  constructor() {
    const sepa = this.store.draft.sepa;
    if (!sepa.holder) {
      const i = this.store.draft.identity;
      sepa.holder = `${i.prenom} ${i.nom}`.trim();
    }
    // Terminaux appelés une seule fois par commande, puis filtrés selon la gamme de l'offre choisie.
    void run(this.loadingTerminals, async () => {
      await this.store.loadTerminals();
      this.store.dropUnavailableTerminal();
      this.brand.set(this.store.draft.hardware.terminalBrand);
    });
  }

  /** Terminaux proposés avec l'offre choisie (tarifés pour sa gamme). */
  private offerTerminals(): Terminal[] {
    return this.store.offerTerminals();
  }

  /** Tarif unique de la Carte Prépayée choisie. */
  protected cardPrice(): number {
    return oneOffPrice(this.store.selectedOffer());
  }

  protected isCard(): boolean {
    return this.store.selectedOffer()?.family === 'prepaye';
  }

  /** Modèle choisi (avec sa couleur éventuelle). */
  protected selected(): { terminal: Terminal } | null {
    return this.store.selectedTerminal();
  }

  protected level(): string {
    const offer = this.store.selectedOffer();
    return offer ? levelLabel(offer.level) : '';
  }

  /** Changer de marque efface le modèle et la couleur. */
  protected selectBrand(brand: string): void {
    const h = this.store.draft.hardware;
    h.terminalBrand = brand;
    this.brand.set(brand);
    h.terminalId = '';
    h.terminalColorId = '';
  }

  /** Changer de modèle efface la couleur, sauf si le modèle n'en propose qu'une : elle est alors présélectionnée. */
  protected selectModel(id: string): void {
    const h = this.store.draft.hardware;
    h.terminalId = id;
    const colors = this.store.terminals().find((t) => t.id === id)?.colors ?? [];
    h.terminalColorId = colors.length === 1 ? colors[0].id : '';
  }

  protected terr(field: TerminalField): string | null {
    return this.submitted() ? (terminalErrors(this.store.draft.hardware)[field] ?? null) : null;
  }

  protected serr(field: 'holder' | 'iban'): string | null {
    const sepa = this.store.draft.sepa;
    return this.submitted() ? (sepaErrors(sepa.holder, sepa.iban)[field] ?? null) : null;
  }

  private invalid(): boolean {
    if (this.simBlock().error()) return true;
    if (this.isCard()) return false;
    const h = this.store.draft.hardware;
    const sepa = this.store.draft.sepa;
    return Object.keys(terminalErrors(h)).length > 0 || Object.keys(sepaErrors(sepa.holder, sepa.iban)).length > 0;
  }

  /** Rappel près du bouton, tant qu'il reste des champs en erreur. */
  protected hint(): string | null {
    return this.submitted() && this.invalid() ? CORRECT_FIELDS : null;
  }

  async next(): Promise<void> {
    this.submitted.set(true);
    await run(this.busy, async () => {
      const simOk = await this.simBlock().check();
      const h = this.store.draft.hardware;
      const sepa = this.store.draft.sepa;
      if (!simOk || this.invalid()) return focusFirstError();
      if (this.isCard()) {
        h.withTerminal = false;
        sepa.ibanToken = null;
      } else if (!sepa.ibanToken) {
        sepa.ibanToken = await this.orders.storeMandate(sepa.holder, sepa.iban);
      }
      this.store.go('confirmation');
    });
  }
}
