// GamePerp — shared base for the 10 perp subclasses (DatabasePerp,
// CityPerp, AgentPerp, ContactPerp, PusherPerp, ClientPerp, ProxyPerp,
// ProjectPerp, TokenPerp, SupertokenPerp).  Extracted from
// scripts/Game.js's IIFE in PR 11 of issue #147.
//
// The dynamic `Game[node.game_type]` lookup in BuyPerp is routed
// through scripts/game/perpRegistry.ts because GamePerp.ts can't
// import its own subclasses directly without a load-time cycle (each
// subclass extends GamePerp).  Database / DatabasePerp resolved
// their own dynamic lookups against `perpCtors[name]` directly in
// PR 17 of issue #147; this seam stays only for GamePerp's case.

import { type RenderApi, getRender } from '../Render.js';
import appModule from '../app.js';
import {
  type OpenDialogOptions,
  type PreactDialogHandle,
  openDialog,
} from '../components/popups/dialogManager.js';
import i18n from '../i18n.js';
import type { CollectResult } from '../remote-types.js';
import { GameNode, getAllByGestalt, getByFirstId, getFirstId } from './GameNode.js';
import { mergeData } from './mergeData.js';
import { lookupPerpClass } from './perpRegistry.js';
import { type ProvidedContext, buildProvidedContext } from './providedView.js';
import { computeBuyPerpSpawnPos } from './spawnPosition.js';

// ---------------------------------------------------------------------------
// Local types
// ---------------------------------------------------------------------------

type CableType = 'in' | 'out' | 'inout';

export interface RenderNodeLike {
  /** Present on a ViewMap's renderNode — the `.PopupContainer` the
   *  legacy popup + the Preact dialog manager both mount into. */
  popupContainerDomelem?: { 0?: HTMLElement };
  sticky?: boolean;
  cableTo?(target: unknown, opts: { mode: CableType }): void;
  cableAnimatedTo?(target: unknown, opts: { mode: CableType }, cb?: () => void): void;
  addDecorator?(deco: unknown): unknown;
  hide?(): void;
  show?(): void;
  remove?(): void;
  getPosition?(): { x: number; y: number };
  getVectorTo?(target: unknown): unknown;
  getVectorPos?(vector: unknown, ratio: number): { x: number; y: number };
  parentNode?: { scrollTo?(pos: { x: number; y: number }): void };
  jdomelem?: unknown;
  FXSproing?(): void;
  FXNoCash?(): void;
  FXArise?(cb?: () => void): void;
  FXBounce?(): void;
  DecoratorNew?: { remove?(): void };
}

export interface RenderPopupLike {
  open?: boolean;
  trigger(ev: string, args?: unknown[]): void;
  close(cb?: () => void): void;
  on(ev: string, handler: (...args: unknown[]) => void): void;
  remove?(): void;
}

interface TimerConf {
  duration: number;
  serverTime?: number;
  serverStart?: number;
}

export interface GameRootForPerp {
  data: { status_icons?: unknown; [key: string]: unknown };
  IPerps: Record<string, true>;
  xp_level: { number: number; [key: string]: unknown };
  trigger(ev: string, args?: unknown[]): void;
  makeNotifications(data: Record<string, unknown>): void;
  updateGameValues(
    gv: Record<string, unknown>,
    levelup?: boolean,
    missions?: unknown,
    quiet?: boolean
  ): void;
  reconcileAP(result: unknown): void;
  getType(
    gestalt?: string
  ):
    | { type_data?: Record<string, unknown>; game_type?: string; [key: string]: unknown }
    | undefined;
  getTypeData(gestalt?: string): Record<string, unknown> | undefined;
}

export interface BuyPerpResult {
  game_values?: Record<string, unknown>;
  levelup?: boolean;
  missions?: unknown;
  node?: {
    game_id?: string;
    game_type?: string;
    full_path?: string;
    instance_data?: Record<string, unknown>;
  };
  /** Database BuyPerp returns one extra field — the Database queues it
   *  after the city renders.  Optional, ignored by non-Database
   *  consumers. */
  profile_set?: { profile_set?: unknown; origin?: unknown; collect_id?: unknown };
  error?: number;
}

/** The DecoratorReady surface the shared charge/collect lifecycle uses;
 *  each collectable perp narrows it with the FX it plays on success. */
export interface ReadyDecoratorLike {
  on(ev: string, handler: (...args: unknown[]) => void): void;
  setClickable(v: boolean): void;
  setFrame(name: string): void;
  FXSproing(): void;
  FXPulse(): void;
  FXNoAP(): void;
  FXStop(): void;
  FXError(): void;
}

/** Shared shape returned by `app.remote.chargePerp` for any
 *  lifecycle-style perp (ContactPerp / ClientPerp / ProjectPerp). */
export interface ChargeResult {
  error?: number;
  game_values?: Record<string, unknown>;
  levelup?: boolean;
  missions?: unknown;
  duration?: number;
}

export interface DoneFailChain<T> {
  done(cb: (data: { result?: T }) => void): DoneFailChain<T>;
  fail(cb: (data: { error?: string | number; message?: string }) => void): DoneFailChain<T>;
}

/** Animation-singleton interface from Game.js's AniTicker. */
interface AniTickerLike {
  addListener(node: GamePerp): void;
  removeListener(node: GamePerp): void;
}

/** ProvidedPerp UI-row shape for the buy dialog (compileProvided).
 *  CityPerp adds a `bought?` flag to the same shape. */
export interface ProvidedPerpRow {
  gestalt: string;
  locked?: boolean;
  bought?: boolean;
  data: Record<string, unknown> & {
    required_level?: number;
    required_providers?: string[];
    requiredProviders?: string[];
    max_instances?: number;
    title?: string;
    is_city?: boolean;
    [key: string]: unknown;
  };
}

// AniTicker is captured at GamePerp-class scope and injected by Game.js
// via `setAniTicker` (called once at IIFE-end).  Keeps GamePerp.ts free
// of the legacy AniTicker singleton's Game.js-side implementation.
let _aniTicker: AniTickerLike | null = null;
export function setAniTicker(ticker: AniTickerLike): void {
  _aniTicker = ticker;
}

// ---------------------------------------------------------------------------
// GamePerp class
// ---------------------------------------------------------------------------

export class GamePerp extends GameNode {
  cableType: CableType = 'in';
  labelClass?: string;
  sticky = true;
  textNewItems?: string;

  // Init flags carried across renders (legacy fields).
  _loadReady?: boolean;
  _loadTimer?: TimerConf;
  renderTimer?: { FXSproing?(): void } | undefined;

  // Subclass-stamped fields read by GamePerp methods.
  path?: string;
  noConnect?: boolean;
  popupTemplateData?: Record<string, unknown>;

  // -------------------------------------------------------------------
  // Typed accessors (consolidated cast seam, per PR #177 review)
  // -------------------------------------------------------------------

  protected get groot(): GameRootForPerp {
    return this.GameRoot as unknown as GameRootForPerp;
  }

  private get renderApi(): RenderNodeLike | undefined {
    return this.renderNode as RenderNodeLike | undefined;
  }

  private getRenderModule(): Pick<RenderApi, 'DecoratorLabel' | 'DecoratorNew' | 'DecoratorTimer'> {
    return getRender();
  }

  // -------------------------------------------------------------------
  // Render hooks
  // -------------------------------------------------------------------

  override extendRender(): void {
    const Render = this.getRenderModule();
    const render = this.renderData || {};
    const node = this.renderApi;
    if (!node) return;
    node.sticky = this.sticky;

    // TODO: Some mixed Renderer rules — review/rewrite and split up to
    // subclasses when we know how to better handle this.
    if (
      !this.noConnect &&
      this.renderType === 'Perp' &&
      this.parentNode &&
      this.parentNode.renderType === 'Perp'
    ) {
      const parentNode = this.parentNode.renderNode as RenderNodeLike | undefined;
      parentNode?.cableTo?.(node, { mode: this.cableType });
    }
    if (render.config?.label) {
      node.addDecorator?.(
        new Render.DecoratorLabel({
          text: render.config.label,
          extendClass: this.labelClass,
        })
      );
    }
    if (this._loadReady) {
      this.markReady?.();
      delete this._loadReady;
    } else if (this._loadTimer) {
      this.markTimer(this._loadTimer);
      delete this._loadTimer;
    }
  }

  markTimer(conf: TimerConf | undefined): boolean {
    if (!conf) return false;
    const Render = this.getRenderModule();
    this.setState('idle', false);
    this.setState('chargeRunning', true);
    this.renderTimer = this.renderApi?.addDecorator?.(
      new Render.DecoratorTimer({
        duration: conf.duration,
        ...(conf.serverTime !== undefined ? { serverTime: conf.serverTime } : {}),
        ...(conf.serverStart !== undefined ? { serverStartTime: conf.serverStart } : {}),
      })
    ) as { FXSproing?(): void } | undefined;
    this.renderTimer?.FXSproing?.();
    return true;
  }

  /** Shared boilerplate for the `gnode.Error?.('The computer says NOOOO',
   *  data)` branch that every perp's Deferred chain falls through to
   *  on a missing or malformed `data.result`. */
  protected _serverError(data: unknown): void {
    this.Error?.('The computer says NOOOO', data);
  }

  // -------------------------------------------------------------------
  // Charge / collect lifecycle shared by Contact / Client / Project /
  // TokenPerp.  Each subclass keeps its own pre-checks and FX; these
  // helpers hold the parts that were copied four times.
  // -------------------------------------------------------------------

  /** Send chargePerp for this perp unless a charge is already running.
   *  `onError` gets a result carrying an engine error code.  On success
   *  the popup closes, `beforeValues` runs, the game values are applied,
   *  `onCharged` plays the FX and the charge timer starts. */
  protected _sendCharge(handlers: {
    onError(r: ChargeResult): void;
    beforeValues?(r: ChargeResult): void;
    onCharged(r: ChargeResult): void;
  }): void {
    if (this.states.chargeRunning || !this.states.idle) return;
    const chargeFn = appModule.getApplication().remote.chargePerp;
    if (!chargeFn) return;
    chargeFn(this.path || '')
      .done((data) => {
        const r = data.result;
        if (!r) {
          this._serverError(data);
          return;
        }
        if (r.error) {
          handlers.onError(r);
          return;
        }
        (this.renderPopup as RenderPopupLike | undefined)?.trigger('popup_close');
        handlers.beforeValues?.(r);
        this.groot.updateGameValues(r.game_values || {}, r.levelup === true, r.missions);
        handlers.onCharged(r);
        this.markTimer({ duration: r.duration ?? 0, serverTime: 0, serverStart: 0 });
      })
      .fail((data) => {
        this._serverError(data);
      });
  }

  /** Send collectPerp with the ready decorator pulsing.  `onCollected`
   *  gets the engine result when it carries an inner `result`.  On an
   *  engine error the AP display is reconciled, `onError` plays the cue
   *  and the decorator becomes clickable again; on a transport failure
   *  it shows the error FX. */
  protected _sendCollect(
    deco: ReadyDecoratorLike,
    onCollected: (r: CollectResult & { result: NonNullable<CollectResult['result']> }) => void,
    onError: (r: CollectResult) => void
  ): void {
    deco.setClickable(false);
    deco.setFrame('active');
    deco.FXPulse();
    const collectFn = appModule.getApplication().remote.collectPerp;
    if (!collectFn) return;
    const reset = (): void => {
      deco.FXStop();
      deco.setClickable(true);
      deco.setFrame('normal');
    };
    collectFn(this.path || '')
      .done((data) => {
        const r = data.result;
        if (r?.result) {
          onCollected(r as CollectResult & { result: NonNullable<CollectResult['result']> });
        } else if (r?.error) {
          this.groot.reconcileAP(r);
          onError(r);
          reset();
        } else {
          this._serverError(data);
        }
      })
      .fail(() => {
        deco.FXError();
        reset();
      });
  }

  /** The charge timer ran out: end the charge and put a ready decorator
   *  on the perp that collects on click.  Returns the decorator, or
   *  undefined when the perp has no render node. */
  protected _showReady<D extends ReadyDecoratorLike>(
    onCollectClick: () => void,
    config?: { mode: 'money' | 'gear' }
  ): D | undefined {
    this.setState('idle', false);
    this.setState('chargeRunning', false);
    (this.renderTimer as { FXPuff?(): void } | undefined)?.FXPuff?.();
    const rn = this.renderApi;
    if (!rn?.addDecorator) return undefined;
    const Render = getRender() as Pick<RenderApi, 'DecoratorReady'>;
    // Keep our own reference: addDecorator returns a string, not the
    // decorator, when the node has no parent yet.
    const deco = new Render.DecoratorReady(config) as unknown as D;
    rn.addDecorator(deco);
    deco.FXSproing();
    deco.on('vclick', function (e: unknown) {
      GamePerp._stopProp(e);
      onCollectClick();
    });
    return deco;
  }

  override initEventHandlers(): void {
    const gnode = this;
    const groot = this.groot;

    gnode.on('dragend', function (e: unknown) {
      GamePerp._stopProp(e);
      // FIXME: Testing Save Coords.
      const pos = (gnode.renderNode as RenderNodeLike | undefined)?.getPosition?.();
      if (gnode.path && pos) {
        groot.trigger('saveCoordsQueue', [gnode.path, pos]);
      }
    });
    gnode.on('vclick', GamePerp._stopProp);
    gnode.on('vdblclick', GamePerp._stopProp);

    gnode.on('after_buy after_create', function (e: unknown) {
      GamePerp._stopProp(e);
      const story = gnode.data && (gnode.data as { story?: unknown }).story;
      if (story) {
        groot.makeNotifications({ story: story, storyPerp: gnode });
      }
    });

    if (gnode.AniTick) {
      gnode.on('states_chargeRunning', function (e: unknown, state: unknown) {
        GamePerp._stopProp(e);
        if (state) {
          _aniTicker?.addListener(gnode);
        } else {
          _aniTicker?.removeListener(gnode);
        }
      });
    }

    if (this.extendEventHandlers) {
      this.extendEventHandlers();
    }
  }

  // -------------------------------------------------------------------
  // Popup helpers
  // -------------------------------------------------------------------

  // Every concrete perp overrides `openPopup`/`updatePopup` to mount a
  // Preact dialog via `openPreactPopup` (issue #80).  The legacy
  // `Render.Popup` template engine + `_buildPopup` were removed once
  // the last legacy consumer (SupertokenPerp) was retired; the base
  // methods stay only to satisfy the `override` contract and fail
  // loudly if a future perp forgets to provide a Preact popup.
  openPopup(): RenderPopupLike {
    throw new Error(`${this.constructor.name} must override openPopup() with a Preact dialog`);
  }

  updatePopup(): RenderPopupLike {
    throw new Error(`${this.constructor.name} must override updatePopup() with a Preact dialog`);
  }

  /** Phase 2 (issue #80) — open a Preact perp dialog through the
   *  dialog manager.  Mirrors `_buildPopup`: mounts into the
   *  ViewMap's `.PopupContainer`, parks the handle on the perp's own
   *  `renderPopup` (so `Charge()`/`collect()`/`initPopupEvents` read
   *  it), then binds the `button_click.*` seam via `initPopupEvents`.
   *  The component fires `popup.trigger('button_click.X', [g,d])` on
   *  click; the emitter dispatches to those handlers unchanged. */
  protected openPreactPopup<P extends Record<string, unknown>>(
    component: import('preact').ComponentType<
      P & { onClose: () => void; popup: PreactDialogHandle }
    >,
    props: P
  ): PreactDialogHandle | undefined {
    const vmNode = this.ViewMap?.renderNode as RenderNodeLike | undefined;
    const container = vmNode?.popupContainerDomelem?.[0];
    if (!container) return undefined;
    const handle = openDialog<P>({
      // `popup` is framework-injected by the manager at render time;
      // the stricter component signature here just enforces that perp
      // components declare it.
      component: component as unknown as OpenDialogOptions<P>['component'],
      props,
      container,
      onAfterClose: () => {
        if ((this.renderPopup as unknown) === handle) delete this.renderPopup;
      },
    });
    this.renderPopup = handle as RenderPopupLike;
    this.initPopupEvents?.();
    // no_cash/no_AP/error feedback (button state + the floating bling)
    // is handled in the dialog manager's emitter — the legacy
    // perp-node FXNoCash spawns on the board layer, occluded by the
    // popup overlay, so it can't be reused for Preact dialogs.
    return handle;
  }

  /** `ProvidedContext` for the provided-perp buy grids (Agent / Pusher /
   *  Proxy / City popups). */
  protected providedCtx(): ProvidedContext {
    return buildProvidedContext(
      this.groot as unknown as Parameters<typeof buildProvidedContext>[0]
    );
  }

  /** Provided-perp vclick: refetch the buyable list (re-mounting the
   *  popup with it once it lands — Path A `updatePopup`), then open the
   *  popup with what's cached now. */
  protected openPopupAndRefetchProvided(): void {
    this.fetchProvided?.(() => {
      this.compileProvided();
      if (this.renderPopup) {
        this.updatePopup();
      }
    });
    this.openPopup();
  }

  // -------------------------------------------------------------------
  // BuyPerp — server round-trip + new-perp creation
  // -------------------------------------------------------------------

  BuyPerp(bgestalt: string, placePos?: { x: number; y: number }): void {
    const gnode = this;
    const groot = this.groot;
    const Render = this.getRenderModule();
    const remote = appModule.getApplication().remote;
    const buyPerpFn = remote.buyPerp;
    if (!buyPerpFn) return;
    const path = gnode.path || '';
    const call = buyPerpFn(path, bgestalt);
    call.done(function (data) {
      if (!data.result) {
        // Server Error
        gnode._serverError(data);
        return;
      }
      const r = data.result;
      if (r.error !== undefined) {
        // Probably no cash (or proxy slots full).
        if (gnode.renderPopup && (gnode.renderPopup as RenderPopupLike).open) {
          if (r.error === 2) {
            gnode.renderPopup.trigger('no_cash');
          } else if (gnode.gameType === 'ProxyPerp' && r.error === 3) {
            gnode.renderPopup.trigger('error');
            groot.makeNotifications({
              simplemessage: { text: i18n.gettext('projectbuy_proxyslotsfull') },
            });
          } else {
            gnode.renderPopup.trigger('error');
          }
        } else {
          (gnode.renderNode as RenderNodeLike | undefined)?.FXNoCash?.();
        }
        return;
      }
      if (gnode.renderPopup) {
        gnode.renderPopup.trigger('popup_close');
      }
      if (!r.node) return;
      groot.updateGameValues(r.game_values || {}, r.levelup === true, r.missions);
      const node = r.node;
      const nodeGameType = node.game_type;
      if (!nodeGameType) return;
      const Ctor = lookupPerpClass(nodeGameType);
      if (!Ctor) return;
      const node_data = groot.getTypeData(bgestalt);
      const perp = new Ctor({
        id: node.game_id,
        gestalt: bgestalt,
        path: node.full_path,
        noConnect: true,
        data: mergeData(node_data, node.instance_data),
        // Render perps to first item in path (Imperium or Database).
        renderNodeParent: getFirstId('Imperium'),
        ViewMap: getByFirstId('Imperium'),
        gameType: nodeGameType,
      }) as GamePerp & {
        renderData: {
          config: {
            placeRandom?: { x: number; y: number };
            placeParentRadius?: number;
            hidden?: boolean;
          };
        };
        data: { contained_tokens?: unknown[]; provided_perps?: string[]; [key: string]: unknown };
      };
      gnode.addChild(perp);
      const gnodeRn = gnode.renderNode as RenderNodeLike | undefined;
      const parentRn = gnode.parentNode?.renderNode as RenderNodeLike | undefined;
      const parentPos = gnodeRn?.getPosition?.();
      if (parentPos) {
        const spawn = computeBuyPerpSpawnPos({
          explicitPos: placePos,
          parentPos,
          grandparentPos: parentRn?.getPosition?.(),
        });
        placePos = spawn.pos;
        perp.renderData.config.placeRandom = spawn.pos;
        perp.renderData.config.placeParentRadius = spawn.parentRadius;
      } else if (placePos) {
        perp.renderData.config.placeRandom = placePos;
      }
      perp.renderData.config.hidden = true;

      perp.render();
      const perpRn = perp.renderNode as RenderNodeLike | undefined;
      const perpPos = perpRn?.getPosition?.();
      if (perp.path && perpPos) {
        groot.trigger('saveCoords', [perp.path, perpPos]);
      }
      perpRn?.addDecorator?.(
        new Render.DecoratorNew({ text: i18n.gettext('New!'), extendClass: 'NewPerp' })
      );
      perpRn?.hide?.();
      if (perpPos) perpRn?.parentNode?.scrollTo?.(perpPos);

      window.setTimeout(function () {
        perpRn?.FXArise?.(function () {
          gnodeRn?.cableAnimatedTo?.(perpRn, { mode: perp.cableType }, function () {
            if (perp.cableType === 'in') {
              perpRn?.FXBounce?.();
            } else if (perp.cableType === 'out') {
              gnodeRn?.FXBounce?.();
            } else {
              gnodeRn?.FXBounce?.();
              perpRn?.FXBounce?.();
            }
            if (perp.data.provided_perps && perp.data.provided_perps.length) {
              const n: { perps?: string[] } = {};
              if (perp.gameType === 'PusherPerp') {
                n.perps = perp.getProvidedByRequiredPerps();
              } else {
                n.perps = perp.getProvidedByLevel();
              }
              const thefirst = (perp.gestalt ? getAllByGestalt(perp.gestalt).length : 0) <= 1;
              if (thefirst) {
                groot.makeNotifications(n as Record<string, unknown>);
              } else {
                perp.markNewItems();
              }
            }
          });
        });
      }, 300);
      perp.trigger('after_buy');
    });
  }

  // FIXME DEBUG: testpopup for each gameperp (gets overwritten).
  override extendEventHandlers(): void {
    const gnode = this;
    this.on('vclick', function (e: unknown) {
      GamePerp._stopProp(e);
      gnode.openPopup();
    });
  }

  // -------------------------------------------------------------------
  // Provided-perps helpers (UI compile + new-item marking)
  // -------------------------------------------------------------------

  markNewItems(): void {
    /* FIXME? no decorator when max_slots is full?
       if (this.data && this.data.max_slots) {
         if (this.children.length >= this.data.max_slots) return;
       }
    */
    const Render = this.getRenderModule();
    const text = this.textNewItems || i18n.gettext('New Items!');
    this.renderApi?.addDecorator?.(new Render.DecoratorNew({ text: text, arrow: true }));
  }

  /** Walks `data.provided_perps`, skipping already-owned ones, and calls
   *  `match` on each gestalt whose `type_data` satisfies `predicate`. */
  private _walkProvided(
    predicate: (
      td: { required_providers?: string[]; required_level?: number } | undefined,
      groot: GameRootForPerp
    ) => boolean,
    match: (gestalt: string) => void
  ): void {
    const groot = this.groot;
    const provided = (this.data as { provided_perps?: string[] } | undefined)?.provided_perps || [];
    provided.forEach((gestalt) => {
      if (Object.prototype.hasOwnProperty.call(groot.IPerps, gestalt)) return;
      const td = groot.getType(gestalt)?.type_data as
        | { required_providers?: string[]; required_level?: number }
        | undefined;
      if (predicate(td, groot)) match(gestalt);
    });
  }

  private static _hasOwnedRequiredProvider(
    td: { required_providers?: string[] } | undefined,
    groot: GameRootForPerp
  ): boolean {
    return !!td?.required_providers?.some((p) =>
      Object.prototype.hasOwnProperty.call(groot.IPerps, p)
    );
  }

  checkProvidedByRequiredPerps(): void {
    this._walkProvided(GamePerp._hasOwnedRequiredProvider, () => this.markNewItems());
  }

  getProvidedByRequiredPerps(): string[] {
    const perps: string[] = [];
    this._walkProvided(GamePerp._hasOwnedRequiredProvider, (g) => perps.push(g));
    return perps;
  }

  checkProvidedByLevel(): void {
    this._walkProvided(
      (td, groot) => td?.required_level === groot.xp_level.number,
      () => this.markNewItems()
    );
  }

  getProvidedByLevel(): string[] {
    const perps: string[] = [];
    this._walkProvided(
      (td, groot) =>
        typeof td?.required_level === 'number' && td.required_level <= groot.xp_level.number,
      (g) => perps.push(g)
    );
    return perps;
  }

  compileProvided(): void {
    const groot = this.groot;
    const dataRec = this.data as {
      provided_perps?: string[];
      buyablePerps?: string[];
      providedPerps?: ProvidedPerpRow[];
    };
    dataRec.providedPerps = [];
    if (dataRec.buyablePerps === undefined) return;
    const buyable = new Set(dataRec.buyablePerps);
    const provided = dataRec.provided_perps || [];
    provided.forEach((p) => {
      // Already-owned perps shouldn't appear in the buy dialog at all —
      // backend `provided_perps` is a static list per-provider, so the
      // UI is the only place that knows about ownership.
      if (Object.prototype.hasOwnProperty.call(groot.IPerps, p)) return;
      const type_data = (groot.getTypeData(p) || {}) as ProvidedPerpRow['data'];
      const perp: ProvidedPerpRow = {
        gestalt: p,
        data: type_data,
        locked: !buyable.has(p),
      };
      if (
        perp.locked &&
        perp.data.required_level &&
        !perp.data.required_providers &&
        perp.data.required_level <= groot.xp_level.number
      ) {
        perp.locked = false;
      }
      if (perp.locked && perp.data.required_providers && perp.data.required_providers.length) {
        perp.data.requiredProviders = [];
        perp.data.required_providers.forEach((v) => {
          const tdata = groot.getTypeData(v);
          if (tdata && typeof tdata.title === 'string') {
            perp.data.requiredProviders?.push(tdata.title);
          }
        });
      }
      dataRec.providedPerps?.push(perp);
    });
    // Sort by required_level then partition unlocked/locked.
    const sorted = (dataRec.providedPerps || []).slice().sort((a, b) => {
      const ra = a.data.required_level ?? 0;
      const rb = b.data.required_level ?? 0;
      return ra - rb;
    });
    const unlocked = sorted.filter((v) => !v.locked);
    const locked = sorted.filter((v) => v.locked);
    dataRec.providedPerps = unlocked.concat(locked);
  }
}
