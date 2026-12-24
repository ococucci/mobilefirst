import { Component, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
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
          <button type="button" class="btn dark" [disabled]="busy()" (click)="askCancel()">Annuler la commande</button>
        }
        <button type="button" class="btn primary" [disabled]="disabled() || busy()" (click)="primary.emit()">
          @if (busy()) { <span class="spinner" aria-hidden="true"></span> }
          {{ primaryLabel() }}
        </button>
      </aside>
    </div>

    @if (confirming()) {
      <div class="modal-backdrop" (click)="keep()">
        <div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="cancel-title" aria-describedby="cancel-text"
          (click)="$event.stopPropagation()" (keydown.escape)="keep()">
          <h2 id="cancel-title">Annuler la commande ?</h2>
          <p id="cancel-text" class="muted">Les informations saisies seront perdues et vous reviendrez à l'écran Nouvelle demande.</p>
          <div class="modal-actions">
            <button #keepButton type="button" class="btn" (click)="keep()">Reprendre la commande</button>
            <button type="button" class="btn dark" (click)="cancel()">Annuler la commande</button>
          </div>
        </div>
      </div>
    }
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

  /**
   * Partout dès qu'une commande est commencée. Sur l'écran Nouvelle demande, seulement si un client est déjà identifié
   * ou une demande choisie (retour sur cet écran en cours de commande) : sinon il n'y a rien à annuler.
   */
  protected cancellable(): boolean {
    const s = this.store;
    return s.screen() !== 'identification' || s.customer() !== null || s.flow() !== null;
  }

  /** Fenêtre de confirmation de l'abandon de la commande. */
  protected readonly confirming = signal(false);
  private readonly keepButton = viewChild<ElementRef<HTMLButtonElement>>('keepButton');

  protected askCancel(): void {
    this.confirming.set(true);
    // Focus sur « Reprendre la commande » : Entrée ou Échap par réflexe ne font rien perdre.
    setTimeout(() => this.keepButton()?.nativeElement.focus());
  }

  protected keep(): void {
    this.confirming.set(false);
  }

  /** Abandon confirmé : tout est oublié et on revient à l'écran Nouvelle demande. */
  protected cancel(): void {
    this.confirming.set(false);
    this.store.reset();
  }
}
