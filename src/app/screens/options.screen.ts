import { Component, inject, signal } from '@angular/core';
import { formatEuro, formatMsisdn } from '../domain/format';
import { OrderStore } from '../store/order.store';
import { CustomerBanner } from '../ui/customer-banner';
import { focusFirstError } from '../ui/field-error';
import { OptionParameters } from '../ui/option-parameters';
import { Page } from '../ui/page';
import { run } from '../ui/run';

/** Écran 3d : ajout ou retrait d'options sur une ligne existante. */
@Component({
  selector: 'app-options',
  imports: [OptionParameters, Page, CustomerBanner],
  template: `
    @let d = store.draft;
    @let line = store.selectedLine();
    <app-page title="Changement d'option" (primary)="next()" [hint]="error()">
      @if (line) {
        <app-customer-banner badge="Changement d'option" [title]="'Ligne ' + fmt(line.msisdn)"
          [subtitle]="store.holderName() + ' · Offre actuelle : ' + line.offerLabel" />
      }
      <div class="card">
        <h2>Options mobile</h2>
        <p class="muted small">
          Cochez pour ajouter, décochez pour retirer. Les options actives sont cochées. Une option incompatible avec une
          option cochée est grisée : décochez d'abord l'option qui la bloque.
        </p>
        @let blocked = store.blockedOptions();
        @let modified = store.modifiedOptions();
        @if (loadingOffers()) {
          <p class="msg loading" role="status"><span class="spinner"></span> Chargement des options de l'offre (catalogue)…</p>
        } @else {
        @for (o of store.optionsOffer()?.options ?? []; track o.id) {
          @let active = o.included || line?.options?.includes(o.id);
          @let checked = o.included || d.options.includes(o.id);
          @let blocker = blocked.get(o.id);
          <label class="check" [class.disabled]="o.included || blocker">
            <span class="body">
              {{ o.label }}
              @if (blocker) { <span class="incompatible">Incompatible avec {{ blocker }}</span> }
            </span>
            @if (o.included) { <span class="badge green">Incluse</span> }
            @else if (active && checked && modified.includes(o.id)) { <span class="badge orange">À modifier</span> }
            @else if (active && checked) { <span class="badge green">Active</span> }
            @else if (!active && checked) { <span class="badge orange">À ajouter</span> }
            @else if (active && !checked) { <span class="badge soft">À retirer</span> }
            @if (!o.included) { <span class="price">+{{ euro(o.price) }}/mois</span> }
            <input type="checkbox" [disabled]="o.included || !!blocker" [checked]="checked" (change)="setOption(o.id, $any($event.target).checked)" />
          </label>
          @if (checked && o.parameters?.length) {
            <app-option-parameters [option]="o" [showErrors]="submitted()" />
          }
        } @empty {
          <p class="muted">Aucune option n'est proposée avec l'offre actuelle de cette ligne.</p>
        }
        }
        @if (error()) { <span class="msg ko group-error" role="alert">{{ error() }}</span> }
      </div>
    </app-page>
  `,
})
export class OptionsScreen {
  protected readonly store = inject(OrderStore);
  /** Options proposées en cours de chargement (eligibleOptions, pour l'offre actuelle de la ligne). */
  protected readonly loadingOffers = signal(false);

  constructor() {
    // Options proposées pour l'offre actuelle de la ligne (eligibleOptions) : le catalogue n'est pas nécessaire.
    void run(this.loadingOffers, async () => void (await this.store.loadEligibleOptions()));
  }
  protected readonly error = signal<string | null>(null);
  protected readonly submitted = signal(false);
  protected readonly fmt = formatMsisdn;
  protected readonly euro = formatEuro;

  protected setOption(id: string, checked: boolean): void {
    const d = this.store.draft;
    d.options = checked ? [...new Set([...d.options, id])] : d.options.filter((o) => o !== id);
    this.error.set(null);
  }

  next(): void {
    this.submitted.set(true);
    // Paramètres des options choisies à renseigner : affichés en rouge.
    if (this.store.optionsWithParameterErrors().length) return focusFirstError();
    const diff = this.store.optionsChange();
    if (!diff.added.length && !diff.removed.length && !this.store.modifiedOptions().length) {
      this.error.set('Ajoutez, retirez ou modifiez au moins une option.');
      return;
    }
    this.store.go('confirmation');
  }
}
