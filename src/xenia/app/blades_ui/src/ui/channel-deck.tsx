import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { BladeDef } from "./blade";
import { BladeMenu, TrayPill } from "./blade-menu";
import { GamerPicture } from "./gamercard";
import { Glyph, GlyphDefs, type GlyphName } from "./glyph";
import { isDashboardKey } from "./keys";
import type { FaceButton } from "./legend";
import { getPreferences } from "./preferences";
import { loadSounds, playSound, switchSound } from "./sound";
import { toggleTheme, useTheme, type ChannelSkin } from "./theme";
import { Toast } from "./toast";
import { FolderEditor } from "./folder-editor";
import { Acknowledgements } from "./acknowledgements";
import { PicturePicker } from "./picture-picker";
import { Achievements } from "./achievements";
import { ManageContent } from "./manage-content";
import { GamePatches } from "./game-patches";
import { getNative, send, SHOWN_EVENT, type NativeState } from "../native";
import { GAME_LIBRARY, gameLibraryRow } from "../content/home";
import {
  AllGames,
  GAME_OPTIONS_EVENT,
  getLibrarySort,
  nextLibrarySort,
  openAllGames,
  sorted,
  sortLegend,
  useLibrarySort
} from "./all-games";
import { closeSubBlade } from "./sub-blade";
import { t } from "../i18n";

/* ==========================================================================
   The Experience and Kinetic themes: the same blades, laid out as the
   console's second dashboard laid out its own menus (2008), and as its 2010
   update redrew them (Kinetic: a flat row of square white cards, the one
   with the cursor larger, ChannelDeck's `look`).

     start screen   Three channels down the top left, Home (the one the
                    dashboard opens on), then Profiles and Settings above
                    it: the current one large, the ones above it smaller.
                    ↑ ↓ change channel, round and round: above Settings
                    comes Home again. Under them, the channel's cards as a
                    row that recedes to the right; the card in front has
                    the cursor, ← → move along.
                      Home       Open a game, All games, Game folders,
                                 Install content, Manage content
                      Profiles   its blade's rows, a card each
                      Settings   a card for each of the other blades
                    A on a card does what A does on its row (plays a game,
                    follows a link) or opens the settings screen; X opens a
                    game's options; B in them goes back to the library's
                    list, which Y sorts.
     settings       A blade's own menu (blade-menu.tsx) on a panel, as the
                    console's settings screens were: the list on the left,
                    the current setting on the right. B, or Escape outside a
                    sub-menu, goes back to the card it came from.

   Everything else is the blades' own: the sub-blades (restyled in
   experience.css and kinetic.css), the toast, the sounds, Y for day and
   night, the dashboard key and Guide to hide it, and deep links (#profiles
   opens that channel, #system its settings screen, #system/theme at that
   row).
   ========================================================================== */

// --- Channels and cards ------------------------------------------------------------

type ChannelId = "settings" | "profiles" | "home";

/** Top to bottom, as the 2008 dashboard stacked its channels: Home
    last, with the others above it (and, the list being endless, below it
    too). */
const CHANNELS: ChannelId[] = ["settings", "profiles", "home"];
const HOME = CHANNELS.indexOf("home");
const COUNT = CHANNELS.length;

/** A position in the endless list of channels, as a channel. */
const channelAt = (turn: number) => ((turn % COUNT) + COUNT) % COUNT;

/** The shortest way round from channel `from` to channel `to`: ±1 with
    three channels. */
function shortestTurn(from: number, to: number): number {
  const ahead = channelAt(to - from);
  return ahead > COUNT / 2 ? ahead - COUNT : ahead;
}

/** The blades with a channel of their own; every other one is a card on
    Settings. */
const ROW_CHANNELS: Record<string, ChannelId> = { home: "home", profiles: "profiles" };

/** The game library's blade (home.tsx), no card of its own: its screen
    shows a game's options, asked for with X in All games. */
const LIBRARY = GAME_LIBRARY;

/** A settings blade's card picture. */
const BLADE_GLYPHS: Record<string, GlyphName> = {
  graphics: "monitor",
  controller: "pad",
  audio: "sound",
  system: "console",
  advanced: "sliders"
};

type Card = {
  id: string;
  label: string;
  glyph: GlyphName;
  image?: string;
  value?: ReactNode;
  href?: string;
  onSelect?: () => void;
  paneOptions?: string;
  onFocus?: () => void;
  /** The settings screen A (or X) opens: a blade, at one of its rows. */
  blade: string;
  row: string;
};

type Channel = { id: ChannelId; title: string; cards: Card[] };

function channelsOf(blades: BladeDef[]): Channel[] {
  const rows = (blade: BladeDef | undefined): Card[] =>
    (blade?.menu ?? []).map((item) => ({
      id: item.id,
      label: item.label,
      glyph: item.glyph,
      image: item.image,
      value: item.value,
      href: item.href,
      onSelect: item.onSelect,
      paneOptions: item.paneOptions,
      onFocus: item.onFocus,
      blade: blade!.id,
      row: item.id
    }));
  const settings: Card[] = blades
    .filter((blade) => !(blade.id in ROW_CHANNELS) && blade.id !== LIBRARY)
    .map((blade) => ({
      id: blade.id,
      label: blade.title,
      glyph: BLADE_GLYPHS[blade.id] ?? "gear",
      blade: blade.id,
      row: blade.menu[0]?.id ?? ""
    }));
  const profiles = blades.find((blade) => blade.id === "profiles");
  const titles: Record<ChannelId, string> = {
    settings: t("channel.settings"),
    profiles: profiles?.title ?? "",
    home: t("channel.home")
  };
  const cards: Record<ChannelId, Card[]> = {
    settings,
    profiles: rows(profiles),
    home: rows(blades.find((blade) => blade.id === "home"))
  };
  return CHANNELS.map((id) => ({ id, title: titles[id], cards: cards[id] }));
}

/** The channel a blade's settings screen belongs to. */
const ownerOf = (blade: string): ChannelId => ROW_CHANNELS[blade] ?? (blade === LIBRARY ? "home" : "settings");

// --- The row of cards -----------------------------------------------------------------

/* Experience: the console's own layout, from its channel variables: cards stand in a
   perspective scene along a line from the front card's bottom left corner
   (96, 570, depth 0) toward (1184, 590, depth 1000), 505 units apart, each
   420 x 320. In pixels of a 1280 x 720 screen, with the camera's focal
   length fitted to its screenshots. experience.css sizes the frame in --u, a
   hundredth of its width (12.8 px here). */
const FOCAL = 966;
const STEP_X = 371.8;
const STEP_Y = 6.83;
const STEP_Z = 341.7;
const FRONT_X = 96;
const FRONT_BOTTOM = 570;
const CARD_H = 320;
const PX_PER_U = 12.8;
/** Cards further back than this fade out over the last one. */
const DEEPEST = 7.6;
/** How quickly the row catches up with the cursor: a time constant, in ms.
    A step settles in about a third of a second. */
const CATCH_UP_MS = 70;
/** While a direction is held the cursor runs no further ahead of the row
    than this, so the row glides rather than leaps. */
const LEAD = 0.75;

/** Where a card `k` places from the one with the cursor stands, against
    that card: moved by (dx, dy) pixels of a 1280 x 720 screen and scaled.
    null when it is out of sight. */
type Spot = { dx: number; dy: number; scale: number; opacity: number; fog: number };

/** Experience: `k` positions behind the front card, in the console's perspective
    (fractional while the row moves; negative once passed, when it swings
    out past the camera). */
function experienceSpot(k: number): Spot | null {
  const z = STEP_Z * k;
  if (k < -1.15 || k > DEEPEST || FOCAL + z < 120) return null;
  const s = FOCAL / (FOCAL + z);
  const left = 640 + (FRONT_X + STEP_X * k - 640) * s;
  const bottom = 360 + (FRONT_BOTTOM + STEP_Y * k - 360) * s;
  return {
    dx: left - FRONT_X,
    dy: bottom - CARD_H * s - (FRONT_BOTTOM - CARD_H),
    scale: s,
    // Fading out far back, and as it swings past the camera.
    opacity: Math.max(0, Math.min(1, DEEPEST - k, 1 + (k + 0.35) / 0.7)),
    // The haze of distance: barely visible.
    fog: Math.max(0, Math.min(0.24, k * 0.04))
  };
}

/* Kinetic: the 2010 dashboard's row, measured off its start screen at
   1280 x 720. It is flat: the card with the cursor stands full size with
   its top left corner at (144, 232); every other card is 0.775 of it,
   centred on the same line (y 392), 10 px past it and 330.5 px apart (a
   5 px gap), the passed ones as far to its left. A card on its way
   between two places is between their sizes. */
const KINETIC_LEFT = 144;
const KINETIC_TOP = 232;
const KINETIC_MIDDLE = 392;
const KINETIC_SMALL = 0.775;
const KINETIC_GAP = 10;
const KINETIC_PITCH = 330.5;
const CARD_W = 420;

/** The left edge of the card `n` places (whole) from the one with the
    cursor. */
function kineticLeft(n: number): number {
  if (n === 0) return KINETIC_LEFT;
  const small = CARD_W * KINETIC_SMALL;
  return n > 0
    ? KINETIC_LEFT + CARD_W + KINETIC_GAP + (n - 1) * KINETIC_PITCH
    : KINETIC_LEFT - KINETIC_GAP - small + (n + 1) * KINETIC_PITCH;
}

function kineticSpot(k: number): Spot | null {
  const scale = 1 - (1 - KINETIC_SMALL) * Math.min(1, Math.abs(k));
  const n = Math.floor(k);
  const left = kineticLeft(n) + (kineticLeft(n + 1) - kineticLeft(n)) * (k - n);
  // Past the frame's edges, as far as a window wider than 16:9 shows.
  if (left > 1280 * 1.4 || left + CARD_W * scale < -1280 * 0.4) return null;
  return {
    dx: left - KINETIC_LEFT,
    dy: KINETIC_MIDDLE - (CARD_H / 2) * scale - KINETIC_TOP,
    scale,
    opacity: 1,
    fog: 0
  };
}

const SPOTS: Record<ChannelSkin, (k: number) => Spot | null> = { experience: experienceSpot, kinetic: kineticSpot };

/** What a card was last given, so a frame writes only what changed: a
    style write restyles that element, and cards out of sight change
    nothing while the row moves. */
type Placed = { visible: boolean; transform: string; opacity: string; fog: string; fogs: HTMLElement[] };
const placed = new WeakMap<HTMLElement, Placed>();

/** Places a card `k` positions from the one with the cursor. */
function placeCard(el: HTMLElement, k: number, look: ChannelSkin) {
  let last = placed.get(el);
  if (!last) {
    last = {
      visible: false,
      transform: "",
      opacity: "",
      fog: "",
      fogs: Array.from(el.querySelectorAll<HTMLElement>(".xp-card-fog"))
    };
    placed.set(el, last);
    el.style.visibility = "hidden";
  }
  const spot = SPOTS[look](k);
  const visible = spot !== null;
  if (visible !== last.visible) {
    el.style.visibility = visible ? "visible" : "hidden";
    last.visible = visible;
  }
  if (!spot) return;
  const dx = spot.dx / PX_PER_U;
  const dy = spot.dy / PX_PER_U;
  const transform = `translate(calc(var(--u) * ${dx.toFixed(3)}), calc(var(--u) * ${dy.toFixed(3)})) scale(${spot.scale.toFixed(4)})`;
  if (transform !== last.transform) {
    el.style.transform = transform;
    last.transform = transform;
  }
  const opacity = spot.opacity.toFixed(2);
  if (opacity !== last.opacity) {
    el.style.opacity = opacity;
    last.opacity = opacity;
  }
  // The haze, in steps: each change restyles the haze, not the card.
  const fog = spot.fog.toFixed(2);
  if (fog !== last.fog) {
    for (const haze of last.fogs) haze.style.opacity = fog;
    last.fog = fog;
  }
}

function reducedMotion(): boolean {
  const root = document.documentElement;
  if (root.dataset.motion === "reduced") return true;
  return root.dataset.motionOverride !== "on" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * The row follows the cursor frame by frame: its position eases toward the
 * card with the cursor, so holding a direction glides through the cards
 * rather than restarting a transition on every key repeat. The frames write
 * the cards' transforms directly; React never sets them.
 */
function useCardRow(target: number, channel: string, look: ChannelSkin) {
  const cards = useRef<(HTMLElement | null)[]>([]);
  // The row's element: marked while it moves, so the front card's picture
  // waits to pop until the row comes to rest (experience.css).
  const box = useRef<HTMLDivElement>(null);
  const row = useRef({ pos: target, frame: 0, last: 0 });

  const place = useCallback(() => {
    const { pos } = row.current;
    cards.current.forEach((el, index) => {
      if (el) placeCard(el, index - pos, look);
    });
  }, [look]);

  // A channel opens in place, at its own card; so does the row when the
  // theme changes from one look to the other.
  useLayoutEffect(() => {
    cancelAnimationFrame(row.current.frame);
    row.current = { pos: target, frame: 0, last: 0 };
  }, [channel, look]);

  // Cards added or rebuilt by a render take their places before paint.
  useLayoutEffect(() => place());

  useEffect(() => {
    const state = row.current;
    if (reducedMotion()) {
      state.pos = target;
      place();
      return;
    }
    const step = (now: number) => {
      const dt = state.last ? Math.min(64, now - state.last) : 16;
      state.last = now;
      state.pos += (target - state.pos) * (1 - Math.exp(-dt / CATCH_UP_MS));
      if (Math.abs(target - state.pos) < 0.002) state.pos = target;
      place();
      if (state.pos === target) {
        state.frame = 0;
        if (box.current) delete box.current.dataset.moving;
      } else state.frame = requestAnimationFrame(step);
    };
    if (state.pos !== target && box.current) box.current.dataset.moving = "true";
    state.last = 0;
    state.frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(state.frame);
      state.frame = 0;
    };
  }, [target, place]);

  return { cards, row, box };
}

/* Kinetic's swoosh: bands of green and yellow sweeping down the card's
   right side, each band's left edge the same curve set further right, the
   bands fanning out toward the foot. Drawn here, on a 420 x 320 card. */
const SWOOSH_EDGE: [number, number][] = [
  [376, 0],
  [376, 60],
  [340, 200],
  [234, 320]
];

/** The swoosh's bands, left to right: how far each starts right of the
    swoosh's edge at the card's top and at its foot. */
const SWOOSH_BANDS: [number, number][] = [
  [0, 0],
  [6, 60],
  [8, 68],
  [14, 104],
  [18, 126],
  [24, 150],
  [30, 172]
];

const SWOOSH_PATHS = SWOOSH_BANDS.map(([top, foot]) => {
  const [p0, p1, p2, p3] = SWOOSH_EDGE.map(([x, y]) => [x + top + ((foot - top) * y) / 320, y]);
  return `M${p0.join(" ")}C${p1.join(" ")} ${p2.join(" ")} ${p3.join(" ")}H420V0Z`;
});

function Swoosh() {
  return (
    <svg className="kinetic-swoosh" viewBox="0 0 420 320" preserveAspectRatio="none" aria-hidden="true">
      {SWOOSH_PATHS.map((d, band) => (
        <path key={band} className={`kinetic-band-${band}`} d={d} />
      ))}
      {/* Deeper green along the top of the sweep, and the card's own white
          washing over its foot. */}
      <path className="kinetic-band-shade" d={SWOOSH_PATHS[0]} />
      <rect className="kinetic-wash" width="420" height="320" />
    </svg>
  );
}

/** What a card shows: its picture, its words and, under Experience, the picture's
    reflection on the card and the haze of distance. Experience draws it twice,
    once as the card's reflection on the floor. */
function CardFace({ card, look }: { card: Card; look: ChannelSkin }) {
  const art = card.image ? (
    <span className="xp-card-image">
      <img src={card.image} alt="" />
    </span>
  ) : (
    <Glyph name={card.glyph} glossy={look === "experience"} />
  );
  const text = (
    <span className="xp-card-text">
      <span className="xp-card-label">{card.label}</span>
      {card.value ? <span className="xp-card-value">{card.value}</span> : null}
    </span>
  );
  if (look === "kinetic") {
    return (
      <>
        <Swoosh />
        <span className="xp-card-art" aria-hidden="true">
          <span className="xp-card-icon">{art}</span>
        </span>
        {text}
      </>
    );
  }
  return (
    <>
      <span className="xp-card-sheen" aria-hidden="true" />
      <span className="xp-card-art" aria-hidden="true">
        <span className="xp-card-icon">{art}</span>
        <span className="xp-card-icon-reflection">{art}</span>
      </span>
      {text}
      <span className="xp-card-fog" aria-hidden="true" />
    </>
  );
}

/** A row's value, for its card's accessible name. */
function valueText(card: Card): string {
  const value = card.value;
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

/** One card. Memoised: a step re-renders only the two cards whose place in
    front changes, not every card on the channel. */
const CardTile = memo(function CardTile({
  card,
  index,
  front,
  look,
  register,
  pick
}: {
  card: Card;
  index: number;
  front: boolean;
  look: ChannelSkin;
  register: (index: number, el: HTMLElement | null) => void;
  pick: (index: number) => void;
}) {
  const setRef = (el: HTMLElement | null) => register(index, el);
  const onClick = () => pick(index);
  const image = card.image ? " xp-card-face--image" : "";
  const inner = (
    <>
      <span className={`xp-card-face${image}`}>
        <CardFace card={card} look={look} />
      </span>
      {look === "experience" ? (
        <span className={`xp-card-mirror${image}`} aria-hidden="true">
          <CardFace card={card} look={look} />
        </span>
      ) : (
        // Kinetic's cards stand on the floor: a soft shadow under each.
        <span className="kinetic-card-shadow" aria-hidden="true" />
      )}
    </>
  );
  const shared = {
    className: "xp-card",
    "aria-current": front ? ("true" as const) : undefined,
    tabIndex: front ? 0 : -1,
    "aria-label": [card.label, valueText(card)].filter(Boolean).join(", "),
    // Nearer cards over further ones: the order never changes as the row
    // moves, so it is set once, not on every frame.
    style: { zIndex: 1000 - index }
  };
  return card.href ? (
    <a
      ref={setRef}
      href={card.href}
      {...shared}
      onClick={(event) => {
        // A card further back comes to the front first; the front one
        // follows its link.
        if (!front) {
          event.preventDefault();
          onClick();
        } else playSound("select");
      }}
    >
      {inner}
    </a>
  ) : (
    <button ref={setRef} type="button" {...shared} onClick={onClick}>
      {inner}
    </button>
  );
});

/** The gradient and clip the cards' glyphs draw with: under Experience white over
    lime, with a bright arc across the upper half; under Kinetic slate
    (kinetic.css sets the stops). And the shade at the top of Kinetic's
    swoosh. */
function DeckDefs() {
  return (
    <svg width="0" height="0" className="absolute" aria-hidden="true">
      <defs>
        <linearGradient id="xp-glyph-fill" x1="0" y1="0" x2="0" y2="1">
          <stop className="xp-glyph-stop-a" offset="0" />
          <stop className="xp-glyph-stop-b" offset="0.42" />
          <stop className="xp-glyph-stop-c" offset="0.7" />
          <stop className="xp-glyph-stop-d" offset="1" />
        </linearGradient>
        <clipPath id="xp-gloss-arc" clipPathUnits="objectBoundingBox">
          <path d="M-0.1 -0.1H1.1V0.42C0.78 0.5 0.36 0.62 -0.1 0.62Z" />
        </clipPath>
        <linearGradient id="kinetic-shade" x1="0" y1="0" x2="0" y2="1">
          <stop className="kinetic-shade-top" offset="0" />
          <stop className="kinetic-shade-end" offset="0.4" />
        </linearGradient>
        <linearGradient id="kinetic-wash" x1="0" y1="0" x2="0" y2="1">
          <stop className="kinetic-wash-clear" offset="0.68" />
          <stop className="kinetic-wash-full" offset="1" />
        </linearGradient>
      </defs>
    </svg>
  );
}

// --- The legend ---------------------------------------------------------------------

export type DeckLegendEntry = { button: FaceButton; label: string; onClick?: () => void };

/** The legend as the 2008 dashboard set it: face buttons in a row along the
    bottom, then the keys that change channel (or, under Subway, page) where
    they do. Subway's legend is this one too (subway-deck.tsx). */
export function DeckLegend({ entries, hint }: { entries: DeckLegendEntry[]; hint?: { keys: string[]; label: string } }) {
  return (
    <div className="xp-legend">
      {entries.map((entry) => {
        const content = (
          <>
            <span className={`pad-key pad-key--${entry.button}`} aria-hidden="true">
              {entry.button.toUpperCase()}
            </span>
            {entry.label}
          </>
        );
        return entry.onClick ? (
          <button
            key={entry.button}
            type="button"
            className="legend-entry xp-legend-entry legend-toggle"
            onClick={entry.onClick}
            aria-keyshortcuts={entry.button.toUpperCase()}
          >
            {content}
          </button>
        ) : (
          <span key={entry.button} className="legend-entry xp-legend-entry">
            {content}
          </span>
        );
      })}
      {hint ? (
        <span className="legend-hint xp-legend-hint">
          {hint.keys.map((key) => (
            <kbd key={key} className="legend-key">
              {key}
            </kbd>
          ))}
          {hint.label}
        </span>
      ) : null}
    </div>
  );
}

export function HideMenu() {
  return (
    <button type="button" className="xp-hide legend-toggle" onClick={() => send({ op: "close" })}>
      {t("legend.hideMenu")}
      <span className="pad-chip pad-chip--guide legend-guide" aria-label={t("legend.guide")} />
    </button>
  );
}

/** The signed-in player, at the top right, as the 2008 dashboard showed
    them (and Subway, smaller). */
export function Player({ state }: { state: NativeState }) {
  const player =
    state.profiles.find((profile) => profile.slot === 0) ?? state.profiles.find((profile) => profile.slot >= 0);
  if (!player) return null;
  return (
    <div className="xp-player">
      <span className="xp-player-text">
        <span className="xp-player-tag">{player.gamertag}</span>
        {player.stats ? (
          <span className="xp-player-score">
            {player.stats.gamerscore}
            <span className="gamerscore-g" aria-hidden="true">
              G
            </span>
          </span>
        ) : null}
      </span>
      {player.picture ? (
        <img className="xp-player-picture" src={player.picture} alt="" width={64} height={64} />
      ) : (
        <span className="xp-player-picture">
          <GamerPicture />
        </span>
      )}
    </div>
  );
}

// --- The deck -----------------------------------------------------------------------

type Screen = { blade: string; row: string; options: boolean };

/** The blade and row a hash names: "#system/theme" → ["system", "theme"]. */
function fromHash(): [string, string] {
  const [blade = "", row = ""] = window.location.hash.replace("#", "").split("/");
  return [blade, row];
}

export function ChannelDeck({ blades, state, look }: { blades: BladeDef[]; state: NativeState; look: ChannelSkin }) {
  const theme = useTheme();
  const channels = useMemo(() => channelsOf(blades), [blades]);
  // Where the endless list of channels stands: ↑ and ↓ turn it for ever,
  // so above Settings comes Home again. Its channel is channelAt(turn).
  const [turn, setTurn] = useState(HOME);
  const channel = channelAt(turn);
  // The card with the cursor on each channel, kept while the page runs.
  const [focus, setFocus] = useState<Record<string, number>>({});
  const [screen, setScreen] = useState<Screen | null>(null);
  // Which way the last channel change went, for the cards' entrance.
  const [direction, setDirection] = useState<1 | -1>(1);
  const [paneOptions, setPaneOptions] = useState<string | undefined>(undefined);
  const [submenu, setSubmenu] = useState(false);
  const hubRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);

  const current = channels[channel];
  const cards = current.cards;
  const index = Math.min(focus[current.id] ?? 0, Math.max(0, cards.length - 1));
  const { cards: cardEls, row, box: cardsBox } = useCardRow(index, current.id, look);
  const screenBlade = screen ? blades.find((blade) => blade.id === screen.blade) : undefined;

  // Read inside the handlers without re-binding them on every move.
  const live = useRef({ blades, channels, channel, turn, index, screen, state });
  live.current = { blades, channels, channel, turn, index, screen, state };

  const setCard = useCallback((id: ChannelId, at: number) => {
    setFocus((was) => (was[id] === at ? was : { ...was, [id]: at }));
  }, []);

  // ↑ (-1) or ↓ (+1), or further round from a click on a channel's name.
  const turnChannels = useCallback((step: number) => {
    const { turn: at, channels: all } = live.current;
    const next = channelAt(at + step);
    playSound(switchSound(next));
    setDirection(step > 0 ? 1 : -1);
    setTurn(at + step);
    setScreen(null);
    if (window.location.hash !== `#${all[next].id}`) history.replaceState(null, "", `#${all[next].id}`);
  }, []);

  // Straight to a channel, the shortest way round (a link, or back from a
  // settings screen).
  const showChannel = useCallback((at: number) => {
    setTurn((was) => was + shortestTurn(channelAt(was), at));
  }, []);

  const openScreen = useCallback((card: Card, options = false) => {
    if (!card.row) return;
    // blade-menu.tsx puts its cursor on the row a hash names.
    history.replaceState(null, "", `#${card.blade}/${card.row}`);
    playSound("open");
    setScreen({ blade: card.blade, row: card.row, options });
  }, []);

  const closeScreen = useCallback(() => {
    const open = live.current.screen;
    if (!open) return;
    const owner = ownerOf(open.blade);
    const at = live.current.channels.findIndex((c) => c.id === owner);
    // A game's options go back to the library, at that game.
    if (open.blade === LIBRARY) {
      const rows = Array.from(screenRef.current?.querySelectorAll<HTMLElement>(".menu-row") ?? []);
      const left = rows.findIndex((el) => el.dataset.focused === "true");
      const game = sorted(live.current.state.allGames, getLibrarySort())[left];
      setCard(owner, live.current.channels[at].cards.findIndex((card) => card.id === "all-games"));
      showChannel(at);
      playSound("back");
      setScreen(null);
      history.replaceState(null, "", `#${owner}`);
      openAllGames(game?.path ?? "");
      return;
    }
    if (owner === "settings") {
      setCard(owner, live.current.channels[at].cards.findIndex((card) => card.blade === open.blade));
    } else {
      // Back on the cards, the cursor stands on the row it left in the list.
      const rows = Array.from(screenRef.current?.querySelectorAll<HTMLElement>(".menu-row") ?? []);
      const left = rows.findIndex((el) => el.dataset.focused === "true");
      if (left >= 0) setCard(owner, left);
    }
    showChannel(at);
    playSound("back");
    setScreen(null);
    history.replaceState(null, "", `#${owner}`);
  }, [setCard, showChannel]);

  // Y in the library's list: the next order, the cursor staying on its
  // game (its row id is the game's, whatever the order).
  const librarySort = useLibrarySort();
  const sortLibrary = useCallback(() => {
    const open = live.current.screen;
    const library = live.current.blades.find((blade) => blade.id === LIBRARY);
    if (!open || !library || library.menu.length < 2) return;
    const rows = Array.from(screenRef.current?.querySelectorAll<HTMLElement>(".menu-row") ?? []);
    const row = library.menu[rows.findIndex((el) => el.dataset.focused === "true")]?.id ?? open.row;
    // blade-menu.tsx puts its cursor on the row a hash names.
    history.replaceState(null, "", `#${LIBRARY}/${row}`);
    nextLibrarySort();
    setScreen({ blade: LIBRARY, row, options: false });
  }, []);

  // X in All games, under Experience: that game's options, on the library's
  // settings screen.
  useEffect(() => {
    const onOptions = (event: Event) => {
      const row = gameLibraryRow(live.current.state, (event as CustomEvent<string>).detail);
      if (!row) return;
      closeSubBlade();
      showChannel(HOME);
      history.replaceState(null, "", `#${LIBRARY}/${row}`);
      setScreen({ blade: LIBRARY, row, options: true });
    };
    window.addEventListener(GAME_OPTIONS_EVENT, onOptions);
    return () => window.removeEventListener(GAME_OPTIONS_EVENT, onOptions);
  }, [showChannel]);

  // The settings screen took its row from the hash: drop the row again, so
  // a later state update can't put the cursor back on it, and move keyboard
  // focus into the list (blade-menu.tsx's own effects ran first, as a
  // child's do). X on a card (or in All games) goes on to open the row's
  // options.
  useEffect(() => {
    if (!screen) return;
    history.replaceState(null, "", `#${screen.blade}`);
    // A game's pane fills in once its details arrive (askDetails), so X
    // waits, a second at most, for the pane to have something to choose.
    let tries = 0;
    let frame = 0;
    const openOptions = () => {
      const el = screenRef.current?.querySelector<HTMLElement>('.menu-row[data-focused="true"]');
      const pane = screenRef.current?.querySelector(".menu-detail:not([hidden])");
      if (el && pane?.querySelector('button, a[href], input, [role="slider"]')) {
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true }));
      } else if (++tries < 60) frame = window.requestAnimationFrame(openOptions);
    };
    frame = window.requestAnimationFrame(() => {
      screenRef.current?.querySelector<HTMLElement>('.menu-row[data-focused="true"]')?.focus({ preventScroll: false });
      if (screen.options) openOptions();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [screen]);

  // Leaving the settings screen: a sub-menu it had open (a deep link
  // elsewhere) can't leave the page thinking one still is.
  useLayoutEffect(() => {
    if (screen) return;
    document.documentElement.dataset.submenu = "off";
    setSubmenu(false);
  }, [screen]);

  // Back on the cards: keyboard focus goes to the one in front.
  useLayoutEffect(() => {
    if (screen) return;
    const front = cardEls.current[index];
    if (front && document.activeElement !== front && !document.querySelector(".subblade-layer")) {
      front.focus({ preventScroll: true });
    }
  }, [screen, channel, index, cardEls]);

  // The card in front hears that it has the cursor, as a row in the list
  // does (a game asks for its details).
  useEffect(() => {
    if (!screen) cards[index]?.onFocus?.();
  }, [screen, index, cards]);

  // Preferences apply from the first render on, and the sounds load up front
  // only for people who have turned them on.
  useEffect(() => {
    if (getPreferences().sound === "on") void loadSounds();
  }, []);

  // Choosing a row, a pane button, the tray or a link inside a pane clicks.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".menu-row, .pane-button, .tray, .pane-link")) playSound("select");
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  // Experience has one colour: green, whichever channel is showing.
  useEffect(() => {
    document.documentElement.dataset.tone = "green";
  }, []);

  // Deep links: "#profiles" opens that channel and "#home/<row>" the
  // settings screen at that row; a settings blade ("#graphics",
  // "#system/theme") opens its screen. Each time the app shows the
  // dashboard it starts over where the hash says, at the channel's first
  // card.
  const ids = blades.map((blade) => blade.id).join(" ");
  useEffect(() => {
    const apply = (shown: boolean) => {
      const [id, rowId] = fromHash();
      const { blades: all, channels: list } = live.current;
      if (id === "settings") {
        showChannel(CHANNELS.indexOf("settings"));
        setScreen(null);
        return;
      }
      const blade = all.find((b) => b.id === id);
      if (!blade) return;
      const owner = ownerOf(id);
      showChannel(CHANNELS.indexOf(owner));
      const rowAt = rowId ? blade.menu.findIndex((item) => item.id === rowId) : -1;
      if (id === LIBRARY) {
        setScreen(rowAt >= 0 ? { blade: id, row: rowId, options: false } : null);
      } else if (owner === "settings") {
        setCard(owner, list[CHANNELS.indexOf(owner)].cards.findIndex((card) => card.blade === id));
        const rowFound = rowAt >= 0 ? rowId : blade.menu[0]?.id;
        setScreen(rowFound ? { blade: id, row: rowFound, options: false } : null);
      } else if (rowAt >= 0) {
        setCard(owner, rowAt);
        setScreen({ blade: id, row: rowId, options: false });
      } else {
        setScreen(null);
        if (shown) setCard(owner, 0);
      }
    };
    apply(false);
    const onHash = () => apply(false);
    const onShown = () => apply(true);
    window.addEventListener("hashchange", onHash);
    window.addEventListener(SHOWN_EVENT, onShown);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener(SHOWN_EVENT, onShown);
    };
  }, [ids, setCard, showChannel]);

  const activate = useCallback(
    (at: number) => {
      const { channels: list, channel: on } = live.current;
      const card = list[on].cards[at];
      if (!card) return;
      if (card.href) {
        cardEls.current[at]?.click();
      } else if (card.onSelect) {
        playSound("select");
        card.onSelect();
      } else {
        setCard(list[on].id, at);
        openScreen(card);
      }
    },
    [cardEls, openScreen, setCard]
  );

  const register = useCallback(
    (at: number, el: HTMLElement | null) => {
      cardEls.current[at] = el;
    },
    [cardEls]
  );

  // A click on the front card chooses it; on one further back, brings it
  // to the front.
  const pick = useCallback(
    (at: number) => {
      const { channels: list, channel: on, index: front } = live.current;
      if (at === front) activate(at);
      else {
        playSound("focus");
        setCard(list[on].id, at);
      }
    },
    [activate, setCard]
  );

  const moveCard = useCallback(
    (step: number, repeat: boolean) => {
      const { channels: list, channel: on, index: at } = live.current;
      // Held down, the cursor waits for the row to catch up.
      if (repeat && Math.abs(at - row.current.pos) > LEAD) return;
      const next = Math.max(0, Math.min(list[on].cards.length - 1, at + step));
      if (next === at) {
        if (!repeat) playSound("bump");
        return;
      }
      playSound("focus");
      setCard(list[on].id, next);
    },
    [row, setCard]
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // The key that opened the dashboard closes it too.
      const dashboardKey = String(getNative().cvars.preferences_key?.value ?? "F6");
      if (dashboardKey !== "none" && event.key === dashboardKey) {
        event.preventDefault();
        send({ op: "close" });
        return;
      }
      if (event.defaultPrevented || !isDashboardKey(event)) return;
      const { key } = event;
      const isA = key === "a" || key === "A" || key === "Enter";
      const isB = key === "b" || key === "B";

      if ((key === "y" || key === "Y") && !event.repeat) {
        // The library's list sorts with Y; everywhere else it is day and
        // night.
        const inSubmenu = document.documentElement.dataset.submenu === "on";
        if (live.current.screen?.blade === LIBRARY && !inSubmenu) sortLibrary();
        else toggleTheme();
        return;
      }

      const { screen: open, index: at, channels: list, channel: on } = live.current;
      if (open) {
        // blade-menu.tsx has the list; a sub-menu keeps B and Escape.
        const inSubmenu = document.documentElement.dataset.submenu === "on";
        if ((isB || key === "Escape") && !inSubmenu && !event.repeat) {
          event.preventDefault();
          closeScreen();
        }
        return;
      }

      if (key === "ArrowLeft" || key === "ArrowRight") {
        event.preventDefault();
        moveCard(key === "ArrowRight" ? 1 : -1, event.repeat);
      } else if (key === "ArrowUp" || key === "ArrowDown") {
        event.preventDefault();
        if (!event.repeat) turnChannels(key === "ArrowDown" ? 1 : -1);
      } else if (isA) {
        event.preventDefault();
        if (!event.repeat) activate(at);
      } else if ((key === "x" || key === "X") && !event.repeat) {
        const card = list[on].cards[at];
        if (!card?.paneOptions) return;
        event.preventDefault();
        openScreen(card, true);
      } else if (isB && !event.repeat) {
        // B goes back to Home; there, nowhere further back.
        event.preventDefault();
        if (on === HOME) playSound("bump");
        else turnChannels(shortestTurn(on, HOME));
      } else if (key === "Escape" && !event.repeat) {
        // The keyboard has no Guide button: Escape on the cards hides it.
        event.preventDefault();
        playSound("back");
        send({ op: "close" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activate, closeScreen, moveCard, openScreen, sortLibrary, turnChannels]);

  // The legend tracks what the buttons do where the cursor stands.
  const front = cards[index];
  const dayNight = {
    button: "y" as const,
    label: t(theme === "dark" ? "legend.day" : "legend.night"),
    onClick: toggleTheme
  };
  // In the library's list, Y changes its order.
  const yEntry =
    screen?.blade === LIBRARY && !submenu
      ? { button: "y" as const, label: sortLegend(librarySort), onClick: sortLibrary }
      : dayNight;
  const legend: DeckLegendEntry[] = screen
    ? [
        { button: "a", label: t("legend.select") },
        { button: "b", label: t("legend.back"), onClick: closeScreen },
        ...(paneOptions && !submenu
          ? [
              {
                button: "x" as const,
                label: paneOptions,
                onClick: () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }))
              }
            ]
          : []),
        yEntry
      ]
    : [
        { button: "a", label: t("legend.select"), onClick: () => activate(index) },
        ...(front?.paneOptions
          ? [{ button: "x" as const, label: front.paneOptions, onClick: () => openScreen(front, true) }]
          : []),
        dayNight
      ];

  // The channel names, as a window on the endless list: the current one,
  // the others above it smaller, one more waiting out of sight at either
  // end. Each is keyed by its place in the endless list, so turning it
  // slides every name one place and brings the next one in.
  const names: { key: number; at: number; place: number }[] = [];
  for (let place = -COUNT; place <= 1; place += 1) {
    names.push({ key: turn + place, at: channelAt(turn + place), place });
  }

  return (
    <>
      <GlyphDefs />
      <DeckDefs />
      <Toast />

      <div className="xp-frame" data-screen={screen ? "settings" : "cards"}>
        <div ref={hubRef} className="xp-hub" inert={screen ? true : undefined} aria-hidden={screen ? true : undefined}>
          <nav className="xp-channels" aria-label={t("legend.changeChannel")}>
            {names.map(({ key, at, place }) => (
              <button
                key={key}
                type="button"
                className="xp-channel"
                // The channel itself again, past the others above: out of
                // sight, like the next one below.
                data-place={place <= -COUNT ? "-4" : String(place)}
                data-home={at === HOME ? "true" : undefined}
                aria-current={place === 0 ? "true" : undefined}
                aria-hidden={place <= -COUNT || place > 0 ? true : undefined}
                tabIndex={-1}
                onClick={() => (place < 0 && place > -COUNT ? turnChannels(place) : undefined)}
              >
                {channels[at].title}
              </button>
            ))}
          </nav>

          <Player state={state} />

          <div ref={cardsBox} className="xp-cards" key={current.id} data-direction={direction > 0 ? "down" : "up"}>
            {cards.map((card, at) => (
              <CardTile
                key={card.id}
                card={card}
                index={at}
                front={at === index}
                look={look}
                register={register}
                pick={pick}
              />
            ))}
            {cards.length > 0 ? (
              <span className="xp-card-count" aria-hidden="true">
                {t("channel.tileCount", { index: index + 1, count: cards.length })}
              </span>
            ) : null}
          </div>
        </div>

        {screen && screenBlade ? (
          <section ref={screenRef} className="xp-screen" data-tone="green" aria-label={screenBlade.title}>
            <h2 className="xp-screen-title">{screenBlade.title}</h2>
            <div className="xp-panel">
              <div className="blade-scroll xp-panel-scroll @container flex min-h-0 flex-col overflow-y-auto">
                <BladeMenu
                  // A new order starts the library's list again, at the
                  // game the cursor was on (sortLibrary).
                  key={screenBlade.id === LIBRARY ? `${LIBRARY}:${librarySort}` : screenBlade.id}
                  bladeId={screenBlade.id}
                  items={screenBlade.menu}
                  feature={screenBlade.feature}
                  active
                  onSubmenuChange={setSubmenu}
                  onPaneOptionsChange={setPaneOptions}
                />
              </div>
            </div>
          </section>
        ) : null}

        <footer className="xp-foot">
          <DeckLegend
            entries={legend}
            hint={screen ? undefined : { keys: ["↑", "↓"], label: t("legend.changeChannel") }}
          />
          {(screenBlade ?? blades[0])?.tray ? (
            <span className="xp-tray">
              <TrayPill tray={(screenBlade ?? blades[0]).tray!} />
            </span>
          ) : null}
          <HideMenu />
        </footer>
      </div>

      {/* The sub-blades, drawn as panels by experience.css and kinetic.css. */}
      <AllGames tone="amber" />
      <FolderEditor />
      <Acknowledgements />
      <PicturePicker tone="indigo" />
      <Achievements tone="indigo" />
      <ManageContent tone="teal" />
      <GamePatches tone="green" />
    </>
  );
}
