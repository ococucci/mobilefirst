import { Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { OfferOption, OptionParameter } from '../domain/models';
import { optionParameterErrors } from '../domain/rules';
import { OrderStore } from '../store/order.store';
import { FieldError } from './field-error';

/**
 * Paramètres d'une option choisie : liste déroulante si des valeurs sont proposées (libellé affiché, identifiant
 * envoyé), saisie libre sinon. Pré-remplis avec la valeur de la ligne ou la valeur par défaut du catalogue.
 */
@Component({
  selector: 'app-option-parameters',
  imports: [FormsModule, FieldError],
  template: `
    @let o = option();
    <div class="option-parameters">
      @for (p of o.parameters ?? []; track p.id) {
        @let fieldId = 'param-' + o.id + '-' + p.id;
        @let error = showErrors() ? errors()[p.id] : null;
        <div class="field">
          <label [for]="fieldId">{{ p.description }}</label>
          @if (choices(p).length) {
            <select [id]="fieldId" [ngModel]="values()[p.id]" (ngModelChange)="set(p, $event)"
              [class.ko]="!!error" [attr.aria-invalid]="!!error" [attr.aria-describedby]="fieldId + '-error'">
              <option value="" disabled>Choisir</option>
              @for (c of choices(p); track c.id) { <option [value]="c.id">{{ c.label }}</option> }
            </select>
          } @else {
            <input [id]="fieldId" autocomplete="off" [ngModel]="values()[p.id]" (ngModelChange)="set(p, $event)"
              [class.ko]="!!error" [attr.aria-invalid]="!!error" [attr.aria-describedby]="fieldId + '-error'" />
          }
          <app-field-error [for]="fieldId" [message]="error" />
        </div>
      }
    </div>
  `,
})
export class OptionParameters {
  private readonly store = inject(OrderStore);
  readonly option = input.required<OfferOption>();
  readonly showErrors = input(false);
  /** Les saisies sont dans le brouillon (objet simple) : ce compteur fait recalculer les valeurs affichées. */
  private readonly version = signal(0);

  protected readonly values = computed(() => {
    this.version();
    return this.store.optionValues(this.option());
  });
  protected readonly errors = computed(() => optionParameterErrors(this.option(), this.values()));

  /** Valeurs proposées, dans l'ordre du catalogue : identifiant envoyé, libellé affiché. */
  protected choices(p: OptionParameter): { id: string; label: string }[] {
    return Object.entries(p.possibleValues ?? {}).map(([id, label]) => ({ id, label }));
  }

  protected set(p: OptionParameter, value: string): void {
    this.store.setOptionParameter(this.option().id, p.id, value);
    this.version.update((v) => v + 1);
  }

}
