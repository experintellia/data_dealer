// Shared perp-popup pieces — the token tile, the detail subpop, the
// one-grid-fits-all token grid, and the action-button click bridge.
// popup_contact (tier 5a) and popup_client (tier 5b) render the same
// `token.html` / `subpop_token.html` partials and route action buttons
// through the same legacy `popup.trigger('button_click.X')` seam, so
// these live once here instead of being duplicated per perp component.

import { type ComponentType, type JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { ProvidedPowerupSubpopVM } from '../../game/powerupView.js';
import type { ProvidedSubpopVM, ProvidedTileVM } from '../../game/providedView.js';
import type { TokenUpgradeSubpopVM } from '../../game/tokenPopupView.js';
import type { TokenVM } from '../../game/tokenView.js';
import i18n from '../../i18n.js';
import setup from '../../setup.js';
import { PopupHeader } from './PopupHeader.js';
import { type PreactDialogHandle, openDialog, stopAndClose, toFXTarget } from './dialogManager.js';

function getDialogContainer(): HTMLElement {
  return document.querySelector<HTMLElement>(setup.renderContainer) ?? document.body;
}

/** The dialog-fit media query in css/Render.css ("Popup dialogs on narrow
 *  or short viewports"); keep the two in step.  Short counts as well as
 *  narrow: a phone held sideways is wider than 768 px but gets the phone
 *  dialog layout, so it needs the phone subpop behaviour too. */
const PHONE_DIALOG_QUERY = '(max-width: 768px), (max-height: 640px)';

/** True when dialogs use the phone layout, where a detail card opens as its
 *  own dialog instead of inline over the (then far too small) content area. */
export function isMobileWidth(): boolean {
  return window.matchMedia(PHONE_DIALOG_QUERY).matches;
}

/** Fire the legacy `.Button` seam: park the clicked element +
 *  click point on the handle, then `popup.trigger('button_click.X')`
 *  (routed by `GameNode.initPopupEvents` to `Charge()`/`collect()`).
 *  No re-entrancy guard beyond the `.disabled` check — unlike the
 *  legacy `.Button:not(.active)` handler, the snapshot VM never
 *  re-renders, so engine idempotency is the sole guard for a
 *  double-tap before an async resolve (fine for the synchronous
 *  local engine). */
export function fireAction(
  popup: PreactDialogHandle,
  e: JSX.TargetedMouseEvent<HTMLDivElement>,
  buttonId: string,
  args?: unknown[]
): void {
  e.stopPropagation();
  if (e.currentTarget.classList.contains('disabled')) return;
  popup.lastButton = toFXTarget(e.currentTarget);
  popup.lastButtonPoint = { x: e.clientX, y: e.clientY };
  // Legacy `.Button` handler forwards `[data-button-gestalt,
  // data-button-data]`; buy buttons (PerpBuyButton) need the gestalt.
  popup.trigger(`button_click.${buttonId}`, args);
}

/** Opening a tile with the "New!" ribbon marks that data point seen
 *  (GameNode's `popup_token_seen` listener → engine `markTokenSeen`), so
 *  the ribbon is gone the next time the popup opens. */
export function markTokenSeenOnOpen(
  popup: PreactDialogHandle,
  tokens: TokenVM[],
  gestalt: string
): void {
  if (tokens.find((t) => t.gestalt === gestalt)?.isNew) {
    popup.trigger('popup_token_seen', [gestalt]);
  }
}

export function TokenTile({
  token,
  onOpen,
}: {
  token: TokenVM;
  onOpen: (gestalt: string) => void;
}) {
  // Short locals keep the dangerouslySetInnerHTML lines single-line so
  // the biome-ignore attaches (codebase convention, see MissionPopup).
  const st = token.perpStyle;
  const sp = token.spriteHtml;
  const lb = token.labelHtml;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: legacy DOM structure, keyboard support is a separate a11y pass
    <div
      class={token.locked ? 'PopupToken locked' : 'PopupToken'}
      data-subpop-id={`token${token.gestalt}`}
      onClick={() => !token.locked && onOpen(token.gestalt)}
    >
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: locally produced sprite markup */}
      <div class="PopupTokenPerp" style={st} dangerouslySetInnerHTML={{ __html: sp }} />
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: ruleset label via crlf2html */}
      <div class="PopupTokenLabel" dangerouslySetInnerHTML={{ __html: lb }} />
    </div>
  );
}

export function TokenSubpop({
  token,
  isOpen,
  onClose,
}: {
  token: TokenVM;
  isOpen: boolean;
  onClose: () => void;
}) {
  const close = stopAndClose(onClose);
  const sub = token.subpop.subTitleHtml;
  return (
    <div class={isOpen ? 'Subpop open' : 'Subpop'} data-subpop-id={`token${token.gestalt}`}>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: legacy DOM structure, keyboard support is a separate a11y pass */}
      <div class="SubpopClose" data-button-id="CloseSubpop" onClick={close}>
        X
      </div>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: locally produced sprite markup */}
      <div class="SubpopLogo" dangerouslySetInnerHTML={{ __html: token.subpop.logoHtml }} />
      <div class="SubpopTitle">{token.subpop.title}</div>
      {sub ? (
        // biome-ignore lint/security/noDangerouslySetInnerHtml: ruleset findings/knowledge text
        <div class="SubpopSubTitle" dangerouslySetInnerHTML={{ __html: sub }} />
      ) : null}
      <div class="SubpopText">{token.subpop.description}</div>
      <div class="SubpopButtons">
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: legacy DOM structure, keyboard support is a separate a11y pass */}
        <div class="Button" data-button-id="OKButton" onClick={close}>
          {i18n.gettext('Close')}
        </div>
      </div>
    </div>
  );
}

/** One token grid — `token.html` inside `profileset*.html`.  Renders
 *  tiles directly into the caller's `.PopupSelector` / `.PopupTokens`
 *  scroll viewport.  The subpop overlay + open-state stay with the caller. */
export function TokenGrid({
  tokens,
  paginationClass,
  tokensClass,
  onOpen,
}: {
  tokens: TokenVM[];
  paginationClass: string;
  tokensClass: string;
  onOpen: (gestalt: string) => void;
}) {
  return (
    <div class={paginationClass}>
      <div class={tokensClass}>
        {tokens.map((t) => (
          <TokenTile key={t.gestalt} token={t} onOpen={onOpen} />
        ))}
      </div>
    </div>
  );
}

/** The `profileset.html` data tab of the Contact / ProfileSet / Project
 *  popups: token subpops, the Profiles (+ Risk) summary, the token grid.
 *  Owns the open-subpop state; on mobile a tile opens the stacked
 *  `TokenSubpopDialog` instead.  `tabClass` gets ` hasPopup` appended
 *  while a subpop is open. */
export function TokenTab({
  popup,
  tokens,
  summaryProfiles,
  summaryRisk,
  summaryRiskUp,
  tabClass = 'PopupTab',
  dataTab,
}: {
  popup: PreactDialogHandle;
  tokens: TokenVM[];
  summaryProfiles: string;
  /** Unset → no Risk chip (ProfileSet). */
  summaryRisk?: string;
  summaryRiskUp?: boolean;
  tabClass?: string;
  dataTab?: string;
}) {
  const [openToken, setOpenToken] = useState<string | null>(null);
  const handleOpenToken = (gestalt: string): void => {
    markTokenSeenOnOpen(popup, tokens, gestalt);
    if (isMobileWidth()) {
      const token = tokens.find((t) => t.gestalt === gestalt);
      if (token) openSubpopDialog(TokenSubpopDialog, { token });
    } else {
      setOpenToken(gestalt);
    }
  };
  return (
    <div class={openToken ? `${tabClass} hasPopup` : tabClass} data-tab={dataTab}>
      {/* All token subpops stay mounted (matches legacy
          profileset.html); only `.open` toggles, so the CSS
          scale/opacity transition plays and the grid underneath
          is never re-rendered (no white flash). */}
      <div class={openToken ? 'SubpopContainer open' : 'SubpopContainer'}>
        {tokens.map((t) => (
          <TokenSubpop
            key={t.gestalt}
            token={t}
            isOpen={openToken === t.gestalt}
            onClose={() => setOpenToken(null)}
          />
        ))}
      </div>
      {/* The profiles/risk summary renders before the grid so it
          sits *above* it.  Desktop pins the chips absolute
          (`.PopupSummary { top:192px }`, held on top of the grid by
          `z-index:1`); mobile flows them static, where this earlier
          DOM position is what stacks them above the grid — parity
          with the desktop layout. */}
      <div class="PopupSummary">
        <div class="PopupSummaryItem Profiles">
          <div class="RenderSprite Tobi" />
          {summaryProfiles}
        </div>
        {summaryRisk === undefined ? null : (
          <div class={`PopupSummaryItem Risk ${summaryRiskUp ? 'Up' : 'Down'}`}>
            <div class="RenderSprite Tobi" />
            {summaryRisk}
          </div>
        )}
      </div>
      <TokenGrid
        tokens={tokens}
        paginationClass="Pagination"
        tokensClass="PopupTokens"
        onOpen={handleOpenToken}
      />
    </div>
  );
}

/** The Charge / Collect `.PopupButtons` bar of the Contact / Client /
 *  Project / SuperToken popups.  `chargeCostText` set → a Cash cost
 *  decorator before the Charge button (Contact / Project); unset → the
 *  1-AP decorator (Client / Token).  Placement stays with the caller. */
export function ChargeCollectButtons({
  popup,
  collectMode,
  chargeDisabled,
  chargeText,
  chargeTimeText,
  chargeCostText,
  collectText = i18n.gettext('Collect'),
}: {
  popup: PreactDialogHandle;
  collectMode: boolean;
  chargeDisabled: boolean;
  chargeText: string;
  chargeTimeText: string;
  chargeCostText?: string;
  collectText?: string;
}) {
  const ap = (
    <div class="ButtonDecorator AP">
      <div class="RenderSprite Tobi" />1
    </div>
  );
  if (collectMode) {
    return (
      <div class="PopupButtons">
        {ap}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: legacy DOM structure, keyboard support is a separate a11y pass */}
        <div
          class="Button"
          data-button-id="CollectButton"
          data-testid="dd-collect-button"
          onClick={(e) => fireAction(popup, e, 'CollectButton')}
        >
          {collectText}
        </div>
      </div>
    );
  }
  return (
    <div class="PopupButtons">
      {chargeCostText === undefined ? (
        ap
      ) : (
        <div class="ButtonDecorator Cash">
          <div class="RenderSprite Tobi" />
          {chargeCostText}
        </div>
      )}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: legacy DOM structure, keyboard support is a separate a11y pass */}
      <div
        class={chargeDisabled ? 'Button disabled' : 'Button'}
        data-button-id="ChargeButton"
        data-testid="dd-charge-button"
        onClick={(e) => fireAction(popup, e, 'ChargeButton')}
      >
        {chargeText}
      </div>
      <div class="ButtonDecorator Time">
        <div class="RenderSprite Tobi" />
        {chargeTimeText}
      </div>
    </div>
  );
}

/** One provided-perp grid tile (`client.html` / `perp.html`).  Opens
 *  its detail subpop by the legacy row key (`data-subpop-id`). */
export function PerpProvidedTile({
  tile,
  onOpen,
}: {
  tile: ProvidedTileVM;
  onOpen: (key: number) => void;
}) {
  const ps = tile.perpStyle;
  const rp = tile.renderPerpHtml;
  const lb = tile.labelHtml;
  const dh = tile.dataHtml;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: legacy DOM structure, keyboard support is a separate a11y pass
    <div
      class={`PopupPerp provided${tile.locked ? ' locked' : ''}${tile.extraClass}`}
      data-subpop-id={tile.key}
      data-gestalt={tile.gestalt}
      onClick={() => !tile.locked && onOpen(tile.key)}
    >
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: locally produced sprite markup */}
      <div class="RenderPerp" style={ps} dangerouslySetInnerHTML={{ __html: rp }} />
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: ruleset label via crlf2html */}
      <div class={tile.labelClass} dangerouslySetInnerHTML={{ __html: lb }} />
      <div class={tile.labelDataClass}>
        <div class="Price">
          <div class="Buy Cash" />
          {tile.priceText}
        </div>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: locally produced values / requires markup */}
        <div style="display:contents" dangerouslySetInnerHTML={{ __html: dh }} />
      </div>
    </div>
  );
}

/** The buy detail subpop (`subpop_perp_provided.html`).  PerpBuyButton
 *  forwards its gestalt through the legacy `button_click` seam. */
export function PerpProvidedSubpop({
  subpop,
  isOpen,
  onClose,
  popup,
}: {
  subpop: ProvidedSubpopVM;
  isOpen: boolean;
  onClose: () => void;
  popup: PreactDialogHandle;
}) {
  const close = stopAndClose(onClose);
  const vd = subpop.valuesDetailsHtml;
  return (
    <div class={isOpen ? 'Subpop open' : 'Subpop'} data-subpop-id={subpop.key}>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: legacy DOM structure, keyboard support is a separate a11y pass */}
      <div class="SubpopClose" data-button-id="CloseSubpop" onClick={close}>
        X
      </div>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: locally produced sprite markup */}
      <div class="SubpopLogo" dangerouslySetInnerHTML={{ __html: subpop.logoHtml }} />
      <div class="SubpopTitle">{subpop.title}</div>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: locally produced bonus markup */}
      <div class="PowerupLabelData SubpopLabelData" dangerouslySetInnerHTML={{ __html: vd }} />
      <div class="SubpopText">{subpop.description}</div>
      <div class="SubpopButtons">
        <div class="ButtonDecorator Cash">
          <div class="RenderSprite Tobi" />
          {subpop.priceText}
        </div>
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: legacy DOM structure, keyboard support is a separate a11y pass */}
        <div
          class="Button"
          data-button-id="PerpBuyButton"
          data-button-gestalt={subpop.gestalt}
          data-testid={`dd-perp-buy-${subpop.gestalt}`}
          onClick={(e) => fireAction(popup, e, 'PerpBuyButton', [subpop.gestalt])}
        >
          {subpop.buyButtonText}
        </div>
      </div>
    </div>
  );
}

/** `noitems.html` — empty / loading state for a provided grid. */
export function NoItems({
  loading,
  textNoItems,
  textLoading,
}: {
  loading: boolean;
  textNoItems: string;
  textLoading: string;
}) {
  if (loading) {
    return (
      <div class="SelectorNoItems loading">
        <div class="LoadingSpinner" />
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: trusted i18n string (may contain <br />) */}
        <span dangerouslySetInnerHTML={{ __html: textLoading }} />
      </div>
    );
  }
  // biome-ignore lint/security/noDangerouslySetInnerHtml: trusted i18n string (may contain <br />)
  return <div class="SelectorNoItems" dangerouslySetInnerHTML={{ __html: textNoItems }} />;
}

/** `subpop_token_upgrade.html` — the SuperToken "analyzed / not yet
 *  analyzed" detail card.  Distinct from `TokenSubpop` (findings):
 *  `.Subpop.TokenUpgrade`, an OKButton close, no action button. */
export function TokenUpgradeSubpop({
  sub,
  isOpen,
  onClose,
}: {
  sub: TokenUpgradeSubpopVM;
  isOpen: boolean;
  onClose: () => void;
}) {
  const close = stopAndClose(onClose);
  return (
    <div
      class={isOpen ? 'Subpop TokenUpgrade open' : 'Subpop TokenUpgrade'}
      data-subpop-id={sub.subpopId}
    >
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: legacy DOM structure, keyboard support is a separate a11y pass */}
      <div class="SubpopClose" data-button-id="CloseSubpop" onClick={close}>
        X
      </div>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: locally produced sprite markup */}
      <div class="SubpopLogo" dangerouslySetInnerHTML={{ __html: sub.logoHtml }} />
      <div class="SubpopTitle">{sub.title}</div>
      <div class="SubpopSubTitle">
        {sub.todoLabel} <span class="UpgradeTodo">{sub.todoText}</span>
        <br />
        {sub.doneLabel} <span class="UpgradeDone">{sub.doneText}</span>
      </div>
      <div class="SubpopText">{sub.description}</div>
      <div class="SubpopButtons">
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: legacy DOM structure, keyboard support is a separate a11y pass */}
        <div class="Button" data-button-id="OKButton" onClick={close}>
          {i18n.gettext('Close')}
        </div>
      </div>
    </div>
  );
}

// ── Mobile subpop-as-dialog wrappers ──────────────────────────────

/** Wrap a token-info subpop in a dialog shell for mobile.  Uses the
 *  same `PopupHeader` layout as the token-perp db view so the logo
 *  shrinks to 80×80 and content reflows to the viewport on phones. */
export function TokenSubpopDialog({
  token,
  onClose,
}: {
  token: TokenVM;
  onClose: () => void;
}) {
  const sub = token.subpop;
  const close = stopAndClose(onClose);
  return (
    <div class="PopupBody TokenPerp">
      <PopupHeader
        onClose={onClose}
        spriteHtml={sub.logoHtml}
        title={sub.title}
        subtitleHtml={sub.subTitleHtml}
        description={sub.description}
      >
        <div class="PopupButtons">
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: legacy DOM structure, keyboard support is a separate a11y pass */}
          <div class="Button" data-button-id="OKButton" onClick={close}>
            {i18n.gettext('Close')}
          </div>
        </div>
      </PopupHeader>
    </div>
  );
}

/** Wrap a provided-perp subpop in a dialog shell for mobile.  Single-box
 *  layout: logo + title + stats + description all in `PopupHeader`, with
 *  the buy button straddling the header bottom (same pattern as
 *  `TokenSubpopDialog`).  Uses `parentPopup` for buy actions. */
export function PerpProvidedSubpopDialog({
  subpop,
  parentPopup,
  onClose,
}: {
  subpop: ProvidedSubpopVM;
  parentPopup: PreactDialogHandle;
  onClose: () => void;
}) {
  const vd = subpop.valuesDetailsHtml;
  return (
    <div class="PopupBody ProvidedPerp ProvidedPerpSub">
      <PopupHeader
        onClose={onClose}
        spriteHtml={subpop.logoHtml}
        title={subpop.title}
        description={subpop.description}
      >
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: locally produced bonus markup */}
        <div class="PowerupLabelData SubpopLabelData" dangerouslySetInnerHTML={{ __html: vd }} />
        <div class="PopupButtons">
          <div class="ButtonDecorator Cash">
            <div class="RenderSprite Tobi" />
            {subpop.priceText}
          </div>
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: legacy DOM structure, keyboard support is a separate a11y pass */}
          <div
            class="Button"
            data-button-id="PerpBuyButton"
            data-button-gestalt={subpop.gestalt}
            data-testid={`dd-perp-buy-${subpop.gestalt}`}
            onClick={(e) => fireAction(parentPopup, e, 'PerpBuyButton', [subpop.gestalt])}
          >
            {subpop.buyButtonText}
          </div>
        </div>
      </PopupHeader>
    </div>
  );
}

/** Wrap a provided-powerup (upgrade) buy subpop in a dialog shell for
 *  mobile.  Same single-box layout as `PerpProvidedSubpopDialog`, but
 *  fires `PowerupBuyButton` with `[gestalt, slot]`. */
export function ProvidedPowerupSubpopDialog({
  sub,
  slot,
  parentPopup,
  onClose,
}: {
  sub: ProvidedPowerupSubpopVM;
  slot: number;
  parentPopup: PreactDialogHandle;
  onClose: () => void;
}) {
  const vd = sub.valuesDetailsHtml;
  return (
    <div class="PopupBody ProvidedPerp ProvidedPerpSub">
      <PopupHeader
        onClose={onClose}
        spriteHtml={sub.logoHtml}
        title={sub.title}
        description={sub.description}
      >
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: locally produced bonus markup */}
        <div class="PowerupLabelData SubpopLabelData" dangerouslySetInnerHTML={{ __html: vd }} />
        <div class="PopupButtons">
          <div class="ButtonDecorator Cash">
            <div class="RenderSprite Tobi" />
            {sub.priceText}
          </div>
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: legacy DOM structure, keyboard support is a separate a11y pass */}
          <div
            class="Button"
            data-button-id="PowerupBuyButton"
            data-button-gestalt={sub.gestalt}
            data-button-data={slot}
            data-testid={`dd-powerup-buy-${sub.gestalt}`}
            onClick={(e) => fireAction(parentPopup, e, 'PowerupBuyButton', [sub.gestalt, slot])}
          >
            {sub.buyButtonText}
          </div>
        </div>
      </PopupHeader>
    </div>
  );
}

/** Wraps a SuperToken upgrade subpop in a dialog shell for mobile. */
export function TokenUpgradeSubpopDialog({
  sub,
  onClose,
}: {
  sub: TokenUpgradeSubpopVM;
  onClose: () => void;
}) {
  return (
    <div class="PopupBody">
      <div class="PopupContent">
        <TokenUpgradeSubpop sub={sub} isOpen={true} onClose={onClose} />
      </div>
    </div>
  );
}

/** Open a subpop as a dedicated dialog stacked on top of the current
 *  one (mobile only).  The parent dialog stays open underneath; closing
 *  the subpop restores the parent.  Returns the dialog handle so callers
 *  can close it programmatically. */
export function openSubpopDialog<P>(
  component: ComponentType<P & { onClose: () => void }>,
  props: P
): PreactDialogHandle {
  return openDialog({
    component,
    props,
    container: getDialogContainer(),
    keepParent: true,
  });
}
