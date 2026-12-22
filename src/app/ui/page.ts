import { Component, inject, input, output } from '@angular/core';
import { OrderStore } from '../store/order.store';
import { Recap } from './recap';

/** Gabarit d'écran : contenu à gauche, récapitulatif et action principale à droite. */
@Component({
  selector: 'app-page',
  imports: [Recap],
  template: `
    <div class="page">
      <section class="content">
        <h1>{{ title() }}</h1>
        <ng-content />
      </section>
      <aside class="recap-panel" aria-label="Récapitulatif">
        <app-recap />
        @if (hint()) {
          <p class="hint">{{ hint() }}</p>
        }
        @if (cancellable()) {
          <button type="button" class="btn dark" [disabled]="busy()" (click)="cancel()">Annuler la commande</button>
        }
        <button type="button" class="btn primary" [disabled]="disabled() || busy()" (click)="primary.emit()">
          @if (busy()) { <span class="spinner" aria-hidden="true"></span> }
          {{ primaryLabel() }}
        </button>
      </aside>
    </div>
  `,
})
export class Page {
  readonly title = input.required<string>();
  readonly primaryLabel = input('Continuer');
  readonly disabled = input(false);
  readonly busy = input(false);
  readonly hint = input<string | null>(null);
  readonly primary = output<void>();

  private readonly store = inject(OrderStore);

  /** Rien à annuler sur l'écran Nouvelle demande (premier écran de la prise de commande). */
  protected cancellable(): boolean {
    return this.store.screen() !== 'identification';
  }

  /** Abandon de la prise de commande, après confirmation : tout est oublié et on revient à l'écran Nouvelle demande. */
  protected cancel(): void {
    if (window.confirm('Annuler la prise de commande ? Les informations saisies seront perdues.')) {
      this.store.reset();
    }
  }
}
