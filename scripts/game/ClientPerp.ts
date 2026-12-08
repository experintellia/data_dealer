// ClientPerp — client perp (formerly Customer).  Implements the same
// charge → markReady → collect lifecycle as ContactPerp but pays out
// in cash (FXKatsching, MoneyBling) instead of profile data, and
// derives its income from the DB token mix via getIncome / getKarma-
// Penalty (the karma factor scales the income on negative karma).
//
// Extracted from scripts/Game.js's IIFE in PR 15 of issue #147.

import { ClientPopup } from '../components/popups/ClientPopup.js';
import { toKSNum } from '../dd-helpers.js';
import { type GameNodeConfig } from './GameNode.js';
import {
  GamePerp,
  type GameRootForPerp,
  type RenderNodeLike,
  type RenderPopupLike,
} from './GamePerp.js';
import { ProfileSet, dropProfileSet } from './ProfileSet.js';
import { buildClientPopupVM } from './clientView.js';

interface DecoratorReadyLike {
  on(ev: string, handler: (...args: unknown[]) => void): void;
  setClickable(v: boolean): void;
  setFrame(name: string): void;
  remove(): void;
  FXSproing(): void;
  FXPulse(): void;
  FXBling(opts: { text: string; extendClass?: string; wait?: number }): void;
  FXKatsching(cb?: () => void): void;
  FXNoAP(): void;
  FXStop(): void;
  FXError(): void;
}

interface ClientRenderNodeLike extends RenderNodeLike {
  FXDataIn?(): void;
  FXCharge?(arg?: string): void;
  FXNoAP?(): void;
  FXAP?(): void;
}

interface TokenRef {
  gestalt: string;
  amount: number;
}

interface GameRootForClientPerp extends GameRootForPerp {
  ap_value: number;
  karma_value: number;
  getDBTokenAmount(gestalt: string): number;
  getDBFactorNormalized(): number;
}

export class ClientPerp extends GamePerp {
  override renderType = 'Perp';
  override cableType = 'out' as const;
  override labelClass = 'client';
  override sticky = false;

  renderReady?: DecoratorReadyLike;

  protected override get groot(): GameRootForClientPerp {
    return this.GameRoot as unknown as GameRootForClientPerp;
  }

  constructor(config: GameNodeConfig) {
    super(config);
    if (this.gestalt !== undefined) {
      this.groot.IPerps[this.gestalt] = true;
    }
  }

  override openPopup(): RenderPopupLike {
    const vm = buildClientPopupVM(
      (this.data ?? {}) as Parameters<typeof buildClientPopupVM>[0],
      this.states
    );
    const handle = this.openPreactPopup(ClientPopup, { vm });
    return handle as RenderPopupLike;
  }

  override AniTick(): void {
    (this.renderNode as ClientRenderNodeLike | undefined)?.FXDataIn?.();
  }

  getKarmaPenalty(): number {
    const groot = this.groot;
    const karma = groot.karma_value;
    let karma_factor = (karma + 100) / 200 + 0.5;
    karma_factor = karma_factor > 1 ? 1 : karma_factor;
    const dataRec = (this.data || {}) as { karma_penalty?: boolean };
    dataRec.karma_penalty = karma_factor < 1;
    return karma_factor;
  }

  /** Computes the karma-independent income base (token-amount sum × DB
   *  fill factor, raised to the 0.6 exponent).  Extracted so the two
   *  back-to-back `getIncome()` / `getIncome(true)` calls in the click
   *  handler share a single token reduction + DB walk. */
  private getIncomeBase(): number {
    const groot = this.groot;
    const dataRec = (this.data || {}) as { consumed_tokens?: TokenRef[] };
    const sum = (dataRec.consumed_tokens ?? []).reduce((memo, token) => {
      return memo + (groot.getDBTokenAmount(token.gestalt) * token.amount) / 10000;
    }, 0);
    return (sum * groot.getDBFactorNormalized()) ** 0.6;
  }

  getIncome(nopenalty?: boolean): number {
    const dataRec = (this.data || {}) as { income_base?: number; income_factor?: number };
    const base_income = dataRec.income_base ?? 0;
    const base_income_factor = dataRec.income_factor ?? 0;
    const amount = this.getIncomeBase();
    const karma_penalty_factor = nopenalty ? 1 : this.getKarmaPenalty();
    return Math.trunc(
      karma_penalty_factor *
        Math.round(base_income + amount * base_income * (base_income_factor / 1000))
    );
  }

  override extendEventHandlers(): void {
    const gnode = this;

    gnode.on('vshiftclick', function (e: unknown) {
      ClientPerp._stopProp(e);
      gnode.Charge();
    });

    gnode.on('vclick', function (e: unknown) {
      ClientPerp._stopProp(e);
      // FIXME: Compile some data, move to extra method
      const dataRec = gnode.data as {
        ProfileSet?: unknown;
        ConsumedProfileSet?: unknown;
        income?: number;
        income_nopenalty?: number;
        consumed_tokens?: ConstructorParameters<typeof ProfileSet>[1];
      };
      dropProfileSet(dataRec.ProfileSet);
      dropProfileSet(dataRec.ConsumedProfileSet);
      dataRec.ProfileSet = new ProfileSet(
        { DBAmounts: true, lockNotInDB: true, filter_is_query: 'blue', sortByGestalt: true },
        dataRec.consumed_tokens ?? []
      );
      dataRec.ConsumedProfileSet = new ProfileSet(
        { lockNotInDB: true, DBAmounts: true, filter_is_query: 'orange', sortByGestalt: true },
        dataRec.consumed_tokens ?? []
      );
      dataRec.income = gnode.getIncome();
      dataRec.income_nopenalty = gnode.getIncome(true);
      gnode.openPopup();
    });

    gnode.on('node_ready', function (e: unknown) {
      ClientPerp._stopProp(e);
      gnode.markReady();
    });
  }

  collect(): void {
    const gperp = this;
    const groot = this.groot;
    const deco = gperp.renderReady;
    const popup = gperp.renderPopup as RenderPopupLike | undefined;
    if (groot.ap_value < 1) {
      if (popup) popup.trigger('no_AP');
      else deco?.FXNoAP();
      return;
    }
    if (!deco) return;
    gperp._sendCollect(
      deco,
      function (r) {
        const inner = r.result;
        if (inner.cash === undefined) return;
        const amount = inner.cash;
        if (popup) popup.trigger('popup_close');
        groot.updateGameValues(r.game_values || {}, r.levelup === true, r.missions);
        deco.FXBling({ text: `$${toKSNum(amount)}`, extendClass: 'MoneyBling', wait: 600 });
        if (r.karma_incident) {
          groot.makeNotifications({ karma: { gestalt: r.karma_incident } });
        }
        deco.FXKatsching(function () {
          gperp.renderReady?.remove();
          delete gperp.renderReady;
        });
        gperp.setState('idle', true);
      },
      function (r) {
        // Engine error 4 is "no AP": same cue as the other perps.
        const noAP = r.error === 4;
        if (popup) popup.trigger(noAP ? 'no_AP' : 'error');
        else if (noAP) deco.FXNoAP();
        else deco.FXError();
        console.warn('collect failed', r.error);
      }
    );
  }

  override markReady(): void {
    // Idempotent: a duplicate node_ready must not stack a 2nd DecoratorReady.
    if (this.renderReady) return;
    const deco = this._showReady<DecoratorReadyLike>(() => this.collect(), { mode: 'money' });
    if (deco) this.renderReady = deco;
  }

  Charge(): void {
    const gnode = this;
    const groot = this.groot;
    const rn = gnode.renderNode as ClientRenderNodeLike | undefined;
    if (groot.ap_value < 1) {
      if (gnode.renderPopup && (gnode.renderPopup as RenderPopupLike).open) {
        (gnode.renderPopup as RenderPopupLike).trigger('no_AP');
      } else {
        rn?.FXNoAP?.();
      }
      return;
    }
    gnode._sendCharge({
      onError(r) {
        groot.reconcileAP(r);
        const popup = gnode.renderPopup as RenderPopupLike | undefined;
        if (popup?.open) popup.trigger('no_AP');
        else rn?.FXAP?.();
      },
      beforeValues() {
        rn?.FXDataIn?.();
      },
      onCharged() {
        rn?.FXCharge?.('AP');
      },
    });
  }
}
