// ContactPerp — contact perp (collect-cycle leaf).  Implements the
// Charge → markReady → collect lifecycle: vshiftclick triggers a
// server chargePerp, which on success starts a markTimer; when the
// timer ticks down, markReady stamps a DecoratorReady on the node;
// vclick on that decorator drives the collectPerp request that pays
// out and queues the resulting profile set into the Database.
//
// Extracted from scripts/Game.js's IIFE in PR 14 of issue #147.

import { ContactPopup } from '../components/popups/ContactPopup.js';
import { toKSNum } from '../dd-helpers.js';
import { type GameNodeConfig } from './GameNode.js';
import {
  GamePerp,
  type GameRootForPerp,
  type RenderNodeLike,
  type RenderPopupLike,
} from './GamePerp.js';
import { ProfileSet, dropProfileSet } from './ProfileSet.js';
import { buildContactPopupVM } from './contactView.js';

/** Decorator surface used by ContactPerp.markReady / collect. */
interface DecoratorReadyLike {
  on(ev: string, handler: (...args: unknown[]) => void): void;
  setClickable(v: boolean): void;
  setFrame(name: string): void;
  FXSproing(): void;
  FXPulse(): void;
  FXBling(opts: { text: string; extendClass?: string }): void;
  FXSuck(cb?: () => void): void;
  FXNoAP(): void;
  FXStop(): void;
  FXError(): void;
}

interface ContactRenderNodeLike extends RenderNodeLike {
  FXCharge?(): void;
  FXNoAP?(): void;
  FXDataOut?(): void;
}

interface GameRootForContactPerp extends GameRootForPerp {
  cash_value: number;
  ap_value: number;
  karma_value: number;
  getDatabase(): { cue(ps: unknown, origin: unknown, collect_id: unknown): unknown };
}

export class ContactPerp extends GamePerp {
  override renderType = 'Perp';
  override sticky = false;

  renderReady?: DecoratorReadyLike;

  protected override get groot(): GameRootForContactPerp {
    return this.GameRoot as unknown as GameRootForContactPerp;
  }

  constructor(config: GameNodeConfig) {
    super(config);
    if (this.gestalt !== undefined) {
      this.groot.IPerps[this.gestalt] = true;
    }
  }

  override openPopup(): RenderPopupLike {
    const vm = buildContactPopupVM(
      (this.data ?? {}) as Parameters<typeof buildContactPopupVM>[0],
      this.states
    );
    const handle = this.openPreactPopup(ContactPopup, { vm });
    return handle as RenderPopupLike;
  }

  override extendEventHandlers(): void {
    const gnode = this;

    gnode.on('vshiftclick', function (e: unknown) {
      ContactPerp._stopProp(e);
      gnode.Charge();
    });
    gnode.on('vclick', function (e: unknown) {
      ContactPerp._stopProp(e);
      // FIXME: Prepare data move this to own function
      const dataRec = gnode.data as {
        ProfileSet?: unknown;
        tokens?: ConstructorParameters<typeof ProfileSet>[1];
      };
      dropProfileSet(dataRec.ProfileSet);
      dataRec.ProfileSet = new ProfileSet({ markNew: true }, dataRec.tokens ?? []);
      gnode.openPopup();
    });
    gnode.on('node_ready', function (e: unknown) {
      ContactPerp._stopProp(e);
      // FIXME result has no meaning here?! since A) event can be
      // triggered by non-socket-io b) markready takes no argument.
      gnode.markReady();
    });
  }

  Charge(): void {
    const groot = this.groot;
    const dataRec = (this.data || {}) as { charge_cost?: number };
    const rn = this.renderNode as ContactRenderNodeLike | undefined;
    if ((dataRec.charge_cost ?? 0) > groot.cash_value) {
      if (this.renderPopup && (this.renderPopup as RenderPopupLike).open) {
        (this.renderPopup as RenderPopupLike).trigger('no_cash');
      } else {
        rn?.FXNoCash?.();
      }
      return;
    }
    const popup = (): RenderPopupLike | undefined =>
      this.renderPopup as RenderPopupLike | undefined;
    this._sendCharge({
      onError(r) {
        if (r.error === 1) {
          groot.reconcileAP(r);
          if (popup()?.open) popup()?.trigger('no_AP');
          else rn?.FXNoAP?.();
        } else if (popup()?.open) {
          popup()?.trigger('no_cash');
        } else {
          rn?.FXNoCash?.();
        }
      },
      onCharged() {
        rn?.FXCharge?.();
      },
    });
  }

  collect(): void {
    const gperp = this;
    const groot = this.groot;
    const deco = this.renderReady;
    const popup = this.renderPopup as RenderPopupLike | undefined;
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
        if (!inner.profile_set) return;
        const amount = inner.profile_set.profiles_value;
        if (popup) popup.trigger('popup_close');
        groot.updateGameValues(r.game_values || {}, r.levelup === true, r.missions);
        if (r.karma_incident) {
          groot.makeNotifications({ karma: { gestalt: r.karma_incident } });
        }
        deco.FXBling({ text: toKSNum(amount), extendClass: 'ProfileBling' });
        deco.FXSuck(function () {
          (gperp.renderNode as ContactRenderNodeLike | undefined)?.FXDataOut?.();
          delete gperp.renderReady;
        });
        groot.getDatabase().cue(inner.profile_set, inner.origin, inner.collect_id);
        gperp.setState('idle', true);
      },
      function () {
        if (popup) popup.trigger('no_AP');
        else deco.FXNoAP();
        console.warn('collect failed');
      }
    );
  }

  override markReady(): void {
    // Idempotent: a duplicate node_ready must not stack a 2nd DecoratorReady.
    if (this.renderReady) return;
    const deco = this._showReady<DecoratorReadyLike>(() => this.collect());
    if (deco) this.renderReady = deco;
  }
}
