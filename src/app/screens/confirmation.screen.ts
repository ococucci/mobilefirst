import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { OrderApi, OrderRequest } from '../api/order.api';
import { formatBank, formatDate, formatEuro, formatMsisdn, formatTokenAccount, formatVoie, maskIban } from '../domain/format';
import { FLOW_LABELS, ProductRef, Screen, SIM_REASONS } from '../domain/models';
import { changeService, hasOneOffPrice, levelLabel, optionLabel, parameterValues, requiresContract } from '../domain/rules';
import { OrderStore } from '../store/order.store';
import { Page } from '../ui/page';
import { run } from '../ui/run';

interface SummaryCard {
  k: string;
  v: string;
  s?: string;
  edit?: Screen;
}

/** Écrans 5, 4c, 4d et 4e : vérification de la commande, contrat et validation. */
@Component({
  selector: 'app-confirmation',
  imports: [FormsModule, Page],
  template: `
    @let c = store.draft.confirm;
    <app-page title="Vérifiez la commande" primaryLabel="Valider la commande" [disabled]="!canValidate()" [busy]="busy()"
      [hint]="hint()" (primary)="validate()">
      <div class="summary">
        @for (card of cards(); track card.k) {
          <div class="card">
            <div>
              <div class="k">{{ card.k }}</div>
              <div class="v">{{ card.v }}</div>
              @if (card.s) { <div class="s">{{ card.s }}</div> }
            </div>
            @if (card.edit) { <button type="button" class="btn link" (click)="store.go(card.edit)">Modifier</button> }
          </div>
        }
      </div>

      @if (withContract) {
        <div class="card" style="display: flex; gap: 1rem; align-items: center; justify-content: space-between; flex-wrap: wrap">
          <div>
            <h3 style="margin: 0">Contrat</h3>
            <span class="muted">Relisez le contrat avec le client avant de valider.</span>
            @if (c.contractRef) { <div class="small muted">Document stocké · {{ c.contractRef }}</div> }
          </div>
          <button type="button" class="btn" (click)="download()" [disabled]="generating()">
            @if (generating()) { <span class="spinner"></span> } @else { <span aria-hidden="true">⤓</span> }
            Télécharger le contrat (PDF)
          </button>
        </div>
      } @else {
        <div class="notice info">Aucun contrat n'est généré pour une modification d'options : acceptez les CGV et validez directement.</div>
      }

      <div class="card">
        @if (withContract) {
          <label class="check"><input type="checkbox" [(ngModel)]="c.signed" /><strong class="body">Le client a signé le contrat</strong></label>
        }
        <label class="check"><input type="checkbox" [(ngModel)]="c.cgv" /><span class="body">J'accepte les conditions générales de vente</span></label>
        <label class="check"><input type="checkbox" [(ngModel)]="c.rgpd" /><span class="body">J'ai pris connaissance de la politique de données personnelles</span></label>
      </div>
    </app-page>
  `,
})
export class ConfirmationScreen {
  protected readonly store = inject(OrderStore);
  private readonly orders = inject(OrderApi);

  private readonly flow = this.store.flow() ?? 'acquisition';
  protected readonly withContract = requiresContract(this.flow);
  protected readonly busy = signal(false);
  protected readonly generating = signal(false);
  protected readonly cards = computed(() => this.buildCards());

  protected canValidate(): boolean {
    const c = this.store.draft.confirm;
    return (!this.withContract || c.signed) && c.cgv && c.rgpd;
  }

  protected hint(): string | null {
    const c = this.store.draft.confirm;
    if (this.withContract && !c.signed) return 'Cochez « Le client a signé le contrat » pour valider.';
    if (!c.cgv || !c.rgpd) return 'Acceptez les CGV et la politique de données personnelles.';
    return null;
  }

  private buildCards(): SummaryCard[] {
    const s = this.store;
    const d = s.draft;
    const i = d.identity;
    const line = s.selectedLine();
    const cards: SummaryCard[] = [];
    const offerCard = (): SummaryCard => {
      const offer = s.selectedOffer();
      const b = s.breakdown();
      const opts = d.options.length ? ` + ${d.options.length} option${d.options.length > 1 ? 's' : ''}` : '';
      // Carte Prépayée : un tarif unique réglé en caisse, pas de mensualité.
      const extras = hasOneOffPrice(offer)
        ? [`Tarif unique ${formatEuro(offer?.price ?? 0)}, à régler en caisse`, b?.total ? `options ${formatEuro(b.total)}/mois` : '']
        : [
            s.selectedPromo() ? `Remise ${s.selectedPromo()!.label}` : '',
            b?.openMl ? `Remise Open ML −${formatEuro(b.openMl)}` : '',
            b ? `${formatEuro(b.total)}/mois` : '',
          ];
      const details = extras.filter(Boolean);
      return { k: this.flow === 'forfait' ? 'Nouvelle offre' : 'Forfait', v: (offer?.label ?? '') + opts, s: details.join(' · '), edit: 'forfait' };
    };

    if (this.flow === 'acquisition') {
      cards.push({ k: 'Titulaire', v: s.holderName(), s: `Né(e) le ${formatDate(i.dateNaissance)} · ${i.pieceType} ${i.pieceNumero}`, edit: 'client' });
      cards.push({
        k: 'Adresse de facturation',
        v: formatVoie(d.address),
        s: [`${d.address.codePostal} ${d.address.commune}`, d.address.complement].filter((x) => x.trim()).join(' · '),
        edit: 'client',
      });
      const n = d.number;
      cards.push({
        k: "Numéro d'appel",
        v: formatMsisdn(s.orderMsisdn()),
        s: n.mode === 'portabilite' ? `Portabilité depuis ${n.operatorLabel || n.operator} le ${formatDate(n.portingDate)}` : 'Nouveau numéro',
        edit: 'forfait',
      });
      cards.push(offerCard());
      const h = d.hardware;
      const card = s.selectedOffer()?.family === 'prepaye';
      cards.push({
        k: 'Matériel et paiement',
        v: `${h.simType === 'esim' ? 'eSIM' : 'SIM physique'} · ${card ? 'Puce à régler en caisse' : 'SEPA'}`,
        // Le prélèvement a sa propre carte (banque et compte) quand le mandat est enregistré.
        s: card || d.sepa.ibanToken ? `ICCID ${h.iccid}` : `IBAN ${maskIban(d.sepa.iban)}`,
        edit: 'materiel',
      });
      // Prélèvement SEPA : banque et compte tokenisés, pour vérifier avec le client (l'IBAN n'est jamais affiché en clair).
      const token = d.sepa.ibanToken;
      if (!card && token) {
        cards.push({ k: 'Prélèvement SEPA', v: token.bankName || 'Banque inconnue', s: [formatBank({ bankBranchName: token.bankBranchName, codeBic: token.codeBic }), `Compte ${formatTokenAccount(token)}`].filter(Boolean).join(' · '), edit: 'materiel' });
      }
      const t = s.selectedTerminal();
      if (t) {
        const level = levelLabel(s.selectedOffer()!.level);
        cards.push({
          k: 'Terminal',
          v: `${t.terminal.brand} ${t.terminal.model}${t.color ? ' · ' + t.color.label : ''}`,
          s: `${formatEuro(s.terminalPrice())} (tarif ${level}) à régler en caisse · IMEI ${h.imei}`,
          edit: 'materiel',
        });
      }
      return cards;
    }

    cards.push({ k: 'Ligne', v: formatMsisdn(line?.msisdn ?? ''), s: `${s.holderName()} · ${FLOW_LABELS[this.flow]}`, edit: 'ligne' });
    cards.push({ k: 'Offre actuelle', v: line?.offerLabel ?? '', s: line?.monthlyPrice != null ? `${formatEuro(line.monthlyPrice)}/mois` : 'Sans mensualité' });
    if (this.flow === 'forfait') cards.push(offerCard());
    if (this.flow === 'options') {
      const diff = s.optionsChange();
      const names = (ids: string[]) => ids.map((id) => { const o = s.option(id); return o ? optionLabel(o, s.optionValues(o)) : id; }).join(', ') || '—';
      cards.push({ k: 'Options ajoutées', v: names(diff.added), edit: 'options' });
      cards.push({ k: 'Options retirées', v: names(diff.removed), s: `Variation ${diff.delta >= 0 ? '+' : '−'}${formatEuro(Math.abs(diff.delta))}/mois`, edit: 'options' });
      const modified = s.modifiedOptions();
      if (modified.length) cards.push({ k: 'Options modifiées', v: names(modified), edit: 'options' });
    }
    if (this.flow === 'sim') {
      cards.push({ k: 'Raison', v: SIM_REASONS.find((r) => r.id === d.simReason)?.label ?? '', edit: 'ligne' });
      cards.push({
        k: 'Nouvelle SIM',
        v: d.hardware.simType === 'esim' ? 'eSIM' : 'SIM physique',
        s: `ICCID ${d.hardware.iccid}${s.cashDue() ? ` · Frais ${formatEuro(s.cashDue())} à régler en caisse` : ''}`,
        edit: 'sim',
      });
    }
    return cards;
  }

  /** Le serveur contrôle la commande, génère le contrat (api EPC) et le stocke (Api-document). */
  private async ensureContract(): Promise<string> {
    const c = this.store.draft.confirm;
    c.contractRef ??= await this.orders.generateContract(this.request());
    return c.contractRef;
  }

  async download(): Promise<void> {
    await run(this.generating, async () => {
      const pdf = await this.orders.downloadContract(await this.ensureContract());
      const url = URL.createObjectURL(pdf);
      const a = document.createElement('a');
      a.href = url;
      a.download = `contrat-${this.store.customer()?.id ?? 'client'}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  async validate(): Promise<void> {
    if (!this.canValidate()) return;
    const s = this.store;
    await run(this.busy, async () => {
      if (this.withContract) await this.ensureContract();
      // Le montant à régler en caisse est celui recalculé par le serveur.
      const { orderNumber, createdAt, cashDue } = await this.orders.create(this.request());
      s.result.set({ orderNumber, createdAt: new Date(createdAt), cashDue });
      s.go('succes');
    });
  }

  /** Commande au format de l'API (même corps pour le contrat et pour la validation). */
  private request(): OrderRequest {
    const s = this.store;
    const d = s.draft;
    const iccid = d.hardware.iccid.replace(/\s/g, '');
    const openMl = d.openMl.enabled && d.openMl.valid === true;
    // Remise Open ML de l'offre (avec son bscsId), envoyée seulement si le sponsor est activé et reconnu.
    const openMlOffer = openMl ? (s.offer(d.offerId)?.openMl ?? null) : null;
    // Sponsor tel que renvoyé par RHOC (le serveur le revérifie à la validation).
    const o = d.openMl;
    const openMlSponsor = openMl ? { msisdn: o.msisdn || o.sponsor, lastName: o.lastName, firstName: o.firstName, tokenId: o.tokenId ?? '' } : null;
    const openMlConditionsAccepted = openMl ? d.openMl.conditions : null;
    // Offre, remise et options en références (id, identifiant BSCS, libellé) ; le serveur les recale sur le catalogue.
    const offerRef = s.offer(d.offerId);
    const offer: ProductRef | null = d.offerId ? { id: d.offerId, bscsId: offerRef?.bscsId ?? null, libelle: offerRef?.label ?? null } : null;
    // Remise choisie (la première de l'offre par défaut) ; le serveur la vérifie et la complète depuis le catalogue.
    const p = s.selectedPromo();
    const promo: ProductRef | null = offer && p ? { id: p.id, bscsId: p.bscsId ?? null, libelle: p.label } : null;
    // Options proposées seulement : les autres options de la ligne (services techniques…) ne sont pas envoyées.
    // Chaque option porte les valeurs retenues de ses paramètres (saisie, ligne ou catalogue).
    const paramsOf = (id: string) => {
      const o = s.option(id);
      return o ? parameterValues(o, s.optionValues(o)) : null;
    };
    const options: ProductRef[] = d.options.flatMap((id) => {
      const o = s.option(id);
      if (!o) return [];
      const parameters = paramsOf(id);
      return [{ id, bscsId: o.bscsId ?? null, libelle: o.label, ...(parameters ? { parameters } : {}) }];
    });
    const base: OrderRequest = {
      flow: this.flow,
      customerId: s.customer()?.id ?? '',
      searchMsisdn: s.searchMsisdn() || null,
      contractRef: d.confirm.contractRef,
      contractSigned: d.confirm.signed,
      cgvAccepted: d.confirm.cgv,
      privacyAccepted: d.confirm.rgpd,
    };
    switch (this.flow) {
      case 'acquisition': {
        const n = d.number;
        const card = s.selectedOffer()?.family === 'prepaye';
        return {
          ...base,
          holder: d.identity,
          billingAddress: d.address,
          number:
            n.mode === 'nouveau'
              ? { mode: 'nouveau', msisdn: n.msisdn }
              : { mode: 'portabilite', rio: n.rio, portedMsisdn: n.portedMsisdn, operator: n.operator, portingDate: n.portingDate },
          offer,
          promo,
          options,
          openMl: openMlOffer,
          openMlSponsor,
          openMlConditionsAccepted,
          sim: { type: d.hardware.simType, iccid },
          terminal: d.hardware.withTerminal && !card
            ? { id: d.hardware.terminalId, colorId: d.hardware.terminalColorId, imei: d.hardware.imei }
            : null,
          ibanToken: card ? null : d.sepa.ibanToken,
          // Titulaire du compte saisi avec l'IBAN (peut différer du titulaire de la ligne).
          ibanHolder: card ? null : d.sepa.holder.trim() || null,
        };
      }
      case 'forfait':
        return { ...base, lineMsisdn: d.lineMsisdn, offer, promo, options, openMl: openMlOffer, openMlSponsor, openMlConditionsAccepted };
      case 'options':
        // Ajouts et retraits, tels qu'affichés au conseiller (le serveur les recalcule).
        return { ...base, lineMsisdn: d.lineMsisdn, options, changeService: changeService(s.optionsChange(), s.optionsOffer(), paramsOf, s.modifiedOptions()) };
      case 'sim':
        return { ...base, lineMsisdn: d.lineMsisdn, simReason: d.simReason, sim: { type: d.hardware.simType, iccid } };
    }
  }
}
